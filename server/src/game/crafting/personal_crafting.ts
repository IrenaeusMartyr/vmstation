// datums/components/crafting/crafting.dm: the personal crafting menu humans (and dextrous animals) open from their
// hud. GLOB.crafting_recipes is every /datum/crafting_recipe subtype; food recipes keep their parts and requirements
// as recipes/food_mixtures.dm has them
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Atom, HOLOGRAM_1 } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { subtypesOf, resolvedVars, isSubtype, initial } from "../../engine/typetree";
import { Stack } from "../items/items";
import { ReagentContainer } from "../reagents/reagent_containers/reagent_container";
import { SSblackbox, FeedbackType } from "../blackbox";
import { registerUI } from "../ui";
import { escapeHtml } from "../../engine/atom";
import { prompts } from "../input";

const enum Category {
  None = "",
  Weaponry = "Weaponry",
  Weapon = "Weapons",
  Ammo = "Ammunition",
  Robot = "Robots",
  Misc = "Misc",
  Primal = "Tribal",
  Clothing = "Clothing",
  Food = "Foods",
}

const CATEGORIES: readonly string[] = [Category.Weaponry, Category.Robot, Category.Misc, Category.Primal, Category.Food, Category.Clothing];
const SUBCATEGORIES: readonly (readonly string[] | string)[] = [
  [Category.Weapon, Category.Ammo],
  Category.None,
  Category.None,
  Category.None,
  ["Breads", "Burgers", "Cakes", "Egg-Based Food", "Meats", "Misc. Food", "Pastries", "Pies", "Pizzas", "Salads", "Sandwiches", "Soups", "Spaghettis"],
  Category.Clothing,
];

/** /datum/crafting_recipe */
export interface CraftingRecipe {
  type: string;
  name: string;
  /** type paths consumed, with how many */
  reqs: Map<string, number>;
  /** type paths explicitly not allowed as an ingredient */
  blacklist: string[];
  result: string | null;
  /** type paths or tool behaviours needed but not consumed */
  tools: string[];
  time: number;
  /** type paths placed in the result */
  parts: Map<string, number>;
  chemCatalysts: Map<string, number>;
  category: string;
  subcategory: string;
  alwaysAvailible: boolean;
  /** /datum/crafting_recipe/food's real_parts: the parts before the requirements were added to them */
  realParts: string[] | null;
}

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));
const assoc = (v: unknown): Map<string, number> => {
  const out = new Map<string, number>();
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, n] of Object.entries(v as Record<string, unknown>)) out.set(k, Number(n));
  return out;
};

let recipes: CraftingRecipe[] | null = null;
/** init_subtypes(/datum/crafting_recipe, GLOB.crafting_recipes) */
export function craftingRecipes(): CraftingRecipe[] {
  if (recipes) return recipes;
  recipes = subtypesOf("/datum/crafting_recipe").map((type) => {
    const v = resolvedVars(type);
    const R: CraftingRecipe = {
      type,
      name: String(v.name ?? ""),
      reqs: assoc(v.reqs),
      blacklist: (Array.isArray(v.blacklist) ? v.blacklist : []).map(pathOf).filter((p): p is string => !!p),
      result: pathOf(v.result),
      tools: (Array.isArray(v.tools) ? v.tools : []).map((t) => pathOf(t) ?? String(t)),
      time: Number(v.time ?? 30),
      parts: assoc(v.parts),
      chemCatalysts: assoc(v.chemCatalysts),
      category: String(v.category ?? Category.None),
      subcategory: String(v.subcategory ?? Category.None),
      alwaysAvailible: v.alwaysAvailible !== false && v.alwaysAvailible !== 0,
      realParts: null,
    };
    // /datum/crafting_recipe/food/New(): real_parts = parts.Copy(); parts |= reqs
    if (isSubtype(type, "/datum/crafting_recipe/food")) {
      R.realParts = [...R.parts.keys()];
      for (const [k, n] of R.reqs) if (!R.parts.has(k)) R.parts.set(k, n);
    }
    return R;
  });
  return recipes;
}

interface Surroundings {
  toolBehaviour: string[];
  other: Map<string, number>;
}

