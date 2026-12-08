// The singularity and tesla engines: field generators + containment fields, the particle accelerator,
// the singularity generator, the singularity itself, the energy ball, tesla coils and grounding rods.
// Ported from modules/power/singularity/*.dm and modules/power/tesla/*.dm. "the singulo is contained", said
// the engineer, moments before the singulo was not contained
import { beam } from "../effects/beam";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { SSmachines } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE, NO_POWER_USE } from "../machinery/machinery";
import { PowerMachine, updateCableIconsOnTurf, getCableNode } from "./power";
import { Supermatter } from "./engine";
import { radiationPulse, RAD_DISTANCE_COEFFICIENT } from "../radiation";
import { Structure, Grille } from "../objects/structures";
import { Effect, doSparks } from "../effects/effects";
import { Projectile } from "../combat/weapons";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { explosion } from "../explosion";
import { messageAdmins } from "../announce";
import { openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Trait } from "../../engine/traits";
import { Stat } from "../../engine/mob";
import { Area } from "../../engine/area";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";

const CARDINALS = [1, 2, 4, 8];
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const stepOf = (t: Turf | null, dir: number) => t?.getStep(dir) ?? null;
const turnCW = (d: number) => ({ 1: 4, 4: 2, 2: 8, 8: 1 } as Record<number, number>)[d] ?? d;
const turnCCW = (d: number) => ({ 1: 8, 8: 2, 2: 4, 4: 1 } as Record<number, number>)[d] ?? d;
const reverse = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[d] ?? d;

export const singularities = new Set<Singularity>();

// ======================= containment =======================
const FG_MAX_POWER = 250;
const FG_POWER_LEVELS = 6;
enum FG { Offline, Charging, Online }
enum FGState { Unsecured, Secured, Welded }

