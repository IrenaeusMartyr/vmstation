// Everyday gear that was just sitting there doing nothing: medical stacks, fire extinguishers, paper bins,
// implanters, energy swords, two-handed weapons, lighters + cigarettes, the bike horn, pinpointers, the GPS,
// mesons/thermals, monkey cubes, crayons and stethoscopes. Each one a little port of its original .dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat, Intent, Mob, NODROP } from "../../engine/mob";
import type { Mind } from "../mind";
import { dirTo, turnDir } from "@vmstation/shared";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { OpenTurf } from "../turfs/turfs";
import { newtonianMove } from "../mobs/spacemove";
import { Item, SuicideDamage } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Stack } from "./items";
import { Snack } from "../reagents/containers";
import { Living } from "../mobs/living";
import { Carbon, Human, SLOT_FLAG } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { getOrgan } from "../medical/organs";
import { limbDamage, healLimb } from "../mobs/limbs";
import { log, LogCategory } from "../../log";
import { pick, pTheir, pTheyre } from "../util";
import { getBodypart } from "../mobs/bodyparts";
import { registerUI } from "../ui";

// ---- bruise packs, ointment, gauze (stacks/medical.dm) ----
const MED_ZONES: Record<string, string> = { eyes: "head", mouth: "head", groin: "chest", l_hand: "l_arm", r_hand: "r_arm", l_foot: "l_leg", r_foot: "r_leg" };
const MED_PART_NAMES: Record<string, string> = { head: "head", chest: "chest", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" };
export class MedicalStack extends Stack {
  override type = "/obj/item/stack/medical";
  healBrute = 0;
  healBurn = 0;
  stopBleeding = 0;
  selfDelay = 50;
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Living) || !target.canInject(user, true)) return;
    if (target === user) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts to apply the ${escapeHtml(this.name)} on themself...</span>`, `<span class='notice'>You begin applying the ${escapeHtml(this.name)} on yourself...</span>`);
      if (!(await user.doAfter(this.selfDelay, target)) || !target.canInject(user, true)) return;
    }
    if (this.heal(target, user)) {
      log(LogCategory.Attack, `${user.ckey}/${user.name} healed ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
      this.use(1);
    }
  }
  heal(m: Living, user: Mob): boolean {
    const e = escapeHtml;
    if (this.isType("/obj/item/stack/medical/gauze")) {
      if (m instanceof Human && !m.bleedsuppress && m.bleedRate) {
        m.suppressBloodloss(this.stopBleeding);
        user.toChat(`<span class='notice'>You stop the bleeding of ${e(m.name)}!</span>`);
        return true;
      }
      user.toChat(`<span class='warning'>You can not use the ${e(this.name)} on ${e(m.name)}!</span>`);
      return false;
    }
    if (m.stat === Stat.Dead) {
      user.toChat(`<span class='warning'> ${e(m.name)} is dead! You can not help them.</span>`);
      return false;
    }
    if (this.healBrute && m.isType("/mob/living/simple_animal")) {
      const critter = m as Living & { healable?: boolean | number; maxHealth: number };
      if (critter.healable === false || critter.healable === 0) {
        user.toChat(`<span class='warning'> You cannot use the ${e(this.name)} on ${e(m.name)}!</span>`);
        return false;
      }
      if (m.health >= critter.maxHealth) {
        user.toChat(`<span class='notice'> ${e(m.name)} is at full health.</span>`);
        return false;
      }
      user.visibleMessage(`<span class='green'>${e(user.name)} applies the ${e(this.name)} on ${e(m.name)}.</span>`, `<span class='green'>You apply the ${e(this.name)} on ${e(m.name)}.</span>`);
      m.adjustBruteLoss(-this.healBrute / 2);
      return true;
    }
    if (m.isType("/mob/living/carbon")) return this.healCarbon(m, user, this.healBrute, this.healBurn);
    user.toChat(`<span class='warning'>You can't heal ${e(m.name)} with the ${e(this.name)}!</span>`);
    return false;
  }
  /** heal_carbon(): the body part you're aiming at, organic only */
  healCarbon(c: Living, user: Mob, brute: number, burn: number): boolean {
    const e = escapeHtml;
    const zone = MED_ZONES[user.zoneSelected] ?? user.zoneSelected;
    if (c instanceof Human && zone !== "chest" && c.missingLimbs.has(zone)) {
      user.toChat(`<span class='warning'>${e(c.name)} doesn't have a ${MED_PART_NAMES[zone] ?? zone}!</span>`);
      return false;
    }
    if (c instanceof Human && c.roboticLimbs.has(zone)) {
      user.toChat(`<span class='warning'>The ${e(this.name)} won't work on a robotic limb!</span>`);
      return false;
    }
    const partName = MED_PART_NAMES[zone] ?? zone;
    const dmg = c instanceof Human ? limbDamage(c, zone) : { brute: c.getBruteLoss(), burn: c.getFireLoss() };
    if ((dmg.brute && brute) || (dmg.burn && burn)) {
      user.visibleMessage(`<span class='green'>${e(user.name)} applies the ${e(this.name)} on ${e(c.name)}'s ${partName}.</span>`, `<span class='green'>You apply the ${e(this.name)} on ${e(c.name)}'s ${partName}.</span>`);
      if (c instanceof Human) healLimb(c, zone, brute, burn);
      else {
        c.adjustBruteLoss(-brute);
        c.adjustFireLoss(-burn);
      }
      return true;
    }
    user.toChat(`<span class='warning'>${e(c.name)}'s ${partName} can not be healed with the ${e(this.name)}!</span>`);
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    // gauze/attackby(): wirecutters or anything sharp cut two into cloth
    if (this.isType("/obj/item/stack/medical/gauze") && (item.isTool("wirecutter") || item.sharpness > 0)) {
      if (this.amount < 2) {
        user.toChat("<span class='warning'>You need at least two gauzes to do this!</span>");
        return true;
      }
      world.spawn("/obj/item/stack/sheet/cloth", user.getTurf());
      user.visibleMessage(`${escapeHtml(user.name)} cuts ${escapeHtml(this.name)} into pieces of cloth with ${escapeHtml(item.name)}.`, `<span class='notice'>You cut ${escapeHtml(this.name)} into pieces of cloth with ${escapeHtml(item.name)}.</span>`, "<span class='italics'>You hear cutting.</span>");
      this.use(2);
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- fire extinguishers (game/objects/items/extinguisher.dm) ----
/**
 * A fire extinguisher holds its chem (water, or firefighting foam in the advanced model). With the safety off it
 * fires five particles, each carrying a unit, at the target tile and the tiles beside it; each particle drenches
 * everything it passes, up to `power` tiles. The spray pushes the user back, or rolls the chair they sit on. It
 * refills from its tank type and alt-click empties it onto the floor.
 */
export class Extinguisher extends Item {
  override type = "/obj/item/extinguisher";
  maxWater = 50;
  lastUse = 1;
  chem = "/datum/reagent/water";
  safety = true;
  refilling = false;
  tanktype = "/obj/structure/reagent_dispensers/watertank";
  spriteName = "fire_extinguisher";
  /** The furthest the spray travels */
  power = 5;
  /** Every targeted tile gets a particle, rather than random ones */
  precision = false;
  /** The water's cooling_temperature once refilled from a tank */
  coolingPower = 2;
  reagents = new Reagents(50, this);
  override initialize() {
    super.initialize();
    this.refill();
  }
  /** refill(): a fresh holder full of its chem */
  refill() {
    this.reagents = new Reagents(this.maxWater === Infinity ? 1e9 : this.maxWater, this);
    this.reagents.add(this.chem, this.maxWater === Infinity ? 1e9 : this.maxWater);
  }
  override attackSelf(user: Mob) {
    this.safety = !this.safety;
    this.iconState = `${this.spriteName}${this.safety ? 0 : 1}`;
    user.toChat(`The safety is ${this.safety ? "on" : "off"}.`);
  }
  /** attack(): with the safety off, help intent sprays rather than bashes */
  override attack(M: Mob, user: Mob) {
    if (user.intent === Intent.Help && !this.safety) return false;
    return super.attack(M, user);
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(`The safety is ${this.safety ? "on" : "off"}.`);
    if (this.reagents.total) out.push("<span class='notice'>Alt-click to empty it.</span>");
    return out;
  }
  /** AttemptRefill(): from its tank type, next to the user */
  attemptRefill(target: Atom, user: Mob): boolean {
    if (!target.isType(this.tanktype) || !user.adjacent(target)) return false;
    const safetySave = this.safety;
    this.safety = true;
    if (this.reagents.total >= this.reagents.maxVolume) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is already full!</span>`);
      this.safety = safetySave;
      return true;
    }
    const W = target as Atom & { reagents?: Reagents };
    const transferred = W.reagents ? W.reagents.transferTo(this.reagents, this.maxWater) : 0;
    if (transferred > 0) {
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} has been refilled by ${Math.round(transferred)} units.</span>`);
      this.playSound("sound/effects/refill.ogg", 50, true, -6);
      for (const R of this.reagents.list) if (R.type === "/datum/reagent/water") R.data = { ...(R.data ?? {}), coolingTemperature: this.coolingPower };
    } else user.toChat(`<span class='warning'>${escapeHtml(target.name)} is empty!</span>`);
    this.safety = safetySave;
    return true;
  }
  override afterAttack(target: Atom, user: Mob, _proximity: boolean): void {
    // Clicking its own inventory items doesn't spray the user
    if (target.loc === user) return;
    if (this.refilling) {
      this.refilling = false;
      return;
    }
    if (this.safety) return;
    if (this.reagents.total < 1) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
    if (world.time < this.lastUse + 12) return;
    this.lastUse = world.time;
    this.playSound("sound/effects/extinguish.ogg", 75, true, -3);
    const from = this.getTurf();
    const direction = from ? dirTo(from.x, from.y, target.x, target.y) : 0;
    const B = user.buckledTo;
    if (B && !(B instanceof Mob) && !B.anchored) {
      const movementdirection = turnDir(direction, 180);
      this.addTimer(() => this.moveChair(B, movementdirection), 1);
    } else newtonianMove(user, turnDir(direction, 180));
    // The turfs it can hit: the target and either side of it, two each side when precise
    const T = target.getTurf();
    if (!T || !from) return;
    const T1 = T.getStep(turnDir(direction, 90));
    const T2 = T.getStep(turnDir(direction, -90));
    const theTargets: (Turf | null)[] = [T, T1, T2];
    if (this.precision) theTargets.push(T1?.getStep(turnDir(direction, 90)) ?? null, T2?.getStep(turnDir(direction, -90)) ?? null);
    const particles = new Map<WaterParticle, Turf | null>();
    for (let a = 0; a < 5; a++) {
      const W = world.spawn<WaterParticle>("/obj/effect/particle_effect/water", from);
      const myTarget = theTargets.length ? pick(theTargets) : null;
      particles.set(W, myTarget);
      // Precise: no tile is picked twice
      if (this.precision) theTargets.splice(theTargets.indexOf(myTarget), 1);
      const R = new Reagents(5, W);
      W.reagents = R;
      this.reagents.transferTo(R, 1);
    }
    this.addTimer(() => this.moveParticles(particles), 2);
  }
  /** move_particles(): each particle steps toward its tile, drenching everything there */
  moveParticles(particles: Map<WaterParticle, Turf | null>, repetition = 0) {
    if (!particles.size) return;
    for (const [W, myTarget] of [...particles]) {
      if (W.destroyed) continue;
      if (myTarget) stepTowards(W, myTarget);
      if (!W.reagents) continue;
      const here = W.getTurf();
      if (here) {
        W.reagents.reaction(here, ReagentMethod.Touch);
        for (const A of [...here.contents]) W.reagents.reaction(A, ReagentMethod.Touch);
      }
      if (W.loc === myTarget) particles.delete(W);
    }
    if (repetition < this.power) this.addTimer(() => this.moveParticles(particles, repetition + 1), 2);
  }
  /** move_chair(): the spray rolls an unanchored chair back, slowing down */
  moveChair(B: Atom, movementdirection: number, repetition = 0) {
    (B as Atom & { step?(d: number): boolean }).step?.(movementdirection);
    let timerSeconds: number;
    if (repetition <= 2) timerSeconds = 1;
    else if (repetition <= 4) timerSeconds = 2;
    else if (repetition <= 8) timerSeconds = 3;
    else return;
    this.addTimer(() => this.moveChair(B, movementdirection, repetition + 1), timerSeconds);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.emptyExtinguisher(user);
    return true;
  }
  /** EmptyExtinguisher(): out through the release valve, wetting the floor */
  emptyExtinguisher(user: Mob) {
    if (this.loc !== user || !this.reagents.total) return;
    this.reagents.clear();
    const T = this.getTurf();
    if (T instanceof OpenTurf) T.makeWet(1, 100);
    user.visibleMessage(`${escapeHtml(user.name)} empties out ${escapeHtml(this.name)} onto the floor using the release valve.`, `<span class='info'>You quietly empty out ${escapeHtml(this.name)} using its release valve.</span>`);
  }
  /** attackby(): a robot arm makes a firebot assembly */
  override attackBy(O: Item, user: Mob) {
    if (O.isType("/obj/item/bodypart/l_arm/robot") || O.isType("/obj/item/bodypart/r_arm/robot")) {
      user.toChat(`<span class='notice'>You add ${escapeHtml(O.name)} to ${escapeHtml(this.name)}.</span>`);
      O.qdel();
      this.qdel();
      user.putInHands(world.spawn<Item>("/obj/item/bot_assembly/firebot", user.getTurf()));
      return true;
    }
    return super.attackBy(O, user);
  }
}
// attack_obj(): hitting its tank refills it instead. The original flags `refilling` so the afterattack() that
// follows doesn't spray; ending the attack chain here has the same effect
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof Extinguisher) || target instanceof Mob || out.handled) return;
  if (item.attemptRefill(target, user)) out.handled = true;
});
/** step_towards() for a particle */
function stepTowards(W: Atom, T: Turf) {
  const here = W.getTurf();
  if (!here) return;
  const next = here.getStep(dirTo(here.x, here.y, T.x, T.y));
  if (next && W instanceof WaterParticle) W.particleMove(next);
}

