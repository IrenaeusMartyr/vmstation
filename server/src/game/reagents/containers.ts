// Food and drinks, from modules/food_and_drinks; the other reagent containers are in reagent_containers/, re-exported
// here
import { Trait } from "../../engine/traits";
import { ReagentFlag } from "./reagent_flags";
import { resolvedVars } from "../../engine/typetree";
import { blendedIcon } from "@vmstation/shared";
import type { ThrownThing } from "../../engine/movable";
import type { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { Item } from "../../engine/item";
import type { AnimalAttacker } from "../../engine/obj";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Reagents, REAGENTS, reagentName } from "./holder";
import { ReagentMethod } from "./reagent";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, pTheir } from "../util";
import { initial, isSubtype, typeExists } from "../../engine/typetree";
import { Movable } from "../../engine/movable";
import { Intent } from "../../engine/mob";
import { SSblackbox, FeedbackType } from "../blackbox";

import { ReagentContainer } from "./reagent_containers/reagent_container";
import { GlassContainer } from "./reagent_containers/glass";
export { ReagentContainer } from "./reagent_containers/reagent_container";
export { GlassContainer, Beaker, Bucket, Mortar } from "./reagent_containers/glass";
export { Bottle } from "./reagent_containers/bottle";
export { Syringe, SyringeMode } from "./reagent_containers/syringes";
export { Dropper } from "./reagent_containers/dropper";
export { Pill } from "./reagent_containers/pill";
export { Patch } from "./reagent_containers/patch";
export { Hypospray, Medipen } from "./reagent_containers/hypospray";
export { Spray } from "./reagent_containers/spray";
export { ChemPack } from "./reagent_containers/chem_pack";
export { BorgHypo } from "./reagent_containers/borghydro";
export { Medigel } from "./reagent_containers/medigel";

export const GROSS = 1024; // foodtype flags from the original
const TOXIC = 2048;
const JUNKFOOD = 8; // code/__DEFINES/food.dm
const BREAKFAST = 8192;
/** STOP_SERVING_BREAKFAST: breakfast only counts in the first 15 minutes of the round */
const STOP_SERVING_BREAKFAST = 15 * 60_000;
let roundStartedAt = Date.now();
world.events.on("roundStart", () => (roundStartedAt = Date.now()));

function logChem(user: Mob, target: Atom, what: string, r: Reagents) {
  log(LogCategory.Attack, `${user.userkey}/${user.name} ${what} ${(target as Mob).userkey ?? ""}/${target.name}: ${r.list.map((e) => `${reagentName(e.type)} ${e.volume.toFixed(1)}u`).join(", ")}`);
}

// ---- food ----
export class Food extends ReagentContainer {
  override type = "/obj/item/reagent_containers/food";
  /** food/Initialize(): somewhere random on the tile unless the map put it there */
  override initialize() {
    super.initialize();
    if (!world.mapload) {
      this.pixelX = rand(-5, 5);
      this.pixelY = rand(-5, 5);
    }
  }

  onReagentChange() {
    this.updateIcon();
  }
  foodtype = 0;
  tastes: Record<string, number> | null = null;
  override possibleTransferAmounts: number[] = [];

  /** food/checkLiked(): species (and quirk) food likes, with disgust and a mood */
  checkLiked(fraction: number, M: Mob) {
    if (this.lastCheckTime + 50 >= world.time) return;
    if (!(M instanceof Human)) return;
    const H = M;
    const ft = this.foodtype;
    if (!H.hasTrait(Trait.Ageusia)) {
      if (ft & H.toxicFood) {
        H.toChat("<span class='warning'>What the hell was that thing?!</span>");
        H.adjustDisgust(25 + 30 * fraction);
        world.events.emit("moodEvent", H, "toxic_food", "disgusting_food");
      } else if (ft & H.dislikedFood) {
        H.toChat("<span class='notice'>That didn't taste very good...</span>");
        H.adjustDisgust(11 + 15 * fraction);
        world.events.emit("moodEvent", H, "gross_food", "gross_food");
      } else if (ft & H.likedFood) {
        H.toChat("<span class='notice'>I love this taste!</span>");
        H.adjustDisgust(-5 + -2.5 * fraction);
        world.events.emit("moodEvent", H, "fav_food", "favorite_food");
      }
    } else if (ft & H.toxicFood) {
      H.toChat("<span class='warning'>You don't feel so good...</span>");
      H.adjustDisgust(25 + 30 * fraction);
    }
    if (ft & BREAKFAST && Date.now() - roundStartedAt < STOP_SERVING_BREAKFAST) world.events.emit("moodEvent", H, "breakfast", "breakfast");
    this.lastCheckTime = world.time;
  }

