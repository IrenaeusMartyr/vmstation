// What reagents do inside you (and on you). Ported from modules/reagents/chemistry/reagents/*.dm
//
// three generic rules cover most of the 500 reagents:
//   - food (consumable/*) feeds you by its nutriment_factor
//   - booze (ethanol/*) gets you drunk by its boozepwr
//   - toxins (toxin/*) hurt you by their toxpwr
// and then the interesting ones get their own hand ported effects below. REM is REAGENTS_EFFECT_MULTIPLIER,
// REAGENTS_METABOLISM / 0.4, which is 1
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { resolvedVars } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { getDNA, hasDNA, easyRandmut, randmuti, updateappearance, domutcheck } from "../genetics/dna";
import { POSITIVE, NEGATIVE, MINOR_NEGATIVE, MUT_NORMAL, MUT_EXTRA } from "../genetics/mutation";
import { Reagents, REAGENTS, TOUCH, INGEST, VAPOR, PATCH, INJECT, type ReagentEntry } from "./holder";
import { prob, rand, pick } from "../util";
import { OpenTurf } from "../turfs/turfs";
import { log, LogCategory } from "../../log";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { isEthereal, etherealStomach } from "../mobs/ethereal_charge";

const REM = 1;
/** The movespeed modifier changeling haste applies */
const CHANGELING_HASTE_SPEED_ID = "/datum/reagent/medicine/changelinghaste";

export interface Effect {
  /** Runs every life tick while in the bloodstream */
  life?(m: Carbon, r: ReagentEntry, holder: Reagents): void;
  overdose?(m: Carbon, r: ReagentEntry, holder: Reagents): void;
  /** splashed/sprayed/patched onto a mob */
  touch?(m: Living, method: number, volume: number, data?: Record<string, unknown> | null, touchProtection?: number): void;
  turf?(t: Turf, volume: number): void;
  /** on_mob_end_metabolize(): the last of it left the body */
  end?(m: Carbon): void;
}

const EFFECTS = new Map<string, Effect>();
function E(path: string, e: Effect) {
  EFFECTS.set(path.startsWith("/") ? path : `/datum/reagent/${path}`, e);
}
/** For reagents whose effects live with their antagonist (unholy water needs to know who's in the cult) */
export const registerReagentEffect = E;

/** Removes some of every reagent in a list (antitoxin/charcoal purging) */
function purge(h: Reagents, prefix: string, amount: number, except?: string) {
  for (const r of [...h.list]) if (r.path.startsWith(prefix) && r.path !== except) h.remove(r.path, amount);
}

