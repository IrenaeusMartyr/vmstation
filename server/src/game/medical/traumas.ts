// Brain traumas, ported from code/datums/brain_damage (brain_trauma.dm, mild.dm, severe.dm) and the trauma
// handling in mob/living/brain/brain_item.dm. Brain damage past 20 can cause mild traumas and past 100
// severe or special ones; traumas have a resilience that decides what cures them: chemicals (neurine),
// brain surgery, lobotomy, magic, or nothing at all. The trauma data comes from /datum/brain_trauma types.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { Human, speciesIdOf } from "../mobs/human";
import { PARALYSIS_TRAITS } from "../mobs/bodyparts";
import { Living } from "../mobs/living";
import { SimpleAnimal } from "../mobs/simple";
import { jsonStrings, stringsFile } from "../strings";
import { readJson } from "../../util/json";
import { DATA } from "../../config";
import path from "node:path";
import { CARDINALS } from "@vmstation/shared";
import { pick, prob, rand } from "../util";
import { escapeHtml } from "../../engine/atom";
import { log, LogCategory } from "../../log";
import { secludedLocation } from "../components/stationloving";

export const TRAUMA_RESILIENCE_BASIC = 1, TRAUMA_RESILIENCE_SURGERY = 2, TRAUMA_RESILIENCE_LOBOTOMY = 3, TRAUMA_RESILIENCE_MAGIC = 4, TRAUMA_RESILIENCE_ABSOLUTE = 5;
const LIMITS: Record<number, number> = { 1: 3, 2: 2, 3: 3, 4: 3, 5: Infinity };
const BRAIN_DAMAGE_MILD = 20, BRAIN_DAMAGE_SEVERE = 100;

export interface Trauma {
  path: string;
  name: string;
  desc: string;
  scanDesc: string;
  gainText: string;
  loseText: string;
  resilience: number;
  owner: Human;
  data: Record<string, any>;
}

type Behaviour = {
  gain?(t: Trauma): void;
  lose?(t: Trauma): void;
  life?(t: Trauma): void;
  speech?(t: Trauma, out: { text: string }): void;
  hear?(t: Trauma, speaker: Atom, out: { text: string }): void;
};

/** a trauma's own behaviour, looked up by its path (the most specific match wins) */
const B: Record<string, Behaviour> = {};
/** Other modules (medical/traumas_special.ts) add behaviours for the traumas they handle */
export function registerTraumaBehaviour(path: string, b: Behaviour) {
  B[path] = b;
}

/** The brain traumas live on the brain organ, so they go wherever the brain goes. No brain, no traumas */
export function traumasOf(h: Human): Trauma[] {
  const brain = h.contents.find((c) => c.isType("/obj/item/organ/brain")) as (Atom & { traumas: Trauma[] }) | undefined;
  return brain?.traumas ?? [];
}
function hasBrain(h: Human) {
  return h.contents.some((c) => c.isType("/obj/item/organ/brain"));
}
/** on_gain() for a trauma coming back with its brain; silent skips the gain text */
export function traumaGained(t: Trauma, silent = false) {
  behaviour(t)?.gain?.(t);
  if (!silent && t.gainText) t.owner.toChat(t.gainText);
}
/** on_lose(TRUE) for a trauma leaving with its brain */
export function traumaLost(t: Trauma, silent = false) {
  behaviour(t)?.lose?.(t);
  if (!silent && t.loseText) t.owner.toChat(t.loseText);
}

/** brain/can_gain_trauma(): one of each type, and a cap per resilience tier */
export function canGainTrauma(h: Human, path: string, resilience?: number): boolean {
  const v = resolvedVars(path);
  if (v.canGain === false) return false;
  const res = resilience ?? Number(v.resilience ?? 1);
  if (!hasBrain(h)) return false;
  const list = traumasOf(h);
  if (list.some((t) => isSubtype(t.path, path) || t.path === path)) return false;
  return list.filter((t) => t.resilience === res).length < (LIMITS[res] ?? 3);
}

/** brain/gain_trauma() */
export function gainTrauma(h: Human, path: string, resilience?: number, data: Record<string, any> = {}): Trauma | null {
  if (h.stat === Stat.Dead && false) return null;
  if (!canGainTrauma(h, path, resilience)) return null;
  const v = resolvedVars(path);
  const t: Trauma = {
    path, name: String(v.name ?? "Brain Trauma"), desc: String(v.desc ?? ""), scanDesc: String(v.scanDesc ?? "generic brain trauma"),
    gainText: String(v.gainText ?? ""), loseText: String(v.loseText ?? ""), resilience: resilience ?? Number(v.resilience ?? 1), owner: h, data,
  };
  traumasOf(h).push(t);
  behaviour(t)?.gain?.(t);
  if (t.gainText) h.toChat(t.gainText);
  return t;
}

