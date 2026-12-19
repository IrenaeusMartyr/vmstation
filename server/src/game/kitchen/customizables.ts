// food/customizables.dm: custom food started from a base (a bun, pizza bread, a bread slice, a bowl...) and filled
// with small snacks, named for its first ingredient while they're all alike, its filling drawn in their colours; the
// sandwich finished with a second slice; and the bowl that starts a soup with water in it or a salad without
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Snack, ReagentContainer, GlassContainer } from "../reagents/containers";
import { Meat } from "./snacks";
import { pick, rand } from "../util";

const SNACKS = "/obj/item/reagent_containers/food/snacks";
const WEIGHT_CLASS_SMALL = 2;

const enum IngredientsPlacement {
  Fill = 1,
  Scatter = 2,
  Stack = 3,
  StackPlusTop = 4,
  Line = 5,
}

/** GetColors(): a hex colour's red, green, blue and alpha (full alpha when not given) */
function getColors(hex: string): [number, number, number, number] {
  hex = hex.toUpperCase();
  if (hex.length === 7) hex += "FF";
  const digit = (i: number) => {
    const c = hex.charCodeAt(i);
    return c >= 65 ? c - 55 : c - 48;
  };
  return [(digit(1) << 4) | digit(2), (digit(3) << 4) | digit(4), (digit(5) << 4) | digit(6), (digit(7) << 4) | digit(8)];
}
/** rgb(r, g, b, a) */
function rgb(r: number, g: number, b: number, a: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}${h(a)}`;
}

/** /obj/item/reagent_containers/food/snacks/customizable */
export class CustomizableFood extends Snack {
  override type = `${SNACKS}/customizable`;
  ingMax = 12;
  ingredients: Snack[] = [];
  ingredientsPlacement: IngredientsPlacement = IngredientsPlacement.Fill;
  customname = "custom";

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    let ingredientsListed = "";
    for (const ING of this.ingredients) ingredientsListed += `${ING.name}, `;
    let size = "standard";
    if (this.ingredients.length < 2) size = "small";
    if (this.ingredients.length > 5) size = "big";
    if (this.ingredients.length > 8) size = "monster";
    out.push(`It contains ${this.ingredients.length ? ingredientsListed : "no ingredient, "}making a ${size}-sized ${initial(this.type, "name")}.`);
    return out;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (I instanceof CustomizableFood || !(I instanceof Snack)) return super.attackBy(I, user, params);
    const S = I;
    if (I.wClass > WEIGHT_CLASS_SMALL) user.toChat(`<span class='warning'>The ingredient is too big for ${e(this.name)}!</span>`);
    else if (this.ingredients.length >= this.ingMax || this.reagents.total >= this.volume) user.toChat(`<span class='warning'>You can't add more ingredients to ${e(this.name)}!</span>`);
    else if (I.isType(`${SNACKS}/pizzaslice/custom`) || I.isType(`${SNACKS}/cakeslice/custom`)) user.toChat(`<span class='warning'>Adding ${e(I.name)} to ${e(this.name)} would make a mess.</span>`);
    else {
      if (!user.transferItemTo(I, this)) return false;
      if (S.trash) S.generateTrash(user.getTurf());
      this.ingredients.push(S);
      this.mixFillingColor(S);
      // limit of 15, we don't want our custom food to be completely filled by just one ingredient with large reagent volume
      S.reagents.transferTo(this.reagents, Math.min(S.reagents.total, 15), 1, true, false, null, true, false, user);
      this.foodtype |= S.foodtype;
      this.updateFillingOverlays(S);
      user.toChat(`<span class='notice'>You add the ${e(I.name)} to the ${e(this.name)}.</span>`);
      this.updateName(S);
    }
    return false;
  }

  /** update_name(): "custom" once the ingredients differ; the first names it (meat by whose it was) */
  updateName(S: Snack) {
    for (const I of this.ingredients) {
      if (!S.isType(I.type)) {
        this.customname = "custom";
        break;
      }
    }
    if (this.ingredients.length === 1) {
      if (S instanceof Meat) this.customname = S.subjectname ? S.subjectname : S.subjectjob ? S.subjectjob : S.name;
      else this.customname = S.name;
    }
    this.name = `${this.customname} ${initial(this.type, "name")}`;
  }

  /** initialize_custom_food(): what the base held comes along, then the first ingredient goes in */
  initializeCustomFood(BASE: Item, I: Item | null, user: Mob | null) {
    if (BASE instanceof ReagentContainer) BASE.reagents.transferTo(this.reagents, BASE.reagents.total, 1, true, false, null, true, false, user);
    for (const O of [...BASE.contents]) if (O instanceof Item) O.forceMove(this);
    if (I && user) this.attackBy(I, user);
    BASE.qdel();
  }

  /** mix_filling_color(): the average of the filling and the new ingredient's colour */
  mixFillingColor(S: Snack) {
    if (this.ingredients.length === 1) {
      this.fillingColor = S.fillingColor;
      return;
    }
    const customcolor = getColors(this.fillingColor);
    const ingcolor = getColors(S.fillingColor);
    this.fillingColor = rgb((customcolor[0] + ingcolor[0]) / 2, (customcolor[1] + ingcolor[1]) / 2, (customcolor[2] + ingcolor[2]) / 2, (customcolor[3] + ingcolor[3]) / 2);
  }

  /** update_overlays(): the filling laid on by how this food takes its ingredients */
  override updateFillingOverlays(S: Snack) {
    const filling: Overlay = { icon: this.icon, state: `${initial(this.type, "iconState")}_filling`, color: S.fillingColor === "#FFFFFF" ? pick(["#FF0000", "#0000FF", "#008000", "#FFFF00"]) : S.fillingColor };
    switch (this.ingredientsPlacement) {
      case IngredientsPlacement.Scatter:
        filling.px = rand(-1, 1);
        filling.py = rand(-1, 1);
        break;
      case IngredientsPlacement.Stack:
        filling.px = rand(-1, 1);
        filling.py = 2 * this.ingredients.length - 1;
        break;
      case IngredientsPlacement.StackPlusTop: {
        filling.px = rand(-1, 1);
        filling.py = 2 * this.ingredients.length - 1;
        // remove the old top if it exists
        if (this.addedOverlays.length >= this.ingredients.length) this.addedOverlays.splice(this.ingredients.length - 1, 1);
        const TOP: Overlay = { icon: this.icon, state: `${this.iconState}_top`, py: 2 * this.ingredients.length + 3 };
        this.addOverlay(filling);
        this.addOverlay(TOP);
        return;
      }
      case IngredientsPlacement.Fill:
        this.cutOverlays();
        filling.color = this.fillingColor;
        break;
      case IngredientsPlacement.Line:
        filling.px = filling.py = rand(-8, 3);
        break;
    }
    this.addOverlay(filling);
  }

  override initializeSlice(slice: Snack, reagentsPerSlice: number) {
    super.initializeSlice(slice, reagentsPerSlice);
    slice.fillingColor = this.fillingColor;
    slice.updateFillingOverlays(this);
  }

  override destroy() {
    for (const I of this.ingredients) I.qdel();
    super.destroy();
  }
}

