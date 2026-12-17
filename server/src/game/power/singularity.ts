// The singularity and tesla engines: field generators + containment fields, the particle accelerator,
// the singularity generator, the singularity itself, the energy ball, tesla coils and grounding rods.
// Ported from modules/power/singularity/*.dm and modules/power/tesla/*.dm. "the singulo is contained", said
// the engineer, moments before the singulo was not contained
import { BulletAct, EmpProtect } from "../../engine/atom";
import { beam } from "../effects/beam";
import { world } from "../../engine/world";
import { escapeHtml, TESLA_IGNORE_1, type Atom } from "../../engine/atom";
import { type Mob, Mob as MobBase, CLICK_CD_MELEE } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { Obj, NODECONSTRUCT_1, FAILED_UNFASTEN, SUCCESSFUL_UNFASTEN, BEING_SHOCKED, TESLA_MACHINE_EXPLOSIVE, TESLA_ALLOW_DUPLICATES, TESLA_OBJ_DAMAGE, TESLA_MOB_DAMAGE, TESLA_MOB_STUN, TESLA_DEFAULT_FLAGS, type AnimalAttacker } from "../../engine/obj";
import { dirTo, turnDir } from "@vmstation/shared";
import { Silicon } from "../mobs/silicon";
import { Wires, isWireTool, WIRE_ZAP, WIRE_POWER, WIRE_STRENGTH, WIRE_LIMIT, WIRE_INTERFACE } from "../wires";
import { Stack } from "../items/items";
import { adjustDepartment, Department } from "../economy";
import { SSresearch, TECHWEB_POINT_TYPE_DEFAULT } from "../research/techweb";
import { addFingerprint, transferFingerprints } from "../forensics";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSmachines } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE, ACTIVE_POWER_USE, NO_POWER_USE } from "../machinery/machinery";
import { PowerMachine, updateCableIconsOnTurf } from "./power";
import { Supermatter } from "./supermatter";
import { radiationPulse, RAD_DISTANCE_COEFFICIENT } from "../radiation";
import { Structure } from "../objects/structures";
import { Effect, doSparks } from "../effects/effects";
import { Projectile } from "../combat/weapons";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { explosion } from "../explosion";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { adminRetrieveBohItems, adminVerboseJmp } from "../admin_links";
import { openUI, closeUIFor, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { getEdgeTargetTurf, pick, prob, rand } from "../util";
import { Trait } from "../../engine/traits";
import { Stat } from "../../engine/mob";
import { Area } from "../../engine/area";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";
import { ENVIRONMENT_SMASH_RWALLS } from "../turfs/turfs";

const CARDINALS = [1, 2, 4, 8];
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const stepOf = (t: Turf | null, dir: number) => t?.getStep(dir) ?? null;

export const singularities = new Set<Singularity>();

// ======================= containment =======================
const FG_MAX_POWER = 250;
const FG_POWER_LEVELS = 6;
enum FG { Offline, Charging, Online }
enum FGState { Unsecured, Secured, Welded }

/** shock(): whoever touches a field is shocked and thrown clear of it */
function fieldShock(field: Machinery & { hasShocked: boolean }, user: Living) {
  const damage = Math.min(rand(30, 40), rand(30, 40));
  if (user instanceof Carbon) {
    user.paralyze(300);
    user.electrocuteAct(damage, field, 1);
  } else if (user instanceof Silicon) {
    if (prob(20)) user.stun(40);
    user.takeOverallDamage(0, damage);
    user.visibleMessage(
      `<span class='danger'>${escapeHtml(user.name)} was shocked by the ${escapeHtml(field.name)}!</span>`,
      "<span class='userdanger'>Energy pulse detected, system damaged!</span>",
      "<span class='italics'>You hear an electrical crack.</span>",
    );
  }
  bumpField(field, user);
}
/** bump_field(): sparks, and off it flies towards the edge of the map */
function bumpField(field: Machinery & { hasShocked: boolean }, AM: Movable) {
  if (field.hasShocked) return;
  field.hasShocked = true;
  const T = AM.getTurf();
  if (T) doSparks(5, true, T);
  const away = AM.x === field.x && AM.y === field.y ? pick(ALLDIRS) : dirTo(field.x, field.y, AM.x, AM.y);
  AM.throwAt(getEdgeTargetTurf(AM, away), 200, 4);
  field.addTimer(() => (field.hasShocked = false), 5);
}
/** What a field throws back besides the living */
const isBulky = (m: Atom): m is Machinery => m instanceof Machinery || m instanceof Structure || m.isType("/obj/mecha");

/** /obj/machinery/field: what containment fields and the generators share */
abstract class Field extends Machinery {
  /** A delay between shocks */
  hasShocked = false;
  override bumpedBy(mover: Atom) {
    if (this.hasShocked) return;
    if (mover instanceof Living) this.shock(mover);
    else if (isBulky(mover)) this.bumpField(mover);
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    if (this.hasShocked || mover instanceof Living || isBulky(mover)) return false;
    return super.canPass(mover, target, from);
  }
  shock(user: Living) {
    fieldShock(this, user);
  }
  bumpField(AM: Movable) {
    bumpField(this, AM);
  }
}

export class ContainmentField extends Field {
  override type = "/obj/machinery/field/containment";
  override anchored = true;
  override density = false;
  fg1: FieldGenerator | null = null;
  fg2: FieldGenerator | null = null;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.lightRange = 4;
    SSmachines.processing.delete(this);
  }
  override destroy() {
    for (const G of [this.fg1, this.fg2]) if (G) G.fields = G.fields.filter((f) => f !== this);
    super.destroy();
  }
  /** Without both of its generators it's gone */
  private orphaned(): boolean {
    if (this.fg1 && this.fg2) return false;
    this.qdel();
    return true;
  }
  override shock(user: Living) {
    if (!this.orphaned()) super.shock(user);
  }
  override crossed(mover: Movable) {
    if (mover instanceof Living) this.shock(mover);
    if (isBulky(mover)) this.bumpField(mover);
  }
  override attackHand(user: Mob) {
    if (dist(this, user) > 1) return false;
    if (user instanceof Living) this.shock(user);
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    if (user instanceof Living) this.shock(user);
    return true;
  }
  /** attack_animal(): megafauna drain the generators and feed on it */
  override attackAnimal(M: AnimalAttacker): boolean {
    if (this.orphaned()) return false;
    if (!M.isType("/mob/living/simple_animal/hostile/megafauna")) return super.attackAnimal(M);
    M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} glows fiercely as the containment field flickers out!</span>`);
    this.fg1!.calcPower(Infinity);
    (M as AnimalAttacker & { adjustHealth(n: number): void; objDamage: number }).adjustHealth(-(M as AnimalAttacker & { objDamage: number }).objDamage);
    return false;
  }
  override playAttackSound(_amount: number, _damageType: "brute" | "burn") {
    this.playSound("sound/effects/empulse.ogg", 75, true);
  }
  /** blob_act(): the field can't be eaten */
  override blobAct() {
    return false;
  }
  override exAct() {}
}

export class FieldGenerator extends Field {
  override type = "/obj/machinery/field/generator";
  powerLevel = 0;
  active = FG.Offline;
  power = 20;
  fgState = FGState.Unsecured;
  warmingUp = 0;
  fields: ContainmentField[] = [];
  connectedGens: FieldGenerator[] = [];
  cleaningUp = false;
  override get empProtection() {
    return EmpProtect.Self | EmpProtect.Wires;
  }
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
  }
  override destroy() {
    this.cleanup();
    super.destroy();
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
  /** interact(): only someone standing next to it can turn it on */
  override attackHand(user: Mob) {
    if (this.fgState !== FGState.Welded) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} needs to be firmly secured to the floor first!</span>`), true;
    if (dist(this, user) > 1) return false;
    if (this.active >= FG.Charging) return user.toChat(`<span class='warning'>You are unable to turn off ${escapeHtml(this.name)} once it is online!</span>`), true;
    user.visibleMessage(`${escapeHtml(user.name)} turns on ${escapeHtml(this.name)}.`, `<span class='notice'>You turn on ${escapeHtml(this.name)}.</span>`, "<span class='italics'>You hear heavy droning.</span>");
    this.turnOn();
    investigateLog(this, `<font color='green'>activated</font> by ${keyName(user)}.`, InvestigateSubject.Singulo);
    addFingerprint(this, user);
    return true;
  }
  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.active) {
      if (!silent) user.toChat(`<span class='warning'>Turn ${escapeHtml(this.name)} off first!</span>`);
      return FAILED_UNFASTEN;
    }
    if (this.fgState === FGState.Welded) {
      if (!silent) user.toChat(`<span class='warning'>${escapeHtml(this.name)} is welded to the floor!</span>`);
      return FAILED_UNFASTEN;
    }
    return super.canBeUnfastenWrench(user, silent);
  }
  override async wrenchAct(user: Mob, I: Item) {
    if ((await this.defaultUnfastenWrench(user, I)) === SUCCESSFUL_UNFASTEN) this.fgState = this.anchored ? FGState.Secured : FGState.Unsecured;
    return true;
  }
  override async welderAct(user: Mob, I: Item) {
    const name = escapeHtml(this.name);
    if (this.active) return user.toChat(`<span class='warning'>${name} needs to be off!</span>`), true;
    if (this.fgState === FGState.Unsecured) return user.toChat(`<span class='warning'>${name} needs to be wrenched to the floor!</span>`), true;
    if (!I.toolStartCheck(user, 0)) return true;
    const from = this.fgState;
    if (from === FGState.Secured) {
      user.visibleMessage(`${escapeHtml(user.name)} starts to weld ${name} to the floor.`, `<span class='notice'>You start to weld ${name} to the floor...</span>`, "<span class='italics'>You hear welding.</span>");
      if ((await I.useTool(this, user, 20, 50)) && this.fgState === from) {
        this.fgState = FGState.Welded;
        user.toChat("<span class='notice'>You weld the field generator to the floor.</span>");
      }
    } else {
      user.visibleMessage(`${escapeHtml(user.name)} starts to cut ${name} free from the floor.`, `<span class='notice'>You start to cut ${name} free from the floor...</span>`, "<span class='italics'>You hear welding.</span>");
      if ((await I.useTool(this, user, 20, 50)) && this.fgState === from) {
        this.fgState = FGState.Secured;
        user.toChat(`<span class='notice'>You cut ${name} free from the floor.</span>`);
      }
    }
    return true;
  }
  /** attack_animal(): the strongest rip it loose, and a loose one is pushed along */
  override attackAnimal(M: AnimalAttacker): boolean {
    let hit = false;
    if ((M as AnimalAttacker & { environmentSmash?: number }).environmentSmash! & ENVIRONMENT_SMASH_RWALLS && this.active === FG.Offline && this.fgState !== FGState.Unsecured) {
      this.fgState = FGState.Unsecured;
      this.anchored = false;
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} rips ${escapeHtml(this.name)} free from its moorings!</span>`);
    } else hit = super.attackAnimal(M);
    if (!this.anchored && !this.destroyed) this.step(dirTo(M.x, M.y, this.x, this.y));
    return hit;
  }
  /** blob_act(): an active generator holds */
  override blobAct(B: Atom | null): unknown {
    return this.active ? 0 : super.blobAct(B);
  }
  /** Anything but bullets charges it up */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (P.flag !== "bullet") {
      this.power = Math.min(this.power + P.damage, FG_MAX_POWER);
      this.checkPowerLevel();
    }
    return super.bulletAct(P, defZone);
  }
  /** The generator's own field throws things back while it's up */
  override shock(user: Living) {
    if (this.fields.length) super.shock(user);
  }
  override bumpField(AM: Movable) {
    if (this.fields.length) super.bumpField(AM);
  }
  checkPowerLevel() {
    const level = Math.floor((FG_POWER_LEVELS * this.power) / FG_MAX_POWER);
    if (level === this.powerLevel) return;
    this.powerLevel = level;
    this.updateIcon();
  }
  turnOff() {
    this.active = FG.Offline;
    const cool = () => {
      if (this.warmingUp <= 0 || this.active) return;
      this.warmingUp--;
      this.updateIcon();
      this.addTimer(cool, 50);
    };
    this.addTimer(() => {
      this.cleanup();
      this.addTimer(cool, 50);
    }, 1);
  }
  turnOn() {
    this.active = FG.Charging;
    const warm = () => {
      if (this.warmingUp >= 3 || !this.active) return;
      this.warmingUp++;
      this.updateIcon();
      if (this.warmingUp >= 3) this.startFields();
      else this.addTimer(warm, 50);
    };
    this.addTimer(warm, 51);
  }
  /** calc_power(): two watts and one for each field; without it the fields come down */
  calcPower(setPowerDraw = 0): boolean {
    const powerDraw = setPowerDraw || 2 + this.fields.length;
    if (this.drawPower(Math.round(powerDraw / 2))) {
      this.checkPowerLevel();
      return true;
    }
    this.visibleMessage(`<span class='danger'>The ${escapeHtml(this.name)} shuts down!</span>`, undefined, "<span class='italics'>You hear something shutting down.</span>");
    this.turnOff();
    investigateLog(this, "ran out of power and <font color='red'>deactivated</font>", InvestigateSubject.Singulo);
    this.power = 0;
    this.checkPowerLevel();
    return false;
  }
  /** draw_power(): short of it, it asks the generator it's linked to */
  drawPower(draw: number, failsafe = 0, asker: FieldGenerator | null = null, last: FieldGenerator | null = null): boolean {
    // Going round in circles
    if (asker === this || failsafe >= 8) return false;
    failsafe++;
    if (this.power >= draw) {
      this.power -= draw;
      return true;
    }
    draw -= this.power;
    this.power = 0;
    for (const G of this.connectedGens) if (G !== last) return G.drawPower(draw, failsafe, asker ?? this, this);
    return false;
  }
  startFields() {
    if (this.fgState !== FGState.Welded || !this.anchored) return this.turnOff();
    this.moveResist = Infinity;
    CARDINALS.forEach((d, i) => this.addTimer(() => this.setupField(d), i + 1));
    this.addTimer(() => (this.active = FG.Online), 5);
  }
  /** setup_field(): a field to the nearest generator up to eight tiles that way, if nothing solid is between them */
  setupField(dir: number): boolean {
    const start = this.loc?.isTurf() ? (this.loc as Turf) : null;
    if (!start) return false;
    let T: Turf | null = start;
    let G: FieldGenerator | null = null;
    let steps = 0;
    for (let i = 0; i <= 7; i++) {
      T = stepOf(T, dir);
      if (!T || T.density) return false;
      G = T.contents.find((c): c is FieldGenerator => c instanceof FieldGenerator) ?? null;
      if (G) {
        steps--;
        if (!G.active) return false;
        break;
      }
      if (T.contents.some((c) => c.density && !c.isType("/mob"))) return false;
      steps++;
    }
    if (!G) return false;
    T = start;
    for (let i = 0; i <= steps; i++) {
      T = stepOf(T, dir);
      if (!T) break;
      if (T.contents.some((c) => c instanceof ContainmentField)) continue;
      const CF = world.spawn<ContainmentField>("/obj/machinery/field/containment", T);
      CF.fg1 = this;
      CF.fg2 = G;
      CF.dir = dir;
      this.fields.push(CF);
      G.fields.push(CF);
      for (const L of [...T.contents]) if (L instanceof Living) CF.crossed(L);
    }
    if (!this.connectedGens.includes(G)) this.connectedGens.push(G);
    if (!G.connectedGens.includes(this)) G.connectedGens.push(this);
    this.updateIcon();
    return true;
  }
  cleanup() {
    this.cleaningUp = true;
    for (const F of [...this.fields]) F.qdel();
    // The other generators clean up as well
    for (const G of [...this.connectedGens]) {
      G.connectedGens = G.connectedGens.filter((x) => x !== this);
      if (!G.cleaningUp) G.cleanup();
    }
    this.connectedGens = [];
    this.cleaningUp = false;
    if (!this.destroyed) this.updateIcon();
    // Nobody is to let a singularity loose unnoticed
    let warn = true;
    for (const O of singularities) {
      if (O.lastWarning && warn && world.time - O.lastWarning > 50) {
        warn = false;
        const T = this.getTurf();
        messageAdmins(`A singulo exists and a containment field has failed at ${areaCoord(T)}.`);
        investigateLog(this, `has <font color='red'>failed</font> whilst a singulo exists at ${areaCoord(T)}.`, InvestigateSubject.Singulo);
      }
      O.lastWarning = world.time;
    }
    this.moveResist = initial<number>(this.type, "moveResist") ?? this.moveResist;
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

export class Singularity extends Obj {
  override type = "/obj/singularity";
  /** attack_tk(): reaching into it with your mind pulls your head in after it */
  override attackTk(user: Mob) {
    if (!(user instanceof Carbon)) return;
    user.visibleMessage(
      `<span class='danger'>${escapeHtml(user.name)}'s head begins to collapse in on itself!</span>`,
      "<span class='userdanger'>Your head feels like it's collapsing in on itself! This was really not a good idea!</span>",
      "<span class='italics'>You hear something crack and explode in gore.</span>",
    );
    const T = user.getTurf();
    const crush = (times: number) => {
      if (user.destroyed) return;
      if (times) {
        user.applyDamage(30, "brute", "head");
        if (T) world.spawn("/obj/effect/gibspawner/generic", T, { sourceMob: user });
        user.addTimer(() => crush(times - 1), 1);
        return;
      }
      world.ghostize(user, true);
      const head = user.getBodypart("head");
      head?.dismember("burn");
      head?.qdel();
    };
    crush(3);
  }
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
  /**
   * What a supermatter delamination leaves starts at stage two, the smallest that grows by itself. Stage one neither
   * moves nor eats past its own tile, so without a particle accelerator it only fades
   */
  startSelfFeeding() {
    this.allowedSize = STAGE.TWO;
    this.applyLook(STAGE.TWO);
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
  /** eat(): everything in reach of its gravity is pulled toward it, and what's within its consume range eaten */
  eat() {
    const here = this.loc?.isTurf() ? (this.loc as Turf) : null;
    if (!here) return;
    for (const T of world.turfsInRange(here, this.gravPull)) {
      if (this.destroyed || !this.loc?.isTurf()) continue;
      if (dist(T, this) > this.consumeRange) T.singularityPull(this, this.currentSize);
      else this.consume(T);
      // the turf may have been replaced under us
      const now = world.turfAt(T.x, T.y, T.z);
      for (const X of [...(now?.contents ?? [])]) {
        if (!this.loc?.isTurf() || X === this || this.destroyed) continue;
        if (dist(X, this) > this.consumeRange) X.singularityPull(this, this.currentSize);
        else this.consume(X);
      }
    }
  }
  /** consume(): whatever it eats gives what its singularity_act() is worth; a supermatter shard sets it aglow */
  consume(A: Atom) {
    const gain = A.singularityAct(this.currentSize, this);
    this.energy += gain;
    if (A instanceof Supermatter && !this.consumedSupermatter) {
      this.desc = `${initial(this.type, "desc") ?? ""} It glows fiercely with inner fire.`;
      this.name = `supermatter-charged ${initial(this.type, "name") ?? "gravitational singularity"}`;
      this.consumedSupermatter = true;
      this.lightRange = 10;
    }
  }
  /** singularity_act(): two holes make one, with a bang */
  override singularityAct(): number {
    const gain = this.energy / 2;
    const d = Math.max(this.currentSize - 2, 1);
    explosion(this.loc, d, d * 2, d * 4);
    this.qdel();
    return gain;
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
  override bulletAct(P: Projectile): BulletAct | false {
    P.qdel();
    // Will there be an impact? Who knows.  Will we see it? No.
    return BulletAct.Hit;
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
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.toolBehaviour === "wrench") {
      void this.defaultUnfastenWrench(user, W, 0);
      return true;
    }
    return super.attackBy(W, user, params);
  }
  /** the energy ball generator: an explosive bolt charges it, and it never passes the bolt on */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    if (!this.isType("/obj/machinery/the_singularitygen/tesla")) return super.teslaAct(power, teslaFlags, shockedTargets);
    if (teslaFlags & TESLA_MACHINE_EXPLOSIVE) this.energy += power;
  }
  override process() {
    if (this.energy <= 0) return undefined;
    if (this.energy >= 200) {
      const t = this.getTurf();
      if (t) {
        log(LogCategory.Game, `${this.name} at ${this.x},${this.y},${this.z} started a ${this.creationType()}`);
        SSblackbox.recordFeedback(FeedbackType.Tally, "engine_started", 1, this.type);
        const S = world.spawn(this.creationType(), t, { startingEnergy: 50 });
        transferFingerprints(this, S);
      }
      this.qdel();
      return PROCESS_KILL;
    }
    this.energy -= 1;
    return undefined;
  }
}