/** The component's state per crafter */
class PersonalCrafting {
  busy = false;
  viewingCategory = 1;
  viewingSubcategory = 1;
  displayCraftableOnly = false;
  displayCompact = true;

  constructor(readonly parent: Mob) {}

  /** check_contents() */
  checkContents(R: CraftingRecipe, surroundings: Surroundings): boolean {
    const contents = surroundings.other;
    mainLoop: for (const [A, req] of R.reqs) {
      let neededAmount = req;
      for (const [B, have] of contents) {
        if (!isSubtype(B, A)) continue;
        if (R.blacklist.includes(B)) continue;
        if (have >= req) continue mainLoop;
        neededAmount -= have;
        if (neededAmount <= 0) continue mainLoop;
      }
      return false;
    }
    for (const [A, n] of R.chemCatalysts) if ((contents.get(A) ?? 0) < n) return false;
    return true;
  }

  /** get_environment(): what's in the hands, then everything on the adjacent turfs that isn't a hologram */
  getEnvironment(user: Mob): Atom[] {
    const out: Atom[] = user.held.filter((I): I is Item => !!I);
    if (!user.loc?.isTurf()) return out;
    // block(get_step(user, SOUTHWEST), get_step(user, NORTHEAST))
    for (const T of world.turfsInRange(user, 1)) {
      if (!T.adjacent(user)) continue;
      for (const AM of T.contents) {
        if (AM.flags1 & HOLOGRAM_1) continue;
        out.push(AM);
      }
    }
    return out;
  }

  /** get_surroundings(): the items about by type with their amounts (stacks by their amount, drainable containers'
   * reagents by volume), and the tool behaviours among them */
  getSurroundings(user: Mob): Surroundings {
    const out: Surroundings = { toolBehaviour: [], other: new Map() };
    const add = (k: string, n: number) => out.other.set(k, (out.other.get(k) ?? 0) + n);
    for (const I of this.getEnvironment(user)) {
      if (!(I instanceof Item) || I.flags1 & HOLOGRAM_1) continue;
      if (I instanceof Stack) add(I.type, I.amount);
      else if (I.toolBehaviour) {
        out.toolBehaviour.push(I.toolBehaviour);
        add(I.type, 1);
      } else {
        if (I instanceof ReagentContainer && I.isDrainable()) for (const A of I.reagents.list) add(A.type, A.volume);
        add(I.type, 1);
      }
    }
    return out;
  }

  /** check_tools(): each tool by its behaviour or by a type among what's carried (one level into storage) or about */
  checkTools(user: Mob, R: CraftingRecipe, contents: Surroundings): boolean {
    if (!R.tools.length) return true;
    const possibleTools: string[] = [];
    const presentQualities = new Set(contents.toolBehaviour);
    for (const I of user.contents) {
      if (!(I instanceof Item)) continue;
      if (I.isType("/obj/item/storage")) {
        for (const SI of I.contents) {
          if (!(SI instanceof Item)) continue;
          possibleTools.push(SI.type);
          if (SI.toolBehaviour) presentQualities.add(SI.toolBehaviour);
        }
      }
      possibleTools.push(I.type);
      if (I.toolBehaviour) presentQualities.add(I.toolBehaviour);
    }
    possibleTools.push(...contents.other.keys());
    // Machines and structures next to you count as tools too, so a recipe can ask you to stand by an anvil
    // (tgstation PR #27761: everything in spiral_range_turfs(user, 1), one level into storage)
    for (const O of this.getEnvironment(user)) {
      if (O instanceof Item) continue;
      possibleTools.push(O.type);
      if (O.isType("/obj/item/storage")) for (const SI of O.contents) possibleTools.push(SI.type);
    }
    mainLoop: for (const A of R.tools) {
      if (presentQualities.has(A)) continue;
      for (const I of possibleTools) if (isSubtype(I, A)) continue mainLoop;
      return false;
    }
    return true;
  }

