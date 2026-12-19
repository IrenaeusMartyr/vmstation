// The gravity generator. Ported from modules/power/gravitygenerator.dm. Station areas don't have gravity of
// their own: it comes from an active generator on the z-level. Flip the breaker and everyone starts floating
import { world } from "../../engine/world";
import { Atom, escapeHtml } from "../../engine/atom";
import { TESLA_MACHINE_EXPLOSIVE } from "../../engine/obj";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Movable } from "../../engine/movable";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { messageAdmins } from "../announce";
import { prob } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { playSoundLocal } from "../../engine/sound";

enum Charging { Idle, Up, Down }
/** z -> active generators. A z-level nobody ever put a generator on just has gravity (lavaland, centcom...) */
const generators = new Map<number, Set<GravityGenerator>>();

/** /datum/component/forced_gravity: atoms (usually turfs) whose gravity is forced to a value */
const forcedGravity = new Map<Atom, { gravity: number; ignoreSpace: boolean }[]>();
/** AddComponent(/datum/component/forced_gravity, value); returns a function that removes it again */
export function addForcedGravity(a: Atom, forcedValue = 1, ignoreSpace = false): () => void {
  const entry = { gravity: forcedValue, ignoreSpace };
  const list = forcedGravity.get(a) ?? [];
  list.push(entry);
  forcedGravity.set(a, list);
  return () => {
    const l = forcedGravity.get(a);
    if (!l) return;
    const i = l.indexOf(entry);
    if (i >= 0) l.splice(i, 1);
    if (!l.length) forcedGravity.delete(a);
  };
}
/** COMSIG_ATOM_HAS_GRAVITY and COMSIG_TURF_HAS_GRAVITY: the values forced on an atom, checked at a location */
function forcedValues(a: Atom, location: Turf): number[] {
  const out: number[] = [];
  for (const f of forcedGravity.get(a) ?? []) if (f.ignoreSpace || !location.isType("/turf/open/space")) out.push(f.gravity);
  return out;
}

/**
 * has_gravity(): forced gravity on the checking atom, then on the turf, wins outright. Otherwise space has none, an area
 * with its own gravity has it, and anywhere else needs an active gravity generator on the z-level. A z-level nobody ever
 * put a generator on just has gravity (lavaland, centcom...).
 */
export function gravityLevel(t: Turf | null, checker: Atom | null = null): number {
  if (!t) return 0;
  let forced = checker && checker !== t ? forcedValues(checker, t) : [];
  if (!forced.length) forced = forcedValues(t, t);
  if (forced.length) return Math.max(...forced);
  if (t.isType("/turf/open/space")) return 0;
  const areaGravity = Number(initial(t.area.type, "hasGravity") ?? 0);
  if (areaGravity) return areaGravity;
  const g = generators.get(t.z);
  if (!g) return 1;
  let maxGrav = 0;
  for (const G of g) maxGrav = Math.max(G.setting, maxGrav);
  return maxGrav;
}
export function hasGravity(t: Turf | null, checker: Atom | null = null): boolean {
  return gravityLevel(t, checker) > 0;
}
Movable.gravityCheck = (AM) => hasGravity(AM.getTurf(), AM);
Atom.gravityLevelOf = (A) => gravityLevel(A.getTurf(), A);

export class GravityPart extends Machinery {
  override type = "/obj/machinery/gravity_generator/part";
  override shuttleRotate() {}
  /** tesla_act(): like the singulo, tesla deletes it. stops it from exploding over and over */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (teslaFlags & TESLA_MACHINE_EXPLOSIVE) this.qdel();
  }
  main: GravityGenerator | null = null;
  spriteNumber = 0;
  override updateIconState() {
    this.iconState = `${this.main?.status() ?? "on"}_${this.spriteNumber}`;
  }
  override attackBy(item: Item, user: Mob) {
    return this.main ? this.main.attackBy(item, user) : super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    return this.main ? this.main.attackHand(user) : false;
  }
  override exAct(severity: number) {
    if (severity === 1) this.main?.setBroken();
  }
}