// ======================= the particle accelerator =======================
/** PA_CONSTRUCTION_* */
export enum PAConstruction {
  Unsecured = 0,
  Unwired = 1,
  PanelOpen = 2,
  Complete = 3,
}
/** examine(): one line per unfinished state */
const PA_EXAMINE: Partial<Record<PAConstruction, string>> = {
  [PAConstruction.Unsecured]: "Looks like it's not attached to the flooring.",
  [PAConstruction.Unwired]: "It is missing some cables.",
  [PAConstruction.PanelOpen]: "The panel is open.",
};
/** simple_rotation's ROTATION_* */
enum Rotation {
  Clockwise,
  CounterClockwise,
}

type PAPiece = Obj & { constructionState: PAConstruction; updateState(): void };

/** The attackby() shared, line for line, by the parts and the control box; true when it did something */
function paAttackBy(P: PAPiece, W: Item, user: Mob): boolean {
  let didSomething = false;
  const msg = (others: string, self: string) => user.visibleMessage(`${escapeHtml(user.name)} ${others}`, self);
  switch (P.constructionState) {
    case PAConstruction.Unsecured:
      if (W.toolBehaviour === "wrench" && !P.getTurf()?.isType("/turf/open/space")) {
        W.playToolSound(P, 75);
        P.anchored = true;
        msg(`secures the ${escapeHtml(P.name)} to the floor.`, "You secure the external bolts.");
        P.constructionState = PAConstruction.Unwired;
        didSomething = true;
      }
      break;
    case PAConstruction.Unwired:
      if (W.toolBehaviour === "wrench") {
        W.playToolSound(P, 75);
        P.anchored = false;
        msg(`detaches the ${escapeHtml(P.name)} from the floor.`, "You remove the external bolts.");
        P.constructionState = PAConstruction.Unsecured;
        didSomething = true;
      } else if (W instanceof Stack && W.isType("/obj/item/stack/cable_coil")) {
        if (W.use(1)) {
          msg(`adds wires to the ${escapeHtml(P.name)}.`, "You add some wires.");
          P.constructionState = PAConstruction.PanelOpen;
          didSomething = true;
        }
      }
      break;
    case PAConstruction.PanelOpen:
      // TODO:Shock user if its on?
      if (W.toolBehaviour === "wirecutter") {
        msg(`removes some wires from the ${escapeHtml(P.name)}.`, "You remove some wires.");
        P.constructionState = PAConstruction.Unwired;
        didSomething = true;
      } else if (W.toolBehaviour === "screwdriver") {
        msg(`closes the ${escapeHtml(P.name)}'s access panel.`, "You close the access panel.");
        P.constructionState = PAConstruction.Complete;
        didSomething = true;
      }
      break;
    case PAConstruction.Complete:
      if (W.toolBehaviour === "screwdriver") {
        msg(`opens the ${escapeHtml(P.name)}'s access panel.`, "You open the access panel.");
        P.constructionState = PAConstruction.PanelOpen;
        didSomething = true;
      }
      break;
  }
  if (didSomething) {
    user.changeNextMove(CLICK_CD_MELEE);
    P.updateState();
    P.updateIcon();
  }
  return didSomething;
}