/** /obj/effect/particle_effect/water (effects_water.dm): a puff of spray that splashes whatever it bumps into */
export class WaterParticle extends Obj {
  override type = "/obj/effect/particle_effect/water";
  override anchored = true;
  life = 15;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), 70);
  }
  /** Move(): it runs out after fifteen moves, and never enters a wall */
  particleMove(newloc: Turf): boolean {
    if (--this.life < 1) {
      this.qdel();
      return false;
    }
    if (newloc.density) return false;
    // Bump(): something dense in the way gets splashed instead
    const blocker = newloc.contents.find((c) => c !== this && c.density);
    if (blocker) {
      this.reagents?.reaction(blocker, ReagentMethod.Touch);
      return false;
    }
    this.forceMove(newloc);
    return true;
  }
}

export class MiniExtinguisher extends Extinguisher {
  override type = "/obj/item/extinguisher/mini";
  override maxWater = 30;
  override spriteName = "miniFE";
}
export class AdvancedExtinguisher extends Extinguisher {
  override type = "/obj/item/extinguisher/advanced";
  override chem = "/datum/reagent/firefighting_foam";
  override tanktype = "/obj/structure/reagent_dispensers/foamtank";
  override spriteName = "foam_extinguisher";
  override precision = true;
}

// ---- paper bins ----
export class PaperBin extends Item {
  override type = "/obj/item/paper_bin";
  totalPaper = 30;
  override anchored = false;
  override attackHand(user: Mob) {
    if (user.held.includes(this)) return false;
    if (this.totalPaper <= 0) return user.toChat("<span class='warning'>The paper bin is empty!</span>"), true;
    this.totalPaper--;
    const p = world.spawn<Item>("/obj/item/paper", this.getTurf());
    user.putInHand(p, user.activeHand);
    if (!this.totalPaper) this.iconState = "paper_bin0";
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.type === "/obj/item/paper" && !(item as Item & { info?: string }).info) {
      user.unequip(item);
      item.qdel();
      this.totalPaper++;
      this.iconState = "paper_bin1";
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- energy swords + friends (transforming weapons) ----
export class TransformingWeapon extends Item {
  override type = "/obj/item/melee/transforming";
  active = false;
  forceOn = 0;
  hitsoundOn = "";
  baseForce = 0;
  baseState = "";
  bladeColor = pick(["red", "blue", "green", "purple"]);
  override initialize() {
    super.initialize();
    this.baseForce = this.force;
    this.baseState = this.iconState;
  }
  override attackSelf(user: Mob) {
    this.active = !this.active;
    this.force = this.active ? this.forceOn || this.baseForce : this.baseForce;
    // Original energy swords: "sword0" off, "sword" + colour on. Other transforming weapons: "<thing>0" / "<thing>1"
    this.iconState = !this.active ? this.baseState : this.baseState === "sword0" ? `sword${this.bladeColor}` : this.baseState.replace(/0$/, "1");
    if (this.active && this.hitsoundOn) this.hitsound = this.hitsoundOn;
    this.lightRange = this.active ? 2 : 0;
    this.playSound(this.active ? "sound/weapons/saberon.ogg" : "sound/weapons/saberoff.ogg", 35, true);
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now ${this.active ? "active" : "concealed"}.</span>`);
    user.updateInhands?.();
  }
}

// ---- two handed things (twohanded.dm): wielded in both hands, the other hand held by an offhand ----
export class TwoHanded extends Item {
  override type = "/obj/item/twohanded";
  forceUnwielded = 0;
  forceWielded = 0;
  wielded = false;
  wieldsound: string | null = null;
  unwieldsound: string | null = null;

  /** /obj/item/twohanded/required can't be wielded or let go of by hand */
  private get required() {
    return this.isType("/obj/item/twohanded/required");
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.required) return;
    if (this.wielded) this.unwield(user);
    else this.wield(user);
  }

  /** wield(): both hands on it, the other reserved by an offhand */
  wield(user: Mob) {
    if (this.wielded) return;
    if (user.isType("/mob/living/carbon/monkey")) {
      user.toChat("<span class='warning'>It's too heavy for you to wield fully.</span>");
      return;
    }
    if (user.getInactiveHeld()) {
      user.toChat("<span class='warning'>You need your other hand to be empty!</span>");
      return;
    }
    if (user instanceof Living && user.getNumArms() < 2) {
      user.toChat("<span class='warning'>You don't have enough intact hands.</span>");
      return;
    }
    this.wielded = true;
    if (this.forceWielded) this.force = this.forceWielded;
    this.name = `${this.name} (Wielded)`;
    this.updateIcon();
    user.toChat(user.isType("/mob/living/silicon/robot") ? `<span class='notice'>You dedicate your module to ${escapeHtml(this.name)}.</span>` : `<span class='notice'>You grab ${escapeHtml(this.name)} with both hands.</span>`);
    if (this.wieldsound) this.playSound(this.wieldsound, 50, true);
    const O = world.spawn<Offhand>("/obj/item/twohanded/offhand", null);
    O.name = `${this.name} - offhand`;
    O.desc = `Your second grip on ${this.name}.`;
    O.wielded = true;
    user.putInHand(O, 1 - user.activeHand);
  }

  /** unwield(): back to one hand, the offhand gone */
  unwield(user: Mob | null, showMessage = true) {
    if (!this.wielded || !user) return;
    this.wielded = false;
    this.force = this.forceUnwielded;
    const sf = this.name.indexOf(" (Wielded)");
    this.name = sf >= 0 ? this.name.slice(0, sf) : String(initial(this.type, "name"));
    this.updateIcon();
    if (showMessage) user.toChat(user.isType("/mob/living/silicon/robot") ? "<span class='notice'>You free up your module.</span>" : `<span class='notice'>You are now carrying ${escapeHtml(this.name)} with one hand.</span>`);
    if (this.unwieldsound) this.playSound(this.unwieldsound, 50, true);
    const O = user.getInactiveHeld();
    if (O instanceof Offhand) O.unwield();
  }

  override dropped(user: Mob) {
    super.dropped(user);
    if (this.wielded) this.unwield(user);
  }

  /** Equipped: a required one wields in a hand and lets go of its offhand in a worn slot; the rest unwield out of hand */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.required) {
      const inHand = slot === "l_hand" || slot === "r_hand";
      if (!inHand && this.slotFlagsAllow(slot)) {
        const O = user.held.find((I) => I instanceof Offhand);
        if (O && !O.destroyed) O.qdel();
        return;
      }
      if (inHand) this.wield(user);
      else this.unwield(user);
      return;
    }
    if (!user.isHolding(this) && this.wielded) this.unwield(user);
  }

  /** A required one is too cumbersome for anything but the hands once wielded */
  override mobCanEquip(user: Mob, slot: string) {
    if (this.required && this.wielded && !this.slotFlags) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is too cumbersome to carry with anything but your hands!</span>`);
      return false;
    }
    return super.mobCanEquip(user, slot);
  }