/** The shared field shock: zap, sparks, and yeet them away from the field */
function fieldShock(field: Machinery & { hasShocked: boolean }, user: Living) {
  const dmg = Math.min(rand(30, 40), rand(30, 40));
  if (user instanceof Carbon) {
    user.paralyze(300);
    user.adjustFireLoss(dmg);
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} was shocked by ${escapeHtml(field.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>", undefined, user);
  } else if (user.isType("/mob/living/silicon")) {
    if (prob(20)) user.stun(40);
    user.adjustFireLoss(dmg);
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} was shocked by the ${escapeHtml(field.name)}!</span>`, "<span class='userdanger'>Energy pulse detected, system damaged!</span>", undefined, user);
  }
  bumpField(field, user);
}
function bumpField(field: Machinery & { hasShocked: boolean }, am: Movable) {
  if (field.hasShocked) return;
  field.hasShocked = true;
  const t = am.getTurf();
  if (t) doSparks(5, t);
  // Throw them straight away from the field, all the way to the edge of the map (well, 200 tiles)
  const dx = Math.sign(am.x - field.x), dy = Math.sign(am.y - field.y);
  const target = t ? world.turfAt(t.x + dx * 20, t.y + dy * 20, t.z) ?? t : null;
  if (target && (dx || dy)) am.throwAt(target, 200, 4, field);
  field.addTimer(() => void (field.hasShocked = false), 5);
}
const fieldBlocks = (m: Movable) => m instanceof Living || m instanceof Machinery || m instanceof Structure || m.isType("/obj/mecha");

export class ContainmentField extends Machinery {
  override type = "/obj/machinery/field/containment";
  /** blob_act(): the field can't be eaten */
  override blobAct() {
    return false;
  }
  override anchored = true;
  override density = false;
  fg1: FieldGenerator | null = null;
  fg2: FieldGenerator | null = null;
  hasShocked = false;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.lightRange = 4;
    SSmachines.processing.delete(this);
  }
  override qdel() {
    this.fg1 && (this.fg1.fields = this.fg1.fields.filter((f) => f !== this));
    this.fg2 && (this.fg2.fields = this.fg2.fields.filter((f) => f !== this));
    super.qdel();
  }
  orphaned() {
    if (this.fg1 && this.fg2 && !this.fg1.destroyed && !this.fg2.destroyed) return false;
    this.qdel();
    return true;
  }
  override canPass(mover: Atom, _target: Atom, _from: Atom | null) {
    if (this.hasShocked || (mover instanceof Movable && fieldBlocks(mover))) return false;
    return true;
  }
  override bumpedBy(thing: Atom) {
    if (this.hasShocked || this.orphaned()) return;
    if (thing instanceof Living) fieldShock(this, thing);
    else if (thing instanceof Movable && fieldBlocks(thing)) bumpField(this, thing);
  }
  override crossed(thing: Movable) {
    if (this.orphaned()) return;
    if (thing instanceof Living) fieldShock(this, thing);
    else if (fieldBlocks(thing)) bumpField(this, thing);
  }
  override attackHand(user: Mob) {
    if (dist(this, user) > 1 || !(user instanceof Living)) return false;
    if (!this.orphaned()) fieldShock(this, user);
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    if (user instanceof Living && !this.orphaned()) fieldShock(this, user);
    return true;
  }
  override exAct() {}
  override empAct() {}
}

export class FieldGenerator extends Machinery {
  override type = "/obj/machinery/field/generator";
  /** blob_act(): an active generator holds */
  override blobAct(B: import("../../engine/atom").Atom | null): unknown {
    if (this.active !== FG.Offline) return 0;
    return super.blobAct(B);
  }
  powerLevel = 0;
  active = FG.Offline;
  power = 20;
  fgState = FGState.Unsecured;
  warmingUp = 0;
  fields: ContainmentField[] = [];
  connectedGens: FieldGenerator[] = [];
  cleaningUp = false;
  hasShocked = false;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    if (this.anchored) this.fgState = FGState.Secured;
  }
  override updateIconState() {
    this.iconState = "Field_Gen";
  }
  override buildOverlays() {
    const o = [];
    if (this.warmingUp) o.push({ icon: this.icon, state: `+a${this.warmingUp}` });
    if (this.fields.length) o.push({ icon: this.icon, state: "+on" });
    if (this.powerLevel) o.push({ icon: this.icon, state: `+p${this.powerLevel}` });
    return o;
  }
  override process() {
    if (this.active === FG.Online) this.calcPower();
    return undefined;
  }
  override attackHand(user: Mob) {
    if (this.fgState !== FGState.Welded) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be firmly secured to the floor first!</span>`), true;
    if (dist(this, user) > 1) return false;
    if (this.active >= FG.Charging) return user.toChat(`<span class='warning'>You are unable to turn off ${escapeHtml(this.name)} once it is online!</span>`), true;
    user.visibleMessage(`${escapeHtml(user.name)} turns on ${escapeHtml(this.name)}.`, `<span class='notice'>You turn on ${escapeHtml(this.name)}.</span>`);
    this.turnOn();
    investigateLog(this, `<font color='green'>activated</font> by ${keyName(user)}.`, InvestigateSubject.Singulo);
    return true;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (this.active) return user.toChat("<span class='warning'>Turn the field generator off first!</span>"), true;
    if (this.fgState === FGState.Welded) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is welded to the floor!</span>`), true;
    if (!(await user.doAfter(20, this))) return true;
    this.anchored = !this.anchored;
    this.fgState = this.anchored ? FGState.Secured : FGState.Unsecured;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override async welderAct(user: Mob, tool: Item) {
    if (this.active) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be off!</span>`), true;
    if (this.fgState === FGState.Unsecured) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be wrenched to the floor!</span>`), true;
    if (!(tool as Item & { welding?: boolean }).welding) return true;
    const welding = this.fgState === FGState.Secured;
    user.visibleMessage(`${escapeHtml(user.name)} starts to ${welding ? "weld" : "cut"} ${escapeHtml(this.name)} ${welding ? "to" : "free from"} the floor.`, `<span class='notice'>You start to ${welding ? "weld" : "cut"} ${escapeHtml(this.name)} ${welding ? "to" : "free from"} the floor...</span>`);
    tool.playSound("sound/items/welder.ogg", 50, true);
    if (!(await user.doAfter(20, this)) || this.fgState !== (welding ? FGState.Secured : FGState.Welded)) return true;
    this.fgState = welding ? FGState.Welded : FGState.Secured;
    user.toChat(`<span class='notice'>You ${welding ? "weld the field generator to" : "cut the field generator free from"} the floor.</span>`);
    return true;
  }
  /** Emitter beams (anything but bullets) charge it up */
  override bulletAct(p: Atom) {
    if (p instanceof Projectile && p.flag !== "bullet") {
      this.power = Math.min(this.power + p.damage, FG_MAX_POWER);
      this.checkPowerLevel();
    }
    return true;
  }
  checkPowerLevel() {
    const lvl = Math.round((FG_POWER_LEVELS * this.power) / FG_MAX_POWER);
    if (lvl !== this.powerLevel) {
      this.powerLevel = lvl;
      this.updateIcon();
    }
  }
  turnOn() {
    this.active = FG.Charging;
    const warm = () => {
      if (!this.active || this.destroyed) return;
      this.warmingUp++;
      this.updateIcon();
      if (this.warmingUp >= 3) this.startFields();
      else this.addTimer(warm, 50);
    };
    this.addTimer(warm, 50);
  }
  turnOff() {
    this.active = FG.Offline;
    this.cleanup();
    const cool = () => {
      if (this.active || this.destroyed || this.warmingUp <= 0) return;
      this.warmingUp--;
      this.updateIcon();
      this.addTimer(cool, 50);
    };
    this.addTimer(cool, 50);
  }
  calcPower(setDraw = 0) {
    const draw = setDraw || 2 + this.fields.length;
    if (this.drawPower(Math.round(draw / 2))) {
      this.checkPowerLevel();
      return true;
    }
    this.visibleMessage(`<span class='danger'>The ${escapeHtml(this.name)} shuts down!</span>`);
    this.turnOff();
    investigateLog(this, "ran out of power and <font color='red'>deactivated</font>", InvestigateSubject.Singulo);
    this.power = 0;
    this.checkPowerLevel();
    return false;
  }
  /** Original draw_power: if we're short, ask the generators we're linked to */
  drawPower(draw: number, failsafe = 0, asker: FieldGenerator | null = null, last: FieldGenerator | null = null): boolean {
    if (asker === this || failsafe >= 8) return false;
    failsafe++;
    if (this.power >= draw) {
      this.power -= draw;
      return true;
    }
    draw -= this.power;
    this.power = 0;
    for (const g of this.connectedGens) {
      if (g === last) continue;
      return g.drawPower(draw, failsafe, asker ?? this, this);
    }
    return false;
  }
  startFields() {
    if (this.fgState !== FGState.Welded || !this.anchored) return this.turnOff();
    CARDINALS.forEach((d, i) => this.addTimer(() => this.setupField(d), i + 1));
    this.addTimer(() => {
      if (this.active) this.active = FG.Online;
    }, 5);
  }
  setupField(dir: number) {
    const start = this.loc?.isTurf() ? (this.loc as Turf) : null;
    if (!start || !this.active) return false;
    let t: Turf | null = start;
    let other: FieldGenerator | null = null;
    let steps = 0;
    for (let i = 0; i <= 7; i++) {
      t = stepOf(t, dir);
      if (!t || t.density) return false;
      other = t.contents.find((c): c is FieldGenerator => c instanceof FieldGenerator) ?? null;
      if (other) {
        steps--;
        if (!other.active) return false;
        break;
      }
      if (t.contents.some((c) => !(c instanceof Living) && c.density)) return false;
      steps++;
    }
    if (!other) return false;
    t = start;
    for (let i = 0; i <= steps; i++) {
      t = stepOf(t, dir);
      if (!t) break;
      if (t.contents.some((c) => c instanceof ContainmentField)) continue;
      const f = world.spawn<ContainmentField>("/obj/machinery/field/containment", t);
      f.fg1 = this;
      f.fg2 = other;
      f.dir = dir === 1 || dir === 2 ? 1 : 4;
      this.fields.push(f);
      other.fields.push(f);
      for (const l of [...t.contents]) if (l instanceof Living) f.crossed(l);
    }
    if (!this.connectedGens.includes(other)) this.connectedGens.push(other);
    if (!other.connectedGens.includes(this)) other.connectedGens.push(this);
    this.updateIcon();
    other.updateIcon();
    return true;
  }
  cleanup() {
    this.cleaningUp = true;
    for (const f of [...this.fields]) f.qdel();
    this.fields = [];
    for (const g of [...this.connectedGens]) {
      g.connectedGens = g.connectedGens.filter((x) => x !== this);
      if (!g.cleaningUp) g.cleanup();
    }
    this.connectedGens = [];
    this.cleaningUp = false;
    this.updateIcon();
    // Only nag the admins if there's actually something to contain
    for (const s of singularities) {
      if (s.lastWarning && world.time - s.lastWarning > 50) {
        const t = this.getTurf();
        messageAdmins(`A singulo exists and a containment field has failed at ${areaCoord(t)}.`);
        investigateLog(this, `has <font color='red'>failed</font> whilst a singulo exists at ${areaCoord(t)}.`, InvestigateSubject.Singulo);
      }
      s.lastWarning = world.time;
      break;
    }
  }
  override bumpedBy(thing: Atom) {
    if (!this.fields.length || this.hasShocked) return;
    if (thing instanceof Living) fieldShock(this, thing);
  }
  override qdel() {
    this.cleanup();
    super.qdel();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(["It is not secured to the floor.", "It is bolted to the floor.", "It is welded to the floor."][this.fgState]);
    return l;
  }
}

// ======================= the singularity =======================
export const STAGE = { ONE: 1, TWO: 3, THREE: 5, FOUR: 7, FIVE: 9, SIX: 11 };
const STAGE_LOOK: Record<number, [string, string, number, number, number, number, number, number]> = {
  // size: icon, state, pixel offset, grav_pull, consume_range, dissipate delay, dissipate strength
  [STAGE.ONE]: ["icons/obj/singularity", "singularity_s1", 0, 4, 0, 10, 1, 1],
  [STAGE.TWO]: ["icons/effects/96x96", "singularity_s3", -32, 6, 1, 5, 5, 1],
  [STAGE.THREE]: ["icons/effects/160x160", "singularity_s5", -64, 8, 2, 4, 20, 1],
  [STAGE.FOUR]: ["icons/effects/224x224", "singularity_s7", -96, 10, 3, 10, 10, 1],
  [STAGE.FIVE]: ["icons/effects/288x288", "singularity_s9", -128, 10, 4, 10, 10, 0],
  [STAGE.SIX]: ["icons/effects/352x352", "singularity_s11", -160, 15, 5, 10, 10, 0],
};
/** Things the singularity politely ignores */
const UNEATABLE = ["/mob/dead", "/obj/effect/nettingportal", "/obj/effect/landmark", "/obj/effect/mapping_helpers", "/obj/effect/accelerated_particle", "/obj/effect/overlay", "/mob/camera"];

export class Singularity extends Obj {
  override type = "/obj/singularity";
  /** blob_act(): the singularity is not food */
  override blobAct() {
    return undefined;
  }
  override anchored = true;
  override density = true;
  currentSize = STAGE.ONE;
  allowedSize = STAGE.ONE;
  energy = 100;
  dissipate = 1;
  dissipateDelay = 10;
  dissipateTrack = 0;
  dissipateStrength = 1;
  moveSelf = 1;
  gravPull = 4;
  consumeRange = 0;
  eventChance = 10;
  lastFailedMovement = 0;
  lastWarning = 0;
  consumedSupermatter = false;
  target: Atom | null = null;
  /** 50 for anything a generator makes; mapped/admin-spawned ones keep their var */
  startingEnergy: number | null = null;

  override initialize() {
    super.initialize();
    if (this.startingEnergy !== null) this.energy = this.startingEnergy;
    singularities.add(this);
    SSmachines.processing.add(this);
    this.lightRange = 6;
    this.adminSetup();
    const beacon = [...world.atoms.values()].find((a) => a.isType("/obj/machinery/power/singularity_beacon") && (a as Atom & { active?: boolean }).active);
    if (beacon) this.target = beacon;
  }
  adminSetup() {
    this.lastWarning = world.time;
    const t = this.getTurf();
    const contained = t ? [...world.turfsInRange(t, 30)].some((x) => x.contents.some((c) => c instanceof ContainmentField)) : false;
    if (!contained) messageAdmins(`A singulo has been created without containment fields active at ${areaCoord(t)}.`);
    investigateLog(this, `was created at ${areaCoord(t)}. ${contained ? "" : "<font color='red'>No containment fields were active</font>"}`, InvestigateSubject.Singulo);
  }
  override qdel() {
    singularities.delete(this);
    SSmachines.processing.delete(this);
    super.qdel();
  }
  process(): unknown {
    if (this.destroyed) return PROCESS_KILL;
    if (this.currentSize >= STAGE.TWO) {
      this.move();
      this.radiationPulse(Math.min(5000, this.energy * 4.5 + 1000));
      if (prob(this.eventChance)) this.event();
    }
    this.eat();
    this.doDissipate();
    this.checkEnergy();
    return undefined;
  }
  /** radiation_pulse(src, intensity, RAD_DISTANCE_COEFFICIENT*0.5): feeds the collectors, cooks the unsuited */
  radiationPulse(intensity: number) {
    radiationPulse(this, intensity, RAD_DISTANCE_COEFFICIENT * 0.5);
  }
  doDissipate() {
    if (!this.dissipate) return;
    if (this.dissipateTrack >= this.dissipateDelay) {
      this.energy -= this.dissipateStrength;
      this.dissipateTrack = 0;
    } else this.dissipateTrack++;
  }
  applyLook(size: number) {
    const [icon, state, px, grav, range, delay, strength, diss] = STAGE_LOOK[size];
    this.currentSize = size;
    this.icon = icon;
    this.iconState = state;
    this.pixelX = this.pixelY = px;
    this.gravPull = grav;
    this.consumeRange = range;
    this.dissipateDelay = delay;
    this.dissipateTrack = 0;
    this.dissipateStrength = strength;
    this.dissipate = diss;
  }
  expand(forceSize = 0): boolean {
    let size = forceSize || this.allowedSize;
    if (size >= STAGE.SIX && !this.consumedSupermatter) size = STAGE.FIVE;
    // Stages 2-4 only grow if there's room. 5 and 6 don't care, they eat whatever's in the way
    const room: Record<number, number> = { [STAGE.TWO]: 1, [STAGE.THREE]: 2, [STAGE.FOUR]: 3 };
    if (size === STAGE.ONE || size >= STAGE.FIVE || this.checkCardinalsRange(room[size], true)) this.applyLook(size);
    if (this.currentSize === this.allowedSize) {
      investigateLog(this, `<font color='red'>grew to size ${this.currentSize}</font>`, InvestigateSubject.Singulo);
      return true;
    }
    size -= 2;
    if (this.currentSize < size) return this.expand(size);
    return false;
  }
  checkEnergy() {
    if (this.energy <= 0) {
      investigateLog(this, "collapsed.", InvestigateSubject.Singulo);
      this.qdel();
      return false;
    }
    const e = this.energy;
    this.allowedSize = e < 200 ? STAGE.ONE : e < 500 ? STAGE.TWO : e < 1000 ? STAGE.THREE : e < 2000 ? STAGE.FOUR : e >= 3000 && this.consumedSupermatter ? STAGE.SIX : STAGE.FIVE;
    if (this.currentSize !== this.allowedSize) this.expand();
    return true;
  }
  eat() {
    const here = this.loc?.isTurf() ? (this.loc as Turf) : null;
    if (!here) return;
    for (const t of world.turfsInRange(here, this.gravPull)) {
      if (this.destroyed) return;
      const d = dist(t, here);
      if (d <= this.consumeRange) this.consume(t);
      else this.pullTurf(t);
      for (const thing of [...t.contents]) {
        if (thing === this || this.destroyed) continue;
        if (dist(thing, this) > this.consumeRange) this.pull(thing);
        else this.consume(thing);
      }
    }
  }
  /** Original singularity_pull: loose stuff slides toward the hole */
  pull(a: Atom) {
    if (!(a instanceof Movable) || a.anchored || UNEATABLE.some((p) => a.isType(p))) return;
    if (a instanceof Living && (a.hasTrait(Trait.NegatesGravity) || (a as Human).slots?.shoes?.isType("/obj/item/clothing/shoes/magboots"))) return;
    if (a instanceof Human && this.currentSize >= STAGE.THREE) for (const i of [...a.held]) if (i && prob(30)) a.dropItem(i);
    const dx = Math.sign(this.x - a.x), dy = Math.sign(this.y - a.y);
    const dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (dir) a.step(dir);
  }
  pullTurf(t: Turf) {
    // The big ones goodbye up the floor on the way in
    if (this.currentSize >= STAGE.FIVE && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") && prob(25)) t.changeTurf("/turf/open/floor/plating");
  }
  consume(a: Atom) {
    this.energy += this.singularityAct(a);
  }
  /** What each kind of thing is worth to a hungry hole (original singularity_act) */
  singularityAct(a: Atom): number {
    if (a === this || a.destroyed || UNEATABLE.some((p) => a.isType(p))) return 0;
    if (a.isTurf()) {
      if (a.isType("/turf/open/space") || a.isType("/turf/open/indestructible") || a.isType("/turf/closed/indestructible")) return 0;
      (a as Turf).scrapeAway();
      return 2;
    }
    if (a instanceof Singularity) {
      const gain = a.energy / 2;
      const d = Math.max(a.currentSize - 2, 1);
      const t = a.getTurf();
      a.qdel();
      if (t) explosion(t, d, d * 2, d * 4);
      return gain;
    }
    if (a instanceof Supermatter && !this.consumedSupermatter) {
      this.desc = `${this.desc} It glows fiercely with inner fire.`;
      this.name = `supermatter-charged ${this.name}`;
      this.consumedSupermatter = true;
      this.lightRange = 10;
    }
    if (a instanceof Living) {
      // true_devil/singularity_act(): an arch devil is beyond it
      if (a.isType("/mob/living/carbon/true_devil") && (a as Living & { ascended?: boolean }).ascended) return 0;
      // Engineers taste better. The clown is a gamble
      const job = (a as Living & { mind?: { assignedRole?: string } }).mind?.assignedRole;
      const gain = job === "Station Engineer" ? 100 : job === "Clown" ? rand(-300, 300) : 20;
      investigateLog(a, `(${keyName(a)}) has been consumed by the singularity.`, InvestigateSubject.Singulo);
      a.gib();
      return gain;
    }
    if (a instanceof Obj) {
      a.qdel();
      return 2;
    }
    return 0;
  }
  move(force = 0) {
    if (!this.moveSelf) return false;
    let dir = force || pick(ALLDIRS.filter((d) => d !== this.lastFailedMovement));
    if (this.target && prob(60)) {
      const dx = Math.sign(this.target.x - this.x), dy = Math.sign(this.target.y - this.y);
      dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || dir;
    }
    const next = stepOf(this.getTurf(), dir);
    if (!next) return false;
    if (this.currentSize < STAGE.FIVE && !this.checkTurfsIn(dir)) {
      this.lastFailedMovement = dir;
      return false;
    }
    this.lastFailedMovement = 0;
    // Whatever's in the way gets eaten on the way in
    if (next.density) this.consume(next);
    for (const c of [...next.contents]) if (c.density && c !== this) this.consume(c);
    this.forceMove(next);
    return true;
  }
  checkCardinalsRange(steps: number, retryWithMove: boolean): boolean {
    const ok = CARDINALS.every((d) => this.checkTurfsIn(d, steps));
    if (ok || !retryWithMove) return ok;
    for (const d of CARDINALS) if (this.move(d) && this.checkCardinalsRange(steps, false)) return true;
    return false;
  }
  /** is the strip `steps` tiles out in `dir` free of containment? */
  checkTurfsIn(dir: number, step = 0): boolean {
    if (!dir) return false;
    const steps = step || ({ [STAGE.ONE]: 1, [STAGE.TWO]: 3, [STAGE.THREE]: 3, [STAGE.FOUR]: 4, [STAGE.FIVE]: 5 } as Record<number, number>)[this.currentSize] || 5;
    let t: Turf | null = this.getTurf();
    for (let i = 0; i < steps; i++) t = stepOf(t, dir);
    if (!t) return false;
    const turfs: Turf[] = [t];
    const [d2, d3] = dir === 1 || dir === 2 ? [4, 8] : [1, 2];
    let a: Turf | null = t, b: Turf | null = t;
    for (let j = 1; j < steps; j++) {
      a = stepOf(a, d2);
      b = stepOf(b, d3);
      if (!a || !b) return false;
      turfs.push(a, b);
    }
    return turfs.every((x) => this.canMoveTo(x));
  }
  canMoveTo(t: Turf | null) {
    if (!t) return false;
    for (const c of t.contents) {
      if (c instanceof ContainmentField || c.isType("/obj/machinery/shieldwall")) return false;
      if (c instanceof FieldGenerator && c.active) return false;
      if (c.isType("/obj/machinery/power/shieldwallgen") && (c as Atom & { active?: boolean }).active) return false;
    }
    return true;
  }
  event() {
    switch (rand(1, 4)) {
      case 1: // EMP
        for (const t of world.turfsInRange(this.getTurf()!, 10)) for (const c of t.contents) c.empAct(dist(t, this) <= 8 ? 1 : 2);
        break;
      case 2: // Stare into the abyss
        for (const m of world.mobsInView(this, 8)) {
          if (!(m instanceof Carbon) || m.stat !== Stat.Conscious) continue;
          if (m instanceof Human && m.slots.glasses?.isType("/obj/item/clothing/glasses/meson")) {
            m.toChat(`<span class='notice'>You look directly into the ${escapeHtml(this.name)}, good thing you had your protective eyewear on!</span>`);
            continue;
          }
          m.stun(60);
          m.visibleMessage(`<span class='danger'>${escapeHtml(m.name)} stares blankly at the ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>You look directly into the ${escapeHtml(this.name)} and feel weak.</span>`, undefined, m);
        }
        break;
      default: // Stage 6 sets everyone on fire
        if (this.currentSize < STAGE.SIX) return;
        for (const m of world.inRange(this, 20)) if (m instanceof Carbon) {
          m.visibleMessage(`<span class='warning'>${escapeHtml(m.name)}'s skin bursts into flame!</span>`, "<span class='userdanger'>You feel an inner fire as your skin bursts into flames!</span>", undefined, m);
          (m as Carbon & { adjustFireStacks?(n: number): void; igniteMob?(): void }).adjustFireStacks?.(5);
          (m as Carbon & { igniteMob?(): void }).igniteMob?.();
        }
    }
  }
  override attackHand(user: Mob) {
    this.consume(user);
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    this.consume(user);
    return true;
  }
  override bumpedBy(thing: Atom) {
    this.consume(thing);
  }
  override bulletAct(p: Atom) {
    p.qdel();
    return true;
  }
  override exAct(severity: number) {
    if (severity === 1) {
      if (this.currentSize <= STAGE.TWO) {
        investigateLog(this, "has been destroyed by a heavy explosion.", InvestigateSubject.Singulo);
        return this.qdel();
      }
      this.energy -= Math.round((this.energy + 1) / 2);
    } else if (severity === 2) this.energy -= Math.round((this.energy + 1) / 3);
    else this.energy -= Math.round((this.energy + 1) / 4);
  }
  override empAct() {}
}