/** particle_accelerator.dm: one of the six parts */
export class PAPart extends Structure {
  override type = "/obj/structure/particle_accelerator";
  override anchored = false;
  override density = true;
  master: PAControl | null = null;
  constructionState = PAConstruction.Unsecured;
  reference: string | null = null;
  powered = false;
  strength: number | null = null;

  override examine(user: Mob) {
    const l = super.examine(user);
    const line = PA_EXAMINE[this.constructionState];
    if (line) l.push(line);
    // simple_rotation's ExamineMessage
    l.push("<span class='notice'>Alt-click to rotate it clockwise.</span>");
    return l;
  }

  override destroy() {
    this.constructionState = PAConstruction.Unsecured;
    if (this.master) {
      this.master.connectedParts = this.master.connectedParts.filter((p) => p !== this);
      this.master.assembled = false;
      this.master = null;
    }
    super.destroy();
  }

  /** simple_rotation (ROTATION_ALTCLICK | ROTATION_CLOCKWISE | ROTATION_COUNTERCLOCKWISE | ROTATION_VERBS) */
  rotate(user: Mob, rotation: Rotation) {
    // default_can_be_rotated, then default_can_user_rotate
    if (this.anchored || !(user instanceof Living) || !user.canUseTopic(this, true, true)) return;
    this.dir = turnDir(this.dir, rotation === Rotation.Clockwise ? 90 : -90);
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
  }
  override altClick(user: Mob) {
    this.rotate(user, Rotation.Clockwise);
    return true;
  }
  contextVerbs() {
    return [
      { name: "rotcw", label: "Rotate Clockwise" },
      { name: "rotccw", label: "Rotate Counter-Clockwise" },
    ];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "rotcw") this.rotate(user, Rotation.Clockwise);
    else if (name === "rotccw") this.rotate(user, Rotation.CounterClockwise);
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (paAttackBy(this, W, user)) return true;
    return super.attackBy(W, user, params);
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 5 });
    this.qdel();
  }

  /** Move(): moving a part of a running accelerator shuts it down */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.master?.active) {
      this.master.togglePower(null);
      investigateLog(this, "was moved whilst active; it <font color='red'>powered down</font>.", InvestigateSubject.Singulo);
    }
  }

  override updateIconState() {
    switch (this.constructionState) {
      case PAConstruction.Unsecured:
      case PAConstruction.Unwired:
        this.iconState = `${this.reference ?? ""}`;
        break;
      case PAConstruction.PanelOpen:
        this.iconState = `${this.reference ?? ""}w`;
        break;
      case PAConstruction.Complete:
        this.iconState = this.powered ? `${this.reference ?? ""}p${this.strength ?? ""}` : `${this.reference ?? ""}c`;
        break;
    }
  }

  updateState() {
    this.master?.updateState();
  }

  connectMaster(O: PAControl) {
    if (O.dir !== this.dir) return false;
    this.master = O;
    return true;
  }
}