/** brain/gain_trauma_type(): a random trauma under a branch that can be gained randomly */
export function gainTraumaType(h: Human, base: string, resilience?: number) {
  const options = subtypesOf(base).filter((p) => {
    const v = resolvedVars(p);
    // gain_trauma_type(): any subtype with random_gain that the brain can still take
    return v.randomGain !== false && canGainTrauma(h, p, resilience);
  });
  if (!options.length) return null;
  return gainTrauma(h, pick(options), resilience);
}

export function cureTrauma(t: Trauma, silent = false) {
  const list = traumasOf(t.owner);
  const i = list.indexOf(t);
  if (i < 0) return;
  list.splice(i, 1);
  behaviour(t)?.lose?.(t);
  if (!silent && t.loseText) t.owner.toChat(t.loseText);
}

/** cure_trauma_type(): one random trauma of a type, up to a resilience */
export function cureTraumaType(h: Human, base = "/datum/brain_trauma", resilience = TRAUMA_RESILIENCE_BASIC) {
  const options = traumasOf(h).filter((t) => isSubtype(t.path, base) && t.resilience <= resilience);
  if (options.length) cureTrauma(pick(options));
}

/** cure_all_traumas() */
export function cureAllTraumas(h: Human, resilience = TRAUMA_RESILIENCE_BASIC) {
  for (const t of [...traumasOf(h)]) if (t.resilience <= resilience) cureTrauma(t);
}

function behaviour(t: Trauma): Behaviour | undefined {
  let p = t.path;
  while (p && p !== "/datum/brain_trauma") {
    if (B[p]) return B[p];
    p = p.slice(0, p.lastIndexOf("/"));
  }
  return undefined;
}

/** pick_list_replacements(BRAIN_DAMAGE_FILE, "brain_damage"): @pick(list) expansions */
export function brainDamageLine(): string {
  let lists: Record<string, string[]> = {};
  try {
    lists = jsonStrings<Record<string, string[]>>("traumas.json");
  } catch {
    return "...";
  }
  const expand = (s: string, depth = 0): string => s.replace(/@pick\((\w+)\)/g, (_m, k: string) => (depth < 4 && lists[k]?.length ? expand(pick(lists[k]), depth + 1) : ""));
  return expand(pick(lists.brain_damage ?? ["..."]));
}

