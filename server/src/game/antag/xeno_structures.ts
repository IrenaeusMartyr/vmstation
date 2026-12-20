// The hive's structures and creatures (game/objects/structures/aliens.dm, beds_chairs/alien_nest.dm,
// mob/living/carbon/alien/special/facehugger.dm, the royal parasite in humanoid/queen.dm and the neurotoxin spit).
// Resin walls and membranes, weeds that spread from their nodes, eggs that grow facehuggers and burst when prey comes
// near, and nests that hold hosts. A facehugger leaps at an unprotected face and leaves an embryo behind.
import { Mask } from "../items/clothing_speech";
import { ProximityMonitor } from "../effects/proximity";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { distance, type Movable, type ThrownThing } from "../../engine/movable";
import { Stat, type Mob, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Bed } from "../objects/beds";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { getBodypart, BODYPART_ROBOTIC } from "../mobs/bodyparts";
import { getOrganByType } from "../medical/organs";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";
import { usePlasma } from "./xeno_organs";
import type { Overlay } from "@vmstation/shared";
import { initial } from "../../engine/typetree";
import { airUpdate,  moveUpdateAir } from "../atmos/air";
import { NODECONSTRUCT_1 } from "../../engine/obj";

const isAlien = (m: Atom | null | undefined) => !!m?.isType("/mob/living/carbon/alien");
const hasVessel = (m: Atom) => m instanceof Carbon && !!getOrganByType(m, "/obj/item/organ/alien/plasmavessel");

// ---- /obj/structure/alien ----

/** Alien structures shrug off brute in melee but burn easily */
export class AlienStructure extends Structure {
  override type = "/obj/structure/alien";
  /** run_obj_armor() */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Structure["takeDamage"]>[2] = "melee", sound = true): number {
    if (flag === "melee") amount *= damageType === "brute" ? 0.25 : 2;
    return super.takeDamage(amount, damageType, flag, sound);
  }
  override playAttackSound(amount: number, damageType: "brute" | "burn" = "brute") {
    if (damageType === "brute") this.playSound(amount ? "sound/effects/attackblob.ogg" : "sound/weapons/tap.ogg", amount ? 100 : 50, true);
    else if (amount) this.playSound("sound/items/welder.ogg", 100, true);
  }
}

/** A gelatinous mound with a corpse in it */
export class Gelpod extends AlienStructure {
  override type = "/obj/structure/alien/gelpod";
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/effect/mob_spawn/human/corpse/damaged", this.getTurf());
    this.qdel();
  }
}

/** Resin walls and membranes: dense, and walls block sight */
export class Resin extends AlienStructure {
  override type = "/obj/structure/alien/resin";
  override density = true;
  override anchored = true;
  resintype: string | null = null;
  override initialize() {
    super.initialize();
    airUpdate(this);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    moveUpdateAir(this, oldLoc);
  }
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  /** CanPass(): only while it is dense */
  override canPass(): boolean {
    return !this.density;
  }
  /** BlockSuperconductivity(): resin walls hold the heat in */
  blockSuperconductivity() {
    return this.isType("/obj/structure/alien/resin/wall");
  }
}

// ---- weeds ----

const NODERANGE = 3;
const WEED_BLACKLIST = ["/turf/open/space", "/turf/open/chasm", "/turf/open/lava"];

export class Weeds extends AlienStructure {
  /** Its sprite is centred on the tile by its offsets */
  protected override shuttleRotateOffset() {}
  override type = "/obj/structure/alien/weeds";
  override anchored = true;
  override density = false;
  lastExpand = 0;
  growthCooldownLow = 15000;
  growthCooldownHigh = 20000;
  override initialize() {
    // The sheets are 40 pixels wide
    this.pixelX = this.pixelY = -4;
    if (!this.isType("/obj/structure/alien/weeds/node")) this.icon = `icons/obj/smooth_structures/alien/weeds${rand(1, 3)}`;
    super.initialize();
    this.lastExpand = world.time + rand(this.growthCooldownLow, this.growthCooldownHigh);
  }
  /** expand(): onto every air-connected neighbour without weeds */
  expand(): boolean {
    const U = this.getTurf();
    if (!U || WEED_BLACKLIST.some((p) => U.isType(p))) {
      this.qdel();
      return false;
    }
    for (const T of [...(U.atmosAdjacentTurfs ?? [])]) {
      if (T.contents.some((c) => c.isType("/obj/structure/alien/weeds"))) continue;
      if (WEED_BLACKLIST.some((p) => T.isType(p))) continue;
      world.spawn("/obj/structure/alien/weeds", T);
    }
    return true;
  }
  /** temperature_expose(): it burns over 300K */
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > 300) this.takeDamage(5, "burn", "fire", false);
  }
}