  /** last_check_time */
  lastCheckTime = -Infinity;
}

/** The sharpness at which slicing loses nothing (IS_SHARP_ACCURATE) */
const IS_SHARP_ACCURATE = 2;
const WEIGHT_CLASS_SMALL = 2;
const NUTRITION_LEVEL_STARVING = 150;
/** CLICK_CD_MELEE */
const CLICK_CD_MELEE = 8;

/** A mob's nutrition, satiety and overeating (mob vars in the original; only humans keep them here) */
type Eater = Carbon & { nutrition?: number; satiety?: number; overeatduration?: number };

/**
 * snacks.dm: food people actually eat. It's made full of reagents and gone when they are, a bite at a time; sliced on
 * a table with something sharp, filled into custom food, and tablecrafted from its parts
 */
export class Snack extends Food {
  override type = "/obj/item/reagent_containers/food/snacks";
  bitesize = 2;
  bitecount = 0;
  /** a path, or the trash item itself */
  trash: string | Item | null = null;
  /** path of what slicing it makes */
  slicePath: string | null = null;
  slicesNum = 0;
  eatverb: string | null = null;
  /** path of what drying it makes (-1 for grown: itself) */
  driedType: string | number | null = null;
  dry = 0;
  /** path of what microwaving it makes */
  cookedType: string | null = null;
  /** colour when added to custom food */
  fillingColor = "#FFFFFF";
  /** path of the custom food it's the base of */
  customFoodType: string | null = null;
  /** junk food lowers satiety */
  junkiness = 0;
  /** reagents added on top of the ingredients' when crafted or cooked */
  bonusReagents: Record<string, number> | null = null;
  /** can it be a custom food's filling */
  customfoodfilling = 1;
  override volume = 50;

  /** Nutriment and vitamins carry what the food tastes of */
  protected override addInitialReagents(): void {
    if (!this.tastes || !Object.keys(this.tastes).length) return super.addInitialReagents();
    for (const [rid, amount] of Object.entries(this.listReagents ?? {})) {
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") this.reagents.add(rid, amount, { ...this.tastes });
      else this.reagents.add(rid, amount);
    }
  }

  /** On_Consume(): once it's all eaten it's gone, leaving its trash in the eater's hands */
  onConsume(eater: Living | null, _user: Mob | null = null) {
    if (!eater || this.reagents.total) return;
    const location = this.loc;
    const trashItem = this.generateTrash(location);
    this.qdel();
    if (location instanceof Living && trashItem) location.putInHands(trashItem);
  }

  override attackSelf(_user: Mob) {}

