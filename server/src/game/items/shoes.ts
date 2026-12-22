// shoes/miscellaneous.dm: shoes that do something when stepped in or clicked. Clown shoes squeak and waddle (unless
// their dampeners are on), absorbent galoshes dry the floor, bronze boots clank, wheely-heels pop out their wheels,
// kindle kicks flash, jump boots dash, and cowboy boots may have a snake in them
import { hasTrade } from "../mind";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Shoes } from "./items";
import { ItemAction } from "../action";
import { addSqueak } from "../components/squeak";
import { addWaddling, removeWaddling } from "../components/waddling";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import type { Item } from "../../engine/item";
import { OpenTurf } from "../turfs/turfs";
import { TurfWet } from "../turfs/wet_floor";
import { Wheelys } from "../vehicles/vehicles";
import { getEdgeTargetTurf, pick, prob, rand } from "../util";

const SLOT_SHOES = "shoes";

/** /obj/item/clothing/shoes/galoshes/dry */
export class AbsorbentGaloshes extends Shoes {
  override type = "/obj/item/clothing/shoes/galoshes/dry";
  /** step_action(): COMSIG_TURF_MAKE_DRY on the turf underfoot (and no squeak signal) */
  override stepAction() {
    const T = this.getTurf();
    if (T instanceof OpenTurf) T.makeDry(TurfWet.Water, true, Infinity);
  }
}

/** /obj/item/clothing/shoes/clown_shoes */
export class ClownShoes extends Shoes {
  override type = "/obj/item/clothing/shoes/clown_shoes";
  enabledWaddle = true;
  private waddler: Mob | null = null;
  override initialize() {
    super.initialize();
    addSqueak(this, { "sound/effects/clownstep1.ogg": 1, "sound/effects/clownstep2.ogg": 1 }, 50);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== SLOT_SHOES) return;
    if (this.enabledWaddle) {
      addWaddling(user);
      this.waddler = user;
    }
    if (hasTrade(user, "Clown")) addMoodEvent(user, "clownshoes", "/datum/mood_event/clownshoes");
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.waddler) removeWaddling(this.waddler);
    this.waddler = null;
    if (hasTrade(user, "Clown")) clearMoodEvent(user, "clownshoes");
  }
  /** CtrlClick(): the waddle dampeners, switched with the shoes in hand */
  override ctrlClick(user: Mob) {
    if (!(user instanceof Living)) return;
    if (user.getActiveHeld() !== this) return void user.toChat(`<span class='warning'>You must hold the ${e(this.name)} in your hand to do this!</span>`);
    if (!this.enabledWaddle) {
      user.toChat("<span class='notice'>You switch off the waddle dampeners!</span>");
      this.enabledWaddle = true;
    } else {
      user.toChat("<span class='notice'>You switch on the waddle dampeners!</span>");
      this.enabledWaddle = false;
    }
  }
}

/** /obj/item/clothing/shoes/cult/alt/ghost: stuck on */
export class GhostCultBoots extends Shoes {
  override type = "/obj/item/clothing/shoes/cult/alt/ghost";
  override initialize() {
    super.initialize();
    // TRAIT_NODROP from CULT_TRAIT
    this.itemFlags |= NODROP;
  }
}

/** /obj/item/clothing/shoes/bhop: jump boots */
export class JumpBoots extends Shoes {
  override type = "/obj/item/clothing/shoes/bhop";
  /** -1 from to see the actual distance, e.g 4 goes over 3 tiles */
  jumpdistance = 5;
  jumpspeed = 3;
  /** default 6 seconds between each dash */
  rechargingRate = 60;
  /** time until next dash */
  rechargingTime = 0;
  private dashAction: ItemAction | null = null;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.grantAction(user, slot, "Activate Jump Boots");
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.dashAction?.remove(user);
  }
  private grantAction(user: Mob, slot: string, name: string) {
    if (slot !== SLOT_SHOES) return;
    if (!this.dashAction) {
      this.dashAction = new ItemAction(this);
      this.dashAction.name = name;
    }
    this.dashAction.grant(user);
  }
  uiActionClick(user: Mob) {
    if (!(user instanceof Living)) return;
    if (this.rechargingTime > world.time) return void user.toChat("<span class='warning'>The boot's internal propulsion needs to recharge still!</span>");
    // gets the user's direction
    const target = getEdgeTargetTurf(user, user.dir);
    if (user.throwAt(target, this.jumpdistance, this.jumpspeed, null, false, true)) {
      this.playSound("sound/effects/stealthoff.ogg", 50, true, 1);
      user.visibleMessage(`<span class='warning'>${e(user.name)} dashes forward into the air!</span>`);
      this.rechargingTime = world.time + this.rechargingRate;
    } else user.toChat("<span class='warning'>Something prevents you from dashing forward!</span>");
  }
}