// ======================= generators =======================
export class SingularityGen extends Machinery {
  override type = "/obj/machinery/the_singularitygen";
  energy = 0;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
  }
  creationType() {
    return this.isType("/obj/machinery/the_singularitygen/tesla") ? "/obj/singularity/energy_ball" : "/obj/singularity";
  }
  override async wrenchAct(user: Mob, tool: Item) {
    this.anchored = !this.anchored;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override process() {
    if (this.energy <= 0) return undefined;
    if (this.energy >= 200) {
      const t = this.getTurf();
      if (t) {
        log(LogCategory.Game, `${this.name} at ${this.x},${this.y},${this.z} started a ${this.creationType()}`);
        SSblackbox.recordFeedback(FeedbackType.Tally, "engine_started", 1, this.type);
        world.spawn(this.creationType(), t, { startingEnergy: 50 });
      }
      this.qdel();
      return PROCESS_KILL;
    }
    this.energy -= 1;
    return undefined;
  }
}

// ======================= the particle accelerator =======================
enum PA { Unsecured, Unwired, PanelOpen, Complete }
const PA_NAMES = ["Looks like it's not attached to the flooring.", "It is missing some cables.", "The panel is open.", ""];

/** The shared construction steps (original particle_accelerator/attackby) */
async function paConstruct(part: Obj & { construction: PA; panelChanged(): void }, item: Item, user: Mob) {
  const msg = (a: string, b: string) => user.visibleMessage(`${escapeHtml(user.name)} ${a}`, b);
  let did = true;
  switch (part.construction) {
    case PA.Unsecured:
      if (!item.isTool("wrench")) return false;
      item.playSound("sound/items/ratchet.ogg", 75, true);
      part.anchored = true;
      msg(`secures the ${escapeHtml(part.name)} to the floor.`, "You secure the external bolts.");
      part.construction = PA.Unwired;
      break;
    case PA.Unwired:
      if (item.isTool("wrench")) {
        item.playSound("sound/items/ratchet.ogg", 75, true);
        part.anchored = false;
        msg(`detaches the ${escapeHtml(part.name)} from the floor.`, "You remove the external bolts.");
        part.construction = PA.Unsecured;
      } else if (item.isType("/obj/item/stack/cable_coil") && (item as Item & { use(n: number): boolean }).use(1)) {
        msg(`adds wires to the ${escapeHtml(part.name)}.`, "You add some wires.");
        part.construction = PA.PanelOpen;
      } else did = false;
      break;
    case PA.PanelOpen:
      if (item.isTool("wirecutter")) {
        msg(`removes some wires from the ${escapeHtml(part.name)}.`, "You remove some wires.");
        part.construction = PA.Unwired;
      } else if (item.isTool("screwdriver")) {
        msg(`closes the ${escapeHtml(part.name)}'s access panel.`, "You close the access panel.");
        part.construction = PA.Complete;
      } else did = false;
      break;
    case PA.Complete:
      if (!item.isTool("screwdriver")) return false;
      msg(`opens the ${escapeHtml(part.name)}'s access panel.`, "You open the access panel.");
      part.construction = PA.PanelOpen;
      break;
  }
  if (did) part.panelChanged();
  return did;
}