/** The glowing node weeds spread from */
export class WeedNode extends Weeds {
  override type = "/obj/structure/alien/weeds/node";
  lonRange = 4;
  nodeRange = NODERANGE;
  override initialize() {
    this.icon = "icons/obj/smooth_structures/alien/weednode";
    super.initialize();
    this.lightRange = this.lonRange;
    this.lightPower = 0.5;
    this.lightColor = "#6496FA";
    const W = this.loc?.contents.find((c) => c instanceof Weeds && c !== this);
    if (W) W.qdel();
    this.addTimer(() => this.process(), 2000);
  }
  /** process(): every weed in range that is due grows */
  process() {
    if (this.destroyed) return;
    for (const W of world.inRange(this, this.nodeRange)) {
      if (!(W instanceof Weeds) || W.lastExpand > world.time) continue;
      if (W.expand()) W.lastExpand = world.time + rand(W.growthCooldownLow, W.growthCooldownHigh);
    }
    this.addTimer(() => this.process(), 2000);
  }
}

// ---- eggs ----

const BURST = "burst", GROWING = "growing", GROWN = "grown";
const MIN_GROWTH_TIME = 90000, MAX_GROWTH_TIME = 150000;

export class AlienEgg extends AlienStructure {
  override type = "/obj/structure/alien/egg";
  override density = false;
  override anchored = true;
  baseIcon = "egg";
  status = GROWING;
  child: Facehugger | null = null;
  proximityMonitor: ProximityMonitor | null = null;
  override initialize() {
    if (this.isType("/obj/structure/alien/egg/grown")) this.status = GROWN;
    if (this.isType("/obj/structure/alien/egg/burst")) this.status = BURST;
    super.initialize();
    this.updateIcon();
    if (this.status === GROWING || this.status === GROWN) this.child = world.spawn<Facehugger>("/obj/item/clothing/mask/facehugger", this);
    if (this.status === GROWING) this.addTimer(() => this.grow(), rand(MIN_GROWTH_TIME, MAX_GROWTH_TIME));
    this.proximityMonitor = new ProximityMonitor(this, this.status === GROWN ? 1 : 0);
    if (this.status === BURST) this.objIntegrity = this.integrityFailure;
  }
  override destroy() {
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    super.destroy();
  }
  override updateIconState() {
    this.iconState = this.status === GROWING ? `${this.baseIcon}_growing` : this.status === GROWN ? this.baseIcon : `${this.baseIcon}_hatched`;
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    if (hasVessel(user)) {
      switch (this.status) {
        case BURST:
          user.toChat("<span class='notice'>You clear the hatched egg.</span>");
          this.playSound("sound/effects/attackblob.ogg", 100, true);
          this.qdel();
          return true;
        case GROWING:
          user.toChat("<span class='notice'>The child is not developed yet.</span>");
          return true;
        case GROWN:
          user.toChat("<span class='notice'>You retrieve the child.</span>");
          this.burst(false);
          return true;
      }
    }
    user.toChat("<span class='notice'>It feels slimy.</span>");
    user.changeNextMove(800);
    return true;
  }
  grow() {
    this.status = GROWN;
    this.updateIcon();
    this.proximityMonitor?.setRange(1);
  }
  /** Burst(): drops (and with kill, kills) the hugger inside */
  burst(kill = true) {
    if (this.status !== GROWN && this.status !== GROWING) return;
    this.proximityMonitor?.setRange(0);
    this.status = BURST;
    this.updateIcon();
    this.flick("egg_opening");
    this.addTimer(() => this.finishBursting(kill), 1500);
  }
  finishBursting(kill = true) {
    const child = this.child;
    if (!child) return;
    child.forceMove(this.getTurf());
    if (kill) child.die();
    else for (const M of world.inRange(this, 1)) if (M instanceof Living && canHug(M)) {
      child.leap(M);
      break;
    }
  }
  /** obj_break() */
  override objBreak() {
    if (this.status !== BURST) this.burst(true);
  }
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > 500) this.takeDamage(5, "burn", "fire", false);
  }
  /** HasProximity(): grown eggs burst for prey without an embryo */
  override hasProximity(AM: Movable) {
    if (this.status !== GROWN || !(AM instanceof Living) || !canHug(AM)) return;
    if (AM.stat === Stat.Conscious && getOrganByType(AM as Carbon, "/obj/item/organ/body_egg/alien_embryo")) return;
    this.burst(false);
  }
}

