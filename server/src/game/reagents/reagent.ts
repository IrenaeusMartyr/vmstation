// /datum/reagent (modules/reagents/chemistry/reagents.dm): one chemical in a holder. Each reagent type is a class
// registered by its type path; a reagent without its own class takes the nearest registered ancestor's, so a subtype
// behaves like its parent unless it overrides something, as in the original. The var values (names, colours,
// metabolism and overdose numbers) come from the type tree.
import { world } from "../../engine/world";
import { Datum } from "../../engine/datum";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Obj } from "../../engine/obj";
import type { Mob } from "../../engine/mob";
import type { Trait } from "../../engine/traits";
import { resolvedVars, parentOf } from "../../engine/typetree";
import { applyVars } from "../../engine/registry";
import type { Reagents } from "./holder";
import { prob } from "../util";

/** How a reagent reaches something: the method passed to reaction(), trans_to() and reaction_mob() */
export enum ReagentMethod {
  Touch = 1,
  Ingest = 2,
  Vapor = 3,
  Patch = 4,
  Inject = 5,
}

/** reagent_state */
export enum ReagentState {
  Solid = 1,
  Liquid = 2,
  Gas = 3,
}

/** REAGENTS_METABOLISM: the default units metabolized per life tick */
export const REAGENTS_METABOLISM = 0.4;
/** REM, REAGENTS_EFFECT_MULTIPLIER */
export const REM = REAGENTS_METABOLISM / 0.4;
export const SPECIFIC_HEAT_DEFAULT = 200;

/** The parts of a living mob the base reagent procs need, without importing the mob classes */
export interface ReagentMob extends Mob {
  reagents?: Reagents | null;
  metabolismEfficiency?: number;
  hasTrait(trait: Trait): boolean;
}

export class Reagent extends Datum {
  override type = "/datum/reagent";
  name = "Reagent";
  description = "";
  /** J/(K*mol) */
  specificHeat = SPECIFIC_HEAT_DEFAULT;
  tasteDescription = "metaphorical salt";
  /** How this taste compares to others. Higher values are more noticeable */
  tasteMult = 1;
  glassName = "glass of ...what?";
  glassDesc = "You can't really tell what this is.";
  /** Otherwise a drinking glass just shows the mixture's colour */
  glassIconState: string | null = null;
  shotGlassIconState: string | null = null;
  holder: Reagents | null = null;
  reagentState = ReagentState.Liquid;
  data: Record<string, unknown> | null = null;
  currentCycle = 0;
  /** Pretend this is moles */
  volume = 0;
  color = "#000000";
  /** Can this reagent be synthesized (the odysseus syringe gun, the dispensers' random picks)? */
  canSynth = true;
  /** How fast the reagent is metabolized by the mob */
  metabolizationRate = REAGENTS_METABOLISM;
  overridesMetab = 0;
  overdoseThreshold = 0;
  addictionThreshold = 0;
  addictionStage = 0;
  /** Past its overdose threshold and triggering its overdose effects */
  overdosed = false;
  /** Metabolizes itself, even without a working liver */
  selfConsuming = false;
  /** How far it travels when sprayed */
  reagentWeight = 1;
  metabolizing = false;

