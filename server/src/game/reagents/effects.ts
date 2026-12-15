// Loads the reagent classes (the per-category files ported from modules/reagents/chemistry/reagents/*.dm), and holds
// the effects the blob strains give their reagents. Each effect becomes a class for its type that extends the class the
// type would otherwise have; a type without one acts like its nearest ancestor.
import type { Turf } from "../../engine/turf";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import type { Reagents } from "./holder";
import { Reagent, ReagentMethod, registerDerivedReagent, type ReagentClass, type ReagentMob } from "./reagent";
import "./food_reagents";
import "./alcohol_reagents";
import "./toxin_reagents";
import "./medicine_reagents";
import "./drug_reagents";
import "./drink_reagents";
import "./other_reagents";
import "./pyrotechnic_reagents";

export interface Effect {
  /** on_mob_life(): every life tick while being metabolized */
  life?(m: Carbon, r: Reagent, holder: Reagents): void;
  /** overdose_process(): every life tick while overdosed */
  overdose?(m: Carbon, r: Reagent, holder: Reagents): void;
  /** reaction_mob(): splashed, sprayed, patched, eaten or injected */
  touch?(m: Living, method: ReagentMethod, volume: number, data?: Record<string, unknown> | null, touchProtection?: number): void;
  /** reaction_turf() */
  turf?(t: Turf, volume: number): void;
  /** on_mob_end_metabolize(): the last of it left the body */
  end?(m: Carbon): void;
}

/** The class each effect class was derived from that is not itself an effect class */
const PORTED_BASES = new WeakMap<ReagentClass, ReagentClass>();

/**
 * The class for an effect. Where the effect leaves a proc out, the type's ported class handles it rather than an
 * ancestor's effect, as each effect is the whole of its type's behaviour beyond the ported classes
 */
function effectClass(Base: ReagentClass, e: Effect): ReagentClass {
  const Ported = PORTED_BASES.get(Base) ?? Base;
  const base = Ported.prototype;
  const cls = class extends Base {
    override onMobLife(M: ReagentMob): void {
      if (e.life && this.holder) e.life(M as Carbon, this, this.holder);
      base.onMobLife.call(this, M);
    }
    override overdoseProcess(M: ReagentMob): void {
      if (e.overdose && this.holder) e.overdose(M as Carbon, this, this.holder);
      else base.overdoseProcess.call(this, M);
    }
    override reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
      if (e.touch && M instanceof Living) e.touch(M, method, reacVolume, this.data, touchProtection);
      return base.reactionMob.call(this, M, method, reacVolume, showMessage, touchProtection);
    }
    override reactionTurf(T: Turf, volume: number): void {
      e.turf?.(T, volume);
      base.reactionTurf.call(this, T, volume);
    }
    override onMobEndMetabolize(M: ReagentMob): void {
      if (e.end && M instanceof Carbon) e.end(M);
      base.onMobEndMetabolize.call(this, M);
    }
  };
  PORTED_BASES.set(cls, Ported);
  return cls;
}

/** Registers the effect of a reagent type: its type path, or the path under /datum/reagent */
function E(path: string, e: Effect): void {
  registerDerivedReagent(path.startsWith("/") ? path : `/datum/reagent/${path}`, (Base) => effectClass(Base, e));
}
/** For reagents whose effects live with their antagonist (the blob strains) */
export function registerReagentEffect(path: string, e: Effect): void {
  E(path, e);
}

// Space drugs: set_drugginess(15). While druggy, humans speak Beachtongue (game/language_sources.ts)

// menthol and peppermint patties soothe the throat (status_effect/throat_soothed), which stops a nervous cough
