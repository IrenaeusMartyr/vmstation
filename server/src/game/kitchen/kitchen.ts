// Cooking & crafting. Ported from modules/crafting + modules/food_and_drinks/kitchen_machinery.
// Personal crafting (the hud "craft" button) uses every /datum/crafting_recipe from the typetree, food and otherwise.
// The microwave cooks things into their cooked_type, the processor follows /datum/food_processor_process
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists, isSubtype } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { ReagentContainer } from "../reagents/containers";
import { registerUI, openUI, type UIHost } from "../ui";
import { pick } from "../util";
import { LoopingSound } from "../looping_sound";
import { Intent } from "../../engine/mob";
import { SSblackbox, FeedbackType } from "../blackbox";

// ---- personal crafting ----
interface Recipe {
  id: string;
  name: string;
  category: string;
  reqs: Record<string, number>;
  tools: string[];
  time: number;
  result: string;
  resultAmount: number;
  /** parts: required things that go inside the result instead of being used up (CheckParts) */
  parts: string[];
}
let recipes: Recipe[] | null = null;
function loadRecipes(): Recipe[] {
  if (recipes) return recipes;
  recipes = [];
  for (const p of subtypesOf("/datum/crafting_recipe")) {
    const v = resolvedVars(p);
    const result = (v.result as any)?.$type ?? v.result;
    if (typeof result !== "string" || !typeExists(result) || typeof v.reqs !== "object" || !v.reqs) continue;
    const reqs: Record<string, number> = {};
    for (const [k, n] of Object.entries(v.reqs as Record<string, number>)) if (typeExists(k)) reqs[k] = Number(n) || 1;
    if (!Object.keys(reqs).length) continue;
    const cat = p.startsWith("/datum/crafting_recipe/food") ? `Food - ${String(v.subcategory ?? "Misc")}` : String(v.category ?? v.subcategory ?? "Misc").replace(/^CAT_/, "");
    recipes.push({
      id: p,
      name: String(v.name ?? result),
      category: cat || "Misc",
      reqs,
      tools: (Array.isArray(v.tools) ? v.tools : []).map((t: any) => String(t?.$type ?? t)),
      time: Number(v.time ?? 30),
      result,
      resultAmount: Number(v.resultAmount ?? 1),
      parts: v.parts && typeof v.parts === "object" ? Object.keys(v.parts as Record<string, unknown>).filter(typeExists) : [],
    });
  }
  recipes.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return recipes;
}

/** Everything you can reach for crafting: hands, inventory, adjacent floor */
function reachable(user: Mob): Atom[] {
  const out: Atom[] = [];
  const walk = (a: Atom) => {
    for (const c of a.contents) {
      out.push(c);
      if (c.isType("/obj/item/storage")) walk(c);
    }
  };
  walk(user);
  for (const t of world.turfsInRange(user, 1)) for (const c of t.contents) if (c !== user) out.push(c);
  return out;
}

function have(user: Mob, r: Recipe): boolean {
  const stuff = reachable(user);
  for (const [path, n] of Object.entries(r.reqs)) {
    if (path.startsWith("/datum/reagent")) {
      let vol = 0;
      for (const s of stuff) vol += ((s as any).reagents?.amount?.(path) as number) ?? 0;
      if (vol < n) return false;
    } else {
      let count = 0;
      for (const s of stuff) if (isSubtype(s.type, path)) count += s instanceof Stack ? s.amount : 1;
      if (count < n) return false;
    }
  }
  for (const t of r.tools) if (!stuff.some((s) => isSubtype(s.type, t) || (s as Item).toolBehaviour === t)) return false;
  return true;
}

async function craft(user: Mob, r: Recipe) {
  if (!have(user, r)) {
    user.toChat("<span class='warning'>You're missing something for that.</span>");
    return;
  }
  user.toChat(`<span class='notice'>You start making ${escapeHtml(r.name)}.</span>`);
  if (!(await user.doAfter(r.time, null, { needHands: false })) || !have(user, r)) return;
  const stuff = reachable(user);
  const parts: Atom[] = [];
  // consume. reagents get pulled out of whatever containers have them
  for (const [path, n] of Object.entries(r.reqs)) {
    let left = n;
    if (path.startsWith("/datum/reagent")) {
      for (const s of stuff) {
        const h = (s as any).reagents;
        if (!h || left <= 0) continue;
        left -= h.remove(path, left);
      }
      continue;
    }
    for (const s of stuff) {
      if (left <= 0) break;
      if (!isSubtype(s.type, path) || s.destroyed) continue;
      if (s instanceof Stack) {
        const take = Math.min(left, s.amount);
        s.use(take);
        left -= take;
      } else {
        (s as Item).holder?.unequip(s as Item, true);
        if (r.parts.includes(path)) parts.push(s);
        else s.qdel();
        left--;
      }
    }
  }
  for (let i = 0; i < r.resultAmount; i++) {
    const made = world.spawn(r.result, user.getTurf());
    if (i === 0) {
      made.checkParts(parts);
      SSblackbox.recordFeedback(FeedbackType.Tally, "object_crafted", 1, made.type);
    }
    if (made instanceof Item && i === 0) user.putInHands(made);
  }
}

