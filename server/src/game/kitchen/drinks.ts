// The drink subtypes with code of their own, from drinks/drinks.dm, drinks/drinkingglass.dm and drinks/bottle.dm:
// mugs and paper cups that show when they're empty, the small carton dressed as its juice and bursting rather than
// shattering, the drinking glass that takes its drink's look and splashes it on harm intent, the shot glass, bottles
// smashed over heads, the broken bottle, absinthe's redacted names, the sake's rarer labels and the molotov
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, Mob } from "../../engine/mob";
import type { ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { FIRE_OVERLAY } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { Drink, makeBrokenBottle } from "../reagents/containers";
import { REAGENTS } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { Living, EffectType } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { logBomber } from "../../admin/secrets_logs";
import { messageAdmins } from "../announce";
import { keyName, areaCoord } from "../investigate";
import { logCombat } from "../../log";
import { pickNTake, pickWeight, prob, pThem } from "../util";

const DRINKS = "/obj/item/reagent_containers/food/drinks";
const BODY_ZONE_HEAD = "head";
/** foodtype flags (code/__DEFINES/food.dm) */
const enum FoodType {
  Meat = 1 << 0,
  Fruit = 1 << 5,
  Dairy = 1 << 6,
  Sugar = 1 << 9,
  Breakfast = 1 << 13,
}

/** mug: drawn empty when it is */
class Mug extends Drink {
  override type = `${DRINKS}/mug`;
  override onReagentChange() {
    this.iconState = this.reagents.total ? "tea" : "tea_empty";
    super.onReagentChange();
  }
}

/** sillycup: the paper cup */
class Sillycup extends Drink {
  override type = `${DRINKS}/sillycup`;
  override onReagentChange() {
    this.iconState = this.reagents.total ? "water_cup" : "water_cup_e";
    super.onReagentChange();
  }
}

/** The small carton's look for what's mostly in it */
const CARTONS: Record<string, { iconState: string; name: string; desc: string; foodtype: number }> = {
  "/datum/reagent/consumable/orangejuice": { iconState: "orangebox", name: "orange juice box", desc: "A great source of vitamins. Stay healthy!", foodtype: FoodType.Fruit | FoodType.Breakfast },
  "/datum/reagent/consumable/milk": { iconState: "milkbox", name: "carton of milk", desc: "An excellent source of calcium for growing space explorers.", foodtype: FoodType.Dairy | FoodType.Breakfast },
  "/datum/reagent/consumable/applejuice": { iconState: "juicebox", name: "apple juice box", desc: "Sweet apple juice. Don't be late for school!", foodtype: FoodType.Fruit },
  "/datum/reagent/consumable/grapejuice": { iconState: "grapebox", name: "grape juice box", desc: "Tasty grape juice in a fun little container. Non-alcoholic!", foodtype: FoodType.Fruit },
  "/datum/reagent/consumable/milk/chocolate_milk": { iconState: "chocolatebox", name: "carton of chocolate milk", desc: "Milk for cool kids!", foodtype: FoodType.Sugar },
  "/datum/reagent/consumable/ethanol/eggnog": { iconState: "nog2", name: "carton of eggnog", desc: "For enjoying the most wonderful time of the year.", foodtype: FoodType.Meat },
};

/** sillycup/smallcarton: bursts open rather than shattering */
class SmallCarton extends Sillycup {
  override type = `${DRINKS}/sillycup/smallcarton`;
  override smash(target: Atom | null, _thrower: Mob | null = null, ranged = false) {
    if (!target || (this.bartenderCheck(target) && ranged)) return;
    const B = makeBrokenBottle(this);
    B.force = 0;
    B.throwforce = 0;
    B.desc = "A carton with the bottom half burst open. Might give you a papercut.";
    world.events.emit("transferFingerprints", this, B);
    this.qdel();
    target.bumpedBy(B);
    return B;
  }
  override onReagentChange() {
    if (this.reagents.list.length) {
      const look = CARTONS[this.reagents.majority() ?? ""];
      if (look) {
        this.iconState = look.iconState;
        this.name = look.name;
        this.desc = look.desc;
        this.foodtype = look.foodtype;
      }
    } else {
      this.iconState = "juicebox";
      this.name = "small carton";
      this.desc = "A small carton, intended for holding drinks.";
    }
    // Drink's gulp size, not the paper cup's icon
    Drink.prototype.onReagentChange.call(this);
  }
}

/** drinkingglass: it looks like (and is named for) what's mostly in it */
class DrinkingGlass extends Drink {
  override type = `${DRINKS}/drinkingglass`;
  private reagentOverlay: Overlay | null = null;

  override onReagentChange() {
    this.reagentOverlay = null;
    if (this.reagents.list.length) {
      const R = REAGENTS.get(this.reagents.majority() ?? "");
      if (!this.renamedByPlayer) {
        this.name = R?.glassName ?? "glass of ...what?";
        this.desc = R?.glassDesc ?? "You can't really tell what this is.";
      }
      if (R?.glassIconState) this.iconState = R.glassIconState;
      else {
        this.iconState = "glass_empty";
        this.reagentOverlay = { icon: this.icon, state: "glassoverlay", color: this.reagents.mixColor() };
      }
    } else {
      this.iconState = "glass_empty";
      // so new drinks can rename the glass
      this.renamedByPlayer = false;
    }
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.reagentOverlay ? [this.reagentOverlay] : [];
  }

  /** attackby(): an egg broken into it */
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!I.isType("/obj/item/reagent_containers/food/snacks/egg")) return super.attackBy(I, user, params);
    if (this.reagents) {
      if (this.reagents.total >= this.reagents.maxVolume) user.toChat(`<span class='notice'>${e(this.name)} is full.</span>`);
      else {
        user.toChat(`<span class='notice'>You break ${e(I.name)} in ${e(this.name)}.</span>`);
        this.reagents.add("/datum/reagent/consumable/eggyolk", 5);
        I.qdel();
      }
    }
    return false;
  }

  /** attack(): on harm intent the drink goes over them */
  override async attack(target: Mob, user: Mob): Promise<unknown> {
    if (user.intent === Intent.Harm && (target as Mob & { reagents?: unknown }).reagents && this.reagents.total) {
      target.visibleMessage(`<span class='danger'>${e(user.name)} splashes the contents of ${e(this.name)} onto ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} splashes the contents of ${e(this.name)} onto you!</span>`);
      logCombat(user, target, "splashed", this);
      this.reagents.reaction(target, ReagentMethod.Touch);
      this.reagents.clear();
      return;
    }
    return super.attack(target, user);
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity || !this.checkAllowedItems(target, false, true)) return;
    if (this.reagents.total && user.intent === Intent.Harm) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} splashes the contents of ${e(this.name)} onto ${e(target.name)}!</span>`, `<span class='notice'>You splash the contents of ${e(this.name)} onto ${e(target.name)}.</span>`);
      this.reagents.reaction(target, ReagentMethod.Touch);
      this.reagents.clear();
    }
  }
}

/** drinkingglass/shotglass: gulped fifteen at a time */
class ShotGlass extends DrinkingGlass {
  override type = `${DRINKS}/drinkingglass/shotglass`;
  private shotOverlay: Overlay | null = null;
  override onReagentChange() {
    this.shotOverlay = null;
    if (this.gulpSize < 15) this.gulpSize = 15;
    else this.gulpSize = Math.max(Math.round(this.reagents.total / 15), 15);
    if (this.reagents.list.length > 0) {
      const largestReagent = REAGENTS.get(this.reagents.majority() ?? "");
      this.name = "filled shot glass";
      this.desc = "The challenge is not taking as many as you can, but guessing what it is before you pass out.";
      if (largestReagent?.shotGlassIconState) this.iconState = largestReagent.shotGlassIconState;
      else {
        this.iconState = "shotglassclear";
        this.shotOverlay = { icon: this.icon, state: "shotglassoverlay", color: this.reagents.mixColor() };
      }
    } else {
      this.iconState = "shotglass";
      this.name = "shot glass";
      this.desc = "A shot glass - the universal symbol for bad decisions.";
    }
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.shotOverlay ? [this.shotOverlay] : [];
  }
}

/** drinkingglass/filled: looks the part from the start */
class FilledGlass extends DrinkingGlass {
  override type = `${DRINKS}/drinkingglass/filled`;
  override initialize() {
    super.initialize();
    this.onReagentChange();
  }
}

registerType(`${DRINKS}/mug`, Mug);
registerType(`${DRINKS}/sillycup`, Sillycup);
registerType(`${DRINKS}/sillycup/smallcarton`, SmallCarton);
registerType(`${DRINKS}/drinkingglass`, DrinkingGlass);
registerType(`${DRINKS}/drinkingglass/shotglass`, ShotGlass);
registerType(`${DRINKS}/drinkingglass/filled`, FilledGlass);

// ---- bottle.dm ----

/** bottle: smashed over someone's head on harm intent, longer the less their helmet stops */
export class DrinkBottle extends Drink {
  override type = `${DRINKS}/bottle`;
  /** Directly relates to the 'knockdown' duration. Lowered by armor (i.e. helmets) */
  static readonly duration = 13;

  override smash(target: Atom | null, thrower: Mob | null = null, ranged = false) {
    // Creates a shattering noise and replaces the bottle with a broken_bottle
    if (!target || (this.bartenderCheck(target) && ranged)) return;
    const B = makeBrokenBottle(this);
    if (!ranged && thrower) thrower.putInHands(B);
    if (this.isGlass) {
      if (prob(33)) {
        const S = world.spawn<Item>("/obj/item/shard", this.dropLocation());
        target.bumpedBy(S);
      }
      this.playSound("shatter", 70, true);
    } else {
      B.force = 0;
      B.throwforce = 0;
      B.desc = "A carton with the bottom half burst open. Might give you a papercut.";
    }
    B.name = `broken ${this.name}`;
    world.events.emit("transferFingerprints", this, B);
    this.qdel();
    target.bumpedBy(B);
    return B;
  }

  override async attack(target: Mob, user: Mob): Promise<unknown> {
    if (!target) return;
    if (user.intent !== Intent.Harm || !this.isGlass) return super.attack(target, user);
    if (user instanceof Living && user.hasTrait(Trait.Pacifism)) {
      user.toChat(`<span class='warning'>You don't want to harm ${e(target.name)}!</span>`);
      return;
    }
    if (!(target instanceof Living)) return;
    // Smashing bottles over someoen's head hurts
    this.force = 15;
    const affecting = user.zoneSelected;
    let armorBlock = 0;
    let armorDuration = 0;
    if (target instanceof Human) {
      armorBlock = target.runArmorCheck(affecting, "melee", "", "", this.armourPenetration);
      const head = target.getSlot("head") as (Item & { armor?: { melee?: number } | null }) | null;
      const headarmor = head?.isType("/obj/item/clothing/head") && affecting === BODY_ZONE_HEAD ? (head.armor?.melee ?? 0) : 0;
      armorDuration = DrinkBottle.duration - headarmor + this.force;
    } else {
      // Only humans can have armor, right?
      armorBlock = target.runArmorCheck(affecting, "melee");
      if (affecting === BODY_ZONE_HEAD) armorDuration = DrinkBottle.duration + this.force;
    }
    armorBlock = Math.min(90, armorBlock);
    target.applyDamage(this.force, "brute", affecting, armorBlock);
    let headAttackMessage = "";
    if (affecting === BODY_ZONE_HEAD && target instanceof Carbon) {
      headAttackMessage = " on the head";
      if (armorDuration) target.applyEffect(Math.min(armorDuration, 200), EffectType.Knockdown);
    }
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${e(user.name)} hits ${e(target.name)}${headAttackMessage} with a bottle of ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} hits you ${headAttackMessage} with a bottle of ${e(this.name)}!</span>`);
    } else {
      target.visibleMessage(`<span class='danger'>${e(target.name)} hits ${pThem(target)}self with a bottle of ${e(this.name)}${headAttackMessage}!</span>`, `<span class='userdanger'>You hit yourself with a bottle of ${e(this.name)}${headAttackMessage}!</span>`);
    }
    logCombat(user, target, "attacked", this);
    // The reagents in the bottle splash all over the target, thanks for the idea Nodrak
    this.splashReagents(target);
    // Finally, smash the bottle. This kills (del) the bottle
    this.smash(target, user);
  }
}

/** bottle/absinthe: its maker's name redacted, word by word */
class Absinthe extends DrinkBottle {
  override type = `${DRINKS}/bottle/absinthe`;
  override initialize() {
    super.initialize();
    this.redact();
  }
  /** redact(): "There was a large fight in the coderbus about a player reference in absinthe" */
  redact() {
    let shortname: string = pickWeight({ "T&T": 1, "A&A": 1, Generic: 1 })!;
    const fullnames: Record<string, string> = { "T&T": "Teal and Tealer", "A&A": "Ash and Asher", Generic: "Nanotrasen Cheap Imitations" };
    let fullname = fullnames[shortname];
    const removals = ["[REDACTED]", "[EXPLETIVE DELETED]", "[EXPUNGED]", "[INFORMATION ABOVE YOUR SECURITY CLEARANCE]", "[MOVE ALONG CITIZEN]", "[NOTHING TO SEE HERE]"];
    const chance = 50;
    if (prob(chance)) shortname = pickNTake(removals)!;
    const finalFullname: string[] = [];
    for (let word of fullname.split(" ")) {
      if (prob(chance)) word = pickNTake(removals)!;
      finalFullname.push(word);
    }
    fullname = finalFullname.join(" ");
    this.name = `${shortname} ${this.name}`;
    this.desc = `${this.desc} ${fullname} Inc.`;
  }
}
class PremiumAbsinthe extends Absinthe {
  override type = `${DRINKS}/bottle/absinthe/premium`;
  override redact() {}
}

/** bottle/sake: one in ten with the kitsune, one in ten of the rest Inubashiri's */
class Sake extends DrinkBottle {
  override type = `${DRINKS}/bottle/sake`;
  override initialize() {
    super.initialize();
    if (prob(10)) {
      this.name = "Fluffy Tail Sake";
      this.desc += " On the bottle is a picture of a kitsune with nine touchable tails.";
      this.iconState = "sakebottle_k";
    } else if (prob(10)) {
      this.name = "Inubashiri's Home Brew";
      this.desc += " Awoo.";
      this.iconState = "sakebottle_i";
    }
  }
}

/** bottle/molotov: lit, it sets alight what it hits if there's an accelerant in it; a carton one burns through */
class Molotov extends DrinkBottle {
  override type = `${DRINKS}/bottle/molotov`;
  accelerants = ["/datum/reagent/consumable/ethanol", "/datum/reagent/fuel", "/datum/reagent/clf3", "/datum/reagent/phlogiston", "/datum/reagent/napalm", "/datum/reagent/hellwater", "/datum/reagent/toxin/plasma", "/datum/reagent/toxin/spore_burning"];
  active = 0;

  override checkParts(parts: Atom[], R?: unknown) {
    super.checkParts(parts, R);
    const B = this.contents.find((c): c is DrinkBottle => c instanceof DrinkBottle);
    if (!B) return;
    this.iconState = B.iconState;
    B.reagents.copyTo(this.reagents, 100);
    if (!B.isGlass) {
      this.desc += " You're not sure if making this out of a carton was the brightest idea.";
      this.isGlass = false;
    }
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const firestarter = this.reagents.list.some((R) => this.accelerants.some((A) => R.isType(A)));
    if (firestarter && this.active) {
      hitAtom.fireAct(0, 0);
      world.spawn("/obj/effect/hotspot", hitAtom.getTurf());
    }
    return super.throwImpact(hitAtom, TT);
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (I.isHot() && !this.active) {
      this.active = 1;
      const msg = `has primed a ${this.name} at ${areaCoord(this)} for detonation.`;
      logBomber(`${keyName(user)} at ${areaCoord(user)} ${msg}`);
      messageAdmins(`${keyName(user)} ${msg}`);
      user.toChat(`<span class='info'>You light ${e(this.name)} on fire.</span>`);
      this.addOverlay(FIRE_OVERLAY);
      if (!this.isGlass) {
        this.addTimer(() => {
          if (!this.active || this.destroyed) return;
          let target: Atom | null = this.loc;
          for (let counter = 0; counter < 2; counter++) if (target?.isType("/obj/item/storage")) target = target.loc;
          if (target) {
            this.splashReagents(target);
            target.fireAct(0, 0);
          }
          this.qdel();
        }, 50);
      }
    }
    return false;
  }

  override attackSelf(user: Mob) {
    if (!this.active) return;
    if (!this.isGlass) {
      user.toChat("<span class='danger'>The flame's spread too far on it!</span>");
      return;
    }
    user.toChat(`<span class='info'>You snuff out the flame on ${e(this.name)}.</span>`);
    this.cutOverlay(FIRE_OVERLAY);
    this.active = 0;
  }
}

registerType(`${DRINKS}/bottle`, DrinkBottle);
registerType(`${DRINKS}/bottle/absinthe`, Absinthe);
registerType(`${DRINKS}/bottle/absinthe/premium`, PremiumAbsinthe);
registerType(`${DRINKS}/bottle/sake`, Sake);
registerType(`${DRINKS}/bottle/molotov`, Molotov);
