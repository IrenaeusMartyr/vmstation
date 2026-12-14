// Master chef (vmstation): whoever cooks one of the hardest or strangest dishes in the crafting menu (the living
// cat/cake hybrid, the super bite burger with its twenty-five ingredients, or the eight-part stew) has mastered
// cooking. Like the chaplain's holiness it stays with the mind, and the deep fryer takes anything from them
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import type { CraftingRecipe } from "../crafting/personal_crafting";
import { log, LogCategory } from "../../log";

/** The recipes that make a master chef */
export const MASTER_CHEF_RECIPES: ReadonlySet<string> = new Set([
  "/datum/crafting_recipe/food/cak",
  "/datum/crafting_recipe/food/superbiteburger",
  "/datum/crafting_recipe/food/stew",
]);

world.events.on("crafted", (user: Mob, R: CraftingRecipe, _result: Atom) => {
  const mind = user.mind;
  if (!mind || !MASTER_CHEF_RECIPES.has(R.type) || mind.traits.has(Trait.MasterChef)) return;
  mind.traits.add(Trait.MasterChef);
  user.toChat(`<span class='nicegreen'>You have mastered cooking! After ${R.name.toLowerCase()}, there is nothing you can't deep fry.</span>`);
  log(LogCategory.Game, `${user.userkey ?? "npc"}/${user.realName ?? user.name} became a master chef by cooking ${R.name}`);
});