/** /obj/item/clothing/shoes/bronze */
export class BronzeBoots extends Shoes {
  override type = "/obj/item/clothing/shoes/bronze";
  override initialize() {
    super.initialize();
    addSqueak(this, { "sound/machines/clockcult/integration_cog_install.ogg": 1, "sound/magic/clockwork/fellowship_armory.ogg": 1 }, 50);
  }
}

/** /obj/item/clothing/shoes/wheelys: the wheels pop out and you roll */
export class WheelyHeels extends Shoes {
  override type = "/obj/item/clothing/shoes/wheelys";
  /** False means wheels are not popped out */
  wheelToggle = false;
  W: Wheelys | null = null;
  private wheelAction: ItemAction | null = null;
  override initialize() {
    super.initialize();
    this.W = world.spawn<Wheelys>("/obj/vehicle/ridden/scooter/wheelys", null);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== SLOT_SHOES) return;
    if (!this.wheelAction) {
      this.wheelAction = new ItemAction(this);
      this.wheelAction.name = "Toggle Wheels";
    }
    this.wheelAction.grant(user);
  }
  uiActionClick(user: Mob) {
    if (!(user instanceof Living) || !this.W) return;
    if (!(user.getSlot(SLOT_SHOES) instanceof WheelyHeels)) return void user.toChat("<span class='warning'>You must be wearing the wheely-heels to use them!</span>");
    if (!this.W.isOccupant(user)) this.wheelToggle = false;
    if (this.wheelToggle) {
      this.W.unbuckleMob(user);
      this.wheelToggle = false;
      return;
    }
    this.W.forceMove(user.getTurf());
    this.W.buckleMob(user);
    this.wheelToggle = true;
  }
  override dropped(user: Mob) {
    if (this.wheelToggle && this.W && user instanceof Living) {
      this.W.unbuckleMob(user);
      this.wheelToggle = false;
    }
    this.wheelAction?.remove(user);
    super.dropped(user);
  }
  override destroy() {
    this.W?.qdel();
    this.W = null;
    super.destroy();
  }
}