export class PAPart extends Structure {
  override type = "/obj/structure/particle_accelerator";
  construction = PA.Unsecured;
  reference = "";
  powered = false;
  strength: number | null = null;
  master: PAControl | null = null;
  fireDelay = 50;
  lastShot = 0;
  override initialize() {
    super.initialize();
    if (this.anchored) this.construction = PA.Unwired;
    this.updateIcon();
  }
  override updateIconState() {
    const r = this.reference || this.iconState;
    this.iconState = this.construction <= PA.Unwired ? r : this.construction === PA.PanelOpen ? `${r}w` : this.powered ? `${r}p${this.strength}` : `${r}c`;
  }
  panelChanged() {
    this.updateIcon();
    this.master?.updateState();
  }
  override async attackBy(item: Item, user: Mob) {
    if (await paConstruct(this, item, user)) return true;
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (this.anchored) return user.toChat("<span class='warning'>It is fastened to the floor!</span>"), true;
    this.dir = turnCW(this.dir);
    return true;
  }
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    if (this.master?.active) {
      this.master.togglePower(null);
      investigateLog(this, "was moved whilst active; it <font color='red'>powered down</font>.", InvestigateSubject.Singulo);
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (PA_NAMES[this.construction]) l.push(PA_NAMES[this.construction]);
    return l;
  }
  override qdel() {
    if (this.master) {
      this.master.parts = this.master.parts.filter((p) => p !== this);
      this.master.assembled = false;
    }
    super.qdel();
  }
  /** Particle emitters only: fire a particle down the line */
  emitParticle(strength: number) {
    if (this.lastShot && this.lastShot + this.fireDelay > world.time) return false;
    this.lastShot = world.time;
    const t = this.getTurf();
    if (!t) return false;
    const kind = ["/obj/effect/accelerated_particle/weak", "/obj/effect/accelerated_particle", "/obj/effect/accelerated_particle/strong", "/obj/effect/accelerated_particle/powerful"][strength] ?? "/obj/effect/accelerated_particle";
    const p = world.spawn<AcceleratedParticle>(kind, t);
    p.dir = this.dir;
    p.launch();
    return true;
  }
}