  /** reaction_mob(): splashed, sprayed, smoked, eaten or injected. Vapor that gets past clothes is breathed in */
  reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Vapor && M.reagents) {
      const modifier = Math.max(0, Math.min(1, 1 - touchProtection));
      const amount = Math.round(reacVolume * modifier * 10) / 10;
      if (amount >= 0.5) M.reagents.add(this.type, amount);
    }
    return true;
  }

  /** reaction_obj(): objects that react to chemicals (space vines) hear about it */
  reactionObj(O: Obj, volume: number): void {
    world.events.emit("reagentTouchObj", O, this.type, volume);
  }

  /** reaction_turf() */
  reactionTurf(_T: Turf, _volume: number): void {}

  /** on_mob_life(): by default it slowly disappears */
  onMobLife(M: ReagentMob): void {
    this.currentCycle++;
    this.holder?.remove(this.type, this.metabolizationRate * (M.metabolismEfficiency ?? 1));
  }

  /** on_transfer(): after this reagent was transferred by a method */
  onTransfer(_A: Atom | null, _method: ReagentMethod, _volume: number): void {}

  /** on_mob_add(): first added to a mob */
  onMobAdd(_L: ReagentMob): void {}

  /** on_mob_delete(): removed while inside a mob */
  onMobDelete(_L: ReagentMob): void {}

  /** on_mob_metabolize(): a liver started metabolizing it */
  onMobMetabolize(_L: ReagentMob): void {}

  /** on_mob_end_metabolize(): a liver stopped metabolizing it */
  onMobEndMetabolize(_L: ReagentMob): void {}

  /** on_move() */
  onMove(_M: Atom, _running: boolean): void {}

  /** New(): the instance has its type's vars */
  created(): void {}

  /** on_new(): add_reagent() just made it, with this data */
  onNew(_data: Record<string, unknown>): void {}

  /** on_merge(): more of it joined, with this data */
  onMerge(_data: Record<string, unknown> | null, _amount: number): void {}

  /** on_update() */
  onUpdate(_A: Atom): void {}

  /** on_ex_act(): the container was caught in an explosion */
  onExAct(_severity: number): void {}

  /** overdose_process(): every tick while overdosed */
  overdoseProcess(_M: ReagentMob): void {}

  /** overdose_start() */
  overdoseStart(M: ReagentMob): void {
    M.toChat(`<span class='userdanger'>You feel like you took too much of ${escapeHtml(this.name)}!</span>`);
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "overdose", this.name);
  }

  addictionActStage1(M: ReagentMob): void {
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "withdrawal_light", this.name);
    if (prob(30)) M.toChat(`<span class='notice'>You feel like having some ${escapeHtml(this.name)} right about now.</span>`);
  }

  addictionActStage2(M: ReagentMob): void {
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "withdrawal_medium", this.name);
    if (prob(30)) M.toChat(`<span class='notice'>You feel like you need ${escapeHtml(this.name)}. You just can't get enough.</span>`);
  }

  addictionActStage3(M: ReagentMob): void {
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "withdrawal_severe", this.name);
    if (prob(30)) M.toChat(`<span class='danger'>You have an intense craving for ${escapeHtml(this.name)}.</span>`);
  }

  addictionActStage4(M: ReagentMob): void {
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "withdrawal_critical", this.name);
    if (prob(30)) M.toChat(`<span class='boldannounce'>You're not feeling good at all! You really need some ${escapeHtml(this.name)}.</span>`);
  }
}

export type ReagentClass = new () => Reagent;
const REAGENT_CLASSES = new Map<string, ReagentClass>();
/** Subclasses made from whichever class their type would otherwise have, built once every module has loaded */
const DERIVED_CLASSES = new Map<string, (Base: ReagentClass) => ReagentClass>();

/** Registers a reagent class under the type path its instances carry */
export function registerReagent(cls: ReagentClass): void {
  REAGENT_CLASSES.set(new cls().type, cls);
}

/**
 * Registers a class for a type path that extends the class the path would otherwise get. It is made when the
 * reagents load, so it extends the right class whatever order the modules registered theirs in
 */
export function registerDerivedReagent(path: string, make: (Base: ReagentClass) => ReagentClass): void {
  DERIVED_CLASSES.set(path, make);
}

/** Builds the derived classes, ancestors first so that a subtype's derives from its parent's */
export function buildDerivedReagents(): void {
  const paths = [...DERIVED_CLASSES.keys()].sort((a, b) => a.split("/").length - b.split("/").length);
  for (const path of paths) REAGENT_CLASSES.set(path, DERIVED_CLASSES.get(path)!(reagentClassFor(path)));
  DERIVED_CLASSES.clear();
}

/** The class for a type path: its own, or the nearest registered ancestor's */
function reagentClassFor(path: string): ReagentClass {
  for (let cur: string | null = path; cur; cur = parentOf(cur)) {
    const cls = REAGENT_CLASSES.get(cur);
    if (cls) return cls;
  }
  return Reagent;
}

/** new reagent_type(): an instance of the type, with its vars from the type tree */
export function createReagent(path: string): Reagent {
  const R = new (reagentClassFor(path))();
  R.type = path;
  applyVars(R, resolvedVars(path));
  R.metabolizing = false;
  R.volume = 0;
  R.currentCycle = 0;
  R.created();
  return R;
}