// ---- mild ----
const M = "/datum/brain_trauma/mild/";
B[M + "hallucinations"] = {
  life: (t) => { const o = t.owner as Human & { hallucination?: number }; o.hallucination = Math.min((o.hallucination ?? 0) + 10, 50); },
  lose: (t) => { (t.owner as Human & { hallucination?: number }).hallucination = 0; },
};
B[M + "stuttering"] = {
  life: (t) => { t.owner.stuttering = Math.min(t.owner.stuttering + 5, 25); },
  lose: (t) => { t.owner.stuttering = 0; },
};
B[M + "dumbness"] = {
  gain: (t) => { t.owner.traits.add(Trait.Dumb); world.events.emit("moodEvent", t.owner, "dumb", "oblivious"); },
  life: (t) => {
    const o = t.owner as Human & { derpspeech?: number };
    o.derpspeech = Math.min((o.derpspeech ?? 0) + 5, 25);
    if (prob(3)) o.emote("drool", false);
    else if (o.stat === Stat.Conscious && prob(3)) o.say(brainDamageLine());
  },
  lose: (t) => { t.owner.traits.delete(Trait.Dumb); (t.owner as Human & { derpspeech?: number }).derpspeech = 0; world.events.emit("clearMoodEvent", t.owner, "dumb"); },
};
B[M + "speech_impediment"] = {
  // TRAIT_UNINTELLIGIBLE_SPEECH: the words come out as garbled syllables
  speech: (_t, out) => { out.text = out.text.split(" ").map((w) => (w.length > 2 ? w.split("").sort(() => Math.random() - 0.5).join("") : w)).join(" "); },
};
B[M + "concussion"] = {
  life: (t) => {
    if (!prob(5)) return;
    const o = t.owner;
    switch (rand(1, 11)) {
      case 1: o.vomit(); break;
      case 2: case 3: o.dizziness += 10; break;
      case 4: case 5: o.confused += 10; o.eyeBlurry = Math.max(o.eyeBlurry, 10); break;
      case 6: case 7: case 8: case 9: o.slurring += 30; break;
      case 10: o.toChat("<span class='notice'>You forget for a moment what you were doing.</span>"); o.stun(20); break;
      case 11: o.toChat("<span class='warning'>You faint.</span>"); o.unconscious(80); break;
    }
  },
};
B[M + "healthy"] = {
  gain: (t) => { t.owner.screwyHud = "healthy"; },
  life: (t) => { t.owner.screwyHud = "healthy"; t.owner.adjustStaminaLoss(-5); },
  lose: (t) => { t.owner.screwyHud = ""; },
};
B[M + "muscle_weakness"] = {
  life: (t) => {
    const o = t.owner;
    const fall = 1 + (o.moveIntent === "run" ? 2 : 0);
    const held = o.getActiveHeld();
    if (prob(fall) && !o.lying) {
      o.toChat("<span class='warning'>Your leg gives out!</span>");
      o.paralyze(35);
    } else if (held) {
      if (prob(1 + held.wClass) && o.dropItem(held)) o.toChat(`<span class='warning'>You drop ${held.name}!</span>`);
    } else if (prob(3)) {
      o.toChat("<span class='warning'>You feel a sudden weakness in your muscles!</span>");
      o.adjustStaminaLoss(50);
    }
  },
};
B[M + "muscle_spasms"] = {
  // STATUS_EFFECT_SPASMS: now and then your body moves on its own
  life: (t) => {
    const o = t.owner;
    if (o.stat !== Stat.Conscious || !prob(15)) return;
    switch (rand(1, 3)) {
      case 1: o.toChat("<span class='warning'>Your leg spasms!</span>"); o.step(pick(CARDINALS)); break;
      case 2: { const h = o.getActiveHeld(); if (h) { o.toChat("<span class='warning'>Your hand spasms and lets go!</span>"); o.dropItem(h); } break; }
      default: o.toChat("<span class='warning'>Your arm spasms!</span>"); o.swapHand(); break;
    }
  },
};
B[M + "nervous_cough"] = {
  life: (t) => {
    const o = t.owner;
    if (!prob(12) || o.hasTrait("soothed_throat" as Trait)) return;
    if (prob(5)) {
      o.toChat(`<span class='warning'>${pick(["You have a coughing fit!", "You can't stop coughing!"])}</span>`);
      o.stun(20);
      o.emote("cough", false);
      o.addTimer(() => o.emote("cough", false), 6);
      o.addTimer(() => o.emote("cough", false), 12);
    }
    o.emote("cough", false);
  },
};
let commonWords: Set<string> | null = null;
B[M + "expressive_aphasia"] = {
  speech: (_t, out) => {
    commonWords ??= new Set(stringsFile("1000_most_common.txt").map((w) => w.toLowerCase()));
    const words = out.text.split(" ");
    const res: string[] = [];
    for (let w of words) {
      let suffix = w.slice(-1);
      if (".,;!:?".includes(suffix) && suffix) w = w.slice(0, -1);
      else suffix = "";
      if (commonWords.has(w.toLowerCase())) res.push(w + suffix);
      else if (prob(30) && words.length > 2) { res.push(pick(["uh", "erm"])); break; }
      else {
        const chars = w.split("").sort(() => Math.random() - 0.5);
        res.push(chars.slice(0, Math.round(chars.length * 0.5)).join("") + suffix);
      }
    }
    out.text = res.join(" ").trim();
  },
};
B[M + "mind_echo"] = {
  speech: (t, out) => {
    const said: string[] = (t.data.speak ??= []);
    if (said.length >= 5 && prob(25)) { out.text = said.splice(rand(0, said.length - 1), 1)[0]; return; }
    if (said.length >= 15) { if (prob(50)) { said.shift(); said.push(out.text); } }
    else said.push(out.text);
  },
  hear: (t, speaker, out) => {
    if (speaker === t.owner) return;
    const heard: string[] = (t.data.hear ??= []);
    if (heard.length >= 5 && prob(25)) { out.text = heard.splice(rand(0, heard.length - 1), 1)[0]; return; }
    if (heard.length >= 15) { if (prob(50)) { heard.shift(); heard.push(out.text); } }
    else heard.push(out.text);
  },
};

// ---- severe ----
const S = "/datum/brain_trauma/severe/";
B[S + "mute"] = { gain: (t) => void t.owner.traits.add(Trait.Mute), lose: (t) => void t.owner.traits.delete(Trait.Mute) };
B[S + "aphasia"] = {
  gain: (t) => {
    const o = t.owner;
    t.data.prev = [...o.languages];
    t.data.prevShadow = [...o.shadowLanguages];
    o.languages = [];
    o.shadowLanguages = [];
    o.grantLanguage("aphasia");
  },
  lose: (t) => {
    const o = t.owner;
    o.removeLanguage("aphasia");
    for (const l of t.data.prev ?? []) o.grantLanguage(l);
    for (const l of t.data.prevShadow ?? []) o.grantLanguage(l, true);
  },
};
B[S + "blindness"] = { gain: (t) => void t.owner.traits.add(Trait.Blind), lose: (t) => void t.owner.traits.delete(Trait.Blind) };

