// Brain traumas (datums/brain_damage/brain_trauma.dm) and the trauma procs of the brain organ
// (mob/living/brain/brain_item.dm) and the carbon (carbon/status_procs.dm). Brain damage is a way to get traumas: every
// time it's dealt there's a chance of one, higher the worse the damage. Curing them is separate from healing the
// damage: a resilience decides what does it (neurine, brain surgery, a lobotomy, magic, or nothing). Each
// /datum/brain_trauma type is a class, its vars read from the typetree: traumas_mild.ts, traumas_severe.ts,
// traumas_special.ts and traumas_magic.ts. This module stays light, as the quirks load it early.
import { world } from "../../engine/world";
import { Stat, type Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { jsonStrings } from "../strings";
import { pick, prob } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { addHeardSpeechMarker } from "../hearing";
import type { Brain } from "./organs";

/** How hard a trauma is to cure: each cure removes the traumas up to its tier */
export enum TraumaResilience {
  /** Curable with chems */
  Basic = 1,
  /** Curable with brain surgery */
  Surgery = 2,
  /** Curable with lobotomy */
  Lobotomy = 3,
  /** Curable only with magic */
  Magic = 4,
  /** This is here to stay */
  Absolute = 5,
}
export const TRAUMA_RESILIENCE_BASIC = TraumaResilience.Basic;
export const TRAUMA_RESILIENCE_SURGERY = TraumaResilience.Surgery;
export const TRAUMA_RESILIENCE_LOBOTOMY = TraumaResilience.Lobotomy;
export const TRAUMA_RESILIENCE_MAGIC = TraumaResilience.Magic;
export const TRAUMA_RESILIENCE_ABSOLUTE = TraumaResilience.Absolute;

/** TRAUMA_LIMIT_*: how many traumas of each resilience a brain can hold */
const TRAUMA_LIMITS: Readonly<Record<TraumaResilience, number>> = {
  [TraumaResilience.Basic]: 3,
  [TraumaResilience.Surgery]: 2,
  [TraumaResilience.Lobotomy]: 3,
  [TraumaResilience.Magic]: 3,
  [TraumaResilience.Absolute]: Infinity,
};

export const BRAIN_TRAUMA = "/datum/brain_trauma";
const BRAIN_TRAUMA_MILD = "/datum/brain_trauma/mild";
const BRAIN_TRAUMA_SEVERE = "/datum/brain_trauma/severe";
const BRAIN_TRAUMA_SPECIAL = "/datum/brain_trauma/special";
const BRAIN_DAMAGE_MILD = 20;
const BRAIN_DAMAGE_SEVERE = 100;
const BRAIN_DAMAGE_DEATH = 200;
/** TRAUMA_TRAIT: the source of the traits traumas give */
export const TRAUMA_TRAIT = "trauma";
/** BRAIN_DAMAGE_FILE */
const BRAIN_DAMAGE_FILE = "traumas.json";
/** SHADOW_SPECIES_LIGHT_THRESHOLD */
export const SHADOW_SPECIES_LIGHT_THRESHOLD = 0.2;

/** COMSIG_MOVABLE_HEAR's hearing_args: what a listener hears, and who said it */
export interface HearingArgs {
  speaker: Atom;
  /** HEARING_MESSAGE, changed in place */
  message: string;
  /** HEARING_RAW_MESSAGE */
  readonly raw: string;
}

/** COMSIG_MOB_SAY's speech_args: SPEECH_MESSAGE, changed in place */
export interface SpeechArgs {
  text: string;
}

/** /datum/brain_trauma */
export class BrainTrauma {
  name: string;
  desc: string;
  /** Description when detected by a health scanner */
  scanDesc: string;
  gainText: string;
  loseText: string;
  canGain: boolean;
  /** Can this be gained through random traumas? */
  randomGain: boolean;
  /** How hard is this to cure? */
  resilience: TraumaResilience;
  /** Will this transfer if the brain is cloned? */
  clonable: boolean;
  /** The poor bastard */
  owner: Carbon | null = null;
  /** The poor bastard's brain */
  brain: Brain | null = null;
  destroyed = false;

  constructor(readonly type: string) {
    const v = resolvedVars(type);
    this.name = String(v.name ?? "Brain Trauma");
    this.desc = String(v.desc ?? "");
    this.scanDesc = String(v.scanDesc ?? "generic brain trauma");
    this.gainText = String(v.gainText ?? "");
    this.loseText = String(v.loseText ?? "");
    this.canGain = v.canGain !== false;
    this.randomGain = v.randomGain !== false;
    this.resilience = Number(v.resilience ?? TraumaResilience.Basic) as TraumaResilience;
    this.clonable = v.clonable !== false;
  }

  isType(base: string) {
    return this.type === base || this.type.startsWith(base + "/");
  }

  /** Destroy() */
  qdel() {
    if (this.destroyed) return;
    this.destroyed = true;
    const list = this.brain?.traumas;
    if (list) {
      const i = list.indexOf(this);
      if (i >= 0) list.splice(i, 1);
    }
    if (this.owner) this.onLose();
    this.brain = null;
    this.owner = null;
  }

  /** on_clone(): what a clone of this brain gets */
  onClone(): BrainTrauma | null {
    return this.clonable ? newTrauma(this.type) : null;
  }

  /** Called on life ticks */
  onLife() {}

  /** Called on death */
  onDeath() {}

  /** Called when given to a mob */
  onGain() {
    // to_chat() sends nothing for an empty message
    if (this.gainText) this.owner?.toChat(this.gainText);
  }

  /** Called when removed from a mob */
  onLose(silent = false) {
    if (!silent && this.loseText) this.owner?.toChat(this.loseText);
  }

  /** Called when hearing a spoken message */
  handleHearing(_hearing: HearingArgs) {}

  /** The span markup this trauma put into what was just heard (HEARING_MESSAGE's replacements), on the escaped words */
  markHeard(escaped: string): string {
    return escaped;
  }

  /** Called when speaking */
  handleSpeech(_speech: SpeechArgs) {}

  /** Called when hugging */
  onHug(_hugger: Living, _hugged: Living) {}

  /** A timer that dies with the trauma, as a callback on a deleted datum does */
  protected addTimer(fn: () => void, ds: number) {
    this.owner?.addTimer(() => {
      if (!this.destroyed) fn();
    }, ds);
  }
}

type TraumaClass = new (type: string, ...args: any[]) => BrainTrauma;
const TRAUMA_CLASSES = new Map<string, TraumaClass>();

/** The class of a /datum/brain_trauma type, by its nearest registered path */
export function registerTrauma(type: string, cls: TraumaClass) {
  TRAUMA_CLASSES.set(type, cls);
}

/** new trauma(arglist(arguments)) */
export function newTrauma(type: string, ...args: unknown[]): BrainTrauma {
  let p = type;
  while (p && !TRAUMA_CLASSES.has(p)) p = p.slice(0, p.lastIndexOf("/"));
  const cls = TRAUMA_CLASSES.get(p) ?? BrainTrauma;
  return new cls(type, ...args);
}

// ---- the brain's trauma procs ----

/** getorganslot(ORGAN_SLOT_BRAIN) */
const brainOf = (C: Carbon) => (Carbon.internalOrgans?.(C).find((O) => O.slot === "brain") as Brain | undefined) ?? null;

/** get_traumas(): what the brain carries. No brain, no traumas */
export function traumasOf(C: Carbon): BrainTrauma[] {
  return brainOf(C)?.traumas ?? [];
}

/** get_traumas_type() */
function traumasOfType(brain: Brain, base = BRAIN_TRAUMA, resilience = TraumaResilience.Absolute) {
  return brain.traumas.filter((BT) => BT.isType(base) && BT.resilience <= resilience);
}

/** has_trauma_type() */
export function hasTraumaType(C: Carbon, base = BRAIN_TRAUMA, resilience = TraumaResilience.Absolute): BrainTrauma | null {
  const brain = brainOf(C);
  return brain ? (traumasOfType(brain, base, resilience)[0] ?? null) : null;
}

/** can_gain_trauma(): one of each type, and a cap on each resilience tier */
function canGainTrauma(brain: Brain, type: string, resilience?: TraumaResilience): boolean {
  const v = resolvedVars(type);
  if (v.canGain === false) return false;
  const tier = resilience || (Number(v.resilience ?? TraumaResilience.Basic) as TraumaResilience);
  let tierCount = 0;
  for (const T of brain.traumas) {
    if (T.isType(type)) return false;
    if (tier === T.resilience) tierCount++;
  }
  return tierCount < TRAUMA_LIMITS[tier];
}

/**
 * gain_trauma(): a path is made new with the extra arguments; a trauma already made is taken as it is. The resilience
 * given is set after on_gain(), as in the original
 */
export function gainTrauma(C: Carbon, trauma: string | BrainTrauma, resilience?: TraumaResilience, ...args: unknown[]): BrainTrauma | null {
  const brain = brainOf(C);
  if (!brain) return null;
  if (!canGainTrauma(brain, typeof trauma === "string" ? trauma : trauma.type, resilience)) return null;
  const actual = typeof trauma === "string" ? newTrauma(trauma, ...args) : trauma;
  // We don't accept used traumas here
  if (actual.brain) {
    console.warn("gain_trauma was given an already active trauma.");
    return null;
  }
  brain.traumas.push(actual);
  actual.brain = brain;
  if (brain.owner) {
    actual.owner = brain.owner;
    actual.onGain();
  }
  if (resilience) actual.resilience = resilience;
  SSblackbox.recordFeedback(FeedbackType.Tally, "traumas", 1, actual.type);
  return actual;
}

/** gain_trauma_type(): a random trauma under a branch, among those that can be gained randomly */
export function gainTraumaType(C: Carbon, base = BRAIN_TRAUMA, resilience?: TraumaResilience) {
  const brain = brainOf(C);
  if (!brain) return null;
  const possible = subtypesOf(base).filter((T) => canGainTrauma(brain, T, resilience) && resolvedVars(T).randomGain !== false);
  if (!possible.length) return null;
  return gainTrauma(C, pick(possible), resilience);
}

/** qdel(trauma) */
export function cureTrauma(BT: BrainTrauma) {
  BT.qdel();
}

/** cure_trauma_type(): one random trauma of a type, up to a resilience */
export function cureTraumaType(C: Carbon, base = BRAIN_TRAUMA, resilience = TraumaResilience.Basic) {
  const brain = brainOf(C);
  if (!brain) return;
  const list = traumasOfType(brain, base, resilience);
  if (list.length) pick(list).qdel();
}

/** cure_all_traumas() */
export function cureAllTraumas(C: Carbon, resilience = TraumaResilience.Basic) {
  const brain = brainOf(C);
  if (!brain) return;
  for (const BT of traumasOfType(brain, BRAIN_TRAUMA, resilience)) BT.qdel();
}

/** pick_list_replacements(BRAIN_DAMAGE_FILE, key): a line with its @pick(list) parts filled in */
export function brainDamageLine(key = "brain_damage"): string {
  const lists = jsonStrings<Record<string, string[]>>(BRAIN_DAMAGE_FILE);
  const expand = (s: string): string => s.replace(/@pick\((\w+)\)/g, (_m, k: string) => (lists[k]?.length ? expand(pick(lists[k])) : ""));
  return expand(pick(lists[key] ?? [""]));
}

// ---- the hooks: the brain rolling for traumas, and the carbon's life, death, speech, hearing and hugs ----

/**
 * brain/process(): new brain damage past the thresholds can cause a trauma, the chance growing with the damage. The
 * damage lives on the mob here (adjustBrainLoss), so the roll is made as it's dealt
 */
world.events.on("brainDamaged", (m: Living, prev: number, damage: number) => {
  if (!(m instanceof Carbon) || !brainOf(m)) return;
  const delta = damage - prev;
  if (damage > BRAIN_DAMAGE_MILD) {
    // Base chance is the hit damage; for every point of damage past the threshold the chance is increased by 1%
    if (prob(delta * (1 + Math.max(0, (damage - BRAIN_DAMAGE_MILD) / 100)))) gainTraumaType(m, BRAIN_TRAUMA_MILD);
  }
  if (damage > BRAIN_DAMAGE_SEVERE) {
    if (prob(delta * (1 + Math.max(0, (damage - BRAIN_DAMAGE_SEVERE) / 100)))) {
      if (prob(20)) gainTraumaType(m, BRAIN_TRAUMA_SPECIAL);
      else gainTraumaType(m, BRAIN_TRAUMA_SEVERE);
    }
  }
  // Conscious or soft-crit
  if (m.stat === Stat.Conscious || m.stat === Stat.SoftCrit) {
    if (prev < BRAIN_DAMAGE_MILD && damage >= BRAIN_DAMAGE_MILD) m.toChat("<span class='warning'>You feel lightheaded.</span>");
    else if (prev < BRAIN_DAMAGE_SEVERE && damage >= BRAIN_DAMAGE_SEVERE) m.toChat("<span class='warning'>You feel less in control of your thoughts.</span>");
    else if (prev < BRAIN_DAMAGE_DEATH - 20 && damage >= BRAIN_DAMAGE_DEATH - 20) m.toChat("<span class='warning'>You can feel your mind flickering on and off...</span>");
  }
});

// COMSIG_MOB_SAY
world.events.on("modifySpeech", (m: Mob, out: SpeechArgs) => {
  if (!(m instanceof Carbon)) return;
  for (const BT of [...traumasOf(m)]) if (!BT.destroyed) BT.handleSpeech(out);
});
// COMSIG_MOVABLE_HEAR
world.events.on("modifyHeard", (m: Mob, speaker: Atom, out: { text: string }) => {
  if (!(m instanceof Carbon)) return;
  const hearing: HearingArgs = { speaker, message: out.text, raw: out.text };
  for (const BT of [...traumasOf(m)]) if (!BT.destroyed) BT.handleHearing(hearing);
  out.text = hearing.message;
});
addHeardSpeechMarker((listener, escaped) => (listener instanceof Carbon ? traumasOf(listener).reduce((text, BT) => BT.markHeard(text), escaped) : escaped));
/** carbon_defense.dm help_shake_act(): a hug reaches the hugger's traumas */
world.events.on("hugged", (hugged: Mob, hugger: Mob) => {
  if (!(hugger instanceof Carbon) || !(hugged instanceof Living)) return;
  for (const BT of [...traumasOf(hugger)]) BT.onHug(hugger, hugged);
});

