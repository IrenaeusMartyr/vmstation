// The food processor and the slime processor (food_and_drinks/kitchen_machinery/processor.dm and
// recipes/processor_recipes.dm): what goes in is turned into each recipe's output, rating_amount at a time, after
// the recipes' time divided by rating_speed. The slime processor sucks in slimes that aren't moving and turns dead
// ones into their cores.
import type { Item } from "../../engine/item";
import { Mob, Intent, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { Living, GRAB_AGGRESSIVE } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { Slime } from "../mobs/slime";
import { SSblackbox, FeedbackType } from "../blackbox";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { addFingerprint } from "../forensics";

const e = escapeHtml;

/** /datum/food_processor_process */
interface FoodProcessorProcess {
  input: string;
  output: string | null;
  time: number;
  requiredMachine: string;
}
const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
let recipes: FoodProcessorProcess[] | null = null;
/** subtypesof(/datum/food_processor_process) - /datum/food_processor_process/mob, in the order they're declared */
function processorRecipes(): FoodProcessorProcess[] {
  recipes ??= subtypesOf("/datum/food_processor_process")
    .filter((p) => p !== "/datum/food_processor_process/mob")
    .map((p) => {
      const v = resolvedVars(p);
      return { input: pathOf(v.input) ?? "", output: pathOf(v.output), time: Number(v.time ?? 4000), requiredMachine: pathOf(v.requiredMachine) ?? "/obj/machinery/processor" };
    });
  return recipes;
}

/** /obj/machinery/processor */
export class Processor extends Machinery {
  override type = "/obj/machinery/processor";
  processing = false;
  ratingSpeed = 1;
  ratingAmount = 1;

  refreshParts() {
    for (const B of componentParts(this)) if (B.isType("/obj/item/stock_parts/matter_bin")) this.ratingAmount = Number((B as Item & { rating?: number }).rating ?? 1);
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/manipulator")) this.ratingSpeed = Number((M as Item & { rating?: number }).rating ?? 1);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user instanceof Observer) l.push(`<span class='notice'>The status display reads: Outputting <b>${this.ratingAmount}</b> item(s) at <b>${this.ratingSpeed * 100}%</b> speed.</span>`);
    return l;
  }

  /** process_food(): the recipe's output, and what went in is gone (mobs gibbed without leaving anything) */
  protected processFood(recipe: FoodProcessorProcess, what: Movable) {
    if (recipe.output && this.loc && !this.destroyed) for (let i = 0; i < this.ratingAmount; i++) world.spawn(recipe.output, this.loc);
    if (what instanceof Living) what.gib(true, true, true);
    else what.qdel();
  }

  /** select_recipe(): the first recipe for it that this machine can do */
  protected selectRecipe(X: Atom): FoodProcessorProcess | null {
    return processorRecipes().find((recipe) => X.isType(recipe.input) && this.isType(recipe.requiredMachine)) ?? null;
  }

  override async attackBy(O: Item, user: Mob) {
    if (this.processing) {
      user.toChat(`<span class='warning'>${e(this.name)} is in the process of processing!</span>`);
      return true;
    }
    if (this.defaultDeconstructionScrewdriver(user, "processor", "processor1", O)) return true;
    if (this.defaultPryOpen(user, O)) return true;
    if (await this.defaultUnfastenWrench(user, O)) return true;
    if (this.defaultDeconstructionCrowbar(user, O)) return true;
    if (O.isType("/obj/item/storage/bag/tray")) {
      let loaded = 0;
      for (const S of [...O.contents]) {
        if (!S.isType("/obj/item/reagent_containers/food/snacks") || !this.selectRecipe(S)) continue;
        S.forceMove(this);
        loaded++;
      }
      if (loaded) user.toChat(`<span class='notice'>You insert ${loaded} items into ${e(this.name)}.</span>`);
      return true;
    }
    if (this.selectRecipe(O)) {
      user.visibleMessage(`${e(user.name)} put ${e(O.name)} into ${e(this.name)}.`, `You put ${e(O.name)} into ${e(this.name)}.`);
      user.transferItemTo(O, this);
      return true;
    }
    if (user.intent !== Intent.Harm) {
      user.toChat("<span class='warning'>That probably won't blend!</span>");
      return true;
    }
    return super.attackBy(O, user);
  }

  /** attack_hand(): machines that are off, broken or open (to all but silicons) don't respond */
  override attackHand(user: Mob): boolean {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (this.panelOpen && !user.isType("/mob/living/silicon")) return false;
    void this.interact(user);
    return true;
  }

  /** interact(): stuff in whoever's held tight, or turn it on */
  async interact(user: Mob) {
    if (this.processing) {
      user.toChat(`<span class='warning'>${e(this.name)} is in the process of processing!</span>`);
      return;
    }
    if (user instanceof Living && user.intent === Intent.Grab && user.pulling instanceof Mob && this.selectRecipe(user.pulling)) {
      if (user.grabState < GRAB_AGGRESSIVE) {
        user.toChat("<span class='warning'>You need a better grip to do that!</span>");
        return;
      }
      const pushedMob = user.pulling;
      this.visibleMessage(`<span class='warner'>${e(user.name)} stuffs ${e(pushedMob.name)} into ${e(this.name)}!</span>`);
      pushedMob.forceMove(this);
      user.stopPulling();
      return;
    }
    if (!this.contents.length) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    this.processing = true;
    user.visibleMessage(`${e(user.name)} turns on ${e(this.name)}.`, `<span class='notice'>You turn on ${e(this.name)}.</span>`, "<span class='italics'>You hear a food processor.</span>");
    this.playSound("sound/machines/blender.ogg", 50, true);
    this.usePowerOnce(500);
    let totalTime = 0;
    for (const O of this.contents) {
      const P = this.selectRecipe(O);
      if (!P) {
        log(LogCategory.Admin, `DEBUG: ${O.name} in processor doesn't have a suitable recipe. How did it get in there? Please report it immediately!!!`);
        continue;
      }
      totalTime += P.time;
    }
    // start shaking
    const offset = prob(50) ? -2 : 2;
    world.fx({ kind: "animate", id: this.id, loop: true, offsets: [{ px: offset, py: 0, ms: 20 }, { px: 0, py: 0, ms: 0 }] }, this);
    await new Promise<void>((r) => this.addTimer(r, totalTime / this.ratingSpeed));
    for (const O of [...this.contents]) {
      const P = this.selectRecipe(O);
      if (!P) {
        log(LogCategory.Admin, `DEBUG: ${O.name} in processor doesn't have a suitable recipe. How do you put it in?`);
        continue;
      }
      this.processFood(P, O as Movable);
    }
    // return to its spot after shaking
    world.fx({ kind: "animate", id: this.id, offsets: [] }, this);
    this.processing = false;
    this.visibleMessage(`The ${e(this.name)} finishes processing.`);
  }

  /** verb/eject(): Eject Contents, from the tile next to it */
  contextVerbs(user: Mob) {
    return user.loc !== this && user.adjacent(this) ? [{ name: "eject", label: "Eject Contents" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name !== "eject" || !user.adjacent(this)) return;
    if (user.stat || user.restrained()) return;
    if (user instanceof Living && user.incapacitated()) return;
    this.empty();
    addFingerprint(this, user);
  }

  /** container_resist(): crawling back out */
  containerResist(user: Living) {
    user.forceMove(this.loc);
    user.visibleMessage(`<span class='notice'>${e(user.name)} crawls free of the processor!</span>`);
  }

  /** empty() */
  empty() {
    for (const O of [...this.contents]) if (O.isType("/obj")) O.forceMove(this.loc);
    for (const M of [...this.contents]) if (M instanceof Mob) M.forceMove(this.loc);
  }
}

/** /obj/machinery/processor/slime */
export class SlimeProcessor extends Processor {
  override type = "/obj/machinery/processor/slime";

  override initialize() {
    this.circuit = "/obj/item/circuitboard/machine/processor/slime";
    super.initialize();
  }

  /** adjust_item_drop_location(): the cores laid out on its tile by kind */
  override adjustItemDropLocation(AM: Atom) {
    const slimecores = subtypesOf("/obj/item/slime_extract");
    // If the item is not found
    const i = slimecores.indexOf(AM.type) + 1;
    if (!i) return 0;
    // If in the first 12 slots
    if (i <= 16) {
      AM.pixelX = -12 + (i % 4) * 8;
      AM.pixelY = -12 + Math.floor(i / 4) * 8;
      return i;
    }
    const ii = i - 16;
    AM.pixelX = -8 + (ii % 3) * 8;
    AM.pixelY = -8 + Math.floor(ii / 3) * 8;
    return i;
  }

  /** process(): a slime next to it that isn't moving is sucked in */
  override process(_seconds: number) {
    if (this.processing) return;
    const T = this.getTurf();
    if (!T) return;
    let pickedSlime: Slime | null = null;
    for (const turf of world.turfsInRange(T, 1)) {
      for (const slime of turf.contents) {
        if (!(slime instanceof Slime) || slime.loc === this) continue;
        if (slime.stat) {
          pickedSlime = slime;
          break;
        }
      }
      if (pickedSlime) break;
    }
    if (!pickedSlime) return;
    if (!this.selectRecipe(pickedSlime)) return;
    this.visibleMessage(`${e(pickedSlime.name)} is sucked into ${e(this.name)}.`);
    pickedSlime.forceMove(this);
  }

  /** process_food(): a dead slime's cores, one fewer than its cores and the matter bins together; the living crawl out */
  protected override processFood(recipe: FoodProcessorProcess, what: Movable) {
    if (what instanceof Slime) {
      const C = what.cores;
      if (what.stat !== Stat.Dead) {
        what.forceMove(this.loc);
        what.visibleMessage(`<span class='notice'>${C} crawls free of the processor!</span>`);
        return;
      }
      for (let i = 1; i <= C + this.ratingAmount - 1; i++) {
        const item = world.spawn(what.coretype, this.loc);
        this.adjustItemDropLocation(item);
        SSblackbox.recordFeedback(FeedbackType.Tally, "slime_core_harvested", 1, what.colour);
      }
    }
    super.processFood(recipe, what);
  }
}

registerType("/obj/machinery/processor", Processor);
registerType("/obj/machinery/processor/slime", SlimeProcessor);