/** particle_emitter.dm: the three that fire */
export class PAEmitter extends PAPart {
  override type = "/obj/structure/particle_accelerator/particle_emitter";
  fireDelay = 50;
  lastShot = 0;

  setDelay(delay: number) {
    if (delay < 0) return false;
    this.fireDelay = delay;
    return true;
  }

  emitParticle(strength = 0) {
    if (this.lastShot + this.fireDelay > world.time) return false;
    this.lastShot = world.time;
    const T = this.getTurf();
    const P = world.spawn<AcceleratedParticle>(PARTICLE_BY_STRENGTH[strength], T);
    P.dir = this.dir;
    return true;
  }
}
const PARTICLE_BY_STRENGTH = ["/obj/effect/accelerated_particle/weak", "/obj/effect/accelerated_particle", "/obj/effect/accelerated_particle/strong", "/obj/effect/accelerated_particle/powerful"] as const;

/** wires/particle_accelerator.dm */
class PAControlWires extends Wires {
  override holderType = "/obj/machinery/particle_accelerator/control_box";
  override properName = "Particle Accelerator";
  constructor(private readonly C: PAControl) {
    super(C, [WIRE_POWER, WIRE_STRENGTH, WIRE_LIMIT, WIRE_INTERFACE]);
    this.addDuds(2);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.C.constructionState === PAConstruction.PanelOpen;
  }
  override onPulse(wire: string, user: Mob | null) {
    const C = this.C;
    switch (wire) {
      case WIRE_POWER:
        C.togglePower(user);
        break;
      case WIRE_STRENGTH:
        C.addStrength(user);
        break;
      case WIRE_INTERFACE:
        C.interfaceControl = !C.interfaceControl;
        break;
      case WIRE_LIMIT:
        C.visibleMessage(`<b>${escapeHtml(C.name)}</b> makes a large whirring noise.`);
        break;
    }
  }
  override onCut(wire: string, mend: boolean, user: Mob | null) {
    const C = this.C;
    switch (wire) {
      case WIRE_POWER:
        if (C.active === !mend) C.togglePower(user);
        break;
      case WIRE_STRENGTH:
        for (let i = 1; i < 3; i++) C.removeStrength(user);
        break;
      case WIRE_INTERFACE:
        if (!mend) C.interfaceControl = false;
        break;
      case WIRE_LIMIT:
        C.strengthUpperLimit = mend ? 2 : 3;
        if (C.strengthUpperLimit < C.strength) C.removeStrength(user);
        break;
    }
  }
  /** to prevent singulo from pulsing wires */
  override empPulse() {}
}

