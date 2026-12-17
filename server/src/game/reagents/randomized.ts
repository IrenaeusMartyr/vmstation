// Semi-randomized chemical reactions and the secret sauce, ported from modules/reagents/chemistry/recipes/special.dm
// and SSpersistence's randomized recipes. A randomized reaction rolls its container, temperature, inputs and catalysts
// at boot; persistent ones are saved at round end and loaded again while they are younger than their period. The
// "old recipe" paper tells whoever finds it how to make the sauce.
import fs from "node:fs";
import path from "node:path";
import { DATA } from "../../config";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import type { Mob } from "../../engine/mob";
import { pick, pickNTake, rand } from "../util";
import { REAGENTS, addChemicalReaction, reactionsNeeding, type Reaction } from "./holder";
import { Paper } from "../items/paperwork";
import { SSticker } from "../ticker";

const RANDOMIZED_RECIPES_FILE = path.join(DATA, "runtime/RandomizedChemRecipes.json");
/** 24 HOURS, in deciseconds */
const DAY = 864_000;

/** BYOND world.realtime: deciseconds since 2000-01-01 */
const realtime = () => (Date.now() - Date.UTC(2000, 0, 1)) / 100;
/** daysSince() */
const daysSince = (realtimev: number) => Math.round((realtime() - realtimev) / DAY);

/** GLOB.food_reagents: every reagent some food or plant contains */
let foodReagents: string[] | null = null;
function buildReagentsToFood(): string[] {
  if (foodReagents) return foodReagents;
  const out = new Set<string>();
  const keys = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x) : []);
  for (const type of subtypesOf("/obj/item/reagent_containers/food")) for (const r of keys(resolvedVars(type).listReagents)) out.add(r);
  // The plants too
  for (const type of subtypesOf("/obj/item/seeds")) for (const r of keys(resolvedVars(type).reagentsAdd)) out.add(r);
  foodReagents = [...out];
  return foodReagents;
}

/** What GetPossibleReagents() is asked for */
enum RngChem {
  Input = "input",
  Catalysts = "catalysts",
  Output = "output",
}

/** The saved form of a persistent recipe */
interface RecipeData {
  timestamp: number;
  required_reagents: Record<string, number>;
  required_catalysts: Record<string, number>;
  required_temp: number;
  is_cold_recipe: boolean;
  results: Record<string, number>;
  required_container: string;
}

/** /datum/chemical_reaction/randomized */
abstract class RandomizedReaction implements Reaction {
  abstract path: string;
  abstract id: string;
  abstract name: string;
  results: Record<string, number> = {};
  required: Record<string, number> = {};
  catalysts: Record<string, number> = {};
  requiredTemp = 0;
  isColdRecipe = false;
  mixMessage = "The solution begins to bubble.";
  mixSound: string | null = "sound/effects/bubbles.ogg";
  requiredContainer: string | null = null;
  requiredOther = false;
  mobReact = true;

  persistent = false;
  /** Reset every this many days */
  persistencePeriod = 7;
  /** The creation timestamp */
  created = 0;
  randomizeContainer = false;
  possibleContainers: string[] = [];
  randomizeReqTemperature = true;
  minTemp = 1;
  maxTemp = 600;
  randomizeInputs = true;
  minInputReagentAmount = 1;
  maxInputReagentAmount = 10;
  minInputReagents = 2;
  maxInputReagents = 5;
  possibleReagents: string[] = [];
  minCatalysts = 0;
  maxCatalysts = 2;
  possibleCatalysts: string[] = [];
  randomizeResults = false;
  minOutputReagentAmount = 1;
  maxOutputReagentAmount = 5;
  minResultReagents = 1;
  maxResultReagents = 1;
  possibleResults: string[] = [];