export class PAControl extends Machinery implements UIHost {
  override type = "/obj/machinery/particle_accelerator/control_box";
  /** blob_act() */
  override blobAct() {
    if (prob(50)) this.qdel();
    return undefined;
  }
  construction = PA.Unsecured;
  reference = "control_box";
  parts: PAPart[] = [];
  assembled = false;
  active = false;
  strength = 0;
  strengthUpperLimit = 2;
  uiKind = "pacontrol";
  uiSize: [number, number] = [320, 220];
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    if (this.anchored) this.construction = PA.Unwired;
    this.updateIcon();
  }
  override updateIconState() {
    const r = this.reference;
    if (this.construction <= PA.Unwired) this.iconState = r;
    else if (this.construction === PA.PanelOpen) this.iconState = `${r}w`;
    else this.iconState = this.active ? `${r}p${this.strength}` : this.stat & NOPOWER ? `${r}w` : `${r}c`;
  }
  panelChanged() {
    this.updateState();
    this.updateIcon();
  }
  updateState() {
    if (this.construction < PA.Complete) {
      this.usePower = NO_POWER_USE;
      this.assembled = false;
      this.active = false;
      for (const p of this.parts) {
        p.strength = null;
        p.powered = false;
        p.updateIcon();
      }
      this.parts = [];
      return;
    }
    this.usePower = this.active ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.partScan();
  }
  override async attackBy(item: Item, user: Mob) {
    if (await paConstruct(this, item, user)) return true;
    return super.attackBy(item, user);
  }
  override powerChange() {
    super.powerChange();
    if (this.stat & NOPOWER && this.active) this.togglePower(null);
  }
  override process(seconds: number) {
    super.process(seconds);
    if (!this.active) return undefined;
    // a part is missing!
    if (this.parts.length < 6 || this.parts.some((p) => p.destroyed)) {
      investigateLog(this, "lost a connected part; It <font color='red'>powered down</font>.", InvestigateSubject.Singulo);
      this.togglePower(null);
      return undefined;
    }
    for (const p of this.parts) if (p.isType("/obj/structure/particle_accelerator/particle_emitter")) p.emitParticle(this.strength);
    return undefined;
  }
  partScan(): boolean {
    this.assembled = false;
    const here = this.getTurf();
    if (!here) return false;
    // find the fuel chamber next to us and line up with it
    const fuel = [...world.turfsInRange(here, 1)].flatMap((t) => t.contents).find((c): c is PAPart => c instanceof PAPart && c.isType("/obj/structure/particle_accelerator/fuel_chamber"));
    if (!fuel) return false;
    this.dir = fuel.dir;
    // Byond turn(dir, 90) is counterclockwise, so the original "rdir" is our CCW
    const dir = this.dir, ldir = turnCW(dir), rdir = turnCCW(dir), odir = reverse(dir);
    this.parts = [];
    const check = (t: Turf | null, path: string) => {
      const p = t?.contents.find((c): c is PAPart => c instanceof PAPart);
      if (!p || !p.isType(path) || p.construction !== PA.Complete || p.dir !== this.dir) return false;
      p.master = this;
      this.parts.push(p);
      return true;
    };
    let t = stepOf(here, rdir);
    if (!check(t, "/obj/structure/particle_accelerator/fuel_chamber")) return false;
    t = stepOf(t, odir);
    if (!check(t, "/obj/structure/particle_accelerator/end_cap")) return false;
    t = stepOf(stepOf(t, dir), dir);
    if (!check(t, "/obj/structure/particle_accelerator/power_box")) return false;
    t = stepOf(t, dir);
    if (!check(t, "/obj/structure/particle_accelerator/particle_emitter/center")) return false;
    t = stepOf(t, ldir);
    if (!check(t, "/obj/structure/particle_accelerator/particle_emitter/left")) return false;
    t = stepOf(stepOf(t, rdir), rdir);
    if (!check(t, "/obj/structure/particle_accelerator/particle_emitter/right")) return false;
    this.assembled = true;
    return true;
  }
  togglePower(user: Mob | null) {
    this.active = !this.active;
    const who = user ? keyName(user) : "outside forces";
    investigateLog(this, `turned ${this.active ? "<font color='green'>ON</font>" : "<font color='red'>OFF</font>"} by ${who} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
    messageAdmins(`PA Control Computer turned ${this.active ? "ON" : "OFF"} by ${who} in ${areaCoord(this)}`);
    log(LogCategory.Game, `PA Control Computer turned ${this.active ? "ON" : "OFF"} by ${who} at ${areaCoord(this)}`);
    this.usePower = this.active ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    for (const p of this.parts) {
      p.strength = this.active ? this.strength : null;
      p.powered = this.active;
      p.updateIcon();
    }
    this.updateIcon();
    updateUIs(this);
  }
  setStrength(s: number, user: Mob) {
    if (!this.assembled) return;
    const old = this.strength;
    this.strength = Math.max(0, Math.min(this.strengthUpperLimit, s));
    if (this.strength !== old) {
      const change = this.strength > old ? "increased" : "decreased";
      messageAdmins(`PA Control Computer ${change} to ${this.strength} by ${keyName(user)} in ${areaCoord(this)}`);
      log(LogCategory.Game, `PA Control Computer ${change} to ${this.strength} by ${keyName(user)} in ${areaCoord(this)}`);
      investigateLog(this, `${change} to <font color='${this.strength > old ? "red" : "green"}'>${this.strength}</font> by ${keyName(user)} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
    }
    for (const p of this.parts) {
      if (p.powered) p.strength = this.strength;
      p.updateIcon();
    }
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.construction !== PA.Complete) return false;
    openUI(user, this);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.strengthUpperLimit = 3;
    user?.toChat(`<span class='warning'>You short out ${escapeHtml(this.name)}'s safety limiter.</span>`);
    return true;
  }
  uiData() {
    return { assembled: this.assembled, active: this.active, strength: this.strength, max: this.strengthUpperLimit, powered: !(this.stat & (NOPOWER | BROKEN)) };
  }
  uiAct(user: Mob, action: string) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (action === "power") {
      if (!this.assembled && !this.active) return false;
      this.togglePower(user);
    } else if (action === "scan") this.partScan();
    else if (action === "add") this.setStrength(this.strength + 1, user);
    else if (action === "remove") this.setStrength(this.strength - 1, user);
    else return false;
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (PA_NAMES[this.construction]) l.push(PA_NAMES[this.construction]);
    return l;
  }
}