  /** attack(): eating it or feeding it to someone, by how full they are */
  override async attack(M: Mob, user: Mob): Promise<unknown> {
    if (user.intent === Intent.Harm) return super.attack(M, user);
    if (!this.eatverb) this.eatverb = pick(["bite", "chew", "nibble", "gnaw", "gobble", "chomp"]);
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>None of ${escapeHtml(this.name)} left, oh no!</span>`);
      this.qdel();
      return false;
    }
    if (!(M instanceof Carbon)) return 0;
    if (!this.canConsume(M, user)) return false;
    const E = M as Eater;
    let fullness = (E.nutrition ?? 0) + 10;
    // what's being digested counts too
    for (const C of M.reagents.list) {
      const factor = (C as { nutrimentFactor?: number }).nutrimentFactor;
      if (factor !== undefined) fullness += (factor * C.volume) / C.metabolizationRate;
    }
    const n = escapeHtml(this.name);
    const v = this.eatverb;
    if (M === user) {
      if (this.junkiness && (E.satiety ?? 0) < -150 && (E.nutrition ?? 0) > NUTRITION_LEVEL_STARVING + 50 && !(user instanceof Living && user.hasTrait(Trait.Voracious))) {
        M.toChat("<span class='warning'>You don't feel like eating any more junk food at the moment!</span>");
        return false;
      } else if (fullness <= 50) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} hungrily ${v}s the ${n}, gobbling it down!</span>`, `<span class='notice'>You hungrily ${v} the ${n}, gobbling it down!</span>`);
      else if (fullness > 50 && fullness < 150) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} hungrily ${v}s the ${n}.</span>`, `<span class='notice'>You hungrily ${v} the ${n}.</span>`);
      else if (fullness > 150 && fullness < 500) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${v}s the ${n}.</span>`, `<span class='notice'>You ${v} the ${n}.</span>`);
      else if (fullness > 500 && fullness < 600) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} unwillingly ${v}s a bit of the ${n}.</span>`, `<span class='notice'>You unwillingly ${v} a bit of the ${n}.</span>`);
      else if (fullness > 600 * (1 + (E.overeatduration ?? 0) / 2000)) {
        // The more you eat - the more you can eat
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} cannot force any more of the ${n} to go down ${pTheir(user)} throat!</span>`, `<span class='warning'>You cannot force any more of the ${n} to go down your throat!</span>`);
        return false;
      }
      // nom nom nom
      if (M.hasTrait(Trait.Voracious)) M.changeNextMove(CLICK_CD_MELEE * 0.5);
    } else {
      if (fullness <= 600 * (1 + (E.overeatduration ?? 0) / 1000)) {
        M.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(M.name)} ${n}.</span>`, `<span class='userdanger'>${escapeHtml(user.name)} attempts to feed you ${n}.</span>`);
      } else {
        M.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} cannot force any more of ${n} down ${escapeHtml(M.name)}'s throat!</span>`, `<span class='warning'>${escapeHtml(user.name)} cannot force any more of ${n} down your throat!</span>`);
        return false;
      }
      if (!(await user.doMob(M))) return;
      logChem(user, M, "fed", this.reagents);
      M.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} forces ${escapeHtml(M.name)} to eat ${n}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} forces you to eat ${n}!</span>`);
    }
    if ((E.satiety ?? 0) > -200 && E.satiety !== undefined) E.satiety -= this.junkiness;
    if (M.loc) world.playSound(M.loc, "sound/items/eatfood.ogg", rand(10, 50), true);
    if (!this.reagents.total) return 0;
    world.events.emit("foodEaten", this, M, user);
    const fraction = Math.min(this.bitesize / this.reagents.total, 1);
    this.reagents.transferTo(M.reagents, this.bitesize, 1, true, false, ReagentMethod.Ingest, true, false, user);
    this.bitecount++;
    this.onConsume(M, user);
    this.checkLiked(fraction, M);
    return true;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const n = escapeHtml(this.name);
    if (this.bitecount === 1) out.push(`${n} was bitten by someone!`);
    else if (this.bitecount === 2 || this.bitecount === 3) out.push(`${n} was bitten ${this.bitecount} times!`);
    else if (this.bitecount > 3) out.push(`${n} was bitten multiple times!`);
    return out;
  }

  /** attackby(): storage puts it away; a small snack fills custom food; something sharp slices it */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (W.isType("/obj/item/storage")) {
      super.attackBy(W, user, params);
      return false;
    }
    if (W instanceof Snack && this.customFoodType && typeExists(this.customFoodType)) {
      if (W.wClass > WEIGHT_CLASS_SMALL) {
        user.toChat(`<span class='warning'>${escapeHtml(W.name)} is too big for ${escapeHtml(this.name)}!</span>`);
        return false;
      }
      if (!W.customfoodfilling || W.isType("/obj/item/reagent_containers/food/snacks/customizable") || W.isType("/obj/item/reagent_containers/food/snacks/pizzaslice/custom") || W.isType("/obj/item/reagent_containers/food/snacks/cakeslice/custom")) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} can't be filled with ${escapeHtml(W.name)}!</span>`);
        return false;
      }
      if (this.contents.length >= 20) {
        user.toChat(`<span class='warning'>You can't add more ingredients to ${escapeHtml(this.name)}!</span>`);
        return false;
      }
      const C = world.spawn<Snack & { initializeCustomFood(BASE: Item, I: Item | null, user: Mob | null): void }>(this.customFoodType, this.getTurf());
      C.initializeCustomFood(this, W, user);
      return false;
    }
    const sharp = W.sharpness;
    if (sharp) return this.slice(sharp, W, user);
    void super.attackBy(W, user, params);
    return false;
  }

  /** CheckParts(): tablecrafted, it takes every reagent of its parts, keeps only the recipe's real parts, and gets its
   * bonus reagents */
  override checkParts(parts: Atom[], R?: unknown): void {
    super.checkParts(parts, R);
    this.reagents.clear();
    for (const RC of [...this.contents]) if (RC instanceof ReagentContainer) RC.reagents.transferTo(this.reagents, RC.reagents.maxVolume);
    const realParts = (R as { realParts?: string[] | null } | undefined)?.realParts;
    if (realParts) for (const A of [...this.contents]) if (!realParts.some((B) => A.isType(B))) A.qdel();
    SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, this.type);
    for (const [rid, amount] of Object.entries(this.bonusReagents ?? {})) {
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") this.reagents.add(rid, amount, this.tastes);
      else this.reagents.add(rid, amount);
    }
  }

  /** slice(): on a table, operating table or tray; an inaccurate blade loses a slice */
  slice(accuracy: number, W: Item, user: Mob): boolean {
    if (!this.slicesNum || this.slicesNum <= 0 || !this.slicePath) return false;
    const T = this.loc;
    if (!T?.isTurf() || (!T.contents.some((c) => c.isType("/obj/structure/table")) && !T.contents.some((c) => c.isType("/obj/structure/table/optable")) && !T.contents.some((c) => c.isType("/obj/item/storage/bag/tray")))) {
      user.toChat(`<span class='warning'>You cannot slice ${escapeHtml(this.name)} here! You need a table or at least a tray.</span>`);
      return false;
    }
    let slicesLost = 0;
    if (accuracy >= IS_SHARP_ACCURATE) user.visibleMessage(`${escapeHtml(user.name)} slices ${escapeHtml(this.name)}.`, `<span class='notice'>You slice ${escapeHtml(this.name)}.</span>`);
    else {
      user.visibleMessage(`${escapeHtml(user.name)} inaccurately slices ${escapeHtml(this.name)} with ${escapeHtml(W.name)}!`, `<span class='notice'>You inaccurately slice ${escapeHtml(this.name)} with your ${escapeHtml(W.name)}!</span>`);
      slicesLost = rand(1, Math.min(1, Math.round(this.slicesNum / 2)));
    }
    const reagentsPerSlice = this.reagents.total / this.slicesNum;
    for (let i = 1; i <= this.slicesNum - slicesLost; i++) {
      const slice = world.spawn<Snack>(this.slicePath, this.loc);
      this.initializeSlice(slice, reagentsPerSlice);
    }
    this.qdel();
    return true;
  }

  /** initialize_slice(): the slice starts empty and takes its share; a renamed or redescribed food passes that on */
  initializeSlice(slice: Snack, reagentsPerSlice: number) {
    slice.reagents = new Reagents(slice.volume, slice, slice.reagentFlags);
    this.reagents.transferTo(slice.reagents, reagentsPerSlice);
    if (this.name !== initial(this.type, "name")) slice.name = `slice of ${this.name}`;
    if (this.desc !== initial(this.type, "desc")) slice.desc = `${this.desc}`;
    // if something overrode the food type, the slice carries it over
    if (this.foodtype !== (Number(initial(this.type, "foodtype")) || 0)) slice.foodtype = this.foodtype;
  }

  /** generate_trash(): the trash made (or moved) where it's asked for, once */
  generateTrash(location: Atom | null): Item | null {
    if (!this.trash) return null;
    if (typeof this.trash === "string") {
      if (!isSubtype(this.trash, "/obj/item")) return null;
      const made = world.spawn<Item>(this.trash, location);
      this.trash = null;
      return made;
    }
    const trashItem = this.trash;
    trashItem.forceMove(location);
    this.trash = null;
    return trashItem;
  }

  /** update_overlays(): the custom filling drawn over it, in S's colour (a random one for plain white) */
  updateFillingOverlays(S: Snack) {
    this.cutOverlays();
    const color = S.fillingColor === "#FFFFFF" ? pick(["#FF0000", "#0000FF", "#008000", "#FFFF00"]) : S.fillingColor;
    this.addOverlay({ icon: this.icon, state: `${initial(this.type, "iconState")}_filling`, color });
  }

  /** microwave_act(): it becomes its cooked form, or a burnt mess (dirtying the microwave); the birthday cake becomes a
   * cake hat */
  override microwaveAct(M: Atom | null): Item | null {
    if (this.isType("/obj/item/reagent_containers/food/snacks/store/cake/birthday")) {
      world.spawn("/obj/item/clothing/head/hardhat/cakehat", this.getTurf());
      this.qdel();
      return null;
    }
    const T = this.getTurf();
    let result: Item;
    if (this.cookedType) {
      result = world.spawn<Item>(this.cookedType, T);
      const mw = M as (Atom & { efficiency?: number }) | null;
      if (result instanceof Snack) this.initializeCookedFood(result, mw?.isType("/obj/machinery/microwave") ? (mw.efficiency ?? 0) : 1);
      SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, result.type);
    } else {
      result = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/badrecipe", T);
      const mw = M as (Atom & { dirty?: number }) | null;
      if (mw?.isType("/obj/machinery/microwave") && (mw.dirty ?? 0) < 100) mw.dirty = (mw.dirty ?? 0) + 1;
    }
    this.qdel();
    return result;
  }

  /** initialize_cooked_food(): the cooked food starts empty, takes what the raw food had and gets its bonus reagents */
  initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    S.reagents = new Reagents(S.volume, S, S.reagentFlags);
    this.reagents.transferTo(S.reagents, this.reagents.total);
    for (const [rid, n] of Object.entries(S.bonusReagents ?? {})) {
      const amount = n * cookingEfficiency;
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") S.reagents.add(rid, amount, this.tastes);
      else S.reagents.add(rid, amount);
    }
  }

  /** Destroy(): whatever is inside falls out */
  override destroy() {
    const where = this.dropLocation();
    for (const something of [...this.contents]) if (something instanceof Movable) something.forceMove(where);
    super.destroy();
  }

  /** attack_animal(): a corgi nibbles at it, and after five bites it's gone */
  override attackAnimal(M: AnimalAttacker): boolean {
    if (!M.isType("/mob/living/simple_animal")) return false;
    if (M.isType("/mob/living/simple_animal/pet/dog/corgi")) {
      if (this.bitecount === 0 || prob(50)) M.emote(`me nibbles away at the ${this.name}`, false);
      this.bitecount++;
      // Why should carbons get all the fun?
      world.events.emit("taste", M, this.reagents);
      if (this.bitecount >= 5) {
        const sattisfactionText = pick(["burps from enjoyment", "yaps for more", "woofs twice", `looks at the area where the ${this.name} was`]);
        if (sattisfactionText) M.emote(`me ${sattisfactionText}`, false);
        this.qdel();
      }
    }
    return false;
  }

  /** MouseDrop(): on a table, the table is what's dragged (atom/MouseDrop() hands it to over's MouseDrop_T) */
  mouseDragTo(over: Atom, user: Mob): boolean {
    const TB = this.getTurf()?.contents.find((c) => c.isType("/obj/structure/table"));
    if (!TB) return false;
    (over as Atom & { mouseDrop?(from: Atom, user: Mob): unknown }).mouseDrop?.(TB, user);
    return true;
  }

}