/** particle_control.dm: the control console */
export class PAControl extends Machinery implements UIHost {
  override type = "/obj/machinery/particle_accelerator/control_box";
  override anchored = false;
  override density = true;
  override usePower = NO_POWER_USE;
  override idlePowerUsage = 500;
  override activePowerUsage = 10000;
  uiKind = "browse";
  uiSize: [number, number] = [420, 300];
  strengthUpperLimit = 2;
  interfaceControl = true;
  connectedParts: PAPart[] = [];
  assembled = false;
  constructionState = PAConstruction.Unsecured;
  active = false;
  strength = 0;
  wires: PAControlWires | null = null;

  override initialize() {
    super.initialize();
    this.wires = new PAControlWires(this);
    this.connectedParts = [];
  }

  override destroy() {
    if (this.active) this.togglePower(null);
    for (const part of this.connectedParts) part.master = null;
    this.connectedParts = [];
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }

  override multitoolAct(user: Mob, I: Item) {
    super.multitoolAct(user, I);
    if (this.constructionState === PAConstruction.PanelOpen) {
      this.wires?.interact(user);
      return true;
    }
    return false;
  }

  updateState() {
    if (this.constructionState < PAConstruction.Complete) {
      this.usePower = NO_POWER_USE;
      this.assembled = false;
      this.active = false;
      for (const part of this.connectedParts) {
        part.strength = null;
        part.powered = false;
        part.updateIcon();
      }
      this.connectedParts = [];
      return;
    }
    if (!this.partScan()) {
      this.usePower = IDLE_POWER_USE;
      this.active = false;
      this.connectedParts = [];
    }
  }

  override updateIconState() {
    if (this.active) this.iconState = "control_boxp1";
    else if (this.usePower) this.iconState = this.assembled ? "control_boxp" : "ucontrol_boxp";
    else {
      switch (this.constructionState) {
        case PAConstruction.Unsecured:
        case PAConstruction.Unwired:
          this.iconState = "control_box";
          break;
        case PAConstruction.PanelOpen:
          this.iconState = "control_boxw";
          break;
        default:
          this.iconState = "control_boxc";
      }
    }
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (this.stat & (BROKEN | NOPOWER) || !(user instanceof Living && user.canUseTopic(this, !(user instanceof Silicon)))) return false;
    if (!this.interfaceControl) {
      user.toChat("<span class='error'>ERROR: Request timed out. Check wire contacts.</span>");
      return true;
    }
    if (params.close) {
      closeUIFor(user, this);
      return true;
    }
    if (params.togglep) {
      if (!this.wires?.isCut(WIRE_POWER)) this.togglePower(user);
    } else if (params.scan) this.partScan();
    else if (params.strengthup) {
      if (!this.wires?.isCut(WIRE_STRENGTH)) this.addStrength(user);
    } else if (params.strengthdown) {
      if (!this.wires?.isCut(WIRE_STRENGTH)) this.removeStrength(user);
    }
    this.updateUsrDialog();
    this.updateIcon();
    return true;
  }

  strengthChange() {
    for (const part of this.connectedParts) {
      part.strength = this.strength;
      part.updateIcon();
    }
  }

  private logStrength(change: "increased" | "decreased", color: string, usr: Mob | null) {
    messageAdmins(`PA Control Computer ${change} to ${this.strength} by ${keyName(usr)} in ${areaCoord(this)}`);
    log(LogCategory.Game, `PA Control Computer ${change} to ${this.strength} by ${keyName(usr)} in ${areaCoord(this)}`);
    investigateLog(this, `${change} to <font color='${color}'>${this.strength}</font> by ${keyName(usr)} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
  }
  addStrength(usr: Mob | null) {
    if (!this.assembled || this.strength >= this.strengthUpperLimit) return;
    this.strength++;
    this.strengthChange();
    this.logStrength("increased", "red", usr);
  }
  removeStrength(usr: Mob | null) {
    if (!this.assembled || this.strength <= 0) return;
    this.strength--;
    this.strengthChange();
    this.logStrength("decreased", "green", usr);
  }

  override powerChange() {
    super.powerChange();
    if (this.stat & NOPOWER) {
      this.active = false;
      this.usePower = NO_POWER_USE;
    } else if (!this.stat && this.constructionState === PAConstruction.Complete) this.usePower = IDLE_POWER_USE;
  }

  override process(seconds: number) {
    super.process(seconds);
    if (!this.active) return undefined;
    // a part is missing!
    if (this.connectedParts.length < 6) {
      investigateLog(this, "lost a connected part; It <font color='red'>powered down</font>.", InvestigateSubject.Singulo);
      this.togglePower(null);
      this.updateIcon();
      return undefined;
    }
    // emit some particles
    for (const PE of this.connectedParts) if (PE instanceof PAEmitter) PE.emitParticle(this.strength);
    return undefined;
  }

  partScan(): boolean {
    // turn() counts degrees anticlockwise, turnDir() clockwise
    const ldir = turnDir(this.dir, 90);
    const rdir = turnDir(this.dir, -90);
    const odir = turnDir(this.dir, 180);
    let T: Turf | null = this.loc?.isTurf() ? (this.loc as Turf) : null;
    this.assembled = false;
    this.criticalMachine = false;
    // locate() in orange(1, src)
    const here = this.getTurf();
    const F = here ? [...world.turfsInRange(here, 1)].flatMap((t) => t.contents).find((c) => c instanceof PAPart && c.isType("/obj/structure/particle_accelerator/fuel_chamber")) : undefined;
    if (!F) return false;
    this.dir = F.dir;
    const dir = this.dir;
    this.connectedParts = [];
    T = stepOf(T, rdir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/fuel_chamber")) return false;
    T = stepOf(T, odir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/end_cap")) return false;
    T = stepOf(stepOf(T, dir), dir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/power_box")) return false;
    T = stepOf(T, dir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/particle_emitter/center")) return false;
    T = stepOf(T, ldir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/particle_emitter/left")) return false;
    T = stepOf(stepOf(T, rdir), rdir);
    if (!this.checkPart(T, "/obj/structure/particle_accelerator/particle_emitter/right")) return false;
    this.assembled = true;
    // Only counts if the PA is actually assembled.
    this.criticalMachine = true;
    return true;
  }

  checkPart(T: Turf | null, type: string) {
    const PA = T?.contents.find((c): c is PAPart => c instanceof PAPart);
    if (PA?.isType(type) && PA.constructionState === PAConstruction.Complete && PA.connectMaster(this)) {
      this.connectedParts.push(PA);
      return true;
    }
    return false;
  }

  togglePower(usr: Mob | null) {
    this.active = !this.active;
    const who = usr ? keyName(usr) : "outside forces";
    investigateLog(this, `turned ${this.active ? "<font color='green'>ON</font>" : "<font color='red'>OFF</font>"} by ${who} at ${areaCoord(this)}`, InvestigateSubject.Singulo);
    messageAdmins(`PA Control Computer turned ${this.active ? "ON" : "OFF"} by ${who} in ${areaCoord(this)}`);
    log(LogCategory.Game, `PA Control Computer turned ${this.active ? "ON" : "OFF"} by ${who} at ${areaCoord(this)}`);
    this.usePower = this.active ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    for (const part of this.connectedParts) {
      part.strength = this.active ? this.strength : null;
      part.powered = this.active;
      part.updateIcon();
    }
    return true;
  }

  /** ui_interact(): the wires through an open panel, the console once it's finished */
  override attackHand(user: Mob) {
    if (this.constructionState === PAConstruction.PanelOpen) {
      this.wires?.interact(user);
      return true;
    }
    if (this.constructionState !== PAConstruction.Complete) return false;
    if ((dist(this, user) > 1 || this.stat & (BROKEN | NOPOWER)) && !(user instanceof Silicon)) {
      closeUIFor(user, this);
      return true;
    }
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData(_user: Mob) {
    const link = (href: Record<string, number>, label: string) => `<a href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify(href))}'>${label}</a>`;
    let dat = "";
    dat += `${link({ close: 1 }, "Close")}<BR><BR>`;
    dat += "<h3>Status</h3>";
    if (!this.assembled) {
      dat += "Unable to detect all parts!<BR>";
      dat += `${link({ scan: 1 }, "Run Scan")}<BR><BR>`;
    } else {
      dat += "All parts in place.<BR><BR>";
      dat += "Power:";
      dat += this.active ? "On<BR>" : "Off <BR>";
      dat += `${link({ togglep: 1 }, "Toggle Power")}<BR><BR>`;
      dat += `Particle Strength: ${this.strength} `;
      dat += `${link({ strengthdown: 1 }, "--")}|${link({ strengthup: 1 }, "++")}<BR><BR>`;
    }
    return { html: dat };
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const line = PA_EXAMINE[this.constructionState];
    if (line) l.push(line);
    return l;
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (paAttackBy(this, W, user)) return true;
    return super.attackBy(W, user, params);
  }

  override blobAct() {
    if (prob(50)) this.qdel();
    return undefined;
  }
}