  /**
   * GenerateRecipe(). The timestamp is the round time, as in the original, so daysSince() on it is always far
   * beyond the persistence period and a new recipe is rolled every round.
   */
  generateRecipe(): boolean {
    this.created = world.time;
    if (this.randomizeContainer) this.requiredContainer = pick(this.possibleContainers);
    if (this.randomizeReqTemperature) {
      this.requiredTemp = rand(this.minTemp, this.maxTemp);
      this.isColdRecipe = pick([true, false]);
    }
    if (this.randomizeResults) {
      this.results = {};
      const remainingPossibleResults = this.getPossibleReagents(RngChem.Output);
      const outReagentCount = Math.min(rand(this.minResultReagents, this.maxResultReagents), remainingPossibleResults.length);
      for (let i = 0; i < outReagentCount; i++) this.results[pickNTake(remainingPossibleResults)!] = rand(this.minOutputReagentAmount, this.maxOutputReagentAmount);
    }
    if (this.randomizeInputs) {
      let remainingPossibleReagents = this.getPossibleReagents(RngChem.Input);
      let remainingPossibleCatalysts = this.getPossibleReagents(RngChem.Catalysts);
      for (const reagentType of Object.keys(this.results)) {
        remainingPossibleCatalysts = remainingPossibleCatalysts.filter((r) => r !== reagentType);
        remainingPossibleReagents = remainingPossibleReagents.filter((r) => r !== reagentType);
      }
      const inReagentCount = Math.min(rand(this.minInputReagents, this.maxInputReagents), remainingPossibleReagents.length);
      if (inReagentCount <= 0) return false;
      this.required = {};
      for (let i = 0; i < inReagentCount; i++) {
        const rId = pickNTake(remainingPossibleReagents)!;
        this.required[rId] = rand(this.minInputReagentAmount, this.maxInputReagentAmount);
        // The same reagent can't be both an input and a catalyst
        remainingPossibleCatalysts = remainingPossibleCatalysts.filter((r) => r !== rId);
      }
      this.catalysts = {};
      const inCatalystCount = Math.min(rand(this.minCatalysts, this.maxCatalysts), remainingPossibleCatalysts.length);
      for (let i = 0; i < inCatalystCount; i++) this.catalysts[pickNTake(remainingPossibleCatalysts)!] = rand(this.minInputReagentAmount, this.maxInputReagentAmount);
    }
    return true;
  }

  /** GetPossibleReagents() */
  protected getPossibleReagents(kind: RngChem): string[] {
    switch (kind) {
      case RngChem.Input:
        return [...this.possibleReagents];
      case RngChem.Catalysts:
        return [...this.possibleCatalysts];
      case RngChem.Output:
        return [...this.possibleResults];
    }
  }

  /** HasConflicts(): another reaction would always happen first, or instead */
  hasConflicts(): boolean {
    for (const x of Object.keys(this.required)) for (const R of reactionsNeeding(x)) if (chemRecipesDoConflict(R, this)) return true;
    return false;
  }

  /** LoadOldRecipe(): false when a saved reagent or container no longer exists */
  loadOldRecipe(recipeData: RecipeData): boolean {
    this.created = Number(recipeData.timestamp);
    const unwrap = (textreagents: Record<string, number> | undefined) => {
      const out: Record<string, number> = {};
      for (const [R, amount] of Object.entries(textreagents ?? {})) {
        if (!REAGENTS.has(R)) return null;
        out[R] = amount;
      }
      return out;
    };
    const reqReag = unwrap(recipeData.required_reagents);
    if (!reqReag) return false;
    this.required = reqReag;
    const reqCatalysts = unwrap(recipeData.required_catalysts);
    if (!reqCatalysts) return false;
    this.catalysts = reqCatalysts;
    this.requiredTemp = recipeData.required_temp;
    this.isColdRecipe = recipeData.is_cold_recipe;
    const tempResults = unwrap(recipeData.results);
    if (!tempResults) return false;
    this.results = tempResults;
    if (!typeExists(recipeData.required_container)) return false;
    this.requiredContainer = recipeData.required_container;
    return true;
  }

  /** The saved form, for SaveRandomizedRecipes() */
  recipeData(): RecipeData {
    return {
      timestamp: this.created,
      required_reagents: this.required,
      required_catalysts: this.catalysts,
      required_temp: this.requiredTemp,
      is_cold_recipe: this.isColdRecipe,
      results: this.results,
      required_container: this.requiredContainer ?? "",
    };
  }
}

/** /datum/chemical_reaction/randomized/secret_sauce: some foods' reagents, mixed in a bucket at a secret temperature */
class SecretSauceReaction extends RandomizedReaction {
  path = "/datum/chemical_reaction/randomized/secret_sauce";
  id = "secretsauce";
  name = "secret sauce creation";
  override persistent = true;
  override persistencePeriod = 7;
  override randomizeContainer = true;
  /** An easy way to ensure no common conflicts */
  override possibleContainers = ["/obj/item/reagent_containers/glass/bucket"];
  override randomizeReqTemperature = true;
  override results = { "/datum/reagent/consumable/secretsauce": 1 };

  protected override getPossibleReagents(kind: RngChem): string[] {
    if (kind === RngChem.Input || kind === RngChem.Catalysts) return [...buildReagentsToFood()];
    return super.getPossibleReagents(kind);
  }
}