export function openCrafting(user: Mob) {
  const list = loadRecipes();
  user.client?.openWindow({
    id: "crafting",
    kind: "crafting",
    title: "Crafting Menu",
    width: 560,
    height: 560,
    data: { recipes: list.map((r) => ({ id: r.id, name: r.name, category: r.category, can: have(user, r), reqs: Object.entries(r.reqs).map(([p, n]) => `${n} ${String(resolvedVars(p).name ?? p.split("/").pop())}`).join(", ") })) },
  });
}
registerUI("crafting", (p, action, params) => {
  const u = p.mob;
  if (!u || u.incapacitated()) return;
  if (action === "craft") {
    const r = loadRecipes().find((x) => x.id === params.id);
    if (r) void craft(u, r);
  }
  if (action === "refresh") openCrafting(u);
});
world.events.on("openCrafting", (m: Mob) => openCrafting(m));

// ---- microwave ----
export class Microwave extends Machinery {
  override type = "/obj/machinery/microwave";
  operating = false;
  maxNOfItems = 10;
  private soundloop: LoopingSound | null = null;
  override initialize() {
    super.initialize();
    this.soundloop = new LoopingSound("/datum/looping_sound/microwave", [this], false);
  }
  override destroy() {
    this.soundloop?.qdel();
    this.soundloop = null;
    super.destroy();
  }
  override attackBy(item: Item, user: Mob) {
    if (this.operating) return true;
    if (this.contents.length >= this.maxNOfItems) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is full!</span>`);
      return true;
    }
    if (user.transferItemTo(item, this)) user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} adds ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    if (this.operating || this.stat & (NOPOWER | BROKEN)) return true;
    if (!this.contents.length) {
      user.toChat("<span class='warning'>It's empty!</span>");
      return true;
    }
    if (user.intent === Intent.Disarm) {
      for (const c of [...this.contents]) c.forceMove(this.getTurf());
      user.toChat("<span class='notice'>You empty the microwave.</span>");
      return true;
    }
    this.cook();
    return true;
  }
  cook() {
    this.operating = true;
    this.iconState = "mw1";
    this.soundloop?.start();
    this.addTimer(() => {
      for (const c of [...this.contents]) {
        const cooked = (resolvedVars(c.type).cookedType as any)?.$type;
        if (typeof cooked === "string" && typeExists(cooked)) {
          const out = world.spawn(cooked, this.getTurf());
          if (c.isType("/obj/item/reagent_containers/food/snacks")) SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, out.type);
          c.qdel();
        } else if (c instanceof ReagentContainer && !c.isType("/obj/item/reagent_containers/food/snacks")) {
          c.reagents?.heat(40);
          c.forceMove(this.getTurf());
        } else if (c.isType("/obj/item/reagent_containers/food/snacks")) {
          // No cooked form = burnt mess, the original "badrecipe"
          world.spawn("/obj/item/reagent_containers/food/snacks/badrecipe", this.getTurf());
          c.qdel();
        } else {
          // Metal in the microwave. You know what happens
          if ((c as Item).materials && prob10()) {
            this.say("Warning: metal detected!");
            (world as any).explosion?.(this, 0, 0, 1, 2);
          }
          c.forceMove(this.getTurf());
        }
      }
      this.operating = false;
      this.soundloop?.stop();
      this.iconState = "mw";
      this.playSound("sound/machines/ding.ogg", 50, false);
    }, 100);
  }
}
function prob10() {
  return Math.random() < 0.1;
}

/** The food processor: meat -> meatballs, potatoes -> fries, etc */
export class Processor extends Machinery {
  override type = "/obj/machinery/processor";
  processing = false;
  override attackBy(item: Item, user: Mob) {
    const recipe = findProcess(item.type);
    if (!recipe) return super.attackBy(item, user);
    if (!user.transferItemTo(item, this)) return true;
    user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    if (this.processing || !this.contents.length || this.stat & (NOPOWER | BROKEN)) return true;
    this.processing = true;
    this.playSound("sound/machines/blender.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} turns on ${escapeHtml(this.name)}.</span>`);
    this.addTimer(() => {
      for (const c of [...this.contents]) {
        const out = findProcess(c.type);
        if (out) world.spawn(out, this.getTurf());
        c.qdel();
      }
      this.processing = false;
    }, 50);
    return true;
  }
}
let processMap: Map<string, string> | null = null;
function findProcess(type: string): string | null {
  if (!processMap) {
    processMap = new Map();
    for (const p of subtypesOf("/datum/food_processor_process")) {
      const v = resolvedVars(p);
      const input = (v.input as any)?.$type;
      const output = (v.output as any)?.$type;
      if (typeof input === "string" && typeof output === "string") processMap.set(input, output);
    }
  }
  for (const [input, out] of processMap) if (isSubtype(type, input)) return out;
  return null;
}

registerType("/obj/machinery/microwave", Microwave);
registerType("/obj/machinery/processor", Processor);
void pick;
void Human;