export class AcceleratedParticle extends Effect {
  override type = "/obj/effect/accelerated_particle";
  movementRange = 10;
  energy = 10;
  speed = 1;
  launch() {
    this.addTimer(() => this.tick(), 1);
  }
  tick() {
    if (this.destroyed) return;
    const next = stepOf(this.getTurf(), this.dir);
    if (!next) return this.qdel();
    // Original Bump: hit whatever dense thing is in the way, then keep going (forceMove) like nothing happened
    for (const c of [...next.contents]) if (c.density || c instanceof Singularity || c instanceof SingularityGen) this.hit(c);
    if (this.destroyed) return;
    this.forceMove(next);
    for (const c of [...next.contents]) if (c instanceof Living) this.irradiate(c);
    if (--this.movementRange <= 0) return this.qdel();
    this.addTimer(() => this.tick(), this.speed);
  }
  hit(a: Atom) {
    if (a instanceof Living) this.irradiate(a);
    else if (a instanceof SingularityGen) a.energy += this.energy;
    else if (a instanceof Singularity) a.energy += this.energy;
    else if (a.isType("/obj/structure/blob")) this.movementRange = 0;
  }
  /** toxmob(): rad_act(energy*6) */
  irradiate(m: Living) {
    m.radAct(this.energy * 6);
  }
  override exAct() {
    this.qdel();
  }
}