  /** A required one can't even be picked up without both hands free */
  override attackHand(user: Mob) {
    if (this.required) {
      const T = this.getTurf(), U = user.getTurf();
      // get_dist() > 1
      if (!T || !U || T.z !== U.z || Math.max(Math.abs(T.x - U.x), Math.abs(T.y - U.y)) > 1) return true;
      if (user.getInactiveHeld()) {
        user.toChat(`<span class='notice'>${escapeHtml(this.name)} is too cumbersome to carry in one hand!</span>`);
        return true;
      }
    }
    return super.attackHand(user);
  }

  private slotFlagsAllow(slot: string) {
    const bit = SLOT_FLAG[slot as keyof typeof SLOT_FLAG];
    return bit !== undefined && !!(this.slotFlags & bit);
  }

  /** Most two-handed things show their grip as a 1 or 0 on the end of the state */
  override updateIconState() {
    super.updateIconState();
    this.iconState = this.iconState.replace(/[01]$/, this.wielded ? "1" : "0");
  }
}

/** /obj/item/twohanded/offhand: the hand that's busy holding the other end */
export class Offhand extends TwoHanded {
  override type = "/obj/item/twohanded/offhand";

  override destroy() {
    this.wielded = false;
    super.destroy();
  }

  /** Only by dismemberment, since the offhand can't be switched to and dropped */
  override dropped(user: Mob) {
    const I = user.getActiveHeld();
    if (I instanceof TwoHanded) {
      I.unwield(user);
      if (I.isType("/obj/item/twohanded/required")) user.dropItem(I);
    }
    if (!this.destroyed) this.qdel();
  }

