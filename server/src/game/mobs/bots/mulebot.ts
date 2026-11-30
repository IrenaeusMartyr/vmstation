// MULEbot: the Multiple Utility Load Effector. carries crates between delivery beacons for cargo and
// occasionally drives over the clown. ported from mob/living/simple_animal/bot/mulebot.dm (no wire panel:
// emagging/AI hacking cuts the load check + avoidance like snipping those wires would)
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import type { Turf } from "../../../engine/turf";
import type { Item } from "../../../engine/item";
import { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { typeExists } from "../../../engine/typetree";
import { Bot, NavBeacon } from "./bot";
import { Living } from "../living";
import { Human } from "../human";
import { Cell } from "../../combat/weapons";
import { Closet } from "../../objects/structures";
import { updateUIs, registerUI } from "../../ui";
import { log, LogCategory } from "../../../log";
import { rand } from "../../util";
import { Stat } from "../../../engine/mob";

enum Buzz { Sigh, Annoyed, Delight }
type MuleMode = "Ready" | "Delivering" | "Returning home" | "Blocked" | "Computing navigation" | "Waiting for nav" | "No route";

export const deliveryBeacons = () => [...world.atoms.values()].filter((a): a is NavBeacon => a instanceof NavBeacon && !!a.codes.delivery && !!a.location);
let muleCount = 0;

export class Mulebot extends Bot {
  override type = "/mob/living/simple_animal/bot/mulebot";
  override accessJob = "Cargo Technician";
  override radioChannel = "Supply";
  override uiKind = "mulebot";
  override uiSize: [number, number] = [360, 340];
  override baseSpeed = 3;
  muleId = "";
  suffix = "";
  cargo: Movable | null = null;
  navTarget: Turf | null = null;
  destination = "";
  homeDestination = "";
  /** which way to unload onto / load from (the beacon's dir code) */
  loaddir = 0;
  reachedTarget = true;
  autoReturn = true;
  autoPickup = true;
  reportDelivery = true;
  muleMode: MuleMode = "Ready";
  blockcount = 0;
  bloodiness = 0;
  cell: Cell | null = null;

  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>(typeExists("/obj/item/stock_parts/cell/upgraded") ? "/obj/item/stock_parts/cell/upgraded" : "/obj/item/stock_parts/cell", this);
    this.cell.maxcharge = this.cell.charge = 2000;
    this.setId(this.suffix || `#${++muleCount}`);
    this.suffix = "";
  }
  setId(id: string) {
    this.muleId = id;
    this.name = `MULEbot (${id})`;
  }
  baseState() {
    return "mulebot";
  }
  override updateIconState() {
    this.iconState = this.open ? "mulebot-hatch" : `mulebot${this.botEmagged ? 1 : 0}`;
  }
  override unlockAccess() {
    return [];
  }
  hasPower() {
    return !this.open && !!this.cell && this.cell.charge > 0;
  }
  override turnOn() {
    if (!this.hasPower()) return;
    super.turnOn();
  }
  buzz(kind: Buzz) {
    const [msg, sound] = kind === Buzz.Sigh ? ["makes a sighing buzz.", "sound/machines/buzz-sigh.ogg"] : kind === Buzz.Annoyed ? ["makes an annoyed buzzing sound.", "sound/machines/buzz-two.ogg"] : ["makes a delighted ping!", "sound/machines/ping.ogg"];
    this.visibleMessage(`${escapeHtml(this.name)} ${msg}`);
    this.playSound(sound, 50, false);
  }
  override botReset() {
    super.botReset();
    this.muleMode = "Ready";
    this.navTarget = null;
    this.blockcount = 0;
  }

  // ---- loading ----
  load(am: Movable) {
    if (this.cargo || am.anchored || !am.loc?.isTurf() || am === this) return false;
    const crate = am instanceof Closet && am.isType("/obj/structure/closet/crate") ? am : null;
    // only crates, unless someone's been at the load check
    if (!crate && !this.botEmagged) return this.buzz(Buzz.Sigh), false;
    if (crate?.opened) crate.close(null);
    if (!(am instanceof Living) && am.contents.some((c) => c instanceof Living)) return this.buzz(Buzz.Sigh), false;
    if (am instanceof Living) {
      if (am.buckledTo) return false;
      am.forceMove(this.getTurf());
      am.buckledTo = this;
    } else am.forceMove(this);
    this.cargo = am;
    am.pixelY = 9;
    this.muleMode = "Ready";
    updateUIs(this);
    return true;
  }
  unload(dir = 0) {
    const c = this.cargo;
    if (!c) return;
    this.cargo = null;
    this.muleMode = "Ready";
    c.pixelY = 0;
    if (c instanceof Living) c.buckledTo = null;
    const here = this.getTurf();
    if (here) c.forceMove(here);
    if (dir) {
      const t = here?.getStep(dir);
      if (t && !t.density && !t.isBlocked()) c.forceMove(t);
    }
    updateUIs(this);
  }
  // riders come along for the drive
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    const c = this.cargo;
    if (c instanceof Living && c.buckledTo === this) {
      c.forceMove(this.getTurf());
      c.buckledTo = this;
      this.runOverCheck();
    } else this.runOverCheck();
  }
  /** a rider trying to walk just hops off (original relaymove) */
  drive(m: Mob) {
    if (this.cargo === m) this.unload(0);
    return true;
  }
  mouseDrop(from: Atom, user: Mob) {
    if (user.incapacitated() || (user as Living).lying || !(from instanceof Movable) || (from instanceof Living && from.stat === Stat.Dead)) return false;
    if (!user.adjacent(this) || !user.adjacent(from)) return false;
    this.load(from);
    return true;
  }

  // ---- navigation (original get_nav/start/start_home/process_bot/at_target) ----
  setDestination(dest: string) {
    const b = deliveryBeacons().find((x) => x.location === dest);
    if (!b) return false;
    this.destination = dest;
    this.navTarget = b.getTurf();
    this.loaddir = Number(b.codes.dir ?? 0) || 0;
    this.path = [];
    return true;
  }
  start() {
    if (!this.on || !this.destination || !this.setDestination(this.destination)) return;
    this.muleMode = this.destination === this.homeDestination ? "Returning home" : "Delivering";
    this.reachedTarget = false;
    this.updateIcon();
  }
  startHome() {
    if (!this.on || !this.homeDestination) return;
    this.setDestination(this.homeDestination);
    this.muleMode = "Returning home";
    this.reachedTarget = false;
  }
  override callBot(caller: Mob, waypoint: Turf) {
    this.botReset();
    this.navTarget = waypoint;
    this.destination = waypoint.area?.name ?? "waypoint";
    this.loaddir = caller.dir;
    this.muleMode = "Delivering";
    this.reachedTarget = false;
    this.announce("Priority waypoint set by AI. Proceeding.");
  }
  override aiTick(): undefined {
    if (!this.hasPower()) {
      if (this.on) this.turnOff();
      return;
    }
    if (!this.on || this.stat !== Stat.Conscious || this.client) return;
    this.botAction();
  }
  botAction() {
    if (this.muleMode === "Ready" || this.muleMode === "No route" || this.muleMode === "Waiting for nav" || !this.navTarget) return;
    for (let i = 0; i < this.baseSpeed; i++) {
      if (this.getTurf() === this.navTarget) return this.atTarget();
      if (!this.path.length) {
        if (!this.setPath(this.navTarget)) {
          this.buzz(Buzz.Sigh);
          this.muleMode = "No route";
          updateUIs(this);
          return;
        }
        this.buzz(Buzz.Delight);
      }
      const before = this.getTurf();
      this.leaveTracks();
      this.stepPath();
      this.cell?.use(1);
      if (this.getTurf() !== before) {
        this.blockcount = 0;
        this.muleMode = this.destination === this.homeDestination ? "Returning home" : "Delivering";
        continue;
      }
      this.muleMode = "Blocked";
      if (++this.blockcount === 3) this.buzz(Buzz.Annoyed);
      if (this.blockcount > 10) {
        // try again in a bit with a fresh path
        this.buzz(Buzz.Sigh);
        this.blockcount = 0;
        this.path = [];
      }
      return;
    }
  }
  atTarget() {
    if (!this.reachedTarget) {
      this.visibleMessage(`${escapeHtml(this.name)} makes a chiming sound!`);
      this.playSound("sound/machines/chime.ogg", 50, false);
      this.reachedTarget = true;
      if (this.cargo) {
        if (this.reportDelivery) this.announce(`Destination <b>${escapeHtml(this.destination)}</b> reached. Unloading ${escapeHtml(this.cargo.name)}.`, this.radioChannel);
        this.unload(this.loaddir);
      } else if (this.autoPickup) {
        const t = this.loaddir ? this.getTurf()?.getStep(this.loaddir) : this.getTurf();
        const am = t?.contents.find((c): c is Movable => c instanceof Movable && (this.botEmagged ? !c.anchored && c !== this && !(c instanceof Living) : c.isType("/obj/structure/closet/crate")));
        if (am && this.load(am) && this.reportDelivery) this.announce(`Now loading ${escapeHtml(am.name)} at <b>${escapeHtml(this.getTurf()?.area?.name ?? "somewhere")}</b>.`, this.radioChannel);
      }
    }
    if (this.autoReturn && this.homeDestination && this.destination !== this.homeDestination) this.startHome();
    else {
      const dest = this.destination;
      this.botReset();
      this.destination = dest;
    }
    updateUIs(this);
  }
  leaveTracks() {
    if (this.bloodiness <= 0) return;
    const t = this.getTurf();
    const p = typeExists("/obj/effect/decal/cleanable/blood/tracks") ? "/obj/effect/decal/cleanable/blood/tracks" : "/obj/effect/decal/cleanable/blood";
    if (t && typeExists(p)) world.spawn(p, t).dir = this.dir;
    this.bloodiness--;
  }
  /** Original human Crossed -> RunOver: whoever's lying under us has a bad time */
  runOverCheck() {
    if (!this.on || this.muleMode === "Ready") return;
    const t = this.getTurf();
    for (const m of t?.contents ?? []) {
      if (!(m instanceof Human) || !m.lying || m === this.cargo) continue;
      m.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} drives over ${escapeHtml(m.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} drives over you!</span>`, undefined, m);
      this.playSound("sound/effects/splat.ogg", 50, true);
      const dmg = rand(5, 15);
      m.applyDamage(2 * dmg, "brute", "head");
      m.applyDamage(2 * dmg, "brute", "chest");
      for (const z of ["l_leg", "r_leg", "l_arm", "r_arm"]) m.applyDamage(0.5 * dmg, "brute", z);
      if (typeExists("/obj/effect/decal/cleanable/blood")) world.spawn("/obj/effect/decal/cleanable/blood", t!);
      this.bloodiness += 4;
      log(LogCategory.Attack, `${this.name} ran over ${m.ckey ?? m.name}`);
    }
  }
  /** with avoidance cut (emagged) we knock people flat instead of politely waiting */
  override bump(obs: Atom) {
    if (this.botEmagged && obs instanceof Living && !obs.isType("/mob/living/silicon/robot")) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} knocks over ${escapeHtml(obs.name)}!</span>`);
      obs.paralyze(160);
      log(LogCategory.Attack, `${this.name} knocked down ${obs.ckey ?? obs.name}`);
    }
    return super.bump(obs);
  }

  // ---- interaction ----
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      const r = super.attackBy(item, user);
      if (this.open) this.turnOff();
      this.updateIcon();
      return r;
    }
    if (item instanceof Cell && this.open && !this.cell) {
      if (!user.transferItemTo(item, this)) return true;
      this.cell = item;
      user.visibleMessage(`${escapeHtml(user.name)} inserts a cell into ${escapeHtml(this.name)}.`, `<span class='notice'>You insert the new cell into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if (item.isTool("crowbar") && this.open && this.cell) {
      this.cell.forceMove(this.getTurf());
      this.cell = null;
      user.visibleMessage(`${escapeHtml(user.name)} crowbars out the power cell from ${escapeHtml(this.name)}.`, `<span class='notice'>You pry the powercell out of ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if (this.cargo instanceof Living && item.force > 0) {
      // chance to knock off the rider
      if (Math.random() * 100 < 1 + item.force * 2) {
        const r = this.cargo;
        this.unload(0);
        user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} knocks ${escapeHtml(r.name)} off ${escapeHtml(this.name)} with ${escapeHtml(item.name)}!</span>`);
        return true;
      }
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.cargo === user) return this.unload(0), true;
    return super.attackHand(user);
  }
  override emagAct(user: Mob | null) {
    this.botEmagged = true;
    if (!this.open) {
      this.locked = !this.locked;
      user?.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} ${escapeHtml(this.name)}'s controls!</span>`);
    }
    this.playSound("sparks", 100, false);
    this.updateIcon();
    return true;
  }
  override death(gibbed = false) {
    this.unload(0);
    super.death(gibbed);
  }
  override dropParts() {
    const t = this.getTurf();
    if (!t) return;
    for (const p of ["/obj/item/assembly/prox_sensor", "/obj/item/stack/rods", "/obj/item/stack/cable_coil"]) if (typeExists(p)) world.spawn(p, t);
    if (this.cell) this.cell.forceMove(t), (this.cell = null);
  }
  override uiData(user: Mob): any {
    return {
      name: this.name,
      on: this.on,
      locked: this.locked && !this.silicon(user),
      silicon: this.silicon(user),
      mode: this.muleMode,
      load: this.cargo?.name ?? null,
      destination: this.destination || null,
      home: this.homeDestination || null,
      cellPercent: this.cell ? Math.round((this.cell.charge / this.cell.maxcharge) * 100) : null,
      autoReturn: !!this.autoReturn,
      autoPickup: !!this.autoPickup,
      reportDelivery: !!this.reportDelivery,
      id: this.muleId,
    };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.locked && !this.silicon(user)) return false;
    return this.botControl(action, user, params);
  }
  /** shared by the panel and the PDA remote */
  botControl(action: string, user: Mob, params: Record<string, unknown> = {}) {
    switch (action) {
      case "lock":
        if (!this.silicon(user)) return false;
        this.locked = !this.locked;
        return true;
      case "power":
        if (this.on) this.turnOff();
        else if (this.cell && !this.open) {
          this.turnOn();
          if (!this.on) user.toChat(`<span class='warning'>You can't switch on ${escapeHtml(this.name)}!</span>`);
        }
        return true;
      case "stop":
        if (this.muleMode !== "Ready") this.botReset();
        return true;
      case "go":
        if (this.muleMode === "Ready" || this.muleMode === "No route") this.start();
        return true;
      case "home":
        this.startHome();
        return true;
      case "destination":
      case "sethome":
        user.client?.openWindow({ id: `mule${action}${this.id}`, kind: "picker", title: action === "destination" ? "Enter Destination:" : "Enter Home:", width: 260, height: 360, data: { ui: "mulebot", action, arg: "dest", extra: { m: this.id }, options: [...new Set(deliveryBeacons().map((b) => b.location))].sort().map((l) => ({ id: l, name: l })) } });
        return false;
      case "setid":
        user.client?.openWindow({ id: `muleid${this.id}`, kind: "textinput", title: "Enter ID:", width: 280, height: 160, data: { ui: "mulebot", action: "setid", arg: "text", extra: { m: this.id }, prompt: "Enter ID:", maxLength: 42 } });
        return false;
      case "unload":
        if (this.cargo) this.unload(this.getTurf() === this.navTarget ? this.loaddir : 0);
        return true;
      case "autoret":
        this.autoReturn = !this.autoReturn;
        return true;
      case "autopick":
        this.autoPickup = !this.autoPickup;
        return true;
      case "report":
        this.reportDelivery = !this.reportDelivery;
        return true;
    }
    void params;
    return false;
  }
}
registerUI("mulebot", (p, action, params) => {
  const m = world.get(Number(params.m));
  const user = p.mob;
  if (!(m instanceof Mulebot) || !user || !m.uiCanUse(user) || (m.locked && !m.silicon(user))) return;
  if (action === "setid") {
    const id = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
    if (id) m.setId(id);
  } else if (action === "destination" && params.dest) m.setDestination(String(params.dest));
  else if (action === "sethome" && params.dest) m.homeDestination = String(params.dest);
  updateUIs(m);
});

registerType("/mob/living/simple_animal/bot/mulebot", Mulebot);