/** /obj/item/reagent_containers/food/snacks/store: bread and cakes with a small item slipped inside */
export class StoreSnack extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/store";
  storedItem = 0;

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean {
    void super.attackBy(W, user, params);
    // snacks can't be slipped inside: they're used for custom foods
    if (W.wClass <= WEIGHT_CLASS_SMALL && !(W instanceof Snack)) {
      if (W.sharpness) return false;
      if (this.storedItem) return false;
      if (!(user instanceof Carbon)) return false;
      if (this.contents.length >= 20) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is full.</span>`);
        return false;
      }
      user.toChat(`<span class='notice'>You slip ${escapeHtml(W.name)} inside ${escapeHtml(this.name)}.</span>`);
      user.transferItemTo(W, this);
      world.events.emit("touched", this, user, null);
      this.storedItem = 1;
      return true;
    }
    return false;
  }
}

/** drinks.dm: containers made full, drunk a gulp at a time, that shatter when thrown or shot if they're glass */
export class Drink extends Food {
  override type = "/obj/item/reagent_containers/food/drinks";
  /** "This is now officially broken ... need to think of a nice way to fix it." */
  gulpSize = 5;
  /** so milk cartons don't shatter when someone gets hit by one */
  isGlass = true;
  override volume = 50;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50];

  /** on_reagent_change(): a fifth of what's left, at least five */
  override onReagentChange() {
    if (this.gulpSize < 5) this.gulpSize = 5;
    else this.gulpSize = Math.max(Math.round(this.reagents.total / 5), 5);
    super.onReagentChange();
  }

  override async attack(M: Mob, user: Mob): Promise<unknown> {
    if (!this.reagents || !this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return 0;
    }
    if (!this.canConsume(M, user)) return 0;
    if (!this.isDrainable()) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s lid hasn't been opened!</span>`);
      return 0;
    }
    if (M === user) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} swallows a gulp of ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You swallow a gulp of ${escapeHtml(this.name)}.</span>`);
      // chug! chug! chug!
      if (M instanceof Living && M.hasTrait(Trait.Voracious)) M.changeNextMove(CLICK_CD_MELEE * 0.5);
    } else {
      M.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(M.name)} the contents of ${escapeHtml(this.name)}.</span>`, `<span class='userdanger'>${escapeHtml(user.name)} attempts to feed you the contents of ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(M))) return;
      // The drink might be empty after the delay, such as by spam-feeding
      if (!this.reagents || !this.reagents.total) return;
      M.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fed ${escapeHtml(M.name)} the contents of ${escapeHtml(this.name)}.</span>`, `<span class='userdanger'>${escapeHtml(user.name)} fed you the contents of ${escapeHtml(this.name)}.</span>`);
      logChem(user, M, "fed", this.reagents);
    }
    const fraction = Math.min(this.gulpSize / this.reagents.total, 1);
    this.checkLiked(fraction, M);
    this.reagents.reaction(M, ReagentMethod.Ingest, fraction);
    this.reagents.transferTo((M as Carbon).reagents, this.gulpSize, 1, true, false, null, true, false, user);
    if (M.loc) world.playSound(M.loc, "sound/items/drink.ogg", rand(10, 50), true);
    return 1;
  }

  /** afterattack(): pour into something refillable, or fill from something drainable; a cyborg's drink refills
   * itself a minute later at the cost of its cell */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity) return;
    const T = target as Atom & { reagents?: Reagents | null };
    if (target.isRefillable() && this.isDrainable()) {
      if (!this.reagents.total) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty.</span>`);
        return;
      }
      if (T.reagents?.holderFull()) {
        user.toChat(`<span class='warning'>${escapeHtml(target.name)} is full.</span>`);
        return;
      }
      const refill = this.reagents.majority();
      const trans = T.reagents ? this.reagents.transferTo(T.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user) : 0;
      user.toChat(`<span class='notice'>You transfer ${trans} units of the solution to ${escapeHtml(target.name)}.</span>`);
      // Cyborg modules that include drinks automatically refill themselves, but drain the borg's cell
      if (user.isType("/mob/living/silicon/robot")) {
        (user as Mob & { cell?: { use(n: number): unknown } | null }).cell?.use(30);
        const holder = this.reagents;
        if (refill) this.addTimer(() => holder.add(refill, trans), 600);
      }
    } else if (target.isDrainable()) {
      // A dispenser. Transfer FROM it TO us
      if (!this.isRefillable()) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s tab isn't open!</span>`);
        return;
      }
      if (!T.reagents?.total) {
        user.toChat(`<span class='warning'>${escapeHtml(target.name)} is empty.</span>`);
        return;
      }
      if (this.reagents.holderFull()) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is full.</span>`);
        return;
      }
      const trans = T.reagents.transferTo(this.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
      user.toChat(`<span class='notice'>You fill ${escapeHtml(this.name)} with ${trans} units of the contents of ${escapeHtml(target.name)}.</span>`);
    }
  }

  /** attackby(): something hot heats it */
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const hotness = I.isHot();
    if (hotness && this.reagents) {
      this.reagents.exposeTemperature(hotness);
      user.toChat(`<span class='notice'>You heat ${escapeHtml(this.name)} with ${escapeHtml(I.name)}!</span>`);
    }
    return super.attackBy(I, user, params);
  }

  /** throw_impact(): smashed unless caught */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) this.smash(hitAtom, (TT?.thrower as Mob | null | undefined) ?? null, true);
    return caught;
  }

  /** smash(): glass breaks into a broken bottle in its shape, maybe a shard, which both bump the target */
  smash(target: Atom | null, _thrower: Mob | null = null, ranged = false) {
    if (!this.isGlass) return;
    // Invalid loc
    if (this.destroyed || !target) return;
    if (this.bartenderCheck(target) && ranged) return;
    const B = makeBrokenBottle(this);
    if (prob(33)) {
      const S = world.spawn<Movable>("/obj/item/shard", this.dropLocation());
      target.bumpedBy(S);
    }
    this.playSound("shatter", 70, true);
    world.events.emit("transferFingerprints", this, B);
    this.qdel();
    target.bumpedBy(B);
    return B;
  }

  /** bullet_act(): a brute shot smashes it */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (!P.nodamage && P.damageType === "brute" && !this.destroyed) this.smash(this.getTurf());
    return r;
  }
}

/** The broken bottle a drink leaves: its sprite with the broken outline blended over and the outline's key colour
 * cleared, at a random offset of up to five pixels */
export function makeBrokenBottle(D: Item): Item {
  const B = world.spawn<Item>("/obj/item/broken_bottle", D.loc);
  B.iconState = D.iconState;
  B.icon = blendedIcon("icons/obj/drinks", D.iconState, "icons/obj/drinks", "broken", rand(0, 5), 1, "#FF00DC");
  B.name = `broken ${D.name}`;
  return B;
}

registerType("/obj/item/reagent_containers/food", Food);
registerType("/obj/item/reagent_containers/food/snacks", Snack);
registerType("/obj/item/reagent_containers/food/snacks/store", StoreSnack);
registerType("/obj/item/reagent_containers/food/drinks", Drink);
void prob;