  override wield() {
    if (this.wielded) {
      this.wielded = false;
      this.qdel();
    }
  }

  override unwield() {
    if (this.wielded) {
      this.wielded = false;
      this.qdel();
    }
  }

  /** A lingering offhand goes away, unless there's a proper two-handed thing in the other hand */
  override attackSelf(user: Mob) {
    const O = user.getInactiveHeld();
    if (O instanceof TwoHanded && !(O instanceof Offhand)) return;
    if (!this.destroyed) this.qdel();
  }

  override updateIconState() {}
}

/** /obj/item/twohanded/required/chainsaw: pull the cord to start it */
export class Chainsaw extends TwoHanded {
  override type = "/obj/item/twohanded/required/chainsaw";
  forceOn = 24;
  on = false;
  /** suicide_act(): running, the head comes off; off, the esophagus goes */
  override suicideAct(user: Mob): SuicideDamage {
    if (this.on) {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} begins to tear ${pTheir(user)} head off with ${escapeHtml(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      this.playSound("sound/weapons/chainsawhit.ogg", 100, true);
      if (user instanceof Carbon) getBodypart(user, "head")?.dismember();
    } else {
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} smashes ${escapeHtml(this.name)} into ${pTheir(user)} neck, destroying ${pTheir(user)} esophagus! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      this.playSound("sound/weapons/genhit1.ogg", 100, true);
    }
    return SuicideDamage.Brute;
  }

