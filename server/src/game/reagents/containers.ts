// Food and drinks, from modules/food_and_drinks; the other reagent containers are in reagent_containers/, re-exported
// here
import { Trait } from "../../engine/traits";
import { ReagentFlag } from "./reagent_flags";
import { resolvedVars } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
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
import { pick, prob } from "../util";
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
  log(LogCategory.Attack, `${user.ckey}/${user.name} ${what} ${(target as Mob).ckey ?? ""}/${target.name}: ${r.list.map((e) => `${reagentName(e.type)} ${e.volume.toFixed(1)}u`).join(", ")}`);
}

// ---- food ----
export class Food extends ReagentContainer {
  override type = "/obj/item/reagent_containers/food";
  onReagentChange() {
    this.updateIcon();
  }
  foodtype = 0;
  tastes: Record<string, number> | null = null;
  override possibleTransferAmounts: number[] = [];
}

export class Snack extends Food {
  override type = "/obj/item/reagent_containers/food/snacks";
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
    const cooked = resolvedVars(this.type).cookedType;
    const cookedType = typeof cooked === "string" ? cooked : ((cooked as { $type?: string } | null)?.$type ?? null);
    if (cookedType) {
      result = world.spawn<Item>(cookedType, T);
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
    S.reagents = new Reagents(S.volume, S);
    this.reagents.transferTo(S.reagents, this.reagents.total);
    for (const [rid, n] of Object.entries(S.bonusReagents ?? {})) {
      const amount = n * cookingEfficiency;
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") S.reagents.add(rid, amount, this.tastes ? { ...this.tastes } : null);
      else S.reagents.add(rid, amount);
    }
  }
  bitesize = 2;
  bitecount = 0;
  trash: string | null = null;
  junkiness = 0;
  bonusReagents: Record<string, number> | null = null;
  override volume = 50;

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

  /** CheckParts(): food made by crafting */
  override checkParts(parts: Atom[]): void {
    super.checkParts(parts);
    SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, this.type);
  }

  /** Nutriment and vitamins carry what the food tastes of */
  protected override addInitialReagents(): void {
    if (!this.tastes || !Object.keys(this.tastes).length) return super.addInitialReagents();
    for (const [rid, amount] of Object.entries(this.listReagents ?? {})) {
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") this.reagents.add(rid, amount, { ...this.tastes });
      else this.reagents.add(rid, amount);
    }
  }

  override attackSelf(user: Mob) {
    void this.attack(user, user);
  }

  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (user.intent === Intent.Harm) return super.attack(target, user);
    if (!this.reagents.total) {
      user.toChat(`<span class='notice'>None of ${escapeHtml(this.name)} left, oh no!</span>`);
      this.qdel();
      return;
    }
    if (target instanceof Human && target.nutrition >= 550 && target === user && !(user as { traits?: Set<string> }).traits?.has("voracious")) {
      user.toChat(`<span class='warning'>You don't feel like eating any more junk food at the moment!</span>`);
      return;
    }
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(target.name)} ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(target))) return;
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} forces ${escapeHtml(target.name)} to eat ${escapeHtml(this.name)}!</span>`);
    } else {
      const fullness = target instanceof Human ? target.nutrition : 0;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${fullness < 50 ? "hungrily takes a bite out of" : fullness > 500 ? "unwillingly chews a bit of" : "takes a bite of"} ${escapeHtml(this.name)}.</span>`);
    }
    this.bite(target, user);
    // TRAIT_VORACIOUS: nom nom nom, half the click delay between bites
    if (target.hasTrait(Trait.Voracious)) user.changeNextMove(4);
  }

  /** food/checkLiked(): species (and quirk) food likes, with disgust and a mood */
  checkLiked(fraction: number, eater: Carbon) {
    if (!(eater instanceof Human) || this.lastCheck + 5000 > Date.now()) return;
    this.lastCheck = Date.now();
    const ft = this.foodtype;
    if (!eater.hasTrait(Trait.Ageusia)) {
      if (ft & eater.toxicFood) {
        eater.toChat("<span class='warning'>What the hell was that thing?!</span>");
        eater.disgust = Math.max(0, eater.disgust + 25 + 30 * fraction);
        world.events.emit("moodEvent", eater, "toxic_food", "disgusting_food");
      } else if (ft & eater.dislikedFood) {
        eater.toChat("<span class='notice'>That didn't taste very good...</span>");
        eater.disgust = Math.max(0, eater.disgust + 11 + 15 * fraction);
        world.events.emit("moodEvent", eater, "gross_food", "gross_food");
      } else if (ft & eater.likedFood) {
        eater.toChat("<span class='notice'>I love this taste!</span>");
        eater.disgust = Math.max(0, eater.disgust - 5 - 2.5 * fraction);
        world.events.emit("moodEvent", eater, "fav_food", "favorite_food");
      }
    } else if (ft & eater.toxicFood) {
      eater.toChat("<span class='warning'>You don't feel so good...</span>");
      eater.disgust = Math.max(0, eater.disgust + 25 + 30 * fraction);
    }
    if (ft & BREAKFAST && Date.now() - roundStartedAt < STOP_SERVING_BREAKFAST) world.events.emit("moodEvent", eater, "breakfast", "breakfast");
  }

  /** last_check_time: likes and dislikes are noticed at most every 5 seconds per food */
  lastCheck = 0;

  bite(eater: Carbon, user: Mob) {
    this.playSound("sound/items/eatfood.ogg", 30, true);
    this.checkLiked(Math.min(1, this.bitesize / Math.max(this.reagents.total, 0.01)), eater);
    if (this.foodtype & JUNKFOOD && eater instanceof Human && eater.nutrition > 450) eater.disgust += 5;
    logChem(user, eater, "fed food", this.reagents);
    this.reagents.transferTo(eater.reagents, this.bitesize, 1, true, false, ReagentMethod.Ingest);
    this.bitecount++;
    world.events.emit("foodEaten", this, eater, user);
    this.onConsume(eater);
    if (this.destroyed) return;
    if (!this.reagents.total) this.finishEating(eater, user);
  }

  /** On_Consume(): called after every bite (grown produce's genes react to being eaten) */
  onConsume(_eater: Carbon) {}

  finishEating(eater: Carbon, user: Mob) {
    if (this.trash) {
      const t = this.trash;
      const holder = this.holder;
      this.qdel();
      const trash = world.spawn<Item>(t, eater.getTurf());
      if (holder) holder.putInHands(trash);
      return;
    }
    this.qdel();
  }
}

