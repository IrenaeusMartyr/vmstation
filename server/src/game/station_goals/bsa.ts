// The Bluespace Artillery, from code/modules/station_goals/bsa.dm. Cargo ships the generator, fusor and bore boards;
// link the fusor to the other two with a multitool, line them up on one row with room around them, and the control
// console's "build" deploys the full cannon. It fires down its row, wrecking everything in the way, and drops an
// explosion on whichever GPS signal it was calibrated to. Each shot costs a lot of power and a minute to reload.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Structure } from "../objects/structures";
import { openUI, registerUI } from "../ui";
import { explosion } from "../explosion";
import { beam } from "../effects/beam";
import { gpsList, type GpsComponent } from "../components/gps";
import { Area, teleportLocs } from "../../engine/area";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { StationGoal, GOAL_TYPES } from "./goals";
import { getLine, pick } from "../util";
import { prompts } from "../input";

const EAST = 4;
const WEST = 8;

export class BluespaceCannonGoal extends StationGoal {
  override type = "/datum/station_goal/bluespace_cannon";
  override name = "Bluespace Artillery";
  override packs = ["/datum/supply_pack/engineering/bsa"];
  number = 1 + Math.floor(Math.random() * 99);
  override getReport() {
    return `Our military presence is inadequate in your sector.
We need you to construct BSA-${this.number} Artillery position aboard your station.

Base parts are available for shipping via cargo.
-Nanotrasen Naval Command`;
  }
  override checkCompletion() {
    if (super.checkCompletion()) return true;
    const b = [...world.instancesOf(BsaFull)][0];
    return !!b && !b.stat;
  }
}
GOAL_TYPES.push(BluespaceCannonGoal);

type Multitool = Item & { buffer?: Atom | null };

export class Bsa extends Machinery {
  override type = "/obj/machinery/bsa";
  override density = true;
  override anchored = true;
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "wrench" && !(this instanceof BsaFull)) {
      void item.useTool(this, user, 10).then((ok) => {
        if (!ok) return;
        this.anchored = !this.anchored;
        user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      });
      return true;
    }
    if (item.toolBehaviour === "multitool") return this.multitoolAct(user, item as Multitool);
    return super.attackBy(item, user);
  }
  override multitoolAct(_user: Mob, _m: Multitool): boolean {
    return false;
  }
}

/** The generator and the bore: store themselves in the multitool's buffer */
export class BsaPart extends Bsa {
  override type = "/obj/machinery/bsa/back";
  override multitoolAct(user: Mob, m: Multitool) {
    m.buffer = this;
    user.toChat(`<span class='notice'>You store linkage information in ${e(m.name)}'s buffer.</span>`);
    return true;
  }
}

export class BsaMiddle extends Bsa {
  override type = "/obj/machinery/bsa/middle";
  back: Bsa | null = null;
  front: Bsa | null = null;
  override multitoolAct(user: Mob, m: Multitool) {
    const b = m.buffer;
    if (!b) {
      user.toChat(`<span class='warning'>${e(m.name)}'s data buffer is empty!</span>`);
      return true;
    }
    if (b.isType("/obj/machinery/bsa/back")) {
      this.back = b as Bsa;
      m.buffer = null;
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(b.name)}.</span>`);
    } else if (b.isType("/obj/machinery/bsa/front")) {
      this.front = b as Bsa;
      m.buffer = null;
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(b.name)}.</span>`);
    }
    return true;
  }
  /** check_completion(): a reason it can't be built, or null when it can */
  checkCompletion(): string | null {
    const f = this.front, b = this.back;
    if (!f || !b || f.destroyed || b.destroyed) return "No linked parts detected!";
    if (!f.anchored || !b.anchored || !this.anchored) return "Linked parts unwrenched!";
    if (f.y !== this.y || b.y !== this.y || !((f.x > this.x && b.x < this.x) || (f.x < this.x && b.x > this.x)) || f.z !== this.z || b.z !== this.z) return "Parts misaligned!";
    if (!this.hasSpace()) return "Not enough free space!";
    return null;
  }
  cannonDirection() {
    return this.front && this.front.x > this.x ? EAST : WEST;
  }
  hasSpace() {
    const [xMin, xMax] = this.cannonDirection() === EAST ? [this.x - 4, this.x + 6] : [this.x - 6, this.x + 4];
    for (let x = xMin; x <= xMax; x++)
      for (let y = this.y - 1; y <= this.y + 1; y++) {
        const t = world.turfAt(x, y, this.z);
        if (!t || t.density || t.isType("/turf/open/space")) return false;
      }
    return true;
  }
}