  override attackSelf(user: Mob) {
    this.on = !this.on;
    user.toChat(`As you pull the starting cord dangling from ${escapeHtml(this.name)}, ${this.on ? "it begins to whirr." : "the chain stops moving."}`);
    const off = Number(initial(this.type, "force") ?? 0);
    this.force = this.on ? this.forceOn : off;
    this.throwforce = this.on ? this.forceOn : off;
    this.iconState = `chainsaw_${this.on ? "on" : "off"}`;
    this.hitsound = this.on ? "sound/weapons/chainsawhit.ogg" : "swing_hit";
    user.updateInhands?.();
  }

}

/** /obj/item/twohanded/required/chainsaw/doomslayer: THE GREAT COMMUNICATOR, which shrugs off anything shot at its owner */
export class Doomslayer extends Chainsaw {
  override type = "/obj/item/twohanded/required/chainsaw/doomslayer";
  override forceOn = 30;

  hitReaction(owner: Living, _by: Atom, _text: string, _finalBlockChance: number, _damage: number, kind: string): boolean {
    if (kind !== "projectile") return false;
    owner.visibleMessage(`<span class='danger'>Ranged attacks just make ${escapeHtml(owner.name)} angrier!</span>`);
    this.playSound(pick(["sound/weapons/bulletflyby.ogg", "sound/weapons/bulletflyby2.ogg", "sound/weapons/bulletflyby3.ogg"]), 75, true);
    return true;
  }
}