// paralysis: picks which limbs at random unless the subtype (paraplegic) says
const PARALYSIS: Record<string, [string, string[]]> = {
  full: ["your body", ["l_arm", "r_arm", "l_leg", "r_leg"]], left: ["the left side of your body", ["l_arm", "l_leg"]],
  right: ["the right side of your body", ["r_arm", "r_leg"]], arms: ["your arms", ["l_arm", "r_arm"]], legs: ["your legs", ["l_leg", "r_leg"]],
  r_arm: ["your right arm", ["r_arm"]], l_arm: ["your left arm", ["l_arm"]], r_leg: ["your right leg", ["r_leg"]], l_leg: ["your left leg", ["l_leg"]],
};
B[S + "paralysis"] = {
  gain: (t) => {
    const type = t.data.type ?? resolvedVars(t.path).paralysisType ?? pick(Object.keys(PARALYSIS));
    const [subject, limbs] = PARALYSIS[String(type)] ?? PARALYSIS.legs;
    t.data.limbs = limbs;
    t.gainText = `<span class='warning'>You can't feel ${subject} anymore!</span>`;
    t.loseText = `<span class='notice'>You can feel ${subject} again!</span>`;
    for (const l of limbs) t.owner.traits.add(PARALYSIS_TRAITS[l]);
  },
  lose: (t) => { for (const l of t.data.limbs ?? []) t.owner.traits.delete(PARALYSIS_TRAITS[l as string]); },
  life: (t) => {
    // paralysed arms can't hold anything; paralysed legs keep you on the floor
    const o = t.owner;
    const limbs: string[] = t.data.limbs ?? [];
    if (limbs.includes("l_arm") && o.held[0]) o.dropItem(o.held[0]);
    if (limbs.includes("r_arm") && o.held[1]) o.dropItem(o.held[1]);
    if (limbs.includes("l_leg") && limbs.includes("r_leg") && !o.buckledTo && !o.lying) o.setResting(true, true);
  },
};
B[S + "narcolepsy"] = {
  life: (t) => {
    const o = t.owner as Human & { drowsyness?: number };
    if (o.stat !== Stat.Conscious) return;
    let chance = 1 + (o.moveIntent === "run" ? 2 : 0) + (o.drowsyness ? 3 : 0);
    if (prob(chance)) {
      o.toChat("<span class='warning'>You fall asleep.</span>");
      o.unconscious(60);
    } else if (!o.drowsyness && prob(chance * 2)) {
      o.toChat("<span class='warning'>You feel tired...</span>");
      o.drowsyness = (o.drowsyness ?? 0) + 10;
    }
    void chance;
  },
};
function alone(o: Human) {
  if (o.hasTrait(Trait.Blind)) return true;
  return !world.mobsInView(o, 7).some((m) => m !== o && m instanceof Living && (m.isType("/mob/living/simple_animal/pet") || m.ckey));
}
B[S + "monophobia"] = {
  gain: (t) => t.owner.toChat(alone(t.owner) ? "<span class='warning'>You feel really lonely...</span>" : "<span class='notice'>You feel safe, as long as you have people around you.</span>"),
  life: (t) => {
    const o = t.owner;
    t.data.stress ??= 0;
    if (!alone(o)) { t.data.stress = Math.max(t.data.stress - 4, 0); return; }
    t.data.stress = Math.min(t.data.stress + 0.5, 100);
    if (t.data.stress <= 10 || !prob(5) || o.stat !== Stat.Conscious) return;
    const high = t.data.stress > 60;
    switch (rand(1, 6)) {
      case 1:
        o.toChat(high ? "<span class='warning'>You feel really sick at the thought of being alone!</span>" : "<span class='warning'>You feel sick...</span>");
        o.addTimer(() => o.vomit(10, high), 50);
        break;
      case 2:
        o.toChat(high ? "<span class='warning'>You feel weak and scared! If only you weren't alone...</span>" : "<span class='warning'>You can't stop shaking...</span>");
        o.dizziness += 20; o.confused += 20; o.jitteriness += 20;
        if (high) o.adjustStaminaLoss(50);
        break;
      case 3: case 4:
        o.toChat(high ? "<span class='warning'>You're going mad with loneliness!</span>" : "<span class='warning'>You feel really lonely...</span>");
        if (high) (o as Human & { hallucination?: number }).hallucination = ((o as Human & { hallucination?: number }).hallucination ?? 0) + 30;
        break;
      default:
        if (!high) { o.toChat("<span class='warning'>Your heart skips a beat.</span>"); o.adjustOxyLoss(8); }
        else if (prob(15)) { o.toChat("<span class='userdanger'>You feel a stabbing pain in your heart!</span>"); world.events.emit("heartAttack", o); }
        else { o.toChat("<span class='userdanger'>You feel your heart lurching in your chest...</span>"); o.adjustOxyLoss(8); }
    }
  },
};
B[S + "discoordination"] = { gain: (t) => void t.owner.traits.add(Trait.MonkeyLike), lose: (t) => void t.owner.traits.delete(Trait.MonkeyLike) };
B[S + "pacifism"] = { gain: (t) => void t.owner.traits.add(Trait.Pacifism), lose: (t) => void t.owner.traits.delete(Trait.Pacifism) };
B[S + "hypnotic_stupor"] = {
  // now and then a trance without the stun (apply_status_effect(trance, rand(100,300), FALSE))
  life: (t) => { if (prob(1)) world.events.emit("applyStatus", t.owner, "trance", rand(100, 300), false); },
  lose: (t) => world.events.emit("removeStatus", t.owner, "trance"),
};