// ---- nests ----

const LYING_MOB_LAYER = 3.8;
const BELOW_MOB_LAYER = 3.7;
/** An alien nest: only aliens can put someone in it, and getting out alone takes two minutes */
export class AlienNest extends Bed {
  override type = "/obj/structure/bed/nest";
  override userBuckleMob(M: Mob, user: Mob): boolean {
    if (distance(user, this) > 1 || M.loc !== this.loc || user.incapacitated() || M.buckledTo) return false;
    if (hasVessel(M) || !hasVessel(user)) return false;
    this.unbuckleAllMobs();
    if (!this.buckleMob(M)) return false;
    M.visibleMessage(`${e(user.name)} secretes a thick vile goo, securing ${e(M.name)} into ${e(this.name)}!`, `<span class='danger'>${e(user.name)} drenches you in a foul-smelling resin, trapping you in ${e(this.name)}!</span>`, "<span class='italics'>You hear squelching...</span>");
    return true;
  }
  override userUnbuckleMob(_M: Mob, user: Mob): Mob | null {
    void this.pullFree(user);
    return null;
  }
  /** Breaking a nest releases everyone in it, because it isn't holding them down any more */
  private async pullFree(user: Mob) {
    const heard = "<span class='italics'>You hear squelching...</span>";
    for (const M of [...this.buckledMobs] as Living[]) {
      const m = e(M.name), u = e(user.name);
      if (hasVessel(user)) {
        this.unbuckleMob(M);
        world.events.emit("touched", this, user, null);
        return;
      }
      if (M !== user) M.visibleMessage(`${u} pulls ${m} free from the sticky nest!`, `<span class='notice'>${u} pulls you free from the gelatinous resin.</span>`, heard);
      else {
        M.visibleMessage(`<span class='warning'>${m} struggles to break free from the gelatinous resin!</span>`, "<span class='notice'>You struggle to break free from the gelatinous resin... (Stay still for two minutes.)</span>", heard);
        if (!(await M.doAfter(120000, this, { needHands: false }))) {
          if (M.buckledTo) M.toChat("<span class='warning'>You fail to unbuckle yourself!</span>");
          return;
        }
        if (!M.buckledTo) return;
        M.visibleMessage(`<span class='warning'>${m} breaks free from the gelatinous resin!</span>`, "<span class='notice'>You break free from the gelatinous resin!</span>", heard);
      }
      this.unbuckleMob(M);
      world.events.emit("touched", this, user, null);
    }
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...(this.hasBuckledMobs() ? [{ icon: "icons/mob/alien", state: "nestoverlay", over: LYING_MOB_LAYER }] : [])];
  }
  override postBuckleMob(M: Mob) {
    M.pixelY = 0;
    M.pixelX = Number(initial(M.type, "pixelX") ?? 0) + 2;
    M.layer = BELOW_MOB_LAYER;
    this.updateIcon();
  }
  override postUnbuckleMob(M: Mob) {
    const L = M as Living;
    L.pixelX = L.getStandardPixelXOffset(L.lying);
    L.pixelY = L.getStandardPixelYOffset(L.lying);
    L.layer = Number(initial(L.type, "layer") ?? 4);
    this.updateIcon();
  }
  /** attack_alien(): they reach in, unless they mean harm */
  override attackAlien(user: Mob) {
    if (user.intent !== Intent.Harm) this.attackHand(user);
    else super.attackAlien(user);
  }
  override playAttackSound(_amount: number, damageType: "brute" | "burn" = "brute") {
    this.playSound(damageType === "brute" ? "sound/effects/attackblob.ogg" : "sound/items/welder.ogg", 100, true);
  }
}

