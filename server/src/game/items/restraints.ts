// Handcuffs, cable restraints, zipties, bear traps and bolas. Ported from game/objects/items/handcuffs.dm
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { MovementType, type Movable, type ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { pathOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { logCombat } from "../../log";
import { FeedbackType, SSblackbox } from "../blackbox";
import { doSparks } from "../effects/effects";
import { Carbon, Human } from "../mobs/human";
import { Living, MobSize } from "../mobs/living";
import type { Monkey } from "../mobs/monkey";
import { pick, prob } from "../util";
import type { Vehicle } from "../vehicles/vehicles";
import type { Stack } from "./items";

/** Probability a monkey will aggro when cuffed */
const MONKEY_CUFF_RETALIATION_PROB = 20;
const CUFF_TIME = 3000;
const BOLA_WEIGHTS = 6;

/** Whether someone has the hands (or, as a larva, no need of them) to be cuffed */
const canCuff = (C: Carbon) => C.getNumArms(false) >= 2 || C.getArmIgnore();

// ---- handcuffs ----

export class Handcuffs extends Item {
  override type = "/obj/item/restraints/handcuffs";
  override breakouttime = 60000;
  cuffsound = "sound/weapons/handcuffs.ogg";
  /** for disposable cuffs: what they turn into once on */
  trashtype: string | null = null;

  override async attack(C: Mob, user: Mob): Promise<void> {
    if (!(C instanceof Carbon)) return;
    if (user instanceof Carbon && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat("<span class='warning'>Uh... how do those things work?!</span>");
      this.applyCuffs(user, user);
      return;
    }
    if (user instanceof Living && C.isType("/mob/living/carbon/monkey") && prob(MONKEY_CUFF_RETALIATION_PROB)) (C as Monkey).retaliate(user);
    if (C.handcuffed) return;
    if (!canCuff(C)) {
      user.toChat(`<span class='warning'>${e(C.name)} doesn't have two hands...</span>`);
      return;
    }
    C.visibleMessage(`<span class='danger'>${e(user.name)} is trying to put ${e(this.name)} on ${e(C.name)}!</span>`, `<span class='userdanger'>${e(user.name)} is trying to put ${e(this.name)} on you!</span>`);
    this.playSound(this.cuffsound, 30, true, -2);
    if (!(await user.doMob(C, CUFF_TIME)) || this.destroyed || !canCuff(C)) {
      user.toChat(`<span class='warning'>You fail to handcuff ${e(C.name)}!</span>`);
      return;
    }
    this.applyCuffs(C, user, user.isType("/mob/living/silicon/robot"));
    C.visibleMessage(`<span class='notice'>${e(user.name)} handcuffs ${e(C.name)}.</span>`, `<span class='userdanger'>${e(user.name)} handcuffs you.</span>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "handcuffs", 1, this.type);
    logCombat(user, C, "handcuffed");
  }

  /** apply_cuffs(): a cyborg dispenses new ones rather than giving up its own */
  applyCuffs(target: Carbon, user: Mob, dispense = false) {
    if (target.handcuffed) return;
    if (user.isHolding(this) && !user.unequip(this) && !dispense) return;
    const trash = pathOf(this.trashtype);
    target.cuffHands(trash || dispense ? world.spawn<Item>(trash ?? this.type, null) : this);
    if (trash && !dispense) this.qdel();
  }
}

/** The cable cuffs' colours as their types set them (cable/blue's #1919c8 and so on): the client knows no colour names */
const CABLE_CUFF_COLOURS: Readonly<Record<string, string>> = {
  red: "#ff0000",
  yellow: "#ffff00",
  blue: "#1919c8",
  green: "#00aa00",
  pink: "#ff3ccd",
  orange: "#ff8000",
  cyan: "#00ffff",
  white: "#ffffff",
};

/** /obj/item/restraints/handcuffs/cable: a rod makes them a wired rod, and metal weights make them a bola */
export class CableCuffs extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/cable";
  /** item_color: the colour of the coil they were made from */
  itemColor = "red";

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.color = null;
    this.addAtomColour(CABLE_CUFF_COLOURS[this.itemColor] ?? this.itemColor, ColourPriority.Fixed);
    // Not in the original, whose in-hand states ("coil" for cable, "cuff" for used zipties) aren't in their files, so
    // nothing showed in the hand: cable shows as a coil of its colour, and zipties as the white cuffs
    if (this.isType("/obj/item/restraints/handcuffs/cable/zipties")) this.itemState = "cuff_white";
    else if (this.itemState === "coil") this.itemState = `coil_${this.itemColor}`;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (I.isType("/obj/item/stack/rods")) return this.wrapRod(I as Stack, user);
    if (I.isType("/obj/item/stack/sheet/metal")) return this.addWeights(I as Stack, user);
    return super.attackBy(I, user, params);
  }
  private wrapRod(rods: Stack, user: Mob): true {
    const { name } = rods;
    if (!rods.use(1)) {
      user.toChat("<span class='warning'>You need one rod to make a wired rod!</span>");
      return true;
    }
    user.toChat(`<span class='notice'>You wrap ${e(this.name)} around the top of ${e(name)}.</span>`);
    this.qdel();
    user.putInHands(world.spawn<Item>("/obj/item/wirerod", null));
    return true;
  }
  private async addWeights(metal: Stack, user: Mob): Promise<true> {
    if (metal.getAmount() < BOLA_WEIGHTS) {
      user.toChat("<span class='warning'>You need at least six metal sheets to make good enough weights!</span>");
      return true;
    }
    const { name } = metal;
    user.toChat(`<span class='notice'>You begin to apply ${e(name)} to ${e(this.name)}...</span>`);
    if (!(await user.doAfter(3500, this)) || this.destroyed || metal.destroyed || !metal.use(BOLA_WEIGHTS)) return true;
    user.toChat(`<span class='notice'>You make some weights out of ${e(name)} and tie them to ${e(this.name)}.</span>`);
    this.qdel();
    user.putInHands(world.spawn<Item>("/obj/item/restraints/legcuffs/bola", null));
    return true;
  }
}

/** /obj/item/restraints/handcuffs/cable/zipties/used: broken, and no use on anyone */
class UsedZipties extends CableCuffs {
  override type = "/obj/item/restraints/handcuffs/cable/zipties/used";
  override async attack() {}
}

// ---- bear traps ----

export class BearTrap extends Item {
  override type = "/obj/item/restraints/legcuffs/beartrap";
  armed = false;
  trapDamage = 20;
  private baseState = "";

  override initialize() {
    super.initialize();
    this.baseState = this.iconState;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `${this.baseState}${this.armed ? 1 : 0}`;
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Human) || user.stat || user.restrained()) return;
    this.armed = !this.armed;
    this.updateIcon();
    user.toChat(`<span class='notice'>${e(this.name)} is now ${this.armed ? "armed" : "disarmed"}</span>`);
  }
  private closeTrap() {
    this.armed = false;
    this.updateIcon();
    this.playSound("sound/effects/snap.ogg", 50, true);
  }
  override crossed(AM: Movable, from: Parameters<Item["crossed"]>[1]) {
    if (this.armed && this.loc?.isTurf() && AM instanceof Living) this.snap(AM);
    super.crossed(AM, from);
  }
  private snap(L: Living) {
    // The trap closes without hurting or holding a rider whose legs are inside the vehicle
    const ride = L.buckledTo;
    if (ride?.isType("/obj/vehicle") && !(ride as Vehicle).areLegsExposed) {
      this.closeTrap();
      ride.visibleMessage(`<span class='danger'>${e(ride.name)} triggers ${e(this.name)}.</span>`);
      return;
    }
    // Nobody flying or floating over it sets it off, nor anything as small as a mouse
    if (L.movementType & (MovementType.Flying | MovementType.Floating)) return;
    if (L.isType("/mob/living/simple_animal") && L.mobSize <= MobSize.Tiny) return;
    let zone = "chest";
    if (L instanceof Carbon && !L.lying) {
      zone = pick(["l_leg", "r_leg"]);
      if (!L.legcuffed && L.getNumLegs(false) >= 2) {
        L.equipToSlot(this, "legcuffed", true);
        SSblackbox.recordFeedback(FeedbackType.Tally, "handcuffs", 1, this.type);
      }
    }
    this.closeTrap();
    L.visibleMessage(`<span class='danger'>${e(L.name)} triggers ${e(this.name)}.</span>`, `<span class='userdanger'>You trigger ${e(this.name)}!</span>`);
    L.applyDamage(this.trapDamage, "brute", zone);
  }
}

/** /obj/item/restraints/legcuffs/beartrap/energy: always armed, and gone after ten seconds with nobody in it */
export class EnergySnare extends BearTrap {
  override type = "/obj/item/restraints/legcuffs/beartrap/energy";

  override initialize() {
    super.initialize();
    this.addTimer(() => this.dissipate(), 10000);
  }
  private dissipate() {
    if (this.loc instanceof Living) return;
    doSparks(1, true, this);
    this.qdel();
  }
  override attackHand(user: Mob) {
    this.crossed(user, null); // honk
    return super.attackHand(user);
  }
}

// ---- bolas ----

/** /obj/item/restraints/legcuffs/bola: thrown at someone, it wraps around their legs */
export class Bola extends Item {
  override type = "/obj/item/restraints/legcuffs/bola";
  override breakouttime = 3500;
  knockdown = 0;

  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    if (!super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force)) return false;
    this.playSound("sound/weapons/bolathrow.ogg", 75, true);
    return true;
  }
  /** throw_impact(): unless it's caught */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    // A bola already gone (the energy bola) has nothing left to ensnare with
    if (super.throwImpact(hit, TT) || this.destroyed || !(hit instanceof Carbon)) return false;
    this.ensnare(hit);
    return false;
  }
  /** ensnare(): only someone with both legs who isn't legcuffed already */
  ensnare(C: Carbon) {
    if (C.legcuffed || C.getNumLegs(false) < 2) return;
    this.visibleMessage(`<span class='danger'>${e(this.name)} ensnares ${e(C.name)}!</span>`);
    this.holder?.unequip(this, true);
    C.equipToSlot(this, "legcuffed", true);
    SSblackbox.recordFeedback(FeedbackType.Tally, "handcuffs", 1, this.type);
    C.toChat(`<span class='userdanger'>${e(this.name)} ensnares you!</span>`);
    if (this.knockdown) C.paralyze(this.knockdown);
    this.playSound("sound/effects/snap.ogg", 50, true);
  }
}

/** /obj/item/restraints/legcuffs/bola/energy: leaves a hard-light snare around the legs of whoever it hits, then fades */
class EnergyBola extends Bola {
  override type = "/obj/item/restraints/legcuffs/bola/energy";

  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const T = hit instanceof Carbon ? hit.getTurf() : null;
    if (T) {
      world.spawn<BearTrap>("/obj/item/restraints/legcuffs/beartrap/energy/cyborg", T).crossed(hit as Carbon, null);
      this.qdel();
    }
    return super.throwImpact(hit, TT);
  }
}

registerType("/obj/item/restraints/handcuffs", Handcuffs);
registerType("/obj/item/restraints/handcuffs/cable", CableCuffs);
registerType("/obj/item/restraints/handcuffs/cable/zipties/used", UsedZipties);
registerType("/obj/item/restraints/legcuffs/beartrap", BearTrap);
registerType("/obj/item/restraints/legcuffs/beartrap/energy", EnergySnare);
registerType("/obj/item/restraints/legcuffs/bola", Bola);
registerType("/obj/item/restraints/legcuffs/bola/energy", EnergyBola);