export class Drink extends Food {
  override type = "/obj/item/reagent_containers/food/drinks";
  gulpSize = 5;
  isGlass = true;
  override volume = 50;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50];
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    // is_drainable(): a can with its tab still on
    if (!this.isDrainable()) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s lid hasn't been opened!</span>`);
      return;
    }
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(target.name)} the contents of ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(target))) return;
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fed ${escapeHtml(target.name)} the contents of ${escapeHtml(this.name)}.</span>`);
    } else user.toChat(`<span class='notice'>You swallow a gulp of ${escapeHtml(this.name)}.</span>`);
    const gulp = this.reagents.copy();
    gulp.removeAll(Math.max(0, gulp.total - this.gulpSize));
    gulp.reaction(target, ReagentMethod.Ingest);
    logChem(user, target, "fed drink", gulp);
    this.reagents.transferTo(target.reagents, this.gulpSize, 1);
    this.playSound("sound/items/drink.ogg", 30, true);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    GlassContainer.prototype.afterAttack.call(this, target, user, proximity);
  }
  override updateIconState() {
    // Drinking glasses take the look of whatever's in them, like the original glass_icon_state
    if (!this.isType("/obj/item/reagent_containers/food/drinks/drinkingglass")) return;
    const top = this.reagents?.majority();
    const def = top ? REAGENTS.get(top) : null;
    if (def?.glassIconState) {
      this.iconState = def.glassIconState;
      this.name = def.glassName ?? "glass of something";
      this.desc = def.glassDesc;
    } else {
      this.iconState = this.reagents?.total ? "glass_brown" : "glass_empty";
      this.name = this.reagents?.total ? "glass of ..what?" : "drinking glass";
    }
  }
}

registerType("/obj/item/reagent_containers/food", Food);
/** meat.dm's goliath slab: lava cooks it */
class GoliathSlab extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/meat/slab/goliath";
  override burn() {
    this.visibleMessage(`${escapeHtml(this.name)} finishes cooking!`);
    world.spawn("/obj/item/reagent_containers/food/snacks/meat/steak/goliath", this.loc);
    this.qdel();
  }
}

registerType("/obj/item/reagent_containers/food/snacks", Snack);
registerType("/obj/item/reagent_containers/food/snacks/meat/slab/goliath", GoliathSlab);
registerType("/obj/item/reagent_containers/food/drinks", Drink);
void prob;