// ---- the facehugger (facehugger.dm) ----

const MIN_IMPREGNATION_TIME = 10000, MAX_IMPREGNATION_TIME = 15000;
const MIN_ACTIVE_TIME = 20000, MAX_ACTIVE_TIME = 40000;

/** CanHug() */
export function canHug(M: Atom): boolean {
  if (!(M instanceof Living) || M.stat === Stat.Dead) return false;
  if (M instanceof Carbon && getOrganByType(M, "/obj/item/organ/alien/hivenode")) return false;
  if (M.isType("/mob/living/carbon/monkey")) return true;
  if (M instanceof Human && !((M.species as { noEquip?: string[] }).noEquip ?? []).includes("wear_mask")) return !M.isMouthCovered(true);
  return false;
}

export class Facehugger extends Mask {
  override type = "/obj/item/clothing/mask/facehugger";
  /** UNCONSCIOUS is the idle state */
  huggerStat = Stat.Conscious;
  sterile = false;
  real = true;
  strength = 5;
  attached = 0;
  baseState = "facehugger";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/clothing/mask/facehugger/dead") || this.isType("/obj/item/clothing/mask/facehugger/impregnated")) this.huggerStat = Stat.Dead;
    if (this.isType("/obj/item/clothing/mask/facehugger/lamarr")) this.sterile = true;
  }
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Item["takeDamage"]>[2] = "melee", sound = true): number {
    const r = super.takeDamage(amount, damageType, flag, sound);
    if (this.objIntegrity < 90) this.die();
    return r;
  }
  /** attackby(): whatever hits it is an attack on it */
  override attackBy(O: Item, user: Mob) {
    user.changeNextMove(800);
    this.takeDamage(O.force, O.damtype === "fire" ? "burn" : "brute", "melee");
    return true;
  }
  /** attack_hand(): a live one leaps at whoever reaches for it, unless they're an alien */
  override attackHand(user: Mob) {
    if (this.huggerStat === Stat.Conscious && !this.sterile && !isAlien(user) && user instanceof Living && this.leap(user)) return true;
    return super.attackHand(user);
  }
  override attack(M: Mob, user: Mob) {
    super.attack(M, user);
    const T = M.getTurf();
    if (T && user.unequip(this, true)) {
      this.forceMove(T);
      if (M instanceof Living) this.leap(M);
    }
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!this.real) return out;
    if (this.huggerStat === Stat.Dead || this.huggerStat === Stat.Unconscious) out.push(`<span class='boldannounce'>${e(this.name)} is not moving.</span>`);
    else out.push(`<span class='boldannounce'>${e(this.name)} seems to be active!</span>`);
    if (this.sterile) out.push("<span class='boldannounce'>It looks like the proboscis has been removed.</span>");
    return out;
  }
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > 300) this.die();
  }
  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot === "wear_mask" && M instanceof Living) this.attach(M);
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    this.hasProximity(AM);
  }
  /** on_found(): searching a pocket with one in it */
  onFound(finder: Mob) {
    if (this.huggerStat === Stat.Conscious && finder instanceof Living) return this.hasProximity(finder);
    return false;
  }
  /** HasProximity(): from Crossed() and being found, as the hugger has no monitor of its own */
  override hasProximity(AM: Atom) {
    if (canHug(AM) && AM instanceof Living && this.adjacent(AM)) return this.leap(AM);
    return false;
  }
  /** throw_at(): a live one flies with its thrown sprite */
  override throwAt(...args: Parameters<Movable["throwAt"]>): boolean {
    if (!super.throwAt(...args)) return false;
    if (this.huggerStat !== Stat.Conscious) return true;
    this.iconState = `${this.baseState}_thrown`;
    this.addTimer(() => {
      if (this.iconState === `${this.baseState}_thrown`) this.iconState = this.baseState;
    }, 1500);
    return true;
  }
  /** throw_impact(): conscious, it leaps at whatever it hit */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    super.throwImpact(hit, TT);
    if (this.huggerStat === Stat.Conscious) {
      this.iconState = this.baseState;
      if (hit instanceof Living) this.leap(hit);
    }
    return false;
  }
  /** valid_to_attach(): carbons other than aliens and devils, with a head and no hive node or embryo */
  validToAttach(M: Living): boolean {
    if (this.huggerStat !== Stat.Conscious || this.attached) return false;
    if (!(M instanceof Carbon)) return false;
    if (isAlien(M) || M.isType("/mob/living/carbon/true_devil")) return false;
    if (!getBodypart(M, "head")) return false;
    if (getOrganByType(M, "/obj/item/organ/alien/hivenode") || getOrganByType(M, "/obj/item/organ/body_egg/alien_embryo")) return false;
    return true;
  }
  /** Leap(): at the face, tearing off any mask; a helmet over the mouth stops it dead */
  leap(M: Living): boolean {
    if (!this.validToAttach(M)) return false;
    const mask = M.getSlot("wear_mask");
    if (mask instanceof Facehugger) return false;
    M.visibleMessage(`<span class='danger'>${e(this.name)} leaps at ${e(M.name)}'s face!</span>`, `<span class='userdanger'>${e(this.name)} leaps at your face!</span>`);
    if (M instanceof Human && M.isMouthCovered(true)) {
      const helmet = M.slots.head;
      M.visibleMessage(`<span class='danger'>${e(this.name)} smashes against ${e(M.name)}'s ${e(helmet?.name ?? "helmet")}!</span>`, `<span class='userdanger'>${e(this.name)} smashes against your ${e(helmet?.name ?? "helmet")}!</span>`);
      this.die();
      return false;
    }
    if (mask && M.unequip(mask, true)) {
      mask.forceMove(M.getTurf());
      M.visibleMessage(`<span class='danger'>${e(this.name)} tears ${e(mask.name)} off of ${e(M.name)}'s face!</span>`, `<span class='userdanger'>${e(this.name)} tears ${e(mask.name)} off of your face!</span>`);
    }
    if (this.loc && (this.loc as Mob).unequip) (this.loc as Mob).unequip?.(this, true);
    const eq = (M as Living & { equipToSlot?(i: Item, s: string, force?: boolean): boolean }).equipToSlot;
    if (!eq || !eq.call(M, this, "wear_mask", true)) this.attach(M);
    return true;
  }
  attach(M: Living) {
    if (!this.validToAttach(M)) return;
    this.attached++;
    // Detach once it no longer needs to be attached
    this.addTimer(() => (this.attached = 0), MAX_IMPREGNATION_TIME);
    if (!this.sterile) {
      // Done here so that humans in helmets take damage
      M.adjustBruteLoss(this.strength);
      M.unconscious(MAX_IMPREGNATION_TIME / 0.3);
    }
    // So it doesn't jump the people that tear it off
    this.goIdle();
    this.addTimer(() => this.impregnate(M), rand(MIN_IMPREGNATION_TIME, MAX_IMPREGNATION_TIME));
  }
  impregnate(target: Living) {
    if (!target || target.stat === Stat.Dead) return;
    if (target.getSlot("wear_mask") !== this) return;
    if (!this.sterile) {
      target.visibleMessage(`<span class='danger'>${e(this.name)} falls limp after violating ${e(target.name)}'s face!</span>`, `<span class='userdanger'>${e(this.name)} falls limp after violating your face!</span>`);
      this.die();
      this.iconState = `${this.baseState}_impregnated`;
      const LC = target instanceof Carbon ? getBodypart(target, "chest") : null;
      if ((!LC || LC.status !== BODYPART_ROBOTIC) && target instanceof Carbon && !getOrganByType(target, "/obj/item/organ/body_egg/alien_embryo")) {
        world.spawn("/obj/item/organ/body_egg/alien_embryo", target);
        const loc = target.getTurf();
        log(LogCategory.Game, `${target.userkey ?? "npc"}/${target.realName} was impregnated by a facehugger at ${loc?.x},${loc?.y},${loc?.z}`);
      }
    } else target.visibleMessage(`<span class='danger'>${e(this.name)} violates ${e(target.name)}'s face!</span>`, `<span class='userdanger'>${e(this.name)} violates your face!</span>`);
  }
  goActive() {
    if (this.huggerStat === Stat.Dead || this.huggerStat === Stat.Conscious) return;
    this.huggerStat = Stat.Conscious;
    this.iconState = this.baseState;
  }
  goIdle() {
    if (this.huggerStat === Stat.Dead || this.huggerStat === Stat.Unconscious) return;
    this.huggerStat = Stat.Unconscious;
    this.iconState = `${this.baseState}_inactive`;
    this.addTimer(() => this.goActive(), rand(MIN_ACTIVE_TIME, MAX_ACTIVE_TIME));
  }
  die() {
    if (this.huggerStat === Stat.Dead) return;
    this.iconState = `${this.baseState}_dead`;
    this.itemState = "facehugger_inactive";
    this.huggerStat = Stat.Dead;
    this.visibleMessage(`<span class='danger'>${e(this.name)} curls up into a ball!</span>`);
  }
}