// ---- lighters and smokes ----
export class Lighter extends Item {
  override type = "/obj/item/lighter";
  lit = false;
  /** set_lit(): a lit lighter burns what it hits */
  setLit(lit: boolean) {
    this.lit = lit;
    this.force = lit ? 5 : 0;
    this.damtype = lit ? "fire" : "brute";
    this.hitSound = lit ? "sound/items/welder.ogg" : "swing_hit";
    this.lightRange = lit ? 1 : 0;
    this.lightColor = "#ffcc66";
    const base = this.iconState.replace(/_on$/, "");
    this.iconState = lit ? `${base}_on` : base;
  }
  override attackSelf(user: Mob) {
    this.setLit(!this.lit);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.lit ? "lights" : "snuffs"} ${escapeHtml(this.name)}.</span>`);
  }
}
export function isLitFlame(item: Item | null | undefined) {
  return !!item && ((item instanceof Lighter && item.lit) || (item as Item & { welding?: boolean }).welding === true || (item instanceof Cigarette && item.lit) || ((item as Item & { isHot?(): number }).isHot?.() ?? 0) > 0);
}

export class Cigarette extends Item {
  override type = "/obj/item/clothing/mask/cigarette";
  lit = false;
  smoketime = 180;
  iconOn = "cigon";
  iconOff = "cigoff";
  override attackBy(item: Item, user: Mob) {
    if (!this.lit && isLitFlame(item)) {
      this.light(user);
      return true;
    }
    return super.attackBy(item, user);
  }
  light(user: Mob | null) {
    this.lit = true;
    this.iconState = this.iconOn;
    this.lightRange = 1;
    this.lightColor = "#ffaa55";
    user?.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} lights ${escapeHtml(this.name)}.</span>`);
    SSobj.processing.add(this);
  }
  process(seconds: number) {
    if (!this.lit) return PROCESS_KILL;
    this.smoketime -= seconds;
    // Smoking it: a little nicotine if its in someones mouth
    const smoker = this.loc instanceof Human && this.loc.slots.wear_mask === this ? this.loc : null;
    if (smoker) (smoker as unknown as { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/drug/nicotine", 0.1 * seconds);
    if (this.smoketime <= 0) {
      const t = this.getTurf();
      if (t && typeExists("/obj/item/cigbutt")) world.spawn("/obj/item/cigbutt", t);
      smoker?.toChat(`<span class='notice'>Your ${escapeHtml(this.name)} goes out.</span>`);
      this.qdel();
      return PROCESS_KILL;
    }
    return undefined;
  }
}

// ---- bike horn ----
export class BikeHorn extends Item {
  override type = "/obj/item/bikehorn";
  nextHonk = 0;
  honk() {
    if (Date.now() < this.nextHonk) return;
    this.nextHonk = Date.now() + 2000;
    this.playSound(this.isType("/obj/item/bikehorn/airhorn") ? "sound/items/airhorn2.ogg" : "sound/items/bikehorn.ogg", 50, true);
  }
  override attackSelf() {
    this.honk();
  }
  override attack(target: Mob, user: Mob) {
    this.honk();
    world.events.emit("honked", target, user); // mood: "I've been honked!"
    super.attack(target, user);
  }
}

// ---- pinpointers (game/objects/items/pinpointer.dm) ----
/** The base pinpointer: points at whatever its subtype locks onto */
export class Pinpointer extends Item {
  override type = "/obj/item/pinpointer";
  active = false;
  /** minimum_range: how close counts as "here" */
  minimumRange = 0;
  /** alert: the red arrows */
  alert = false;
  /** What it's locked onto */
  tracked: Atom | null = null;
  private arrow: string | null = null;
  /** scan_for_target(): each kind of pinpointer finds its own target */
  scanForTarget() {}
  target(): Atom | null {
    return this.tracked;
  }
  override attackSelf(user: Mob) {
    this.toggleOn();
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.active ? "" : "de"}activates their pinpointer.</span>`, `<span class='notice'>You ${this.active ? "" : "de"}activate your pinpointer.</span>`);
  }
  toggleOn() {
    this.active = !this.active;
    this.playSound("sound/items/screwdriver2.ogg", 50, true);
    if (this.active) SSobj.processing.add(this);
    else this.tracked = null;
    this.updateArrow();
  }
  process() {
    if (!this.active) return PROCESS_KILL;
    this.scanForTarget();
    this.updateArrow();
    return undefined;
  }
  /** update_icon(): the arrow overlay, close, medium or far */
  updateArrow() {
    let st: string | null = null;
    const pre = `pinon${this.alert ? "alert" : ""}`;
    if (this.active) {
      const me = this.getTurf();
      const t = this.target()?.getTurf();
      if (!t || !me || t.z !== me.z) st = `${pre}null`;
      else if (Math.hypot(t.x - me.x, t.y - me.y) <= this.minimumRange) st = `${pre}direct`;
      else {
        this.dir = dirTowards(me, t);
        const d = Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y));
        st = this.alert ? "pinonalert" : d <= 8 ? "pinonclose" : d <= 16 ? "pinonmedium" : "pinonfar";
      }
    }
    if (st !== this.arrow) {
      this.arrow = st;
      this.updateIcon();
    }
  }
  override buildOverlays() {
    return this.arrow ? [{ icon: this.icon, state: this.arrow }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const me = this.getTurf();
    const t = this.target()?.getTurf();
    if (this.active && me && t) l.push(t.z === me.z ? `It's pointing ${["north", "south", "", "east", "", "", "", "west"][Math.log2(dirTowards(me, t) & 15 || 1)] ?? "somewhere"}, ${Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y))} tiles away.` : "The arrow is spinning. Its target isn't on this level.");
    return l;
  }
}

/** The pinpointer/nuke's tracking modes */
export enum NukePinpointerMode {
  NukeDisk = 1,
  MalfAI = 2,
  Infiltrator = 3,
}
/** The nuclear device machines a nuke pinpointer listens for (antag/nukeops.ts) */
interface ArmingSignal extends Atom {
  timing: boolean;
  getTimeLeft(): number;
}
const nukesTiming = () => [...world.atoms.values()].filter((a): a is ArmingSignal => a.isType("/obj/machinery/nuclearbomb") && !!(a as ArmingSignal).timing);