  /** construct_item(): null when made, else what was missing. What was made is put in made, if given */
  async constructItem(user: Mob, R: CraftingRecipe, made?: { item: Atom | null }): Promise<string | null> {
    if (!this.checkContents(R, this.getSurroundings(user))) return ", missing component.";
    if (!this.checkTools(user, R, this.getSurroundings(user))) return ", missing tool.";
    if (!(await user.doAfter(R.time, user))) return ".";
    const contents = this.getSurroundings(user);
    if (!this.checkContents(R, contents)) return ", missing component.";
    if (!this.checkTools(user, R, contents)) return ", missing tool.";
    const parts = this.delReqs(R, user);
    const I = world.spawn(R.result!, user.loc?.getTurf() ?? null);
    for (const P of parts) if (!(P instanceof Atom)) (I as Atom & { reagents?: { add(t: string, v: number): unknown } | null }).reagents?.add(P.type, P.volume);
    I.checkParts(parts.filter((P): P is Atom => P instanceof Atom), R);
    SSblackbox.recordFeedback(FeedbackType.Tally, "object_crafted", 1, I.type);
    world.events.emit("crafted", user, R, I);
    if (made) made.item = I;
    return null;
  }

  /**
   * del_reqs(): the requirements taken from what's about. Reagents come out of the first reagent containers found;
   * stacks are used up; anything else is taken whole. The recipe's parts are handed back for CheckParts and the rest
   * deleted. Parts are looked for by locate() alone, so a reagent part is the whole reagent taken
   */
  delReqs(R: CraftingRecipe, user: Mob): (Atom | { type: string; volume: number })[] {
    const deletion: (Atom | { type: string; volume: number })[] = [];
    const taken = new Map<string, { type: string; volume: number }>();
    for (const [A, n] of R.reqs) {
      let amt = n;
      const surroundings = this.getEnvironment(user).filter((x) => !deletion.includes(x));
      if (isSubtype(A, "/datum/reagent")) {
        while (amt > 0) {
          const RC = surroundings.find((x): x is ReagentContainer => x instanceof ReagentContainer);
          if (!RC) break;
          const RG = RC.reagents.get(A);
          if (!RG) {
            surroundings.splice(surroundings.indexOf(RC), 1);
            continue;
          }
          let entry = taken.get(RG.type);
          if (!entry) {
            entry = { type: RG.type, volume: 0 };
            taken.set(RG.type, entry);
            deletion.push(entry);
          }
          if (RG.volume > amt) {
            RC.reagents.remove(RG.type, amt);
            entry.volume = amt;
            break;
          }
          surroundings.splice(surroundings.indexOf(RC), 1);
          amt -= RG.volume;
          entry.volume += RG.volume;
          RC.reagents.delReagent(RG.type);
        }
      } else if (isSubtype(A, "/obj/item/stack")) {
        while (amt > 0) {
          const S = surroundings.find((x): x is Stack => x instanceof Stack && isSubtype(x.type, A) && !x.destroyed);
          if (!S) break;
          if (S.amount >= amt) {
            S.use(amt);
            break;
          }
          amt -= S.amount;
          deletion.push(S);
          surroundings.splice(surroundings.indexOf(S), 1);
        }
      } else {
        while (amt > 0) {
          const I = surroundings.find((x) => isSubtype(x.type, A));
          if (!I) break;
          deletion.push(I);
          surroundings.splice(surroundings.indexOf(I), 1);
          amt--;
        }
      }
    }
    const out: (Atom | { type: string; volume: number })[] = [];
    for (const [A, n] of R.parts) {
      let left = n;
      while (left > 0) {
        const i = deletion.findIndex((x) => isSubtype(x.type, A));
        if (i >= 0) out.push(...deletion.splice(i, 1));
        left--;
      }
    }
    for (const D of deletion) if (D instanceof Movable) D.qdel();
    return out;
  }