// ---- hooks ----
// brain/on_brain_damage: past the thresholds, new damage can cause a trauma
world.events.on("brainDamaged", (m: Living, prev: number, now: number) => {
  if (!(m instanceof Human)) return;
  const delta = now - prev;
  if (now > BRAIN_DAMAGE_MILD && prob(delta * (1 + Math.max(0, (now - BRAIN_DAMAGE_MILD) / 100)))) gainTraumaType(m, "/datum/brain_trauma/mild");
  if (now > BRAIN_DAMAGE_SEVERE && prob(delta * (1 + Math.max(0, (now - BRAIN_DAMAGE_SEVERE) / 100)))) {
    if (prob(20)) gainTraumaType(m, "/datum/brain_trauma/special");
    else gainTraumaType(m, "/datum/brain_trauma/severe");
  }
  // the warnings as you cross each threshold
  if (prev < BRAIN_DAMAGE_MILD && now >= BRAIN_DAMAGE_MILD) m.toChat("<span class='warning'>You feel lightheaded.</span>");
  else if (prev < BRAIN_DAMAGE_SEVERE && now >= BRAIN_DAMAGE_SEVERE) m.toChat("<span class='warning'>You feel less in control of your thoughts.</span>");
  else if (prev < 180 && now >= 180) m.toChat("<span class='warning'>You can feel your mind flickering on and off...</span>");
});

world.events.on("lifeEnvironment", (m: Mob) => {
  if (!(m instanceof Human) || m.stat === Stat.Dead) return;
  for (const t of [...traumasOf(m)]) behaviour(t)?.life?.(t);
});
world.events.on("modifySpeech", (m: Mob, out: { text: string }) => {
  if (!(m instanceof Human)) return;
  for (const t of traumasOf(m)) behaviour(t)?.speech?.(t, out);
});
world.events.on("modifyHeard", (m: Mob, speaker: Atom, out: { text: string }) => {
  if (!(m instanceof Human)) return;
  for (const t of traumasOf(m)) behaviour(t)?.hear?.(t, speaker, out);
});
world.events.on("gainTrauma", (m: Mob, path: string, resilience?: number) => {
  if (m instanceof Human) gainTrauma(m, path, resilience);
});
world.events.on("gainTraumaType", (m: Mob, base: string, resilience?: number) => {
  if (m instanceof Human) gainTraumaType(m, base, resilience);
});
world.events.on("cureTraumaType", (m: Mob, resilience: number) => {
  if (m instanceof Human) cureTraumaType(m, "/datum/brain_trauma", resilience);
});
// the health analyzer: "Cerebral traumas detected"
world.events.on("healthScan", (m: Mob, lines: string[]) => {
  if (!(m instanceof Human)) return;
  const list = traumasOf(m).map((t) => `${t.scanDesc}${t.resilience >= TRAUMA_RESILIENCE_ABSOLUTE ? " (permanent)" : t.resilience >= TRAUMA_RESILIENCE_LOBOTOMY ? " (deep-rooted)" : t.resilience >= TRAUMA_RESILIENCE_SURGERY ? " (severe)" : ""}`);
  if (list.length) lines.push(`<span class='warning'>Cerebral traumas detected: subject appears to be suffering from ${list.join(", ")}.</span>`);
});
// cures: brain surgery (2), lobotomy (3), magic like adminordrazine (4)
world.events.on("cureTraumas", (m: Mob, resilience: number) => {
  if (m instanceof Human) cureAllTraumas(m, resilience);
});

void SimpleAnimal;

// ---- phobias (phobia.dm, trigger tables from controllers/subsystem/traumas.dm in data/vm/phobias.json) ----
interface Phobias { types: string[]; words: Record<string, string[]>; mobs: Record<string, string[]>; objs: Record<string, string[]>; turfs: Record<string, string[]>; species: Record<string, string[]> }
let PHOBIAS: Phobias | null = null;
function phobias(): Phobias {
  return (PHOBIAS ??= readJson<Phobias>(path.join(DATA, "vm", "phobias.json")));
}
const isAny = (type: string, paths: string[] | undefined) => !!paths?.some((p) => type === p || type.startsWith(p + "/"));
const speciesIds = (paths: string[] | undefined) => (paths ?? []).map(speciesIdOf);