/** chem_recipes_do_conflict(): whether one reaction makes the other impossible, or dependent on the mixing order */
function chemRecipesDoConflict(r1: Reaction, r2: Reaction): boolean {
  // The non-list tests first, because they are cheaper
  if (r1.requiredContainer !== r2.requiredContainer) return false;
  if (r1.isColdRecipe === r2.isColdRecipe) {
    // One reaction requires a more extreme temperature than the other, so there is no conflict
    if (r1.requiredTemp !== r2.requiredTemp) return false;
  } else {
    const coldOne = r1.isColdRecipe ? r1 : r2;
    const warmOne = r1.isColdRecipe ? r2 : r1;
    // The ranges of temperature do not overlap
    if (coldOne.requiredTemp < warmOne.requiredTemp) return false;
  }
  // The reactions with the shorter and the longer required reagents, then catalysts if those are the same length
  const len = (x: Record<string, number>) => Object.keys(x).length;
  let longReq: Reaction, shortReq: Reaction;
  if (len(r1.required) > len(r2.required)) [longReq, shortReq] = [r1, r2];
  else if (len(r1.required) < len(r2.required)) [longReq, shortReq] = [r2, r1];
  else if (len(r1.catalysts) > len(r2.catalysts)) [longReq, shortReq] = [r1, r2];
  else [longReq, shortReq] = [r2, r1];
  // Some reagent of the short list missing from the long one means no conflict
  const overlap = Object.keys(r1.required).filter((k) => k in r2.required);
  if (overlap.length !== len(shortReq.required)) return false;
  // A catalyst only the short reaction needs means no conflict
  if (Object.keys(shortReq.catalysts).some((k) => !(k in longReq.catalysts))) return false;
  return true;
}

/** The randomized reactions in play this round, by id */
const randomizedReactions = new Map<string, RandomizedReaction>();
/** SSpersistence.initialized, as far as the recipes are concerned */
let recipesLoaded = false;

/** LoadRandomizedRecipes(): last round's recipes while they are fresh, otherwise new ones */
export function loadRandomizedRecipes(): void {
  let json: Record<string, RecipeData> | null = null;
  try {
    json = JSON.parse(fs.readFileSync(RANDOMIZED_RECIPES_FILE, "utf8"));
  } catch {
    json = null;
  }
  for (const R of [new SecretSauceReaction()]) {
    let loaded = false;
    const recipeData = R.persistent && json ? json[R.id] : undefined;
    if (recipeData && R.loadOldRecipe(recipeData) && daysSince(R.created) <= R.persistencePeriod) loaded = true;
    // No usable saved recipe: a new one
    if (!loaded) R.generateRecipe();
    if (!R.hasConflicts()) {
      addChemicalReaction(R);
      randomizedReactions.set(R.id, R);
    }
  }
  recipesLoaded = true;
}

/** SaveRandomizedRecipes() */
export function saveRandomizedRecipes(): void {
  const fileData: Record<string, RecipeData> = {};
  for (const R of randomizedReactions.values()) if (R.persistent && R.id) fileData[R.id] = R.recipeData();
  fs.mkdirSync(path.dirname(RANDOMIZED_RECIPES_FILE), { recursive: true });
  fs.writeFileSync(RANDOMIZED_RECIPES_FILE, JSON.stringify(fileData));
}

// SSpersistence.CollectData()
world.events.on("collectData", () => saveRandomizedRecipes());

/** get_chemical_reaction(id), for the randomized reactions */
export function getRandomizedReaction(id: string): Reaction | null {
  return randomizedReactions.get(id) ?? null;
}

/** /obj/item/paper/secretrecipe: the secret sauce recipe, written out once the recipes are known */
export class SecretRecipe extends Paper {
  override type = "/obj/item/paper/secretrecipe";
  recipeId = "secretsauce";

  override initialize() {
    super.initialize();
    if (recipesLoaded) this.updateInfo();
    else SSticker.onRoundstart(() => this.updateInfo());
  }

  /** Extra secret: ghosts see nothing */
  override examine(user: Mob) {
    if (user.isType("/mob/dead/observer")) return [];
    return super.examine(user);
  }

  /** UpdateInfo() */
  updateInfo(): void {
    const recipe = getRandomizedReaction(this.recipeId);
    if (!recipe) {
      this.info = "This recipe is illegible.";
      this.updateIcon();
      return;
    }
    const dat = ["<ul>"];
    for (const [rid, amount] of Object.entries(recipe.required)) dat.push(`<li>${amount}u of ${REAGENTS.get(rid)?.name ?? rid}</li>`);
    dat.push("</ul>");
    if (Object.keys(recipe.catalysts).length) {
      dat.push("With following present: <ul>");
      for (const [rid, amount] of Object.entries(recipe.catalysts)) dat.push(`<li>${amount}u of ${REAGENTS.get(rid)?.name ?? rid}</li>`);
      dat.push("</ul>");
    }
    dat.push("Mix slowly");
    if (recipe.requiredContainer) dat.push(` in ${String(resolvedVars(recipe.requiredContainer).name ?? recipe.requiredContainer)}`);
    if (recipe.requiredTemp !== 0) dat.push(recipe.isColdRecipe ? ` below ${recipe.requiredTemp} degrees` : ` above ${recipe.requiredTemp} degrees`);
    dat.push(".");
    this.info = dat.join("");
    this.updateIcon();
  }
}

registerType("/obj/item/paper/secretrecipe", SecretRecipe);