  nextCat(readonly = true): number {
    if (!readonly) this.viewingSubcategory = 1;
    return (this.viewingCategory % CATEGORIES.length) + 1;
  }
  nextSubcat(): number | null {
    const subs = SUBCATEGORIES[this.viewingCategory - 1];
    return Array.isArray(subs) ? (this.viewingSubcategory % subs.length) + 1 : null;
  }
  /** prev_cat(): "Previous can go fuck itself" */
  prevCat(readonly = true): number {
    if (!readonly) this.viewingSubcategory = 1;
    let r = this.viewingCategory === CATEGORIES.length ? this.viewingCategory - 1 : (this.viewingCategory % CATEGORIES.length) - 1;
    if (r <= 0) r = CATEGORIES.length;
    return r;
  }
  prevSubcat(): number | null {
    const subs = SUBCATEGORIES[this.viewingCategory - 1];
    if (!Array.isArray(subs)) return null;
    let r = this.viewingSubcategory === subs.length ? this.viewingSubcategory - 1 : (this.viewingSubcategory % subs.length) - 1;
    if (r <= 0) r = subs.length;
    return r;
  }

  buildRecipeData(R: CraftingRecipe) {
    const nameOf = (p: string) => String(initial(p, "name") ?? "");
    const list = (entries: [string, number][]) => entries.map(([a, n]) => ` ${n} ${nameOf(a)}`).join(",");
    return {
      name: R.name,
      ref: R.type,
      req_text: list([...R.reqs]),
      catalyst_text: list([...R.chemCatalysts]),
      tool_text: R.tools.map((a) => ` ${isSubtype(a, "/obj/item") ? nameOf(a) : a}`).join(","),
    };
  }

  uiData(user: Mob) {
    const curCategory = CATEGORIES[this.viewingCategory - 1];
    const subsEntry = SUBCATEGORIES[this.viewingCategory - 1];
    const subs: readonly string[] = Array.isArray(subsEntry) ? subsEntry : [];
    const curSubcategory = Array.isArray(subsEntry) ? subs[this.viewingSubcategory - 1] : Category.None;
    const prevSub = this.prevSubcat();
    const nextSub = this.nextSubcat();
    const surroundings = this.getSurroundings(user);
    const canCraft: ReturnType<PersonalCrafting["buildRecipeData"]>[] = [];
    const cantCraft: ReturnType<PersonalCrafting["buildRecipeData"]>[] = [];
    for (const R of craftingRecipes()) {
      if (!R.alwaysAvailible && !user.mind?.learnedRecipes.has(R.type)) continue;
      if (R.category !== curCategory || R.subcategory !== curSubcategory) continue;
      (this.checkContents(R, surroundings) ? canCraft : cantCraft).push(this.buildRecipeData(R));
    }
    return {
      busy: this.busy,
      prev_cat: CATEGORIES[this.prevCat() - 1],
      prev_subcat: prevSub ? subs[prevSub - 1] : null,
      category: curCategory,
      subcategory: curSubcategory,
      next_cat: CATEGORIES[this.nextCat() - 1],
      next_subcat: nextSub ? subs[nextSub - 1] : null,
      display_craftable_only: this.displayCraftableOnly,
      display_compact: this.displayCompact,
      can_craft: canCraft,
      cant_craft: cantCraft,
    };
  }

  /** GLOB.not_incapacitated_turf_state */
  canUse(user: Mob): boolean {
    return user === this.parent && !user.incapacitated() && !!user.loc?.isTurf();
  }

  uiInteract(user: Mob) {
    if (!this.canUse(user)) return;
    user.client?.openWindow({ id: "personal_crafting", kind: "personal_crafting", title: "Crafting Menu", width: 700, height: 800, data: this.uiData(user) });
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.canUse(user)) return;
    switch (action) {
      case "make": {
        const TR = craftingRecipes().find((R) => R.type === params.recipe);
        if (!TR) return;
        this.busy = true;
        this.uiInteract(user);
        const failMsg = await this.constructItem(user, TR);
        if (!failMsg) user.toChat(`<span class='notice'>${escapeHtml(TR.name)} constructed.</span>`);
        else user.toChat(`<span class='warning'>Construction failed${failMsg}</span>`);
        this.busy = false;
        break;
      }
      case "forwardCat":
        this.viewingCategory = this.nextCat(false);
        break;
      case "backwardCat":
        this.viewingCategory = this.prevCat(false);
        break;
      case "forwardSubCat":
        this.viewingSubcategory = this.nextSubcat() ?? this.viewingSubcategory;
        break;
      case "backwardSubCat":
        this.viewingSubcategory = this.prevSubcat() ?? this.viewingSubcategory;
        break;
      case "toggle_recipes":
        this.displayCraftableOnly = !this.displayCraftableOnly;
        break;
      case "toggle_compact":
        this.displayCompact = !this.displayCompact;
        break;
    }
    this.uiInteract(user);
  }
}