// ================= medicine =================
E("medicine/bicaridine", { life: (m) => m.adjustBruteLoss(-2 * REM), overdose: (m) => m.adjustBruteLoss(4 * REM) });
E("medicine/kelotane", { life: (m) => m.adjustFireLoss(-2 * REM), overdose: (m) => m.adjustFireLoss(4 * REM) });
E("medicine/antitoxin", { life: (m, r, h) => { m.adjustToxLoss(-2 * REM); purge(h, "/datum/reagent/toxin", 1); }, overdose: (m) => m.adjustToxLoss(4 * REM) });
E("medicine/dexalin", { life: (m) => m.adjustOxyLoss(-2 * REM), overdose: (m) => m.adjustToxLoss(3 * REM) });
E("medicine/dexalinp", { life: (m) => m.adjustOxyLoss(-m.oxyLoss) });
E("medicine/tricordrazine", { life: (m) => { if (prob(80)) { m.adjustBruteLoss(-REM); m.adjustFireLoss(-REM); m.adjustOxyLoss(-REM); m.adjustToxLoss(-REM); } } });
E("medicine/salbutamol", { life: (m) => { m.adjustOxyLoss(-3 * REM); m.losebreath = Math.max(0, m.losebreath - 4); } });
E("medicine/perfluorodecalin", { life: (m) => { m.adjustOxyLoss(-12 * REM); m.silent = Math.max(m.silent, 2); if (prob(33)) { m.adjustBruteLoss(-0.5 * REM); m.adjustFireLoss(-0.5 * REM); } } });
E("medicine/epinephrine", {
  life: (m) => {
    if (m.health < 0) { m.adjustToxLoss(-0.5 * REM); m.adjustBruteLoss(-0.5 * REM); m.adjustFireLoss(-0.5 * REM); }
    if (m.oxyLoss > 35) m.adjustOxyLoss(-1.5 * REM);
    if (m.losebreath >= 4) m.losebreath -= 2;
    m.stunnedUntil = Math.max(Date.now(), m.stunnedUntil - 1000);
  },
  overdose: (m) => { if (prob(33)) { m.adjustStaminaLoss(2.5 * REM); m.adjustToxLoss(REM); m.losebreath++; } },
});
E("medicine/charcoal", { life: (m, r, h) => { m.adjustToxLoss(-2 * REM); for (const o of [...h.list]) if (o.path !== r.path) h.remove(o.path, 1); } });
E("medicine/omnizine", { life: (m) => { m.adjustToxLoss(-0.5 * REM); m.adjustOxyLoss(-0.5 * REM); m.adjustBruteLoss(-0.5 * REM); m.adjustFireLoss(-0.5 * REM); }, overdose: (m) => { m.adjustToxLoss(1.5 * REM); m.adjustOxyLoss(1.5 * REM); m.adjustBruteLoss(1.5 * REM); m.adjustFireLoss(1.5 * REM); } });
E("medicine/salglu_solution", { life: (m) => { if (prob(33)) { m.adjustBruteLoss(-0.5 * REM); m.adjustFireLoss(-0.5 * REM); } if (m instanceof Human && m.bloodVolume < 560) m.bloodVolume += 0.5; } });
E("medicine/mannitol", { life: (m) => m.adjustBrainLoss(-2 * REM) });
E("medicine/oculine", { life: (m) => { world.events.emit("adjustOrganLoss", m, "eye_sight", -2); m.eyeBlind = Math.max(0, m.eyeBlind - 2); m.eyeBlurry = Math.max(0, m.eyeBlurry - 2); } });
E("medicine/inacusiate", { life: (m) => { m.earDeaf = 0; } });
E("medicine/leporazine", { life: (m) => { m.bodytemperature += m.bodytemperature > 310 ? -20 : m.bodytemperature < 300 ? 20 : 0; } });
E("medicine/spaceacillin", {});
E("medicine/morphine", {
  life: (m, r) => {
    if (r.cycle >= 12) m.confused = Math.max(m.confused, 2);
    if (r.cycle >= 36) m.unconscious(40);
    m.adjustStaminaLoss(-2);
  },
  overdose: (m) => { if (prob(33)) m.dropAllHeld(); m.adjustToxLoss(REM); m.jitteriness += 2; },
});
E("medicine/synthflesh", { touch: (m, method, vol) => { if (method === TOUCH || method === PATCH) { m.adjustBruteLoss(-1.25 * vol); m.adjustFireLoss(-1.25 * vol); if (m instanceof Human && m.husked && vol >= 100) { m.husked = false; m.updateIcon(); } m.toChat("<span class='danger'>You feel your burns and bruises healing! It stings like hell!</span>"); } } });
E("medicine/styptic_powder", { touch: (m, method, vol) => { if (method === TOUCH || method === PATCH) { m.adjustBruteLoss(-vol); m.toChat("<span class='danger'>You feel your bruises healing! It stings like hell!</span>"); } }, life: (m) => m.adjustBruteLoss(-0.5 * REM) });
E("medicine/silver_sulfadiazine", { touch: (m, method, vol) => { if (method === TOUCH || method === PATCH) { m.adjustFireLoss(-vol); m.toChat("<span class='danger'>You feel your burns healing! It stings like hell!</span>"); } }, life: (m) => m.adjustFireLoss(-0.5 * REM) });
E("medicine/cryoxadone", { life: (m) => { if (m.bodytemperature < 270) { const p = 0.00006 * (270 - m.bodytemperature) ** 2; m.adjustCloneLoss(-p); m.adjustOxyLoss(-p); m.adjustBruteLoss(-p); m.adjustFireLoss(-p); m.adjustToxLoss(-p); } } });
E("medicine/clonexadone", { life: (m) => { if (m.bodytemperature < 225) { m.adjustCloneLoss(-1); m.adjustOxyLoss(-1); m.adjustBruteLoss(-1); m.adjustFireLoss(-1); m.adjustToxLoss(-1); } } });
E("medicine/rezadone", { life: (m) => { m.adjustCloneLoss(-1); m.adjustBruteLoss(-1); m.adjustFireLoss(-1); if (m instanceof Human && m.husked) { m.husked = false; m.updateIcon(); } }, overdose: (m) => { m.adjustToxLoss(1); m.dizziness += 5; } });
E("medicine/atropine", { life: (m) => { if (m.health < 0) { m.adjustToxLoss(-2 * REM); m.adjustBruteLoss(-2 * REM); m.adjustFireLoss(-2 * REM); m.adjustOxyLoss(-5 * REM); m.losebreath = 0; } m.dizziness = Math.max(m.dizziness, 2); }, overdose: (m) => { m.adjustToxLoss(0.5); m.dizziness += 1; m.jitteriness += 1; } });
E("medicine/ephedrine", { life: (m) => { m.adjustStaminaLoss(-1); m.stunnedUntil = Math.max(Date.now(), m.stunnedUntil - 1000); }, overdose: (m) => { if (prob(33)) { m.adjustToxLoss(1); m.losebreath++; } } });
E("medicine/diphenhydramine", { life: (m) => { if (prob(10)) m.confused += 2; m.jitteriness = Math.max(0, m.jitteriness - 1); } });
E("medicine/haloperidol", { life: (m) => { m.jitteriness = 0; m.dizziness = 0; m.adjustStaminaLoss(1); } });
E("medicine/neurine", { life: (m) => { if (prob(15)) world.events.emit("cureTraumaType", m, 1); } }); // neurine: cure_trauma_type(TRAUMA_RESILIENCE_BASIC)
E("medicine/pen_acid", { life: (m, r, h) => { m.radiation -= Math.max(m.radiation - 500, 0) / 50; m.adjustToxLoss(-2 * REM); for (const o of [...h.list]) if (o.path !== r.path) h.remove(o.path, 2); } });
E("medicine/insulin", { life: (m, r, h) => { h.remove("/datum/reagent/consumable/sugar", 3); } });
E("medicine/strange_reagent", {
  touch: (m, method, vol) => {
    // The original strange reagent brought people back from the dead if they werent too wrecked
    if (m.stat !== Stat.Dead || vol < 5) return;
    if (m.getBruteLoss() + m.getFireLoss() >= 200 || (m as Human).husked) {
      m.visibleMessage(`<span class='warning'>${escapeHtml(m.name)}'s body convulses a bit, and then falls still once more.</span>`);
      return;
    }
    m.visibleMessage(`<span class='warning'>${escapeHtml(m.name)}'s body convulses a bit.</span>`);
    m.adjustOxyLoss(-m.oxyLoss);
    m.adjustToxLoss(-m.toxLoss);
    if (m.maxHealth - m.getBruteLoss() - m.getFireLoss() - m.cloneLoss > -100) {
      world.events.emit("healAllOrgans", m);
      m.revive(false);
      m.toChat("<span class='notice'>You feel yourself being dragged back into your body!</span>");
      log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.name} revived by strange reagent`);
    }
  },
});

// ================= toxins =================
// heparin: bleeding gets worse, and so does the bruising
E("toxin/heparin", { life: (m) => { const h = m as typeof m & { bleedRate?: number }; if (typeof h.bleedRate === "number") { h.bleedRate = Math.min(h.bleedRate + 2, 8); m.adjustBruteLoss(1); } } });
E("toxin/lexorin", { life: (m) => { m.adjustOxyLoss(5); m.losebreath += 2; if (prob(20)) m.emote("gasp", false); } });
E("toxin/chloralhydrate", { life: (m, r) => { if (r.cycle >= 10) m.unconscious(40); else if (r.cycle >= 1) m.confused += 2; if (r.cycle >= 50) m.adjustToxLoss(REM); } });
E("toxin/mindbreaker", { life: (m) => { (m as any).hallucination = ((m as any).hallucination ?? 0) + 5; } });
E("toxin/cyanide", { life: (m) => { if (prob(5)) m.losebreath++; if (prob(8)) { m.toChat("<span class='danger'>You feel horrendously weak!</span>"); m.stun(40); m.adjustToxLoss(2 * REM); } m.adjustToxLoss(1.25 * REM); m.adjustOxyLoss(1.25 * REM); } });
E("toxin/staminatoxin", { life: (m) => m.adjustStaminaLoss(5 * REM) });
E("toxin/histamine", { life: (m) => { if (prob(20)) m.emote(pick(["twitch", "grumble", "sneeze", "cough"]), false); if (prob(10)) m.toChat("<span class='danger'>Your eyes itch.</span>"); } , overdose: (m) => { m.adjustOxyLoss(2); m.adjustBruteLoss(2); m.adjustToxLoss(2); } });
E("toxin/zombiepowder", { life: (m) => { m.adjustOxyLoss(0.5 * REM); m.unconscious(40); } });
E("toxin/pancuronium", { life: (m, r) => { if (r.cycle >= 10) m.paralyze(40); if (prob(20)) m.losebreath += 4; } });
E("toxin/sodium_thiopental", { life: (m, r) => { if (r.cycle >= 10) m.unconscious(40); m.adjustStaminaLoss(10 * REM); } });
E("toxin/initropidril", { life: (m) => { if (prob(25)) { m.adjustToxLoss(2.5); if (prob(33)) m.paralyze(60); } } });
E("toxin/lipolicide", { life: (m) => { if (m instanceof Human) m.nutrition = Math.max(0, m.nutrition - 10); if (m instanceof Human && m.nutrition <= 0) m.adjustToxLoss(1); } });
E("toxin/acid", { touch: (m, method, vol) => { if (method === TOUCH || method === VAPOR) { m.adjustFireLoss(Math.min(vol, 25) * 0.6); m.toChat("<span class='userdanger'>The acid burns you!</span>"); } } });
E("toxin/plasma", { life: (m) => { if (m instanceof Human && m.species.id === "plasmaman") { m.adjustBruteLoss(-0.5); m.adjustFireLoss(-0.5); } } });
// genetics. Original mutagen: injected/drunk = scrambled ui + a (98% bad) random mutation, plus rads while its in you
E("toxin/mutagen", {
  touch: (m, method, vol) => {
    // No robots, AIs, aliens, Ians or other mobs
    if (!(m instanceof Carbon) || !hasDNA(m)) return;
    if ((method === VAPOR && prob(Math.min(33, vol))) || method === INGEST || method === PATCH || method === INJECT) {
      randmuti(m);
      if (prob(98)) easyRandmut(m, NEGATIVE + MINOR_NEGATIVE);
      else easyRandmut(m, POSITIVE);
      updateappearance(m);
      domutcheck(m);
    }
  },
  life: (m) => void (m.radiation += 5),
});
E("medicine/mutadone", { life: (m) => {
  m.jitteriness = 0;
  if (m instanceof Carbon && hasDNA(m)) getDNA(m).removeAllMutations([MUT_NORMAL, MUT_EXTRA], true);
  if (!m.destroyed && m instanceof Carbon) updateappearance(m, true, false, true);
} });
E("medicine/antihol", { life: (m, _r, h) => {
  m.dizziness = m.drowsyness = m.slurring = m.confused = 0;
  purge(h, "/datum/reagent/consumable/ethanol", 3 * REM);
  m.adjustToxLoss(-0.2 * REM);
  if (m instanceof Human) m.drunkenness = Math.max(m.drunkenness - 10, 0);
} });
/** Changeling adrenaline: stuns wear off faster and stamina returns, at the cost of toxins past 30u */
E("medicine/changelingadrenaline", { life: (m) => { m.adjustAllImmobility(-20); m.adjustStaminaLoss(-1); }, overdose: (m) => m.adjustToxLoss(1) });
/** Changeling haste: a burst of speed that eats away at the body */
E("medicine/changelinghaste", {
  life: (m) => {
    if (m instanceof Human) m.movespeedModifiers.set(CHANGELING_HASTE_SPEED_ID, -2);
    m.adjustToxLoss(2);
  },
  end: (m) => void (m instanceof Human && m.movespeedModifiers.delete(CHANGELING_HASTE_SPEED_ID)),
});
E("medicine/potass_iodide", { life: (m) => void (m.radiation -= Math.min(m.radiation, 8)) });
E("uranium", { life: (m) => void (m.radiation += 1) });
E("uranium/radium", { life: (m) => void (m.radiation += 1) });

// ================= the rest =================
E("water", {
  // Splashing people with water helps put them out
  touch: (m, method, vol) => { if (method === TOUCH || method === VAPOR) { m.adjustFireStacks(-(vol / 10)); m.extinguish(); } },
  turf: (t, vol) => { if (t instanceof OpenTurf && vol >= 5) t.makeWet(1, Math.min(vol * 30, 1200)); extinguishTurf(t); },
});
E("water/holywater", { life: (m) => { m.jitteriness = Math.max(0, m.jitteriness - 1); } });
E("lube", { turf: (t, vol) => { if (t instanceof OpenTurf && vol >= 1) t.makeWet(2, vol * 20); } });
E("space_cleaner", { turf: (t) => { for (const c of [...t.contents]) if (c.isType("/obj/effect/decal/cleanable")) c.qdel(); }, touch: (m) => { world.events.emit("cleanAct", m, 3); } });
/** Original get_safe_blood(): what each blood type can safely receive */
const SAFE_BLOOD: Record<string, string[]> = {
  "O-": ["O-"], "O+": ["O-", "O+"], "A-": ["O-", "A-"], "A+": ["O-", "O+", "A-", "A+"], "B-": ["O-", "B-"], "B+": ["O-", "O+", "B-", "B+"],
  "AB-": ["O-", "A-", "B-", "AB-"], "AB+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
};
E("blood", {
  // Transfusions: matching blood tops you up, the wrong type poisons you. Original blood/reaction_mob
  touch: (m, method, vol, data) => {
    // The viruses in it (disease/disease.ts)
    const viruses = data?.viruses as unknown[] | undefined;
    if (viruses?.length) world.events.emit("bloodViruses", m, method, viruses);
    if (method !== INJECT || !(m instanceof Human)) return;
    const type = String(data?.bloodType ?? "O-");
    if (type === "U" || (SAFE_BLOOD[m.bloodType] ?? [m.bloodType]).includes(type)) m.bloodVolume = Math.min(2000, m.bloodVolume + Math.round(vol * 10) / 10);
    else m.reagents.add("/datum/reagent/toxin", vol * 0.5);
  },
  turf: (t, vol) => { if (vol >= 3 && !t.contents.some((c) => c.isType("/obj/effect/decal/cleanable/blood"))) world.spawn("/obj/effect/decal/cleanable/blood", t); } });
E("fuel", { touch: (m, method, vol) => { if (method === TOUCH || method === VAPOR) m.adjustFireStacks(vol / 10); }, life: (m) => m.adjustToxLoss(REM) });
E("consumable/condensedcapsaicin", { touch: (m, method) => {
  // Pepper spray. Right in the eyes
  if (method !== TOUCH && method !== VAPOR) return;
  const h = m as Human;
  const covered = h.slots?.wear_mask || (h.slots?.glasses as any)?.flashProtect || (h.slots?.head as any)?.flashProtect;
  if (covered) return;
  m.eyeBlurry = Math.max(m.eyeBlurry, 5);
  m.eyeBlind = Math.max(m.eyeBlind, 3);
  m.confused = Math.max(m.confused, 5);
  m.knockdown(30);
  m.emote("scream", false);
  m.toChat("<span class='userdanger'>You're sprayed directly in the eyes with pepperspray!</span>");
} });
E("consumable/capsaicin", { life: (m) => { m.bodytemperature += 5; if (prob(10)) m.toChat("<span class='warning'>Your mouth is burning!</span>"); } });
E("consumable/frostoil", { life: (m) => { m.bodytemperature -= 10; } });
E("consumable/coffee", { life: (m) => { m.dizziness = Math.max(0, m.dizziness - 2); m.jitteriness += 1; } });
E("consumable/tea", { life: (m) => { m.dizziness = Math.max(0, m.dizziness - 2); m.jitteriness = Math.max(0, m.jitteriness - 1); if (prob(20)) m.adjustToxLoss(-0.5); } });
E("consumable/space_cola", { life: (m) => { m.dizziness = Math.max(0, m.dizziness - 2); } });
// NUKA COLA NERF (issue list). The original gave a big speed boost + jitters. now its just a sugar rush, no free sprint
E("consumable/nuka_cola", { life: (m) => { m.jitteriness = Math.max(m.jitteriness, 5); m.dizziness += 1; m.adjustStaminaLoss(-1); if (prob(5)) m.toChat("<span class='notice'>You feel a bit too wired.</span>"); } });
// Ethereal blood: food for them, a nasty shock for anyone else
E("consumable/liquidelectricity", {
  touch: (m, method, vol) => { if (method === INGEST || method === INJECT || method === PATCH) etherealStomach(m)?.adjustCharge(vol * REM); },
  life: (m) => {
    if (prob(25) && !isEthereal(m)) {
      m.electrocuteAct(rand(10, 15), "Liquid Electricity in their body", 1);
      m.playSound("sparks", 50, true);
    }
  },
});
E("consumable/sugar", { overdose: (m) => { if (prob(10)) m.unconscious(20); } });
E("consumable/nutriment", { life: (m) => { if (prob(50)) m.adjustBruteLoss(-0.5); } });
E("consumable/sodiumchloride", { overdose: (m) => { m.adjustToxLoss(0.5); } });

function extinguishTurf(t: Turf) {
  const air = (t as OpenTurf).air;
  if (air && air.temperature > 373) air.temperature = Math.max(293, air.temperature - 100);
  if ((t as OpenTurf).hotspot) {
    (t as OpenTurf).hotspot!.qdel();
    (t as OpenTurf).hotspot = null;
  }
}

/** Find the effect for a reagent, walking up the type path so subtypes inherit (fluacid acts like acid) */
/** A reagent's effects, for reagents that carry others inside them (brewed ale) */
export function reagentEffect(path: string): Effect | undefined {
  return effectFor(path);
}
function effectFor(path: string): Effect | undefined {
  for (let cur = path; cur.startsWith("/datum/reagent/"); cur = cur.slice(0, cur.lastIndexOf("/"))) {
    const e = EFFECTS.get(cur);
    if (e) return e;
  }
  return undefined;
}

const toxpwrCache = new Map<string, number>();
function toxpwr(path: string) {
  let v = toxpwrCache.get(path);
  if (v === undefined) {
    v = Number(resolvedVars(path).toxpwr ?? 0);
    toxpwrCache.set(path, v);
  }
  return v;
}

/** A drink's boozepwr. Brewed ale carries its own in its data, set by what went into the barrel */
export function boozePower(r: ReagentEntry): number {
  const own = r.data?.boozepwr;
  return typeof own === "number" ? own : REAGENTS.get(r.path)?.boozepwr ?? 0;
}

/** One life tick of metabolism for a carbon */
/**
 * reagents/metabolize(): every reagent's on_mob_life(), its overdose once it passes its threshold, and addictions.
 * The liver calls this; a missing or failed liver means can_overdose is off and only self-consuming reagents (the
 * ones that use themselves up, like holy water or corazone) do anything
 */
export function metabolize(m: Carbon, seconds: number, canOverdose = true, liverless = false) {
  const h = (m as any).reagents as Reagents | undefined;
  if (!h || !h.list.length) return;
  for (const r of [...h.list]) {
    const def = REAGENTS.get(r.path);
    if (!def) {
      h.remove(r.path, r.volume);
      continue;
    }
    if (liverless && !def.selfConsuming) continue;
    r.cycle++;
    const e = effectFor(r.path);
    try {
      if (m.stat !== Stat.Dead) {
        // Generic rules
        // consumable/on_mob_life(): adjust_nutrition(nutriment_factor), unless they never get hungry
        if (r.path.startsWith("/datum/reagent/consumable") && m instanceof Human && !m.hasTrait(Trait.NoHunger)) {
          m.nutrition = Math.max(0, m.nutrition + def.nutrimentFactor);
        }
        const boozepwr = boozePower(r);
        if (r.path.startsWith("/datum/reagent/consumable/ethanol") && boozepwr) {
          // ALCOHOL_RATE 0.005 * sqrt(volume) * boozepwr; TRAIT_ALCOHOL_TOLERANCE x0.7, TRAIT_LIGHT_DRINKER x2
          const tolerance = (m.hasTrait(Trait.AlcoholTolerance) ? 0.7 : 1) * (m.hasTrait("light_drinker" as Trait) ? 2 : 1);
          m.drunkenness = Math.max(0, m.drunkenness + Math.sqrt(r.volume) * boozepwr * 0.005 * tolerance);
          // ...and the liver takes sqrt(volume) * boozepwr^ALCOHOL_EXPONENT (1.6) * alcohol_tolerance / 150
          world.events.emit("liverAlcohol", m, Math.sqrt(r.volume) * boozepwr ** 1.6);
        }
        if (r.path.startsWith("/datum/reagent/toxin")) {
          const p = toxpwr(r.path);
          if (p) m.adjustToxLoss(p * REM);
        }
        e?.life?.(m, r, h);
        if (canOverdose && def.overdoseThreshold && r.volume >= def.overdoseThreshold) {
          if (!r.overdosed) {
            r.overdosed = true;
            m.toChat(`<span class='userdanger'>You feel like you took too much of ${escapeHtml(def.name)}!</span>`);
            log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.name} overdosed on ${def.name}`);
          }
          e?.overdose?.(m, r, h);
        }
      }
    } catch (err) {
      console.warn(`reagent ${r.path} threw an error:`, err);
    }
    h.remove(r.path, def.metabolizationRate * (seconds / 2));
    if (!h.has(r.path)) e?.end?.(m);
  }
  // Addictions only progress with a working liver
  if (canOverdose) world.events.emit("metabolizeAddictions", m);
  drunkEffects(m);
}