/** /obj/structure/filler: the invisible dense tiles a big machine sits on */
export class Filler extends Structure {
  override type = "/obj/structure/filler";
  override density = true;
  override anchored = true;
  parent: Atom | null = null;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  override exAct() {}
}

export class BsaFull extends Bsa {
  override type = "/obj/machinery/bsa/full";
  exPower = 3;
  powerUsedPerShot = 2_000_000;
  ready = false;
  fillers: Filler[] = [];
  /** Initialize(mapload, cannon_direction) */
  setup(direction: number) {
    this.dir = direction;
    this.icon = "icons/obj/lavaland/cannon.dmi";
    this.iconState = direction === EAST ? "cannon_east" : "cannon_west";
    this.pixelX = -192;
    this.pixelY = -32;
    // bound_x = -192, bound_width = 352: eleven tiles wide
    for (let x = this.x - 6; x <= this.x + 4; x++) {
      if (x === this.x) continue;
      const t = world.turfAt(x, this.y, this.z);
      if (!t) continue;
      const f = world.spawn<Filler>("/obj/structure/filler", t);
      f.parent = this;
      this.fillers.push(f);
    }
    this.updateIcon();
    this.reload();
  }
  override buildOverlays() {
    return [{ icon: "icons/obj/lavaland/cannon.dmi", state: this.dir === EAST ? "top_east" : "top_west", layer: 4.1 }] as ReturnType<Bsa["buildOverlays"]>;
  }
  frontTurf() {
    return world.turfAt(this.dir === WEST ? this.x - 7 : this.x + 4, this.y, this.z) ?? this.getTurf();
  }
  targetTurf() {
    const l = world.level(this.z);
    return world.turfAt(this.dir === WEST ? 1 : (l?.width ?? this.x + 1) - 1, this.y, this.z) ?? this.getTurf();
  }
  fire(user: Mob, bullseye: Turf | null) {
    const point = this.frontTurf();
    const target = this.targetTurf();
    if (point && target) {
      const next = world.turfAt(point.x + (this.dir === WEST ? -1 : 1), point.y, point.z);
      if (next) for (const t of getLine(next, target)) {
        for (const c of [...t.contents]) c.exAct(1);
        t.exAct(1);
      }
      beam(point, target, "bsa_beam", "icons/effects/beam.dmi", 50, 500);
      if (typeExists("/obj/effect/temp_visual/bsa_splash")) world.spawn("/obj/effect/temp_visual/bsa_splash", point);
    }
    const where = bullseye ? `${bullseye.area.name} (${bullseye.x}, ${bullseye.y}, ${bullseye.z})` : "nowhere";
    messageAdmins(`${e(user.userkey ?? user.name)} has launched an artillery strike targeting ${e(where)}.`);
    log(LogCategory.Game, `${user.userkey} has launched an artillery strike targeting ${where}.`);
    if (bullseye) explosion(bullseye, this.exPower, this.exPower * 2, this.exPower * 4);
    this.reload();
  }
  reload() {
    this.ready = false;
    this.usePowerOnce(this.powerUsedPerShot);
    this.addTimer(() => (this.ready = true), 600);
  }
  override destroy() {
    for (const f of this.fillers) f.qdel();
    this.fillers = [];
    super.destroy();
  }
}