/** customizable/sandwich: started from a bread slice, finished with another */
class CustomSandwich extends CustomizableFood {
  override type = `${SNACKS}/customizable/sandwich`;
  finished = 0;
  override initializeCustomFood(BASE: Item, I: Item | null, user: Mob | null) {
    this.iconState = BASE.iconState;
    super.initializeCustomFood(BASE, I, user);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (!(I instanceof Snack) || !I.isType(`${SNACKS}/breadslice`)) return super.attackBy(I, user, params);
    // we're finishing the custom food
    const BS = I;
    if (this.finished) return false;
    user.toChat(`<span class='notice'>You finish the ${e(this.name)}.</span>`);
    this.finished = 1;
    this.name = `${this.customname} sandwich`;
    BS.reagents.transferTo(this.reagents, BS.reagents.total, 1, true, false, null, true, false, user);
    // can't add more ingredients after that
    this.ingMax = this.ingredients.length;
    this.addOverlay({ icon: this.icon, state: BS.iconState, py: 2 * this.ingredients.length + 3 });
    if (BS.isType(`${SNACKS}/breadslice/custom`)) this.addOverlay({ icon: this.icon, state: `${initial(BS.type, "iconState")}_filling`, color: BS.fillingColor, py: 2 * this.ingredients.length + 3 });
    BS.qdel();
    return false;
  }
}

/** customizable/soup */
class CustomSoup extends CustomizableFood {
  override type = `${SNACKS}/customizable/soup`;
  override initialize() {
    super.initialize();
    this.eatverb = pick(["slurp", "sip", "inhale", "drink"]);
  }
}

registerType(`${SNACKS}/customizable`, CustomizableFood);
registerType(`${SNACKS}/customizable/sandwich`, CustomSandwich);
registerType(`${SNACKS}/customizable/soup`, CustomSoup);

/** /obj/item/reagent_containers/glass/bowl: a small snack in it starts a soup if there's water, else a salad */
export class Bowl extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bowl";
  protected soupType = `${SNACKS}/customizable/soup`;
  protected saladType = `${SNACKS}/customizable/salad`;

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (!(I instanceof Snack)) return super.attackBy(I, user, params) as boolean;
    if (I.wClass > WEIGHT_CLASS_SMALL) user.toChat(`<span class='warning'>The ingredient is too big for ${e(this.name)}!</span>`);
    else if (this.contents.length >= 20) user.toChat(`<span class='warning'>You can't add more ingredients to ${e(this.name)}!</span>`);
    else {
      // are we starting a soup or a salad?
      const path = this.reagents.has("/datum/reagent/water", 10) ? this.soupType : this.saladType;
      const A = world.spawn<CustomizableFood>(path, this.getTurf());
      A.initializeCustomFood(this, I, user);
    }
    return false;
  }

  /** on_reagent_change() */
  onReagentChange() {
    this.updateIcon();
  }

  /** update_icon(): the bowl filled in the colour of what's in it */
  override updateIconState() {
    if (!this.reagents?.total) this.iconState = "bowl";
  }
  override buildOverlays(): Overlay[] {
    if (!this.reagents?.total) return [];
    return [{ icon: "icons/obj/food/soupsalad", state: "fullbowl", color: this.reagents.mixColor() }];
  }
}
registerType("/obj/item/reagent_containers/glass/bowl", Bowl);

/** /obj/item/reagent_containers/glass/bowl/mushroom_bowl: starts ash soups and salads */
export class MushroomBowl extends Bowl {
  override type = "/obj/item/reagent_containers/glass/bowl/mushroom_bowl";
  protected override soupType = `${SNACKS}/customizable/soup/ashsoup`;
  protected override saladType = `${SNACKS}/customizable/salad/ashsalad`;

  override updateIconState() {
    if (!this.reagents?.total) this.iconState = "mushroom_bowl";
  }
  override buildOverlays(): Overlay[] {
    if (!this.reagents?.total) return [];
    return [{ icon: "icons/obj/lavaland/ash_flora", state: "fullbowl", color: this.reagents.mixColor() }];
  }
}
registerType("/obj/item/reagent_containers/glass/bowl/mushroom_bowl", MushroomBowl);