/** /obj/item/pinpointer/nuke: the captain's and the operatives' tracker, for the disk unless something changes it */
export class NukePinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/nuke";
  mode = NukePinpointerMode.NukeDisk;
  override examine(user: Mob) {
    const l = super.examine(user);
    switch (this.mode) {
      case NukePinpointerMode.NukeDisk:
        l.push("Its tracking indicator reads \"nuclear_disk\".");
        break;
      case NukePinpointerMode.MalfAI:
        l.push("Its tracking indicator reads \"01000001 01001001\".");
        break;
      case NukePinpointerMode.Infiltrator:
        l.push("Its tracking indicator reads \"vasvygengbefuvc\".");
        break;
      default:
        l.push("Its tracking indicator is blank.");
    }
    for (const bomb of nukesTiming()) l.push(`Extreme danger. Arming signal detected. Time remaining: ${bomb.getTimeLeft()}.`);
    return l;
  }
  override process() {
    const r = super.process();
    // If shit's going down
    if (this.active && nukesTiming().length && !this.alert) {
      this.alert = true;
      this.playSound("sound/items/nuke_toy_lowpower.ogg", 50, false);
      if (this.loc instanceof Living) this.loc.toChat(`<span class='userdanger'>Your ${escapeHtml(this.name)} vibrates and lets out a tinny alarm. Uh oh.</span>`);
    }
    return r;
  }
  override scanForTarget() {
    this.tracked = null;
    switch (this.mode) {
      case NukePinpointerMode.NukeDisk:
        this.tracked = [...world.atoms.values()].find((a) => a.isType("/obj/item/disk/nuclear") && !a.isType("/obj/item/disk/nuclear/fake") && !a.destroyed) ?? null;
        break;
      case NukePinpointerMode.MalfAI:
        for (const A of world.mobs) if (A.isType("/mob/living/silicon/ai") && (A as Mob & { nuking?: boolean }).nuking) this.tracked = A;
        for (const A of world.atoms.values()) if (A.isType("/obj/machinery/power/apc") && (A as Atom & { malfhack?: boolean; occupier?: unknown }).malfhack && (A as Atom & { occupier?: unknown }).occupier) this.tracked = A;
        break;
      case NukePinpointerMode.Infiltrator:
        this.tracked = nukePinpointerHooks.infiltrator();
        break;
    }
  }
  /** switch_mode_to() */
  switchModeTo(newMode: NukePinpointerMode) {
    if (this.loc instanceof Living) {
      this.loc.toChat(`<span class='userdanger'>Your ${escapeHtml(this.name)} beeps as it reconfigures it's tracking algorithms.</span>`);
      this.loc.playSound("sound/machines/triple_beep.ogg", 50, true);
    }
    this.mode = newMode;
    this.scanForTarget();
  }
}
/** SSshuttle.getShuttle("syndicate") and get_antag_minds(/datum/antagonist/nukeop), which antag/nukeops.ts provides */
export const nukePinpointerHooks = { infiltrator: (): Atom | null => null, isOperative: (_mind: Mind): boolean => false };
/** Every nuke pinpointer, or only the operatives' syndicate ones, switches to a new mode (GLOB.pinpointer_list) */
export function switchNukePinpointers(mode: NukePinpointerMode, clearAlert: boolean, syndicateOnly = false) {
  for (const P of world.instancesOf(NukePinpointer)) {
    if (syndicateOnly && !P.isType("/obj/item/pinpointer/nuke/syndicate")) continue;
    P.switchModeTo(mode);
    if (clearAlert) P.alert = false;
  }
}

/** /obj/item/pinpointer/syndicate_cyborg: the nearest living operative */
export class SyndicateCyborgPinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/syndicate_cyborg";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override scanForTarget() {
    this.tracked = null;
    const here = this.getTurf();
    if (!here) return;
    let best: Atom | null = null;
    let bestDist = Infinity;
    for (const M of world.mobs) {
      if (!(M instanceof Human) || M.stat === Stat.Dead || !M.mind || !nukePinpointerHooks.isOperative(M.mind)) continue;
      const d = Math.hypot(M.x - here.x, M.y - here.y);
      if (d < bestDist) {
        bestDist = d;
        best = M;
      }
    }
    this.tracked = best;
  }
}

/** The crew pinpointer: points at one crewmember whose suit sensors are on full (tracking) */
export class CrewPinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/crew";
  ignoreSuitSensorLevel = false;
  hasOwner = false;
  pinpointerOwner: Mob | null = null;
  /** trackable(): same level, a jumpsuit with sensors on tracking */
  trackable(h: Human) {
    const here = this.getTurf();
    const u = h.slots.w_uniform as (Item & { hasSensor?: number; sensorMode?: number }) | null;
    if (!here || h.z !== here.z || !u?.isType("/obj/item/clothing/under")) return false;
    return !!u.hasSensor && ((u.sensorMode ?? 0) >= 3 || this.ignoreSuitSensorLevel);
  }
  override scanForTarget() {
    if (this.tracked instanceof Human && !this.trackable(this.tracked)) this.tracked = null;
    if (!this.tracked) this.active = false;
  }
  override attackSelf(user: Mob) {
    if (this.active) {
      this.toggleOn();
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} deactivates their pinpointer.</span>`, "<span class='notice'>You deactivate your pinpointer.</span>");
      return;
    }
    if (this.hasOwner && !this.pinpointerOwner) this.pinpointerOwner = user;
    if (this.pinpointerOwner && this.pinpointerOwner !== user) return user.toChat("<span class='notice'>The pinpointer doesn't respond. It seems to only recognise its owner.</span>");
    const counts = new Map<string, number>();
    const options: { id: string; name: string }[] = [];
    for (const h of world.instancesOf(Human)) {
      if (!this.trackable(h)) continue;
      const id = (h.slots.wear_id as (Item & { registeredName?: string; getId?(): { registeredName?: string } | null }) | null);
      let name = id?.getId?.()?.registeredName || id?.registeredName || "Unknown";
      const n = counts.get(name) ?? 0;
      counts.set(name, n + 1);
      if (n) name = `${name} (${n + 1})`;
      options.push({ id: String(h.id), name });
    }
    if (!options.length) return user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)}'s pinpointer fails to detect a signal.</span>`, "<span class='notice'>Your pinpointer fails to detect a signal.</span>");
    user.client?.openWindow({ id: `picker:crewpin${this.id}`, kind: "picker", title: "Person to track", width: 300, height: 360, data: { ui: "crewpinpointer", action: "pick", arg: "who", extra: { pin: this.id }, options } });
  }
}
registerUI("crewpinpointer", (p, _a, params) => {
  const pin = world.get(Number(params.pin));
  const who = world.get(Number(params.who));
  const m = p.mob;
  if (!(pin instanceof CrewPinpointer) || !(who instanceof Human) || !m || !m.holds(pin) || m.incapacitated() || pin.active) return;
  pin.tracked = who;
  pin.toggleOn();
  m.visibleMessage(`<span class='notice'>${escapeHtml(m.name)} activates their pinpointer.</span>`, "<span class='notice'>You activate your pinpointer.</span>");
});