function freakOut(t: Trauma, reason: Atom | null, word?: string) {
  const o = t.owner;
  t.data.nextScare = Date.now() + 12_000;
  if (o.stat === Stat.Dead) return;
  const message = pick(["spooks you to the bone", "shakes you up", "terrifies you", "sends you into a panic", "sends chills down your spine"]);
  if (reason) o.toChat(`<span class='userdanger'>Seeing ${reason.name} ${message}!</span>`);
  else if (word) o.toChat(`<span class='userdanger'>Hearing "${word}" ${message}!</span>`);
  else o.toChat(`<span class='userdanger'>Something ${message}!</span>`);
  switch (rand(1, 4)) {
    case 1: o.toChat("<span class='warning'>You are paralyzed with fear!</span>"); o.stun(70); o.jitteriness += 8; break;
    case 2: o.emote("scream", false); o.jitteriness += 5; o.say("AAAAH!!"); if (reason) world.events.emit("pointAt", o, reason); break;
    case 3: o.toChat("<span class='warning'>You shut your eyes in terror!</span>"); o.jitteriness += 5; o.eyeBlind = Math.max(o.eyeBlind, 10); break;
    default: o.dizziness += 10; o.confused += 10; o.jitteriness += 10; o.stuttering += 10;
  }
}
const wordRegex = (w: string) => new RegExp(`(\\b|^)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'?s*(\\b|$)`, "i");

B["/datum/brain_trauma/mild/phobia"] = {
  gain: (t) => {
    const type = String(t.data.type ?? resolvedVars(t.path).phobiaType ?? pick(phobias().types));
    t.data.type = type;
    t.gainText = `<span class='warning'>You start finding ${type} very unnerving...</span>`;
    t.loseText = `<span class='notice'>You no longer feel afraid of ${type}.</span>`;
    t.scanDesc = `phobia of ${type}`;
  },
  life: (t) => {
    const o = t.owner;
    if (o.hasTrait("fearless" as Trait) || o.hasTrait(Trait.Blind) || o.eyeBlind) return;
    const now = Date.now();
    if (now < (t.data.nextCheck ?? 0) || now < (t.data.nextScare ?? 0)) return;
    t.data.nextCheck = now + 5000;
    const P = phobias();
    const type = t.data.type as string;
    const objs = P.objs[type], turfs = P.turfs[type], mobs = P.mobs[type], species = speciesIds(P.species[type]);
    const me = o.getTurf();
    if (!me) return;
    for (const tt of world.turfsInRange(me, 7)) {
      if (!world.lineOfSight(me, tt)) continue;
      if (turfs && isAny(tt.type, turfs)) return freakOut(t, tt);
      for (const a of tt.contents) {
        if (a === o) continue;
        if (objs && isAny(a.type, objs)) return freakOut(t, a);
        if (a instanceof Human) {
          if (objs) for (const i of [...a.allItems()]) if (isAny(i.type, objs)) return freakOut(t, i);
          if (species.includes(a.speciesId)) return freakOut(t, a);
        }
        if (mobs && a instanceof Living && isAny(a.type, mobs)) return freakOut(t, a);
      }
    }
  },
  hear: (t, _speaker, out) => {
    const o = t.owner;
    if (o.earDeaf || Date.now() < (t.data.nextScare ?? 0) || o.hasTrait("fearless" as Trait)) return;
    for (const w of phobias().words[t.data.type] ?? []) {
      const re = wordRegex(w);
      if (!re.test(out.text)) continue;
      o.addTimer(() => freakOut(t, null, w), 10);
      out.text = out.text.replace(re, (m) => `[${m}]`);
      break;
    }
  },
  speech: (t, out) => {
    if (t.owner.hasTrait("fearless" as Trait)) return;
    for (const w of phobias().words[t.data.type] ?? []) {
      if (!wordRegex(w).test(out.text)) continue;
      t.owner.toChat(`<span class='warning'>You can't bring yourself to say the word "<span class='phobia'>${w}</span>"!</span>`);
      out.text = "";
      return;
    }
  },
};