/** particle.dm */
export class AcceleratedParticle extends Effect {
  override type = "/obj/effect/accelerated_particle";
  override anchored = true;
  override density = false;
  movementRange = 10;
  energy = 10;
  speed = 1;

  override initialize() {
    super.initialize();
    this.addTimer(() => this.move(), 1);
  }

  override bump(A: Atom) {
    if (A instanceof Living) this.toxmob(A);
    else if (A instanceof SingularityGen) A.energy += this.energy;
    else if (A instanceof Singularity) A.energy += this.energy;
    else if (A instanceof Obj && A.isType("/obj/structure/blob")) {
      A.takeDamage(this.energy * 0.6);
      this.movementRange = 0;
    }
    return false;
  }

  override crossed(A: Movable, _oldLoc: Atom | null) {
    if (A instanceof Living) this.toxmob(A);
  }

  override exAct() {
    this.qdel();
  }

  toxmob(M: Living) {
    M.radAct(this.energy * 6);
  }

  /** move(): a blob sets the range to 0 before the decrement, so the particle never stops */
  move() {
    if (this.destroyed) return;
    if (!this.step(this.dir, true)) this.forceMove(stepOf(this.getTurf(), this.dir));
    this.movementRange--;
    if (this.movementRange === 0) this.qdel();
    else this.addTimer(() => this.move(), this.speed);
  }
}

// ======================= tesla =======================
const TESLA_DEFAULT_POWER = 1738260;
const TESLA_MINI_POWER = 869130;
/** Kept for the callers: the original tesla_flags bits */
export const TESLA = { MACHINE_EXPLOSIVE: TESLA_MACHINE_EXPLOSIVE, ALLOW_DUPLICATES: TESLA_ALLOW_DUPLICATES, OBJ_DAMAGE: TESLA_OBJ_DAMAGE, MOB_DAMAGE: TESLA_MOB_DAMAGE, MOB_STUN: TESLA_MOB_STUN } as const;
const THINGS_TO_SHOCK = ["/obj/machinery", "/mob/living", "/obj/structure"] as const;
const BLACKLISTED_TESLA_TYPES = [
  "/obj/machinery/atmospherics",
  "/obj/machinery/power/emitter",
  "/obj/machinery/field/generator",
  "/mob/living/simple_animal",
  "/obj/machinery/particle_accelerator/control_box",
  "/obj/structure/particle_accelerator/fuel_chamber",
  "/obj/structure/particle_accelerator/particle_emitter/center",
  "/obj/structure/particle_accelerator/particle_emitter/left",
  "/obj/structure/particle_accelerator/particle_emitter/right",
  "/obj/structure/particle_accelerator/power_box",
  "/obj/structure/particle_accelerator/end_cap",
  "/obj/machinery/field/containment",
  "/obj/structure/disposalpipe",
  "/obj/structure/disposaloutlet",
  "/obj/machinery/disposal/deliveryChute",
  "/obj/machinery/camera",
  "/obj/structure/sign",
  "/obj/machinery/gateway",
  "/obj/structure/lattice",
  "/obj/structure/grille",
  "/obj/machinery/the_singularitygen/tesla",
  "/obj/structure/frame/machine",
] as const;

/** tesla_zap(): arc to the closest coil, else rod, else living thing, else machine, else blob, else structure, and
 * return the direction it went (the source's own facing if nothing was hit). Bolts under 1000 do nothing */