// ======================= tesla =======================
const TESLA_DEFAULT_POWER = 1738260;
const TESLA_MINI_POWER = 869130;
export const TESLA = { MOB_DAMAGE: 1, OBJ_DAMAGE: 2, MOB_STUN: 4, MACHINE_EXPLOSIVE: 8, ALLOW_DUPLICATES: 16 };
const TESLA_ALL = 31;
const TESLA_BLACKLIST = ["/obj/machinery/atmospherics", "/obj/machinery/power/emitter", "/obj/machinery/field/generator", "/mob/living/simple_animal", "/obj/machinery/particle_accelerator/control_box",
  "/obj/structure/particle_accelerator", "/obj/machinery/field/containment", "/obj/structure/disposalpipe", "/obj/structure/disposaloutlet", "/obj/machinery/disposal/deliveryChute", "/obj/machinery/camera",
  "/obj/structure/sign", "/obj/machinery/gateway", "/obj/structure/lattice", "/obj/structure/grille", "/obj/machinery/the_singularitygen/tesla", "/obj/structure/frame/machine", "/obj/machinery/power/terminal"];
const beingShocked = new WeakSet<Atom>();

/** Original tesla_zap: arc to the most interesting thing nearby. Coils first, then rods, then people, then machines */
export function teslaZap(source: Atom, range: number, power: number, flags = TESLA.MOB_DAMAGE | TESLA.OBJ_DAMAGE, shocked = new Set<Atom>()) {
  if (power < 1000) return;
  let best: Atom | null = null;
  let bestDist = 0;
  let tier = 99;
  for (const a of world.inRange(source, range + 2)) {
    if (a === source || (!(flags & TESLA.ALLOW_DUPLICATES) && shocked.has(a))) continue;
    if (!(a instanceof Machinery || a instanceof Living || a instanceof Structure) || TESLA_BLACKLIST.some((p) => a.isType(p))) continue;
    let d = dist(source, a);
    let t: number;
    if (a instanceof TeslaCoil) {
      if (beingShocked.has(a)) continue;
      t = 0;
    } else if (a instanceof GroundingRod) {
      t = 1;
      d -= 2;
    } else if (a instanceof Living) {
      if (a.stat === Stat.Dead) continue;
      t = 2;
    } else if (a instanceof Machinery) {
      if (beingShocked.has(a)) continue;
      t = 3;
    } else t = 4;
    if (d > range || t > tier || (t === tier && d >= bestDist)) continue;
    best = a;
    bestDist = d;
    tier = t;
  }
  if (!best || !world.lineOfSight(source.getTurf()!, best.getTurf()!)) return;
  shocked.add(best);
  beam(source, best, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", 5, Infinity);
  best.playSound("sound/magic/lightningshock.ogg", 50, true);
  world.events.emit("teslaZap", source, best, power);
  if (best instanceof TeslaCoil || best instanceof GroundingRod) best.teslaAct(power, flags, shocked);
  else if (best instanceof Living) {
    const dmg = flags & TESLA.MOB_DAMAGE ? Math.min(Math.round(power / 600), 90) + rand(-5, 5) : 0;
    if (dmg > 0) {
      best.adjustFireLoss(dmg);
      best.paralyze(flags & TESLA.MOB_STUN ? 100 : 40);
      best.jitteriness += 20;
      best.visibleMessage(`<span class='danger'>${escapeHtml(best.name)} was shocked by the lightning!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>", undefined, best);
    }
    teslaZap(best, 5, power / 1.5, flags, shocked);
  } else {
    // Machines and structures: bounce, and maybe get fried
    beingShocked.add(best);
    best.addTimer(() => beingShocked.delete(best!), 10);
    teslaZap(best, 3, power / 2, flags, shocked);
    if (best instanceof Machinery) world.events.emit("teslaShockMachine", best, flags);
    if (best instanceof Machinery && flags & TESLA.MACHINE_EXPLOSIVE && prob(85)) {
      const t = best.getTurf();
      if (t) explosion(t, 1, 2, 4, 0, false);
    } else if (best instanceof Machinery && flags & TESLA.OBJ_DAMAGE && power / 2000 > 5 && prob(5)) best.objBreak();
  }
}

export class EnergyBall extends Singularity {
  override type = "/obj/singularity/energy_ball";
  override currentSize = STAGE.TWO;
  override gravPull = 0;
  override energy = 0;
  override dissipateDelay = 5;
  orbiting: EnergyBall[] = [];
  parent: EnergyBall | null = null;
  miniball = false;
  energyToRaise = 32;
  energyToLower = -20;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/tesla_engine/energy_ball";
    this.iconState = "energy_ball";
    this.pixelX = this.pixelY = -32;
    if (!this.miniball) {
      this.lightRange = 10;
      this.lightColor = "#EEEEFF";
    }
  }
  override adminSetup() {
    if (!this.miniball) super.adminSetup();
  }
  override qdel() {
    if (this.parent) {
      this.parent.orbiting = this.parent.orbiting.filter((b) => b !== this);
      this.parent.dissipateStrength = this.parent.orbiting.length;
    }
    for (const b of [...this.orbiting]) b.qdel();
    super.qdel();
  }
  override process(): unknown {
    if (this.destroyed) return PROCESS_KILL;
    if (this.parent) {
      // Miniballs just tag along
      this.energy = 0;
      if (this.getTurf() !== this.parent.getTurf()) this.forceMove(this.parent.getTurf());
      return undefined;
    }
    this.handleEnergy();
    this.moveBall(4 + this.orbiting.length * 1.5);
    this.playSound("sound/magic/lightningbolt.ogg", 100, true);
    teslaZap(this, 7, TESLA_DEFAULT_POWER, TESLA.MOB_DAMAGE);
    for (const b of this.orbiting) {
      const range = rand(1, Math.max(3, Math.min(this.orbiting.length, 7)));
      teslaZap(b, range, (TESLA_MINI_POWER / 7) * range, TESLA_ALL);
    }
    return undefined;
  }
  moveBall(amount: number) {
    const bias = pick(ALLDIRS);
    for (let i = 0; i <= amount; i++) {
      let dir = pick([...ALLDIRS, bias]);
      if (this.target && prob(10)) {
        const dx = Math.sign(this.target.x - this.x), dy = Math.sign(this.target.y - this.y);
        dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || dir;
      }
      const t = stepOf(this.getTurf(), dir);
      if (!this.canMoveTo(t)) continue;
      this.forceMove(t!);
      this.dir = dir;
      for (const b of this.orbiting) b.forceMove(t!);
      for (const c of [...t!.contents]) if (c instanceof Carbon) this.dustMob(c);
    }
  }
  handleEnergy() {
    if (this.energy >= this.energyToRaise) {
      this.energyToLower = this.energyToRaise - 20;
      this.energyToRaise *= 1.25;
      this.playSound("sound/magic/lightning_chargeup.ogg", 100, true);
      this.addTimer(() => this.newMiniBall(), 100);
    } else if (this.energy < this.energyToLower && this.orbiting.length) {
      this.energyToRaise /= 1.25;
      this.energyToLower = this.energyToRaise / 1.25 - 20;
      pick(this.orbiting).qdel();
    } else if (this.orbiting.length) this.doDissipate();
  }
  newMiniBall() {
    const t = this.getTurf();
    if (!t || this.destroyed) return;
    const b = world.spawn<EnergyBall>("/obj/singularity/energy_ball", t, { miniball: true, startingEnergy: 0 });
    b.parent = this;
    b.lightRange = 0;
    b.pixelX = -32 + rand(-24, 24);
    b.pixelY = -32 + rand(-24, 24);
    this.orbiting.push(b);
    this.dissipateStrength = this.orbiting.length;
  }
  dustMob(a: Atom) {
    if (!(a instanceof Carbon) || a.hasTrait(Trait.Godmode)) return;
    for (const r of world.inRange(this, 2)) if (r instanceof GroundingRod && r.anchored) return;
    log(LogCategory.Attack, `${a.ckey ?? a.name} was dusted by the tesla at ${this.x},${this.y},${this.z}`);
    a.dust();
  }
  override bumpedBy(thing: Atom) {
    this.dustMob(thing);
  }
  override attackHand(user: Mob) {
    this.dustMob(user);
    return true;
  }
  override exAct() {}
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.orbiting.length) l.push(`There are ${this.orbiting.length} mini-balls orbiting it.`);
    return l;
  }
}

export class TeslaCoil extends PowerMachine {
  override type = "/obj/machinery/power/tesla_coil";
  powerLoss = 2;
  inputPowerMultiplier = 1;
  zapCooldown = 100;
  lastZap = 0;
  override panelOpen = false;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.updateIcon();
  }
  /** on_construction() */
  onConstruction() {
    if (this.anchored) this.connectToNetwork();
  }
  override updateIconState() {
    this.iconState = this.panelOpen ? `coil_open${this.anchored ? 1 : 0}` : `coil${this.anchored ? 1 : 0}`;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (!(await user.doAfter(20, this))) return true;
    this.anchored = !this.anchored;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)}.</span>`);
    if (this.anchored) this.connectToNetwork();
    else this.disconnectFromNetwork();
    const T = this.getTurf();
    if (T) updateCableIconsOnTurf(T);
    this.updateIcon();
    return true;
  }
  override screwdriverAct(user: Mob) {
    this.panelOpen = !this.panelOpen;
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }
  teslaAct(power: number, flags: number, shocked: Set<Atom>) {
    if (!this.anchored || this.panelOpen) {
      // Unanchored coils are just metal poles: bounce off
      teslaZap(this, 3, power / 2, flags, shocked);
      return;
    }
    beingShocked.add(this);
    const produced = this.powernet ? power / this.powerLoss : power;
    this.addAvail(produced * this.inputPowerMultiplier);
        teslaZap(this, 5, produced, flags, shocked);
    world.events.emit("teslaCoilPower", this, produced);
    this.addTimer(() => beingShocked.delete(this), 10);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (dist(this, user) <= 1) l.push(`<span class='notice'>The status display reads: Power generation at <b>${this.inputPowerMultiplier * 100}%</b>.<br>Shock interval at <b>${this.zapCooldown / 10}</b> seconds.</span>`);
    return l;
  }
}

export class GroundingRod extends Machinery {
  override type = "/obj/machinery/power/grounding_rod";
  override panelOpen = false;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.panelOpen ? `grounding_rod_open${this.anchored ? 1 : 0}` : `grounding_rod${this.anchored ? 1 : 0}`;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (!(await user.doAfter(20, this))) return true;
    this.anchored = !this.anchored;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }
  override screwdriverAct(user: Mob) {
    this.panelOpen = !this.panelOpen;
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }
  /** Soaks the bolt. That's the whole job */
  teslaAct(power: number, flags: number, shocked: Set<Atom>) {
    if (this.anchored && !this.panelOpen) return;
    teslaZap(this, 3, power / 2, flags, shocked);
  }
}

/** singularity/investigate.dm: engineering logs its power alarms to the singulo investigate log */
class EngineeringArea extends Area {
  override poweralert(state: boolean, source: Atom | null) {
    if (state !== this.poweralm) investigateLog(this, "has a power alarm!", InvestigateSubject.Singulo);
    super.poweralert(state, source);
  }
}

registerType("/area/engine/engineering", EngineeringArea);
registerType("/obj/machinery/field/containment", ContainmentField);
registerType("/obj/machinery/field/generator", FieldGenerator);
registerType("/obj/singularity", Singularity);
registerType("/obj/singularity/energy_ball", EnergyBall);
registerType("/obj/machinery/the_singularitygen", SingularityGen);
registerType("/obj/structure/particle_accelerator", PAPart);
registerType("/obj/machinery/particle_accelerator/control_box", PAControl);
registerType("/obj/effect/accelerated_particle", AcceleratedParticle);
registerType("/obj/machinery/power/tesla_coil", TeslaCoil);
registerType("/obj/machinery/power/grounding_rod", GroundingRod);

/** grille hitby(): a thrown object makes a powered grille arc a hundredth of the grid's supply, and draws more */
Grille.zapFromCable = (G) => {
  const T = G.getTurf();
  const C = T ? getCableNode(T) : null;
  if (!C) return;
  G.playSound("sound/magic/lightningshock.ogg", 100, true, 5);
  teslaZap(G, 3, C.newavail() * 0.01, TESLA.MOB_DAMAGE | TESLA.OBJ_DAMAGE | TESLA.MOB_STUN | TESLA.ALLOW_DUPLICATES);
  C.addDelayedload(C.newavail() * 0.0375);
};