/** /obj/item/clothing/shoes/kindleKicks: a burst of coloured light */
export class KindleKicks extends Shoes {
  override type = "/obj/item/clothing/shoes/kindleKicks";
  lightCycle = 0;
  active = false;
  private kickAction: ItemAction | null = null;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== SLOT_SHOES) return;
    if (!this.kickAction) {
      this.kickAction = new ItemAction(this);
      this.kickAction.name = "Activate Kindle Kicks";
    }
    this.kickAction.grant(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.kickAction?.remove(user);
  }
  uiActionClick(_user: Mob) {
    if (this.active) return;
    this.active = true;
    this.randomLight();
    this.addTimer(() => this.lightUp(), 5);
  }
  private randomLight() {
    this.lightRange = 2;
    this.lightPower = 3;
    this.lightColor = `#${[rand(0, 255), rand(0, 255), rand(0, 255)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  }
  /** lightUp() */
  lightUp() {
    if (this.lightCycle < 15) {
      this.randomLight();
      this.lightCycle += 1;
      this.addTimer(() => this.lightUp(), 5);
    } else {
      this.lightRange = 0;
      this.lightCycle = 0;
      this.active = false;
    }
  }
}

/** /obj/item/clothing/shoes/cowboy: inspected for snakes, a while ago */
export class CowboyBoots extends Shoes {
  override type = "/obj/item/clothing/shoes/cowboy";
  occupants: Living[] = [];
  maxOccupants = 4;
  override initialize() {
    super.initialize();
    if (prob(2)) {
      const bootsnake = world.spawn<Living>("/mob/living/simple_animal/hostile/retaliate/poison/snake", this);
      this.occupants.push(bootsnake);
    }
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== SLOT_SHOES || !(user instanceof Carbon)) return;
    for (const occupant of this.occupants) {
      occupant.forceMove(user.dropLocation());
      user.visibleMessage(`<span class='warning'>${e(user.name)} recoils as something slithers out of ${e(this.name)}.</span>`, `<span class='userdanger'> You feel a sudden stabbing pain in your ${pick(["foot", "toe", "ankle"])}!</span>`);
      // Is one second paralyze better here? I feel you would fall on your ass in some fashion.
      user.knockdown(20);
      user.applyDamage(5, "brute", pick(["r_leg", "l_leg"]));
      if (occupant.isType("/mob/living/simple_animal/hostile/retaliate/poison")) user.reagents.add("/datum/reagent/toxin", 7);
    }
    this.occupants = [];
  }
  /** MouseDrop_T(): snakes, headcrabs and larvae fit inside */
  override mouseDrop(target: Atom, user: Mob): boolean {
    if (!(target instanceof Living) || !(user instanceof Living)) return false;
    if (user.stat || !user.mobilityItem || user.restrained() || !this.adjacent(user) || !user.adjacent(target) || target.stat === 2) return false;
    if (this.occupants.length >= this.maxOccupants) {
      user.toChat(`<span class='notice'>${e(this.name)} are full!</span>`);
      return true;
    }
    if (target.isType("/mob/living/simple_animal/hostile/retaliate/poison/snake") || target.isType("/mob/living/simple_animal/hostile/headcrab") || target.isType("/mob/living/carbon/alien/larva")) {
      this.occupants.push(target);
      target.forceMove(this);
      user.toChat(`<span class='notice'>${e(target.name)} slithers into ${e(this.name)}</span>`);
    }
    return true;
  }
  /** container_resist() */
  async containerResist(user: Living) {
    if (!(await user.doAfter(10, user))) return;
    user.forceMove(user.dropLocation());
    this.occupants = this.occupants.filter((o) => o !== user);
  }
}

/** SHOES_SLOWDOWN */
const SHOES_SLOWDOWN = 0;

/** /obj/item/clothing/shoes/sneakers/orange: handcuffs chain them together */
export class OrangeShoes extends Shoes {
  override type = "/obj/item/clothing/shoes/sneakers/orange";
  chained = 0;
  override attackSelf(user: Mob) {
    if (this.chained) {
      this.chained = 0;
      this.slowdown = SHOES_SLOWDOWN;
      world.spawn("/obj/item/restraints/handcuffs", user.loc);
      this.iconState = "orange";
      this.updateIcon();
    }
  }
  override attackBy(H: Item, user: Mob, params?: Record<string, unknown>) {
    void super.attackBy(H, user, params);
    // Note: not using istype here because we want to ignore all subtypes
    if (H.type === "/obj/item/restraints/handcuffs" && !this.chained) {
      H.qdel();
      this.chained = 1;
      this.slowdown = 15;
      this.iconState = "orange1";
      this.updateIcon();
    }
    return true;
  }
  /** Chained shoes need someone else to take them off */
  private stuckOn(user: Mob) {
    if (user instanceof Human && user.slots.shoes === this && this.chained === 1) {
      user.toChat("<span class='warning'>You need help taking these off!</span>");
      return true;
    }
    return false;
  }
  override allowAttackHandDrop(user: Mob) {
    return !this.stuckOn(user) && super.allowAttackHandDrop(user);
  }
  override allowMouseDropToHand(user: Mob) {
    return !this.stuckOn(user) && super.allowMouseDropToHand(user);
  }
}

registerType("/obj/item/clothing/shoes/sneakers/orange", OrangeShoes);
registerType("/obj/item/clothing/shoes/galoshes/dry", AbsorbentGaloshes);
registerType("/obj/item/clothing/shoes/clown_shoes", ClownShoes);
registerType("/obj/item/clothing/shoes/cult/alt/ghost", GhostCultBoots);
registerType("/obj/item/clothing/shoes/bhop", JumpBoots);
registerType("/obj/item/clothing/shoes/bronze", BronzeBoots);
registerType("/obj/item/clothing/shoes/wheelys", WheelyHeels);
registerType("/obj/item/clothing/shoes/kindleKicks", KindleKicks);
registerType("/obj/item/clothing/shoes/cowboy", CowboyBoots);