export function teslaZap(source: Atom, zapRange = 3, power: number, teslaFlags = TESLA_DEFAULT_FLAGS, shockedTargets: Set<Atom> = new Set()): number {
  let ret = source.dir;
  if (power < 1000) return ret;
  let closestDist = 0;
  let closestAtom: Atom | null = null;
  let closestTeslaCoil: TeslaCoil | null = null;
  let closestGroundingRod: GroundingRod | null = null;
  let closestMob: Living | null = null;
  let closestMachine: Machinery | null = null;
  let closestStructure: Structure | null = null;
  let closestBlob: Obj | null = null;
  for (const A of world.oview(source, zapRange + 2)) {
    if (!THINGS_TO_SHOCK.some((t) => A.isType(t)) || BLACKLISTED_TESLA_TYPES.some((t) => A.isType(t))) continue;
    if (!(teslaFlags & TESLA_ALLOW_DUPLICATES) && shockedTargets.has(A)) continue;
    if (A instanceof TeslaCoil) {
      const d = dist(source, A);
      if (d <= zapRange && (d < closestDist || !closestTeslaCoil) && !(A.objFlags & BEING_SHOCKED)) {
        closestDist = d;
        // we use both of these to save on istype and typecasting overhead later on
        closestTeslaCoil = A;
        closestAtom = A;
      }
    } else if (closestTeslaCoil) continue;
    // no need checking these other things
    else if (A instanceof GroundingRod) {
      const d = dist(source, A) - 2;
      if (d <= zapRange && (d < closestDist || !closestGroundingRod)) {
        closestGroundingRod = A;
        closestAtom = A;
        closestDist = d;
      }
    } else if (closestGroundingRod) continue;
    else if (A instanceof Living) {
      const d = dist(source, A);
      if (d <= zapRange && (d < closestDist || !closestMob) && A.stat !== Stat.Dead && !(A.flags1 & TESLA_IGNORE_1)) {
        closestMob = A;
        closestAtom = A;
        closestDist = d;
      }
    } else if (closestMob) continue;
    else if (A instanceof Machinery) {
      const d = dist(source, A);
      if (d <= zapRange && (d < closestDist || !closestMachine) && !(A.objFlags & BEING_SHOCKED)) {
        closestMachine = A;
        closestAtom = A;
        closestDist = d;
      }
    } else if (A.isType("/obj/structure/blob")) {
      // the original measures the blob and the structure against the (absent) coil, not their own kind
      const B = A as Obj;
      const d = dist(source, A);
      if (d <= zapRange && (d < closestDist || !closestTeslaCoil) && !(B.objFlags & BEING_SHOCKED)) {
        closestBlob = B;
        closestAtom = A;
        closestDist = d;
      }
    } else if (closestBlob) continue;
    else if (A instanceof Structure) {
      const d = dist(source, A);
      if (d <= zapRange && (d < closestDist || !closestTeslaCoil) && !(A.objFlags & BEING_SHOCKED)) {
        closestStructure = A;
        closestAtom = A;
        closestDist = d;
      }
    }
  }
  // Alright, we've done our loop, now lets see if was anything interesting in range
  if (closestAtom) {
    beam(source, closestAtom, `lightning${rand(1, 12)}`, "icons/effects/beam", 5, Infinity);
    if (!(teslaFlags & TESLA_ALLOW_DUPLICATES)) shockedTargets.add(closestAtom);
    const zapdir = source.getTurf() && closestAtom.getTurf() ? dirTo(source.x, source.y, closestAtom.x, closestAtom.y) : 0;
    if (zapdir) ret = zapdir;
  }
  if (closestTeslaCoil) closestTeslaCoil.teslaAct(power, teslaFlags, shockedTargets);
  else if (closestGroundingRod) closestGroundingRod.teslaAct(power, teslaFlags, shockedTargets);
  else if (closestMob) {
    const shockDamage = teslaFlags & TESLA_MOB_DAMAGE ? Math.min(Math.round(power / 600), 90) + rand(-5, 5) : 0;
    closestMob.electrocuteAct(shockDamage, source, 1, false, false, true, false, !!(teslaFlags & TESLA_MOB_STUN));
    if (closestMob instanceof Silicon) {
      if (teslaFlags & TESLA_MOB_STUN && teslaFlags & TESLA_MOB_DAMAGE) closestMob.empAct(2);
      // metallic folks bounce it further
      teslaZap(closestMob, 7, power / 1.5, teslaFlags, shockedTargets);
    } else teslaZap(closestMob, 5, power / 1.5, teslaFlags, shockedTargets);
  } else if (closestMachine) closestMachine.teslaAct(power, teslaFlags, shockedTargets);
  else if (closestBlob) closestBlob.teslaAct(power, teslaFlags, shockedTargets);
  else if (closestStructure) closestStructure.teslaAct(power, teslaFlags, shockedTargets);
  return ret;
}
Obj.teslaZap = teslaZap;