/** The original's drunkenness thresholds (carbon/life.dm handle_status_effects) */
function drunkEffects(m: Carbon) {
  const d = m.drunkenness;
  // TRAIT_DRUNK_HEALING (Drunken Resilience): heals a little at 6+, more at 41+ and 61+
  const heal = m.hasTrait("drunk_healing" as Trait);
  if (d >= 6) {
    if (prob(25)) m.slurring += 2;
    m.jitteriness = Math.max(m.jitteriness - 3, 0);
    if (heal) { m.adjustBruteLoss(-0.12, false); m.adjustFireLoss(-0.06, false); }
  }
  if (heal && d >= 41) { m.adjustBruteLoss(-0.3, false); m.adjustFireLoss(-0.15, false); }
  if (heal && d >= 61) { m.adjustBruteLoss(-0.4, false); m.adjustFireLoss(-0.2, false); }
  if (d >= 11 && m.slurring < 5) m.slurring += 1.2;
  if (d >= 41) {
    if (prob(25)) m.confused += 2;
    m.dizziness += 2;
  }
  if (d >= 51 && prob(3)) {
    m.confused += 15;
    (m as any).vomit?.(10);
  }
  if (d >= 61 && prob(50)) m.eyeBlurry = Math.max(m.eyeBlurry, 5);
  if (d >= 71 && prob(4)) m.unconscious(rand(30, 60));
  if (d >= 81) {
    m.adjustToxLoss(1);
    if (prob(5) && !m.stat) m.toChat("<span class='warning'>Maybe you should lie down for a bit...</span>");
  }
  if (d >= 91) {
    m.adjustBrainLoss(0.4);
    if (prob(20) && !m.stat) m.unconscious(rand(40, 100));
  }
  if (d >= 101) m.adjustToxLoss(2);
}