export class BsaControl extends Computer {
  override type = "/obj/machinery/computer/bsa_control";
  uiKind = "browse";
  uiSize: [number, number] = [400, 305];
  cannon: BsaFull | null = null;
  notice: string | null = null;
  /** A GPS signal or, with area_aim, an area */
  target: GpsComponent | Area | null = null;
  /** area_aim: should also show areas for targeting */
  areaAim = false;
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    const link = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='{}'>${label}</a>`;
    let html = "<h3>Bluespace Artillery Control</h3>";
    if (!this.cannon || this.cannon.destroyed) html += `No cannon connected. ${link("build", "Complete Deployment")}<br>`;
    else {
      html += `Cannon status: ${this.cannon.ready ? "<span style='color:#5f5'>Ready</span>" : "<span style='color:#fa0'>Reloading</span>"}<br>`;
      html += `Target: ${e(this.getTargetName() ?? "None")} ${link("recalibrate", "Recalibrate")}<br>`;
      html += `<br>${link("fire", "<span style='color:#f55'>FIRE!</span>")}<br>`;
    }
    if (this.notice) html += `<hr><span style='color:#fa0'>${e(this.notice)}</span>`;
    return { html };
  }
  uiAct(user: Mob, action: string) {
    if (action === "build") this.cannon = this.deploy();
    else if (action === "fire") this.fire(user);
    else if (action === "recalibrate") this.calibrate(user);
    else return false;
    return true;
  }
  /** calibrate(): choose a tracking GPS signal (by tag, the last of a tag winning) or, with area_aim, an area */
  async calibrate(user: Mob) {
    const options = new Map<string, GpsComponent | Area>();
    for (const G of gpsList()) if (G.tracking) options.set(G.gpstag, G);
    if (this.areaAim) for (const [name, A] of teleportLocs()) options.set(name, A);
    const V = await prompts.choose(user, "Select target", [...options.keys()]);
    this.target = V === null ? null : (options.get(V) ?? null);
  }
  /** get_target_name(): an area's name, or a GPS unit's tag; the target is a GPS component, never the unit, so a GPS
   * signal has no name */
  getTargetName(): string | null {
    if (this.target instanceof Area) return this.target.name;
    return null;
  }
  /** get_impact_turf(): somewhere in the area; for a GPS signal, as above, nowhere */
  getImpactTurf(): Turf | null {
    if (this.target instanceof Area) return this.target.turfs.length ? pick(this.target.turfs) : null;
    return null;
  }
  fire(user: Mob) {
    const c = this.cannon;
    if (!c || c.destroyed) return;
    if (c.stat) {
      this.notice = "Cannon unpowered!";
      return;
    }
    if (!c.ready) return;
    this.notice = null;
    c.fire(user, this.getImpactTurf());
  }
  /** deploy(): an admin-spawned cannon nearby, or the three linked parts turned into one */
  deploy(): BsaFull | null {
    const near = [...world.inRange(this, 7)];
    const prebuilt = near.find((a): a is BsaFull => a instanceof BsaFull);
    if (prebuilt) return prebuilt;
    const middle = near.find((a): a is BsaMiddle => a instanceof BsaMiddle);
    if (!middle) {
      this.notice = "No BSA parts detected nearby.";
      return null;
    }
    this.notice = middle.checkCompletion();
    if (this.notice) return null;
    const t = middle.getTurf()!;
    // Totally nanite construction system, not an immersion breaking spawning
    if (typeExists("/obj/effect/particle_effect/smoke")) for (const n of world.turfsInRange(t, 1)) if (!n.density) world.spawn("/obj/effect/particle_effect/smoke", n);
    const dir = middle.cannonDirection();
    middle.front?.qdel();
    middle.back?.qdel();
    middle.qdel();
    const cannon = world.spawn<BsaFull>("/obj/machinery/bsa/full", t);
    cannon.setup(dir);
    return cannon;
  }
}

registerType("/obj/machinery/bsa", Bsa);
registerType("/obj/machinery/bsa/back", BsaPart);
registerType("/obj/machinery/bsa/front", BsaPart);
registerType("/obj/machinery/bsa/middle", BsaMiddle);
registerType("/obj/machinery/bsa/full", BsaFull);
registerType("/obj/machinery/computer/bsa_control", BsaControl);
registerType("/obj/structure/filler", Filler);