// ---- special (special.dm) ----
const SP = "/datum/brain_trauma/special/";
function godLine(kind: string): string {
  let lists: Record<string, string[]> = {};
  try {
    lists = jsonStrings<Record<string, string[]>>("traumas.json");
  } catch {
    return "...";
  }
  const expand = (s: string, d = 0): string => s.replace(/@pick\((\w+)\)/g, (_m, k: string) => (d < 4 && lists[k]?.length ? expand(pick(lists[k]), d + 1) : ""));
  return expand(pick(lists[`god_${kind}`] ?? lists.god_neutral ?? ["..."]));
}
B[SP + "godwoken"] = {
  gain: (t) => void t.owner.traits.add(Trait.Holy),
  lose: (t) => void t.owner.traits.delete(Trait.Holy),
  life: (t) => {
    const o = t.owner;
    if (!prob(4)) return;
    let kind = "neutral";
    if (prob(33) && (o.stat === Stat.Unconscious || o.incapacitated())) kind = "unstun";
    else if (prob(60) && o.health <= o.critThreshold) kind = "heal";
    else if (prob(30) && o.intent === "harm") kind = "aggressive";
    o.playSound("sound/magic/clockwork/invoke_general.ogg", 100, true, 5);
    // voice_of_god(): the god speaks through you, loud enough for everyone
    const line = godLine(kind);
    o.visibleMessage(`<span class='colossus'><b>${o.name}</b> ${kind === "aggressive" ? "roars" : "booms"}, "${line}"</span>`);
    if (kind === "unstun") { o.stunnedUntil = 0; o.knockdownUntil = 0; o.unconsciousUntil = 0; o.updateStat(); }
  },
};
B[SP + "tenacity"] = {
  gain: (t) => { t.owner.traits.add(Trait.NoSoftCrit); t.owner.traits.add(Trait.NoCritDamage); },
  lose: (t) => { t.owner.traits.delete(Trait.NoSoftCrit); t.owner.traits.delete(Trait.NoCritDamage); },
};
B[SP + "death_whispers"] = {
  life: (t) => {
    if (t.data.active || !prob(2)) return;
    t.data.active = true;
    t.owner.traits.add("sixthsense" as Trait);
    t.owner.addTimer(() => { t.owner.traits.delete("sixthsense" as Trait); t.data.active = false; }, rand(50, 300));
  },
  lose: (t) => void t.owner.traits.delete("sixthsense" as Trait),
};
B[SP + "psychotic_brawling"] = {
  gain: (t) => {
    // loaded on demand: the martial arts module pulls in the verb registry
    void import("../combat/martial").then(({ newArt }) => {
      const art = newArt("psychotic_brawling");
      if (!art || !art.teach(t.owner, true)) {
        t.owner.toChat("<span class='notice'>But your martial knowledge keeps you grounded.</span>");
        cureTrauma(t, true);
        return;
      }
      t.data.art = art;
    });
  },
  lose: (t) => { (t.data.art as { remove(h: Human): void } | undefined)?.remove(t.owner); },
};
B[SP + "existential_crisis"] = {
  life: (t) => {
    const o = t.owner;
    if (t.data.veil || Date.now() < (t.data.nextCrisis ?? 0) || !prob(3) || !o.loc?.isTurf()) return;
    const turf = o.getTurf()!;
    // fade out into an abstract holder for a while, then back to the same spot
    const veil = world.spawn("/obj/effect/abstract/sync_holder/veil", turf);
    veil.invisibility = 101;
    t.data.veil = veil;
    o.toChat(`<span class='warning'>${pick(["You stop thinking for a moment. Therefore you are not.", "To be or not to be...", "Why exist?", "You stop keeping it real.", "Your grip on existence slips.", "Do you even exist?", "You simply fade away."])}</span>`);
    o.forceMove(veil);
    secludedLocation(o);
    t.data.nextCrisis = Date.now() + 60_000;
    o.addTimer(() => fadeIn(t), rand(50, 450));
  },
  lose: (t) => fadeIn(t),
};
function fadeIn(t: Trauma) {
  const veil = t.data.veil as Atom | undefined;
  if (!veil) return;
  t.data.veil = null;
  if (t.owner.loc === veil) t.owner.forceMove(veil.getTurf());
  veil.qdel();
  t.owner.toChat("<span class='notice'>You fade back into reality.</span>");
  t.data.nextCrisis = Date.now() + 60_000;
}
B[SP + "bluespace_prophet"] = {
  life: (t) => {
    const o = t.owner;
    if (Date.now() < (t.data.nextPortal ?? 0)) return;
    t.data.nextPortal = Date.now() + 10_000;
    const me = o.getTurf();
    if (!me) return;
    const open = [...world.turfsInRange(me, 8)].filter((x) => !x.density && !x.contents.some((c) => c.density));
    if (open.length < 2) return;
    const first = pick(open);
    const rest = open.filter((x) => Math.max(Math.abs(x.x - first.x), Math.abs(x.y - first.y)) > 3);
    if (!rest.length) return;
    const second = pick(rest);
    const a = world.spawn<Atom & { linkedTo?: Atom; seer?: Human }>("/obj/effect/hallucination/simple/bluespace_stream", first);
    const b = world.spawn<Atom & { linkedTo?: Atom; seer?: Human }>("/obj/effect/hallucination/simple/bluespace_stream", second);
    for (const [x, y] of [[a, b], [b, a]] as const) {
      x.linkedTo = y;
      x.seer = o;
      x.icon = "icons/effects/effects";
      x.iconState = "bluestream";
      x.layer = 4.1;
      x.addTimer(() => x.qdel(), 300);
    }
  },
};
// clicking a bluespace stream you can see slips you through to its twin
world.events.on("preClick", (user: Mob, target: Atom & { linkedTo?: Atom; seer?: Mob }, pre: { handled: boolean }) => {
  if (!target.isType?.("/obj/effect/hallucination/simple/bluespace_stream") || target.seer !== user || !target.linkedTo || !user.adjacent(target)) return;
  pre.handled = true;
  user.toChat("<span class='notice'>You try to align with the bluespace stream...</span>");
  void user.doAfter(20, target).then((ok) => {
    if (!ok || !target.linkedTo || target.linkedTo.destroyed) return;
    user.visibleMessage(`<span class='warning'>${user.name} ${pick(["slides sideways in an odd way, and disappears", "jumps into an unseen dimension", "is pulled into an invisible vortex, vanishing from sight"])}.</span>`);
    user.forceMove(target.linkedTo.getTurf());
    user.visibleMessage(`<span class='warning'>${user.name} ${pick(["silently fades in", "leaps out of thin air", "appears", "walks out of an invisible doorway", "slides out of a fold in spacetime"])}.</span>`, "<span class='notice'>...and find your way to the other side.</span>");
  });
});