export class EnergyBall extends Singularity {
  override type = "/obj/singularity/energy_ball";
  override currentSize = STAGE.TWO;
  override gravPull = 0;
  override energy = 0;
  override dissipateDelay = 5;
  /** attack_tk(): the brain goes, and the body with it */
  override attackTk(user: Mob) {
    if (!(user instanceof Carbon)) return;
    user.toChat("<span class='userdanger'>That was a shockingly dumb idea.</span>");
    const brain = user.getOrganSlot("brain");
    world.ghostize(user, false);
    brain?.qdel();
    user.death();
  }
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
    this.playSound("sound/magic/lightningbolt.ogg", 100, true, 30);
    // TRUE, which is TESLA_MACHINE_EXPLOSIVE
    teslaZap(this, 7, TESLA_DEFAULT_POWER, TESLA_MACHINE_EXPLOSIVE);
    for (const b of this.orbiting) {
      const range = rand(1, Math.max(3, Math.min(this.orbiting.length, 7)));
      teslaZap(b, range, (TESLA_MINI_POWER / 7) * range);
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
  /** The tesla's second stage is its first mini-ball, and each one makes it roam further */
  override startSelfFeeding() {
    this.raiseThresholds();
    this.newMiniBall();
  }
  private raiseThresholds() {
    this.energyToLower = this.energyToRaise - 20;
    this.energyToRaise *= 1.25;
  }
  handleEnergy() {
    if (this.energy >= this.energyToRaise) {
      this.raiseThresholds();
      this.playSound("sound/magic/lightning_chargeup.ogg", 100, true, 30);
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
    log(LogCategory.Attack, `${a.userkey ?? a.name} was dusted by the tesla at ${this.x},${this.y},${this.z}`);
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

/** /datum/wires/tesla_coil: one wire, randomized, and pulsing it zaps */
class TeslaCoilWires extends Wires {
  override holderType = "/obj/machinery/power/tesla_coil";
  // Only one wire don't need blueprints
  override randomize = true;
  constructor(private readonly C: TeslaCoil) {
    super(C, [WIRE_ZAP]);
    this.setup();
  }
  override onPulse(_wire: string) {
    this.C.zap();
  }
}

/** coil.dm: catches tesla bolts for power, a little money and research, and arcs on when pulsed */
export class TeslaCoil extends PowerMachine {
  override type = "/obj/machinery/power/tesla_coil";
  override anchored = false;
  override density = true;
  teslaFlags = TESLA_MOB_DAMAGE | TESLA_OBJ_DAMAGE;
  powerLoss = 2;
  inputPowerMultiplier = 1;
  zapCooldown = 100;
  lastZap = 0;
  /** The icon state prefix: coil, or the research coil's rpcoil */
  iconBase = "coil";
  wires: TeslaCoilWires | null = null;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.wires = new TeslaCoilWires(this);
  }
  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }
  /** RefreshParts(): capacitors raise the power and shorten the zap interval */
  refreshParts() {
    let powerMultiplier = 0;
    this.zapCooldown = 100;
    for (const C of Machinery.componentPartsOf(this)) {
      if (!C.isType("/obj/item/stock_parts/capacitor")) continue;
      const rating = Number(initial(C.type, "rating")) || 1;
      powerMultiplier += rating;
      this.zapCooldown -= rating * 20;
    }
    this.inputPowerMultiplier = powerMultiplier;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (dist(this, user) <= 1 || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Power generation at <b>${this.inputPowerMultiplier * 100}%</b>.<br>Shock interval at <b>${this.zapCooldown * 0.1}</b> seconds.</span>`);
    return l;
  }
  /** on_construction() */
  onConstruction() {
    if (this.anchored) this.connectToNetwork();
  }
  /** default_unfasten_wrench(): the icon follows, and it joins or leaves the grid */
  override async defaultUnfastenWrench(user: Mob, I: Item, time = 20) {
    const r = await super.defaultUnfastenWrench(user, I, time);
    if (r === SUCCESSFUL_UNFASTEN) {
      this.iconState = this.panelOpen ? `${this.iconBase}_open${this.anchored ? 1 : 0}` : `${this.iconBase}${this.anchored ? 1 : 0}`;
      if (this.anchored) this.connectToNetwork();
      else this.disconnectFromNetwork();
      const T = this.getTurf();
      if (T) updateCableIconsOnTurf(T);
    }
    return r;
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    const a = this.anchored ? 1 : 0;
    if (this.defaultDeconstructionScrewdriver(user, `${this.iconBase}_open${a}`, `${this.iconBase}${a}`, W)) return true;
    if (await this.defaultUnfastenWrench(user, W)) return true;
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    if (isWireTool(W) && this.panelOpen) {
      this.wires?.interact(user);
      return true;
    }
    return super.attackBy(W, user, params);
  }
  override screwdriverAct() {
    return false;
  }
  override crowbarAct() {
    return false;
  }
  override async wrenchAct() {
    return false;
  }
  /** What a bolt pays out to engineering and research, at most */
  protected payoutCap = 1;
  protected hitState = "coilhit";
  /** tesla_act(): power for the grid (all of it when unconnected), the bolt passed on, and whoever's strapped on fried */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    if (!this.anchored || this.panelOpen) return super.teslaAct(power, teslaFlags, shockedTargets);
    this.objFlags |= BEING_SHOCKED;
    // don't lose arc power when it's not connected to anything
    const powerProduced = this.powernet ? power / this.powerLoss : power;
    this.addAvail(powerProduced * this.inputPowerMultiplier);
    this.flick(this.hitState);
    this.playSound("sound/magic/lightningshock.ogg", 100, true, 5);
    teslaZap(this, 5, powerProduced, teslaFlags, shockedTargets);
    adjustDepartment(Department.Engineering, Math.min(powerProduced, this.payoutCap));
    // linked_techweb: the science techweb
    SSresearch.scienceTech.addPointType(TECHWEB_POINT_TYPE_DEFAULT, Math.min(powerProduced, this.payoutCap));
    this.addTimer(() => this.resetShocked(), 10);
    this.teslaBuckleCheck(power);
  }
  /** zap(): half the grid's power arcs out, on a cooldown */
  zap() {
    if (this.lastZap + this.zapCooldown > world.time || !this.powernet) return false;
    this.lastZap = world.time;
    const coeff = Math.max(20 - (this.inputPowerMultiplier - 1) * 3, 10);
    const power = this.powernet.avail / 2;
    this.addLoad(power);
    this.playSound("sound/magic/lightningshock.ogg", 100, true, 5);
    teslaZap(this, 10, power / (coeff / 2), this.teslaFlags);
    this.teslaBuckleCheck(power / (coeff / 2));
    return true;
  }
}

/** The Tesla Corona Analyzer: loses more of the bolt, pays out more */
export class ResearchTeslaCoil extends TeslaCoil {
  override type = "/obj/machinery/power/tesla_coil/research";
  override powerLoss = 20;
  override iconBase = "rpcoil";
  protected override payoutCap = 3;
  protected override hitState = "rpcoilhit";
}

/** grounding_rod: soaks the bolts that come its way and keeps the energy ball from dusting people nearby */
export class GroundingRod extends PowerMachine {
  override type = "/obj/machinery/power/grounding_rod";
  override anchored = false;
  override density = true;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
  }
  override async defaultUnfastenWrench(user: Mob, I: Item, time = 20) {
    const r = await super.defaultUnfastenWrench(user, I, time);
    if (r === SUCCESSFUL_UNFASTEN) this.iconState = this.panelOpen ? `grounding_rod_open${this.anchored ? 1 : 0}` : `grounding_rod${this.anchored ? 1 : 0}`;
    return r;
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    const a = this.anchored ? 1 : 0;
    if (this.defaultDeconstructionScrewdriver(user, `grounding_rod_open${a}`, `grounding_rod${a}`, W)) return true;
    if (await this.defaultUnfastenWrench(user, W)) return true;
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    return super.attackBy(W, user, params);
  }
  override screwdriverAct() {
    return false;
  }
  override crowbarAct() {
    return false;
  }
  override async wrenchAct() {
    return false;
  }
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    if (this.anchored && !this.panelOpen) {
      this.flick("grounding_rodhit");
      this.teslaBuckleCheck(power);
    } else super.teslaAct(power, teslaFlags, shockedTargets);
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
/**
 * The BoH tear, from boh_tear.dm: a stationary singularity with a really high gravitational pull, collapsing five
 * seconds after it opens. What it swallows is kept (moved to nullspace with it) for ten minutes so admins may retrieve it
 */
export class BohTear extends Singularity {
  override type = "/obj/singularity/boh_tear";
  /** ghosts: read by retrieve_consumed_items(), though nothing ever adds to it */
  ghosts: Mob[] = [];
  oldLoc: Atom | null = null;

  override initialize() {
    super.initialize();
    this.oldLoc = this.loc;
    this.addTimer(() => this.forceMove(null), 50); // moveToNullspace(): vanishes after 5 seconds
    this.addTimer(() => this.qdel(), 6000);
  }

  /** retrieve_consumed_items() */
  retrieveConsumedItems() {
    for (const content of [...this.contents]) {
      if (!(content instanceof Movable)) continue;
      content.forceMove(this.oldLoc);
      if (!(content instanceof MobBase)) continue;
      const M = content;
      if (!M.mind) continue;
      for (const ghost of [...this.ghosts]) {
        if (ghost.mind !== M.mind) continue;
        this.ghosts.splice(this.ghosts.indexOf(ghost), 1);
        const G = ghost as Mob & { canReenter: boolean; reenterCorpse(): boolean };
        G.canReenter = true;
        G.reenterCorpse();
        break;
      }
    }
    this.qdel();
  }

  override process(): unknown {
    if (this.destroyed) return PROCESS_KILL;
    this.eat();
    return undefined;
  }

  override consume(A: Atom) {
    if (A.isTurf()) {
      A.singularityAct(this.currentSize, this);
      return;
    }
    if (!(A instanceof Movable)) return;
    if (A instanceof Living) {
      const T = this.getTurf();
      investigateLog(this, `(${keyName(A)}) has been consumed by the BoH tear at ${areaCoord(T)}.`, InvestigateSubject.Singulo);
      A.ghostize(false);
    } else if (!(A instanceof Obj)) return;
    A.forceMove(this);
  }

  override adminSetup() {
    const T = this.getTurf();
    messageAdminsHtml(`A BoH tear has been created at ${adminVerboseJmp(T)}. ${adminRetrieveBohItems(this)}`);
    investigateLog(this, `was created at ${areaCoord(T)}.`, InvestigateSubject.Singulo);
  }

  override attackTk(user: Mob) {
    if (!(user instanceof Living)) return;
    user.toChat("<span class='userdanger'>You don't feel like you are real anymore.</span>");
    user.dustAnimation();
    user.spawnDust();
    this.addTimer(() => this.consume(user), 5);
  }
}

registerType("/obj/singularity", Singularity);
registerType("/obj/singularity/boh_tear", BohTear);
registerType("/obj/singularity/energy_ball", EnergyBall);
registerType("/obj/machinery/the_singularitygen", SingularityGen);
registerType("/obj/structure/particle_accelerator", PAPart);
registerType("/obj/structure/particle_accelerator/particle_emitter", PAEmitter);
registerType("/obj/machinery/particle_accelerator/control_box", PAControl);
registerType("/obj/effect/accelerated_particle", AcceleratedParticle);
registerType("/obj/machinery/power/tesla_coil", TeslaCoil);
registerType("/obj/machinery/power/tesla_coil/research", ResearchTeslaCoil);
registerType("/obj/machinery/power/grounding_rod", GroundingRod);