/** Something got splashed/sprayed/patched/injected with these reagents */
export function touchReagents(h: Reagents, target: Atom, method: number, volumeModifier = 1) {
  for (const r of h.list) {
    const e = effectFor(r.path);
    const vol = r.volume * volumeModifier;
    if (target instanceof Living) {
      // Vapor is kept out by covering clothes
      const touchProtection = method === VAPOR ? target.getPermeabilityProtection() : 0;
      e?.touch?.(target, method, vol, r.data, touchProtection);
      if ((method === INGEST || method === INJECT) && target instanceof Carbon) {
        // Goes straight in. Handled by the transfer itself
      }
    } else if (target.isTurf()) e?.turf?.(target, vol);
    // reaction_obj(): objects that care (vines and plant-b-gone) listen for this
    else world.events.emit("reagentTouchObj", target, r.path, vol, method);
  }
}

world.events.on("reagentsTouch", touchReagents);
// The liver metabolizes (medical/internal_organs/liver.ts)
void PATCH;

// Space drugs: set_drugginess(15). While druggy, humans speak Beachtongue (game/language_sources.ts)
E("drug/space_drugs", { life: (m) => { (m as Carbon & { druggy?: number }).druggy = Math.max((m as Carbon & { druggy?: number }).druggy ?? 0, 15); } });

// menthol and peppermint patties soothe the throat (status_effect/throat_soothed), which stops a nervous cough
E("consumable/menthol", { life: (m) => world.events.emit("applyStatus", m, "throat_soothed") });
E("consumable/ethanol/peppermint_patty", { life: (m) => world.events.emit("applyStatus", m, "throat_soothed") });