// ---- hypnosis (hypnosis.dm): the phrase heard in a trance becomes your highest priority ----
B["/datum/brain_trauma/hypnosis"] = {
  gain: (t) => {
    const phrase = String(t.data.phrase ?? "");
    const o = t.owner as Human & { hypnosis?: string; extraAlerts?: unknown[] };
    if (!phrase) return void o.addTimer(() => cureTrauma(t, true), 1);
    o.hypnosis = phrase;
    log(LogCategory.Game, `${o.ckey ?? "npc"}/${o.name} was hypnotized with the phrase '${phrase}'.`);
    o.toChat(`<span class='reallybig hypnophrase'>${escapeHtml(phrase)}</span>`);
    o.toChat(`<span class='notice'>${pick(["You feel your thoughts focusing on this phrase... you can't seem to get it out of your head.", "Your head hurts, but this is all you can think of. It must be vitally important.",
      "You feel a part of your mind repeating this over and over. You need to follow these words.", "Something about this sounds... right, for some reason. You feel like you should follow these words.",
      "These words keep echoing in your mind. You find yourself completely fascinated by them."])}</span>`);
    o.toChat("<span class='boldwarning'>You've been hypnotized by this sentence. You must follow these words. If it isn't a clear order, you can freely interpret how to do so, as long as you act like the words are your highest priority.</span>");
    o.client?.notify("Hypnotized", phrase);
    o.extraAlerts = [...(o.extraAlerts ?? []).filter((a) => (a as { id: string }).id !== "hypnosis"), { id: "hypnosis", icon: "icons/mob/screen_alert", state: "hypnosis", name: "Hypnosis", desc: `"${escapeHtml(phrase)}"... your mind seems to be fixated on this concept.` }];
    o.updateHud();
  },
  lose: (t) => {
    const o = t.owner as Human & { hypnosis?: string; extraAlerts?: unknown[] };
    log(LogCategory.Game, `${o.ckey ?? "npc"}/${o.name} is no longer hypnotized with the phrase '${t.data.phrase}'.`);
    o.toChat(`<span class='userdanger'>You suddenly snap out of your hypnosis. The phrase '${escapeHtml(String(t.data.phrase ?? ""))}' no longer feels important to you.</span>`);
    o.hypnosis = undefined;
    o.extraAlerts = (o.extraAlerts ?? []).filter((a) => (a as { id: string }).id !== "hypnosis");
    o.updateHud();
  },
  life: (t) => {
    if (!prob(2)) return;
    const phrase = escapeHtml(String(t.data.phrase ?? ""));
    if (prob(50)) t.owner.toChat(`<i>...${phrase.toLowerCase()}...</i>`);
    else t.owner.toChat(`<span class='hypnophrase'>${phrase}</span>`);
  },
  hear: (t, _speaker, out) => {
    const p = String(t.data.phrase ?? "");
    if (!p) return;
    const re = new RegExp(`(\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b)`, "ig");
    out.text = out.text.replace(re, (m) => `*${m}*`);
  },
};