export class GravityGenerator extends Machinery implements UIHost {
  override type = "/obj/machinery/gravity_generator/main";
  /** tesla_act(): like the singulo, tesla deletes it. stops it from exploding over and over */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (teslaFlags & TESLA_MACHINE_EXPLOSIVE) this.qdel();
  }
  /** blob_act() */
  override blobAct() {
    if (prob(20)) this.setBroken();
    return undefined;
  }
  on = true;
  breaker = true;
  charging = Charging.Idle;
  chargeCount = 100;
  brokenState = 0;
  setting = 1;
  parts: GravityPart[] = [];
  middle: GravityPart | null = null;
  spriteNumber = 8;
  uiKind = "gravgen";
  uiSize: [number, number] = [340, 220];
  override initialize() {
    super.initialize();
    this.usePower = IDLE_POWER_USE;
    if (this.isType("/obj/machinery/gravity_generator/main/station")) this.setupParts();
    this.updateList();
    this.updateIcon();
  }
  /** The 3x3 block above and beside us */
  setupParts() {
    const t = this.getTurf();
    if (!t) return;
    let count = 10;
    for (let y = t.y + 2; y >= t.y; y--) for (let x = t.x - 1; x <= t.x + 1; x++) {
      count--;
      const at = world.turfAt(x, y, t.z);
      if (!at || at === t) continue;
      const p = world.spawn<GravityPart>("/obj/machinery/gravity_generator/part", at);
      p.main = this;
      p.spriteNumber = count;
      if (count === 5) this.middle = p;
      if (count <= 3) p.density = false;
      this.parts.push(p);
      p.updateIcon();
    }
    this.updateOverlay();
  }
  status() {
    if (this.stat & BROKEN) return `fix[Math.min(this.brokenState, 3)]`;
    return this.on || this.charging !== Charging.Idle ? "on" : "off";
  }
  override updateIconState() {
    this.iconState = `${this.status()}_${this.spriteNumber}`;
    for (const p of this.parts) p.updateIcon();
  }
  updateOverlay() {
    const m = this.middle;
    if (!m) return;
    const c = this.chargeCount;
    const state = this.stat & BROKEN ? null : c <= 20 ? null : c <= 40 ? "startup" : c <= 60 ? "idle" : c <= 80 ? "activating" : "activated";
    m.buildOverlays = () => (state ? [{ icon: m.icon, state }] : []);
    m.updateIcon();
  }
  /** The gravity goes with it */
  override beforeShuttleMove() {
    super.beforeShuttleMove();
    this.on = false;
    this.updateList();
  }
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    if (this.chargeCount !== 0 && this.charging !== Charging.Up) this.on = true;
    this.updateList();
  }
  /** Turning it would mix up the sprites of its parts */
  override shuttleRotate() {}
  updateList() {
    const z = this.getTurf()?.z;
    if (z === undefined) return;
    if (!generators.has(z)) generators.set(z, new Set());
    if (this.on && !(this.stat & BROKEN)) generators.get(z)!.add(this);
    else generators.get(z)!.delete(this);
  }
  override powerChange() {
    super.powerChange();
    investigateLog(this, `has ${this.stat & NOPOWER ? "lost" : "regained"} power.`, InvestigateSubject.Gravity);
    this.setPower();
  }
  setPower() {
    this.charging = this.stat & (NOPOWER | BROKEN) || !this.breaker ? Charging.Down : Charging.Up;
    investigateLog(this, `is now ${this.charging === Charging.Up ? "charging" : "discharging"}.`, InvestigateSubject.Gravity);
    this.updateIcon();
  }
  setState(on: boolean) {
    this.charging = Charging.Idle;
    const z = this.getTurf()?.z;
    const before = z !== undefined ? (generators.get(z)?.size ?? 0) : 0;
    this.on = on;
    this.usePower = on ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.updateIcon();
    this.updateList();
    updateUIs(this);
    const after = z !== undefined ? (generators.get(z)?.size ?? 0) : 0;
    if ((before === 0) !== (after === 0)) {
      messageAdmins(`The gravity generator was brought ${on ? "online" : "offline"}${on ? "" : " with no backup generator"} at ${this.x},${this.y},${this.z}.`);
      investigateLog(this, on ? "was brought online and is now producing gravity for this level." : "was brought offline and there is now no gravity for this level.", InvestigateSubject.Gravity);
      this.shakeEveryone();
    }
  }
  /** Everyone on the z-level feels it */
  shakeEveryone() {
    const T = this.getTurf();
    for (const p of world.players) {
      const m = p.mob;
      if (!m || m.z !== this.z) continue;
      p.sendFx({ kind: "shake", duration: 1500, strength: 1 });
      playSoundLocal(m, T, "sound/effects/alert.ogg", 100, true, { frequency: 0.5 });
    }
  }
  setBroken() {
    if (this.stat & BROKEN) return;
    this.stat |= BROKEN;
    this.brokenState = 0;
    this.chargeCount = 0;
    this.breaker = false;
    this.setPower();
    this.setState(false);
    this.updateOverlay();
    investigateLog(this, "has broken down.", InvestigateSubject.Gravity);
  }
  setFix() {
    this.stat &= ~BROKEN;
    this.brokenState = 0;
    this.updateIcon();
    this.setPower();
  }
  override process(seconds: number) {
    super.process(seconds);
    if (this.stat & BROKEN || this.charging === Charging.Idle) return undefined;
    if (this.charging === Charging.Up && this.chargeCount >= 100) this.setState(true);
    else if (this.charging === Charging.Down && this.chargeCount <= 0) this.setState(false);
    else {
      this.chargeCount += this.charging === Charging.Up ? 2 : -2;
      if (this.chargeCount % 4 === 0 && prob(75)) this.playSound("sound/effects/empulse.ogg", 100, true);
      // charging makes the room glow a little. Original radiation_pulse(200)
      if (prob(25)) for (const m of world.mobsInView(this, 5)) if (m instanceof Living) m.radiation += 10;
      this.updateOverlay();
      updateUIs(this);
    }
    return undefined;
  }
  override attackBy(item: Item, user: Mob) {
    const step = () => {
      this.brokenState++;
      this.updateIcon();
    };
    if (this.stat & BROKEN) {
      switch (this.brokenState) {
        case 0:
          if (!item.isTool("screwdriver")) break;
          user.toChat("<span class='notice'>You secure the screws of the framework.</span>");
          item.playSound("sound/items/screwdriver.ogg", 50, true);
          return step(), true;
        case 1:
          if (!item.isTool("welder")) break;
          return item.useTool(this, user, 0, 50, 1).then((ok) => {
            if (!ok) return true;
            user.toChat("<span class='notice'>You mend the damaged framework.</span>");
            step();
            return true;
          });
        case 2: {
          if (!item.isType("/obj/item/stack/sheet/plasteel")) break;
          const s = item as Item & { amount: number; use(n: number): boolean };
          if (s.amount < 10 || !s.use(10)) return user.toChat("<span class='warning'>You need 10 sheets of plasteel!</span>"), true;
          user.toChat("<span class='notice'>You add the plating to the framework.</span>");
          this.playSound("sound/machines/click.ogg", 75, true);
          return step(), true;
        }
        case 3:
          if (!item.isTool("wrench")) break;
          user.toChat("<span class='notice'>You secure the plating to the framework.</span>");
          item.playSound("sound/items/ratchet.ogg", 50, true);
          this.setFix();
          return true;
      }
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is broken. It needs repairs.</span>`), true;
    openUI(user, this);
    return true;
  }
  override exAct(severity: number) {
    if (severity === 1) this.setBroken(); // Very sturdy
  }
  uiData() {
    return { breaker: this.breaker, charging: this.charging === Charging.Up ? "Charging..." : this.charging === Charging.Down ? "Discharging..." : null, on: this.on, charge: this.chargeCount };
  }
  uiAct(user: Mob, action: string) {
    if (action !== "toggle" || this.stat & BROKEN) return false;
    this.breaker = !this.breaker;
    investigateLog(this, `was toggled ${this.breaker ? "<font color='green'>ON</font>" : "<font color='red'>OFF</font>"} by ${keyName(user)}.`, InvestigateSubject.Gravity);
    this.setPower();
    return true;
  }
  override qdel() {
    investigateLog(this, "was destroyed!", InvestigateSubject.Gravity);
    this.on = false;
    this.updateList();
    for (const p of this.parts) if (!p.destroyed) p.qdel();
    super.qdel();
  }
}

registerType("/obj/machinery/gravity_generator/main", GravityGenerator);
registerType("/obj/machinery/gravity_generator/part", GravityPart);