// ---- the royal parasite (queen.dm) ----

export class QueenPromote extends Item {
  override type = "/obj/item/queenpromote";
  override initialize() {
    super.initialize();
    (this as Item & { nodrop?: boolean }).nodrop = true;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    // DROPDEL
    this.qdel();
  }
  override attack(M: Mob, user: Mob) {
    if (!M.isType("/mob/living/carbon/alien/humanoid") || M.isType("/mob/living/carbon/alien/humanoid/royal")) {
      user.toChat("<span class='noticealien'>You may only use this with your adult, non-royal children!</span>");
      return;
    }
    if (getAlienType("/mob/living/carbon/alien/humanoid/royal/praetorian")) {
      user.toChat("<span class='noticealien'>You already have a Praetorian!</span>");
      return;
    }
    const A = M as Living;
    if (A.stat === Stat.Conscious && A.userkey) {
      if (!(user instanceof Carbon) || !usePlasma(user, 500)) {
        user.toChat("<span class='noticealien'>You must have 500 plasma stored to use this!</span>");
        return;
      }
      A.toChat("<span class='noticealien'>The queen has granted you a promotion to Praetorian!</span>");
      user.visibleMessage(`<span class='alertalien'>${e(A.name)} begins to expand, twist and contort!</span>`);
      const newPrae = world.spawn<Living>("/mob/living/carbon/alien/humanoid/royal/praetorian", A.loc);
      const p = A.client;
      if (p) p.setMob(newPrae);
      else newPrae.userkey = A.userkey;
      A.qdel();
      this.qdel();
    } else user.toChat("<span class='warning'>This child must be alert and responsive to become a Praetorian!</span>");
  }
  override attackSelf(user: Mob) {
    user.toChat(`<span class='noticealien'>You discard ${e(this.name)}.</span>`);
    this.qdel();
  }
}

/** get_alien_type(): a living, played alien of that kind */
export function getAlienType(path: string): Living | null {
  for (const A of world.mobs) {
    if (!(A instanceof Living) || !A.isType("/mob/living/carbon/alien/humanoid") || !A.isType(path)) continue;
    if (!A.userkey || A.stat === Stat.Dead) continue;
    return A;
  }
  return null;
}

registerType("/obj/structure/alien", AlienStructure);
registerType("/obj/structure/alien/gelpod", Gelpod);
registerType("/obj/structure/alien/resin", Resin);
registerType("/obj/structure/alien/weeds", Weeds);
registerType("/obj/structure/alien/weeds/node", WeedNode);
registerType("/obj/structure/alien/egg", AlienEgg);
registerType("/obj/structure/bed/nest", AlienNest);
registerType("/obj/item/clothing/mask/facehugger", Facehugger);
registerType("/obj/item/queenpromote", QueenPromote);

void pick;
void (null as Turf | null);