const components = new WeakMap<Mob, PersonalCrafting>();
/** AddComponent(/datum/component/personal_crafting): humans, and simple animals that are dextrous */
export function personalCrafting(M: Mob): PersonalCrafting | null {
  let C = components.get(M);
  if (C) return C;
  const dextrous = (M as Mob & { dextrous?: boolean }).dextrous;
  if (!M.isType("/mob/living/carbon/human") && !(M.isType("/mob/living/simple_animal") && dextrous)) return null;
  components.set(M, (C = new PersonalCrafting(M)));
  return C;
}

// The hud's craft button (component_ui_interact)
world.events.on("openCrafting", (M: Mob) => personalCrafting(M)?.uiInteract(M));
registerUI("personal_crafting", (p, action, params) => {
  const M = p.mob;
  if (M) return personalCrafting(M)?.uiAct(M, action, params);
});

// ---- putting food together ----
// Not in the original, where food is made from the crafting menu: using one ingredient on another makes whatever food
// recipe needs them both, from what's in hand and about, the same as the menu would. Several to choose from are asked
// about; none, and the food does what it always did (a bun or a slice of bread takes it as a custom ingredient)
const isFood = (A: Atom) => A.isType("/obj/item/reagent_containers/food");

/** Whether a recipe takes both of these as ingredients, each to a requirement of its own (or two of the same one) */
function takesBoth(R: CraftingRecipe, a: Atom, b: Atom): boolean {
  const fits = (A: Atom) => [...R.reqs.keys()].filter((k) => isSubtype(A.type, k) && !R.blacklist.includes(A.type));
  const forA = fits(a);
  const forB = fits(b);
  return forA.some((ka) => forB.some((kb) => ka !== kb || (R.reqs.get(ka) ?? 0) >= 2));
}

/** The food recipes these two go into that can be made now, the biggest first */
export function foodRecipesFor(user: Mob, a: Atom, b: Atom): CraftingRecipe[] {
  const C = personalCrafting(user);
  if (!C) return [];
  const S = C.getSurroundings(user);
  return craftingRecipes()
    .filter((R) => R.category === Category.Food && !!R.result && takesBoth(R, a, b) && C.checkContents(R, S) && C.checkTools(user, R, S))
    .sort((x, y) => [...y.reqs.values()].reduce((t, n) => t + n, 0) - [...x.reqs.values()].reduce((t, n) => t + n, 0));
}

async function assembleFood(user: Mob, options: CraftingRecipe[]) {
  const C = personalCrafting(user)!;
  let R: CraftingRecipe | undefined = options[0];
  if (options.length > 1) {
    const names = options.map((o) => o.name);
    const pick = await prompts.choose(user, "What do you make?", names);
    R = options[names.indexOf(pick ?? "")];
  }
  if (!R || C.busy) return;
  C.busy = true;
  try {
    const made: { item: Atom | null } = { item: null };
    const failMsg = await C.constructItem(user, R, made);
    if (failMsg) return void user.toChat(`<span class='warning'>Construction failed${failMsg}</span>`);
    user.toChat(`<span class='notice'>You make ${escapeHtml(R.name)}.</span>`);
    if (made.item instanceof Item && !made.item.destroyed) user.putInHands(made.item);
  } finally {
    C.busy = false;
  }
}

world.events.on("itemUsedOn", (I: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  // One of them food: a bun takes a clown's mask, a crayon or a brain as well as a steak
  if (out.handled || !(target instanceof Item) || target === I || (!isFood(I) && !isFood(target))) return;
  const options = foodRecipesFor(user, I, target);
  if (!options.length) return;
  out.handled = true;
  void assembleFood(user, options);
});