function dirTowards(a: Turf, b: Turf) {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  let d = 0;
  if (dy > 0) d |= 1;
  if (dy < 0) d |= 2;
  if (dx > 0) d |= 4;
  if (dx < 0) d |= 8;
  return d || 2;
}

// ---- GPS ----
/** /datum/component/gps on things other than GPS units (the AI upload's "Encrypted Upload Signal") */
const gpsComponents = new Map<Atom, string>();
export function addGpsComponent(parent: Atom, gpstag: string) {
  gpsComponents.set(parent, gpstag);
}
export function removeGpsComponent(parent: Atom) {
  gpsComponents.delete(parent);
}
export class GPS extends Item {
  override type = "/obj/item/gps";
  gpstag = "COM0";
  override attackSelf(user: Mob) {
    const me = this.getTurf();
    const signals: [string, Atom][] = [...world.instancesOf(GPS)].filter((a) => a !== this).map((g): [string, Atom] => [g.gpstag, g]);
    for (const [a, tag] of gpsComponents) if (!a.destroyed) signals.push([tag, a]);
    const lines = signals.map(([tag, g]) => {
      const t = g.getTurf();
      return t ? `${escapeHtml(tag)}: ${t.area.name} (${t.x}, ${t.y}, ${t.z})` : "";
    }).filter(Boolean);
    user.toChat(`<span class='notice'><b>${escapeHtml(this.gpstag)}</b> at ${me ? `${me.area.name} (${me.x}, ${me.y}, ${me.z})` : "nowhere"}<br>${lines.join("<br>") || "No other signals."}</span>`);
  }
}

// ---- stethoscope ----
export class Stethoscope extends Item {
  override type = "/obj/item/clothing/neck/stethoscope";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Human)) return super.attack(target, user);
    const heart = getOrgan(target, "heart");
    const lungs = getOrgan(target, "lungs");
    const beat = target.stat === Stat.Dead || !heart ? "no heartbeat" : target.health < 0 ? "a weak heartbeat" : "a healthy heartbeat";
    const breath = target.stat === Stat.Dead || !lungs ? "no respiration" : target.oxyLoss > 30 ? "laboured breathing" : "healthy respiration";
    user.toChat(`<span class='notice'>You hear ${beat} and ${breath}.</span>`);
  }
}


// ---- monkey cubes: just add water ----
export class MonkeyCube extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/monkeycube";
  expand() {
    const t = this.getTurf();
    if (!t) return;
    t.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} expands!</span>`);
    world.spawn(typeExists("/mob/living/carbon/monkey") ? "/mob/living/carbon/monkey" : "/mob/living/simple_animal/pet/dog/corgi", t);
    this.qdel();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && (target.isType("/obj/structure/sink") || target.isType("/obj/structure/reagent_dispensers/watertank"))) {
      user.unequip(this, true);
      this.forceMove(target.getTurf());
      this.expand();
    }
  }
}

// Vision from glasses (mesons see walls, thermals see people through them) is update_sight()'s
// (medical/internal_organs/eyes.ts)

registerType("/obj/item/stack/medical", MedicalStack);
registerType("/obj/item/extinguisher", Extinguisher);
registerType("/obj/item/extinguisher/mini", MiniExtinguisher);
registerType("/obj/effect/particle_effect/water", WaterParticle);
registerType("/obj/item/extinguisher/advanced", AdvancedExtinguisher);
registerType("/obj/item/paper_bin", PaperBin);
registerType("/obj/item/melee/transforming", TransformingWeapon);
registerType("/obj/item/twohanded/offhand", Offhand);
registerType("/obj/item/twohanded", TwoHanded);
registerType("/obj/item/twohanded/required/chainsaw", Chainsaw);
registerType("/obj/item/twohanded/required/chainsaw/doomslayer", Doomslayer);
registerType("/obj/item/lighter", Lighter);
registerType("/obj/item/clothing/mask/cigarette", Cigarette);
registerType("/obj/item/bikehorn", BikeHorn);
registerType("/obj/item/pinpointer", Pinpointer);
registerType("/obj/item/pinpointer/crew", CrewPinpointer);
registerType("/obj/item/pinpointer/nuke", NukePinpointer);
registerType("/obj/item/pinpointer/syndicate_cyborg", SyndicateCyborgPinpointer);
registerType("/obj/item/gps", GPS);
registerType("/obj/item/clothing/neck/stethoscope", Stethoscope);
registerType("/obj/item/reagent_containers/food/snacks/monkeycube", MonkeyCube);
