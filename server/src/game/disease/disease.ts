// Diseases (datums/diseases/_disease.dm, _MobProcs.dm and each common disease). A disease is a datum carried by a
// living mob: every Life() it may spread (by its infectivity) and it acts by stage, climbing towards its last stage
// unless its cure is in the bloodstream, which walks it back down and eventually cures it, leaving a resistance. How
// it spreads (blood, fluids, skin, air) decides who catches it from whom; masks, internals and clothing keep it out.
// Advanced (engineered) diseases are in virology.ts; the transformation diseases in transformations.ts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { defineType, resolvedVars, typeExists, define } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { GlassContainer } from "../reagents/containers";
import { PACK_EXTRAS } from "../cargo/cargo";
import { log, LogCategory } from "../../log";
import { prob, pick, rand } from "../util";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { atmosCanPass } from "../atmos/air";
import { OpenTurf } from "../turfs/turfs";
import { explosion } from "../explosion";

// spread_flags
export const DISEASE_SPREAD_SPECIAL = 1;
export const DISEASE_SPREAD_NON_CONTAGIOUS = 2;
export const DISEASE_SPREAD_BLOOD = 4;
export const DISEASE_SPREAD_CONTACT_FLUIDS = 8;
export const DISEASE_SPREAD_CONTACT_SKIN = 16;
export const DISEASE_SPREAD_AIRBORNE = 32;
// disease_flags
export const CURABLE = 1;
export const CAN_CARRY = 2;
export const CAN_RESIST = 4;
// visibility_flags
export const HIDDEN_SCANNER = 1;
export const HIDDEN_PANDEMIC = 2;
// severities
export const DISEASE_SEVERITY_POSITIVE = "Positive";
export const DISEASE_SEVERITY_NONTHREAT = "Harmless";
export const DISEASE_SEVERITY_MINOR = "Minor";
export const DISEASE_SEVERITY_MEDIUM = "Medium";
export const DISEASE_SEVERITY_HARMFUL = "Harmful";
export const DISEASE_SEVERITY_DANGEROUS = "Dangerous!";
export const DISEASE_SEVERITY_BIOHAZARD = "BIOHAZARD THREAT!";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(pathOf).filter((x): x is string => !!x) : []);

/** The diseases a mob carries (mob.diseases) and the ones it has beaten (disease_resistances) */
const DISEASES = new WeakMap<Living, Disease[]>();
const RESISTANCES = new WeakMap<Living, Set<string>>();
export function diseasesOf(m: Living): Disease[] {
  let l = DISEASES.get(m);
  if (!l) DISEASES.set(m, (l = []));
  return l;
}
export function resistancesOf(m: Living): Set<string> {
  let r = RESISTANCES.get(m);
  if (!r) RESISTANCES.set(m, (r = new Set()));
  return r;
}
/** SSdisease.active_diseases */
export const activeDiseases = new Set<Disease>();

/** /datum/disease */
export class Disease {
  /** The disease's type path */
  path = "/datum/disease";
  visibilityFlags = 0;
  diseaseFlags = CURABLE | CAN_CARRY | CAN_RESIST;
  spreadFlags = DISEASE_SPREAD_AIRBORNE | DISEASE_SPREAD_CONTACT_FLUIDS | DISEASE_SPREAD_CONTACT_SKIN;
  form = "Virus";
  name = "No disease";
  desc = "";
  agent = "some microbes";
  spreadText = "";
  cureText = "";
  stage = 1;
  maxStages = 0;
  stageProb = 4;
  /** Typepaths of the mobs it can live in */
  viableMobtypes: string[] = [];
  affectedMob: Living | null = null;
  /** Reagent paths that cure it, if it's CURABLE */
  cures: string[] = [];
  infectivity = 65;
  cureChance = 8;
  /** The host only carries it */
  carrier = false;
  /** Skips the species' virus immunity: some things are diseases but not viruses */
  bypassesImmunity = false;
  permeabilityMod = 1;
  severity = DISEASE_SEVERITY_NONTHREAT;
  requiredOrgans: string[] = [];
  needsAllCures = true;
  strainData: Record<string, unknown> = {};
  /** Organic, synthetic or undead hosts */
  infectableBiotypes = ["organic"];
  /** Ticks while its host is dead */
  processDead = false;

  /** Loads the type's vars from the typetree */
  constructor(path?: string) {
    if (path) this.path = path;
    this.loadVars();
  }
  loadVars() {
    if (!typeExists(this.path)) return;
    const v = resolvedVars(this.path);
    const num = (x: unknown, d: number) => (typeof x === "number" ? x : d);
    const str = (x: unknown, d: string) => (typeof x === "string" ? x : d);
    this.visibilityFlags = num(v.visibilityFlags, this.visibilityFlags);
    this.diseaseFlags = num(v.diseaseFlags, this.diseaseFlags);
    this.spreadFlags = num(v.spreadFlags, this.spreadFlags);
    this.form = str(v.form, this.form);
    this.name = str(v.name, this.name);
    this.desc = str(v.desc, this.desc);
    this.agent = str(v.agent, this.agent);
    this.spreadText = str(v.spreadText, this.spreadText);
    this.cureText = str(v.cureText, this.cureText);
    this.maxStages = num(v.maxStages, this.maxStages);
    this.stageProb = num(v.stageProb, this.stageProb);
    if (Array.isArray(v.viableMobtypes)) this.viableMobtypes = listOf(v.viableMobtypes);
    if (Array.isArray(v.cures)) this.cures = listOf(v.cures).map((c) => (c.startsWith("/") ? c : `/datum/reagent/${c}`));
    this.infectivity = num(v.infectivity, this.infectivity);
    this.cureChance = num(v.cureChance, this.cureChance);
    this.bypassesImmunity = !!(v.bypassesImmunity ?? this.bypassesImmunity);
    this.permeabilityMod = num(v.permeabilityMod, this.permeabilityMod);
    this.severity = str(v.severity, this.severity);
    if (Array.isArray(v.requiredOrgans)) this.requiredOrgans = listOf(v.requiredOrgans);
    this.needsAllCures = v.needsAllCures === undefined ? this.needsAllCures : !!v.needsAllCures;
    if (Array.isArray(v.infectableBiotypes)) this.infectableBiotypes = (v.infectableBiotypes as unknown[]).map(String);
    this.processDead = !!(v.processDead ?? this.processDead);
  }

  /** Kept for the code that reads a disease's definition: the disease is its own */
  get def() {
    return this;
  }
  /** The short id other code uses ("cold", "appendicitis") */
  get id() {
    return this.path.replace("/datum/disease/", "");
  }
  get hidden() {
    return !!(this.visibilityFlags & HIDDEN_SCANNER);
  }

  /** try_infect() */
  tryInfect(infectee: Living, makeCopy = true): boolean {
    this.infect(infectee, makeCopy);
    return true;
  }

  /** infect(): a copy (usually) goes into the mob's diseases */
  infect(infectee: Living, makeCopy = true) {
    const D = makeCopy ? this.copy() : this;
    diseasesOf(infectee).push(D);
    D.affectedMob = infectee;
    activeDiseases.add(D);
    D.afterAdd();
    infectee.updateHud();
    const t = infectee.getTurf();
    log(LogCategory.Game, `${infectee.ckey ?? "npc"}/${infectee.name} was infected by virus: ${this.adminDetails()} at ${t ? `${t.x},${t.y},${t.z}` : "nullspace"}`);
    world.events.emit("diseaseContracted", infectee, D.id, D);
  }

  adminDetails() {
    return `${this.name} : ${this.path}`;
  }

  /** stage_act(): up a stage by its stage chance, or with its cure in the blood, down one and possibly cured */
  stageAct() {
    const cure = this.hasCure();
    if (this.carrier && !cure) return;
    this.stage = Math.min(this.stage, this.maxStages);
    if (!cure) {
      if (prob(this.stageProb)) this.updateStage(Math.min(this.stage + 1, this.maxStages));
    } else if (prob(this.cureChance)) this.updateStage(Math.max(this.stage - 1, 1));
    if (this.diseaseFlags & CURABLE && cure && prob(this.cureChance)) this.cure();
  }

  updateStage(newStage: number) {
    this.stage = newStage;
  }

  /** has_cure(): all of the cures (or any, for the ones that don't need them all) are in the host's blood */
  hasCure(): boolean {
    if (!(this.diseaseFlags & CURABLE)) return false;
    const reagents = (this.affectedMob as Living & { reagents?: { has(p: string): boolean } } | null)?.reagents;
    if (!reagents) return false;
    let have = this.cures.length;
    for (const c of this.cures) if (!reagents.has(c)) have--;
    if (!have || (this.needsAllCures && have < this.cures.length)) return false;
    return true;
  }

  /** spread(): airborne diseases reach the carbons around their host, if the air between them connects */
  spread(forceSpread = 0) {
    const M = this.affectedMob;
    if (!M) return;
    if (!(this.spreadFlags & DISEASE_SPREAD_AIRBORNE) && !forceSpread) return;
    const satiety = (M as Living & { satiety?: number }).satiety ?? 0;
    if ((M as Living & { reagents?: { has(p: string): boolean } }).reagents?.has("/datum/reagent/medicine/spaceacillin") || (satiety > 0 && prob(satiety / 10))) return;
    const spreadRange = forceSpread || 2;
    const T = M.loc;
    if (!T?.isTurf()) return;
    for (const C of world.mobsInView(M, spreadRange)) {
      if (C === M || !(C instanceof Carbon)) continue;
      const V = C.getTurf();
      if (V && diseaseAirSpreadWalk(T as import("../../engine/turf").Turf, V)) airborneContractDisease(C, this, forceSpread);
    }
  }

  /** cure(): gone, and resisted from now on (if it can be) */
  cure(addResistance = true) {
    const M = this.affectedMob;
    if (M && addResistance && this.diseaseFlags & CAN_RESIST) resistancesOf(M).add(this.getDiseaseId());
    this.destroy();
  }

  destroy() {
    const M = this.affectedMob;
    if (M) this.removeDisease();
    activeDiseases.delete(this);
    if (M) world.events.emit("diseaseCured", M, this.id, this);
  }

  /** IsSame() */
  isSame(D: Disease) {
    return D.path === this.path || D.path.startsWith(`${this.path}/`);
  }

  /** Copy(): a fresh one of the same type with the same vars */
  copy(): Disease {
    const D = makeDisease(this.path);
    D.name = this.name;
    D.visibilityFlags = this.visibilityFlags;
    D.diseaseFlags = this.diseaseFlags;
    D.spreadFlags = this.spreadFlags;
    D.form = this.form;
    D.desc = this.desc;
    D.agent = this.agent;
    D.spreadText = this.spreadText;
    D.cureText = this.cureText;
    D.maxStages = this.maxStages;
    D.stageProb = this.stageProb;
    D.viableMobtypes = [...this.viableMobtypes];
    D.cures = [...this.cures];
    D.infectivity = this.infectivity;
    D.cureChance = this.cureChance;
    D.bypassesImmunity = this.bypassesImmunity;
    D.permeabilityMod = this.permeabilityMod;
    D.severity = this.severity;
    D.requiredOrgans = [...this.requiredOrgans];
    D.needsAllCures = this.needsAllCures;
    D.strainData = { ...this.strainData };
    D.infectableBiotypes = [...this.infectableBiotypes];
    D.processDead = this.processDead;
    return D;
  }

  afterAdd() {}

  /** GetDiseaseID() */
  getDiseaseId(): string {
    return this.path;
  }

  removeDisease() {
    const M = this.affectedMob!;
    const list = diseasesOf(M);
    const i = list.indexOf(this);
    if (i >= 0) list.splice(i, 1);
    M.updateHud();
    this.affectedMob = null;
  }
}

/** disease_air_spread_walk(): can air get from one turf to the other, a step at a time */
export function diseaseAirSpreadWalk(start: import("../../engine/turf").Turf, end: import("../../engine/turf").Turf): boolean {
  for (let i = 0; i < 32; i++) {
    if (end === start) return true;
    const dx = Math.sign(start.x - end.x);
    const dy = Math.sign(start.y - end.y);
    const temp = world.turfAt(end.x + dx, end.y + dy, end.z);
    if (!temp || !atmosCanPass(end, temp)) return false;
    end = temp;
  }
  return false;
}

// ---- _MobProcs.dm ----

/** HasDisease() */
export function hasDisease(m: Living, D: Disease) {
  return diseasesOf(m).some((DD) => D.isSame(DD));
}

/** mob_biotypes: organic unless the mob says otherwise */
export function biotypesOf(m: Living): string[] {
  const b = (m as Living & { mobBiotypes?: string[] }).mobBiotypes;
  if (Array.isArray(b) && b.length) return b;
  if (m.isType("/mob/living/silicon")) return ["robotic"];
  return ["organic"];
}

/** CanContractDisease() */
export function canContractDisease(m: Living, D: Disease): boolean {
  if (m instanceof Human) {
    if (m.hasTrait(Trait.VirusImmune) && !D.bypassesImmunity) return false;
    for (const thing of D.requiredOrgans) {
      const hasOrgan = m.contents.some((o) => o.isType(thing) && (o as Atom & { owner?: unknown }).owner === m);
      const hasPart = thing.startsWith("/obj/item/bodypart") && m.bodyparts.some((B) => B.isType(thing));
      if (!hasOrgan && !hasPart) return false;
    }
  }
  if (m.stat === Stat.Dead && !D.processDead) return false;
  if (resistancesOf(m).has(D.getDiseaseId())) return false;
  if (hasDisease(m, D)) return false;
  if (!D.infectableBiotypes.some((b) => biotypesOf(m).includes(b))) return false;
  if (D.viableMobtypes.length && !D.viableMobtypes.includes(m.type)) return false;
  return true;
}

/** ContactContractDisease(): through a body zone's clothing, by its permeability */
export function contactContractDisease(m: Living, D: Disease, targetZone?: string | null) {
  if (!canContractDisease(m, D)) return false;
  if (!(m instanceof Carbon)) return D.tryInfect(m);
  if (prob(15 / D.permeabilityMod)) return false;
  const satiety = (m as Carbon & { satiety?: number }).satiety ?? 0;
  if (satiety > 0 && prob(satiety / 10)) return false;
  if (!targetZone) targetZone = pickWeighted([["head", 80], ["chest", 100], ["l_arm", 35], ["l_leg", 15]]);
  else targetZone = targetZone === "eyes" || targetZone === "mouth" ? "head" : targetZone === "groin" ? "chest" : targetZone.replace("hand", "arm").replace("foot", "leg");
  let passed = true;
  const through = (Cl: Item | null | undefined) => {
    if (passed && Cl) passed = prob(Cl.permeabilityCoefficient * 100 - 1);
  };
  if (m instanceof Human) {
    const S = m.slots;
    const HANDS = define<number>("HANDS") ?? 1536;
    const FEET = define<number>("FEET") ?? 96;
    switch (targetZone) {
      case "head":
        if (S.head && !S.head.isType("/obj/item/paper")) through(S.head);
        through(S.wear_mask);
        through(S.neck);
        break;
      case "chest":
        through(S.wear_suit);
        through(S.w_uniform);
        break;
      case "l_arm":
      case "r_arm":
        if (S.wear_suit && S.wear_suit.bodyPartsCovered & HANDS) through(S.wear_suit);
        through(S.gloves);
        break;
      case "l_leg":
      case "r_leg":
        if (S.wear_suit && S.wear_suit.bodyPartsCovered & FEET) through(S.wear_suit);
        through(S.shoes);
        break;
    }
  } else if (m.isType("/mob/living/carbon/monkey") && targetZone === "head") through((m as Carbon & { wearMask?: Item | null }).wearMask);
  if (passed) return D.tryInfect(m);
  return false;
}

// Bumping into or grabbing someone passes on the diseases spread by skin contact, both ways
world.events.on("livingSkinContact", (A: Living, B: Living) => {
  for (const D of [...diseasesOf(A)]) if (D.spreadFlags & DISEASE_SPREAD_CONTACT_SKIN) contactContractDisease(B, D);
  for (const D of [...diseasesOf(B)]) if (D.spreadFlags & DISEASE_SPREAD_CONTACT_SKIN) contactContractDisease(A, D);
});

function pickWeighted<T>(list: [T, number][]): T {
  const total = list.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [v, w] of list) if ((r -= w) < 0) return v;
  return list[list.length - 1][0];
}

/** AirborneContractDisease(): internals and not breathing keep it out */
export function airborneContractDisease(m: Living, D: Disease, forceSpread = 0) {
  if (m instanceof Carbon && (m.internal || m.hasTrait(Trait.NoBreath))) return;
  if ((D.spreadFlags & DISEASE_SPREAD_AIRBORNE || forceSpread) && prob(50 * D.permeabilityMod - 1)) forceContractDisease(m, D);
}

/** ForceContractDisease() */
export function forceContractDisease(m: Living, D: Disease, makeCopy = true): boolean {
  if (!canContractDisease(m, D)) return false;
  return D.tryInfect(m, makeCopy);
}

/** CanSpreadAirborneDisease(): a mouth covered by something with enough bio protection stops it */
export function canSpreadAirborneDisease(m: Living): boolean {
  if (!(m instanceof Human)) return true;
  const covers = (I: (Item & { flagsCover?: number; armor?: Record<string, number> | null }) | null | undefined, flag: number) => !!I && !!(I.flagsCover & flag) && (I.armor?.bio ?? 0) >= 25;
  return !(covers(m.slots.head, 1 << 3) || covers(m.slots.wear_mask, 1 << 3));
}

/** carbon/handle_diseases(): each disease may spread, and acts (unless its host is dead) */
export function handleDiseases(m: Living) {
  for (const D of [...diseasesOf(m)]) {
    if (prob(D.infectivity)) D.spread();
    if (D.affectedMob !== m) continue;
    if (m.stat !== Stat.Dead || D.processDead) D.stageAct();
  }
}
world.events.on("handleDiseases", (m: Living) => {
  if (!(m instanceof Carbon)) return;
  // Vaccines and anything else that wants a look first
  world.events.emit("diseaseTick", m);
  handleDiseases(m);
});

// ---- the common diseases ----

const say = (m: Living, msg: string) => m.say(msg);
const chat = (m: Living, msg: string) => m.toChat(msg);
const notStanding = (m: Living) => m.lying || m.resting || m.stat !== Stat.Conscious;

/** Severe Anxiety: a stomach full of butterflies */
class Anxiety extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob!;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(5)) chat(M, "<span class='notice'>You feel anxious.</span>");
        break;
      case 3:
        if (prob(10)) chat(M, "<span class='notice'>Your stomach flutters.</span>");
        if (prob(5)) chat(M, "<span class='notice'>You feel panicky.</span>");
        if (prob(2)) {
          chat(M, "<span class='danger'>You're overtaken with panic!</span>");
          M.confused += rand(2, 3);
        }
        break;
      case 4:
        if (prob(10)) chat(M, "<span class='danger'>You feel butterflies in your stomach.</span>");
        if (prob(5)) {
          M.visibleMessage(`<span class='danger'>${e(M.name)} stumbles around in a panic.</span>`, "<span class='userdanger'>You have a panic attack!</span>");
          M.confused += rand(6, 8);
          M.jitteriness += rand(6, 8);
        }
        if (prob(2)) {
          M.visibleMessage(`<span class='danger'>${e(M.name)} coughs up butterflies!</span>`, "<span class='userdanger'>You cough up butterflies!</span>");
          world.spawn("/mob/living/simple_animal/butterfly", M.getTurf());
          world.spawn("/mob/living/simple_animal/butterfly", M.getTurf());
        }
        break;
    }
  }
}

/** Appendicitis: a condition, not a virus. Cut the appendix out */
class Appendicitis extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 1:
        if (prob(5)) M.emote("cough");
        break;
      case 2: {
        const A = M.contents.find((o) => o.isType("/obj/item/organ/appendix") && (o as Atom & { owner?: unknown }).owner === M) as (Atom & { inflamed?: boolean }) | undefined;
        if (A) {
          A.inflamed = true;
          A.updateIcon();
        }
        if (prob(3)) {
          chat(M, "<span class='warning'>You feel a stabbing pain in your abdomen!</span>");
          world.events.emit("adjustOrganLoss", M, "appendix", 5);
          M.stun(rand(40, 60));
          M.adjustToxLoss(1);
        }
        break;
      }
      case 3:
        if (prob(1)) {
          (M as Living & { vomit?(n: number): void }).vomit?.(95);
          world.events.emit("adjustOrganLoss", M, "appendix", 15);
        }
        break;
    }
  }
}

/** Beesease: a stomach full of bees */
class Beesease extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(2)) chat(M, "<span class='notice'>You taste honey in your mouth.</span>");
        break;
      case 3:
        if (prob(10)) chat(M, "<span class='notice'>Your stomach rumbles.</span>");
        if (prob(2)) {
          chat(M, "<span class='danger'>Your stomach stings painfully.</span>");
          if (prob(20)) M.adjustToxLoss(2);
        }
        break;
      case 4:
        if (prob(10)) M.visibleMessage(`<span class='danger'>${e(M.name)} buzzes.</span>`, "<span class='userdanger'>Your stomach buzzes violently!</span>");
        if (prob(5)) chat(M, "<span class='danger'>You feel something moving in your throat.</span>");
        if (prob(1)) {
          M.visibleMessage(`<span class='danger'>${e(M.name)} coughs up a swarm of bees!</span>`, "<span class='userdanger'>You cough up a swarm of bees!</span>");
          world.spawn("/mob/living/simple_animal/hostile/poison/bees", M.getTurf());
        }
        break;
    }
  }
}

/** Brainrot: the brain cells die */
class Brainrot extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    const brain = (n: number) => M.adjustBrainLoss(Math.min(n, Math.max(0, 170 - M.brainLoss)));
    switch (this.stage) {
      case 2:
        if (prob(2)) M.emote("blink");
        if (prob(2)) M.emote("yawn");
        if (prob(2)) chat(M, "<span class='danger'>You don't feel like yourself.</span>");
        if (prob(5)) brain(1);
        break;
      case 3:
        if (prob(2)) M.emote("stare");
        if (prob(2)) M.emote("drool");
        if (prob(10)) {
          brain(2);
          if (prob(2)) chat(M, "<span class='danger'>Your try to remember something important...but can't.</span>");
        }
        break;
      case 4:
        if (prob(2)) M.emote("stare");
        if (prob(2)) M.emote("drool");
        if (prob(15)) {
          brain(3);
          if (prob(2)) chat(M, "<span class='danger'>Strange buzzing fills your head, removing all thoughts.</span>");
        }
        if (prob(3)) {
          chat(M, "<span class='danger'>You lose consciousness...</span>");
          M.visibleMessage(`<span class='warning'>${e(M.name)} suddenly collapses!</span>`, "<span class='userdanger'>You suddenly collapse!</span>");
          M.unconscious(rand(100, 200));
          if (prob(1)) M.emote("snore");
        }
        if (prob(15)) M.stuttering += 3;
        break;
    }
  }
}

/** The common cold: rest helps, and left alone it can become the flu */
class Cold extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    const symptoms = () => {
      if (prob(1)) M.emote("sneeze");
      if (prob(1)) M.emote("cough");
      if (prob(1)) chat(M, "<span class='danger'>Your throat feels sore.</span>");
      if (prob(1)) chat(M, "<span class='danger'>Mucous runs down the back of your throat.</span>");
    };
    switch (this.stage) {
      case 2:
        if (notStanding(M) && prob(40)) return this.feelBetter(M);
        if (prob(1) && prob(5)) return this.feelBetter(M);
        symptoms();
        break;
      case 3:
        if (notStanding(M) && prob(25)) return this.feelBetter(M);
        if (prob(1) && prob(1)) return this.feelBetter(M);
        symptoms();
        if (prob(1) && prob(50) && !resistancesOf(M).has("/datum/disease/flu")) {
          forceContractDisease(M, makeDisease("/datum/disease/flu"), false);
          this.cure();
        }
        break;
    }
  }
  feelBetter(M: Living) {
    chat(M, "<span class='notice'>You feel better.</span>");
    this.cure();
  }
}

/** ICE9 cold: the host slows as if freezing */
class Cold9 extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        M.bodytemperature -= 10;
        if (prob(1) && prob(10)) {
          chat(M, "<span class='notice'>You feel better.</span>");
          return this.cure();
        }
        if (prob(1)) M.emote("sneeze");
        if (prob(1)) M.emote("cough");
        if (prob(1)) chat(M, "<span class='danger'>Your throat feels sore.</span>");
        if (prob(5)) chat(M, "<span class='danger'>You feel stiff.</span>");
        break;
      case 3:
        M.bodytemperature -= 20;
        if (prob(1)) M.emote("sneeze");
        if (prob(1)) M.emote("cough");
        if (prob(1)) chat(M, "<span class='danger'>Your throat feels sore.</span>");
        if (prob(10)) chat(M, "<span class='danger'>You feel stiff.</span>");
        break;
    }
  }
}

/** Cellular Degeneration: clone damage until the skin turns to dust */
class Decloning extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (M.stat === Stat.Dead) return this.cure();
    const brain = (n: number) => M.adjustBrainLoss(Math.min(n, Math.max(0, 170 - M.brainLoss)));
    switch (this.stage) {
      case 2:
        if (prob(2)) M.emote("itch");
        if (prob(2)) M.emote("yawn");
        break;
      case 3:
        if (prob(2)) M.emote("itch");
        if (prob(2)) M.emote("drool");
        if (prob(3)) M.adjustCloneLoss(1);
        if (prob(2)) chat(M, "<span class='danger'>Your skin feels strange.</span>");
        break;
      case 4:
        if (prob(2)) M.emote("itch");
        if (prob(2)) M.emote("drool");
        if (prob(5)) {
          brain(1);
          M.adjustCloneLoss(2);
        }
        if (prob(15)) M.stuttering += 3;
        break;
      case 5:
        if (prob(2)) M.emote("itch");
        if (prob(2)) M.emote("drool");
        if (prob(5)) chat(M, "<span class='danger'>Your skin starts degrading!</span>");
        if (prob(10)) {
          M.adjustCloneLoss(5);
          brain(2);
        }
        if (M.cloneLoss >= 100) {
          M.visibleMessage(`<span class='danger'>${e(M.name)} skin turns to dust!</span>`, "<span class='boldwarning'>Your skin turns to dust!</span>");
          M.dust();
        }
        break;
    }
  }
}

/** Space Retrovirus: it carries the first host's DNA and transplants it into everyone it reaches */
class DnaSpread extends Disease {
  originalDna: Record<string, unknown> | null = null;
  transformed = false;
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!(M instanceof Human)) return void this.cure();
    const spTraits = (resolvedVars(M.speciesPath() ?? "/datum/species").speciesTraits as unknown[] | undefined) ?? [];
    if (spTraits.includes(define<number>("NOTRANSSTING")) || spTraits.includes(define<number>("NO_DNA_COPY"))) return void this.cure();
    if (!this.strainData.dna) {
      this.strainData.dna = dnaSnapshot(M);
      this.carrier = true;
      this.stage = 4;
      return;
    }
    switch (this.stage) {
      case 2:
        // Pretends to be a cold, to give it time to spread
        if (prob(8)) M.emote("sneeze");
        if (prob(8)) M.emote("cough");
        if (prob(1)) {
          chat(M, "<span class='danger'>Your muscles ache.</span>");
          if (prob(20)) M.adjustBruteLoss(1);
        }
        if (prob(1)) {
          chat(M, "<span class='danger'>Your stomach hurts.</span>");
          if (prob(20)) M.adjustToxLoss(2);
        }
        break;
      case 4:
        if (!this.transformed && !this.carrier) {
          this.originalDna = dnaSnapshot(M);
          chat(M, "<span class='danger'>You don't feel like yourself..</span>");
          applyDna(M, this.strainData.dna as Record<string, unknown>);
          this.transformed = true;
          // Just chill out at stage four
          this.carrier = true;
        }
        break;
    }
  }
  override destroy() {
    const M = this.affectedMob;
    if (this.originalDna && this.transformed && M instanceof Human) {
      applyDna(M, this.originalDna);
      chat(M, "<span class='notice'>You feel more like yourself.</span>");
    }
    super.destroy();
  }
}
/** A human's identity as dna/transfer_identity() carries it: name, blood, looks and species */
function dnaSnapshot(H: Human): Record<string, unknown> {
  return { realName: H.realName, bloodType: H.bloodType, species: H.speciesId, features: { ...H.features }, hairColor: H.hairColor, eyeColor: H.eyeColor, skinTone: H.skinTone, gender: H.gender, mutantColor: H.mutantColor };
}
function applyDna(H: Human, dna: Record<string, unknown>) {
  if (dna.species && dna.species !== H.speciesId) H.setSpecies(String(dna.species));
  H.realName = String(dna.realName ?? H.realName);
  H.bloodType = String(dna.bloodType ?? H.bloodType);
  H.features = { ...(dna.features as Record<string, string>) };
  H.hairColor = String(dna.hairColor ?? H.hairColor);
  H.eyeColor = String(dna.eyeColor ?? H.eyeColor);
  H.skinTone = String(dna.skinTone ?? H.skinTone);
  H.mutantColor = (dna.mutantColor as string | null) ?? H.mutantColor;
  H.updateName();
  H.updateIcon();
}

/** Fake GBS: every bit as frightening as the real thing, and harmless */
class FakeGbs extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(1)) M.emote("sneeze");
        break;
      case 3:
        if (prob(5)) M.emote("cough");
        else if (prob(5)) M.emote("gasp");
        if (prob(10)) chat(M, "<span class='danger'>You're starting to feel very weak...</span>");
        break;
      case 4:
      case 5:
        if (prob(10)) M.emote("cough");
        break;
    }
  }
}

/** The flu: lying down helps */
class Flu extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (this.stage !== 2 && this.stage !== 3) return;
    if (notStanding(M) && prob(this.stage === 2 ? 20 : 15)) {
      chat(M, "<span class='notice'>You feel better.</span>");
      this.stage--;
      return;
    }
    if (prob(1)) M.emote("sneeze");
    if (prob(1)) M.emote("cough");
    if (prob(1)) {
      chat(M, "<span class='danger'>Your muscles ache.</span>");
      if (prob(20)) M.adjustBruteLoss(1);
    }
    if (prob(1)) {
      chat(M, "<span class='danger'>Your stomach hurts.</span>");
      if (prob(20)) M.adjustToxLoss(1);
    }
  }
}

/** The Spanish inquisition flu: heretics burn */
class FluSpanish extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (this.stage !== 2 && this.stage !== 3) return;
    M.bodytemperature += this.stage === 2 ? 10 : 20;
    if (prob(5)) M.emote("sneeze");
    if (prob(5)) M.emote("cough");
    if (prob(this.stage === 2 ? 1 : 5)) {
      chat(M, "<span class='danger'>You're burning in your own skin!</span>");
      M.adjustFireLoss(5);
    }
  }
}

/** Invasive Gastrolosis: snail eyes, a shell, a snail's tongue, and then a snail */
class Gastrolosis extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!(M instanceof Human)) return;
    if (M.speciesId === "snail") return void this.cure();
    const lube = (ds: number) => {
      const T = M.getTurf();
      if (T instanceof OpenTurf) T.makeWet(2, ds);
    };
    switch (this.stage) {
      case 2:
        if (prob(2)) M.emote("gag");
        if (prob(1)) lube(40);
        break;
      case 3:
        if (prob(5)) M.emote("gag");
        if (prob(5)) lube(100);
        break;
      case 4: {
        const organOf = (path: string) => M.contents.find((o) => o.isType(path) && (o as Atom & { owner?: unknown }).owner === M);
        const eyes = organOf("/obj/item/organ/eyes/snail");
        if (!eyes && prob(5)) {
          world.events.emit("insertOrganPath", M, "/obj/item/organ/eyes/snail");
          M.visibleMessage(`<span class='warning'>${e(M.name)}'s eyes fall out, with snail eyes taking its place!</span>`, "<span class='userdanger'>You scream in pain as your eyes are pushed out by your new snail eyes!</span>");
          M.emote("scream");
          return;
        }
        let shell: Item | null | undefined = M.slots.back;
        if (!shell?.isType("/obj/item/storage/backpack/snail")) shell = null;
        if (!shell && prob(5)) {
          const old = M.slots.back;
          if (!old || M.dropItem(old)) {
            M.equipToSlot(world.spawn<Item>("/obj/item/storage/backpack/snail", M), "back");
            M.visibleMessage(`<span class='warning'>${e(M.name)} grows a grotesque shell on their back!</span>`, "<span class='userdanger'>You scream in pain as a shell pushes itself out from under your skin!</span>");
            M.emote("scream");
            return;
          }
        }
        const tongue = organOf("/obj/item/organ/tongue/snail");
        if (!tongue && prob(5)) {
          world.events.emit("insertOrganPath", M, "/obj/item/organ/tongue/snail");
          chat(M, "<span class='userdanger'>You feel your speech slow down</span>");
          return;
        }
        if (shell && eyes && tongue && prob(5)) {
          M.setSpecies("snail");
          M.visibleMessage(`<span class='warning'>${e(M.name)} turns into a snail!</span>`, "<span class='boldnotice'>You turned into a snail person! You feel an urge to cccrrraaawwwlll...</span>");
          return void this.cure();
        }
        if (prob(10)) M.emote("gag");
        if (prob(10)) lube(100);
        break;
      }
    }
  }
  override cure(addResistance = true) {
    const H = this.affectedMob;
    super.cure(addResistance);
    // Undo the snail changes, if it didn't finish them
    if (!(H instanceof Human) || H.speciesId === "snail") return;
    const v = resolvedVars(H.speciesPath() ?? "/datum/species");
    if (H.contents.some((o) => o.isType("/obj/item/organ/tongue/snail"))) world.events.emit("insertOrganPath", H, pathOf(v.mutanttongue) ?? "/obj/item/organ/tongue");
    if (H.contents.some((o) => o.isType("/obj/item/organ/eyes/snail"))) world.events.emit("insertOrganPath", H, pathOf(v.mutanteyes) ?? "/obj/item/organ/eyes");
    const bag = H.slots.back;
    if (bag?.isType("/obj/item/storage/backpack/snail")) {
      for (const I of [...bag.contents]) (I as Item).forceMove(H.getTurf());
      H.unequip(bag, true);
      bag.qdel();
    }
  }
}

/** GBS: the body tears itself apart */
class Gbs extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(5)) M.emote("cough");
        break;
      case 3:
        if (prob(5)) M.emote("gasp");
        if (prob(10)) chat(M, "<span class='danger'>Your body hurts all over!</span>");
        break;
      case 4:
        chat(M, "<span class='userdanger'>Your body feels as if it's trying to rip itself apart!</span>");
        if (prob(50)) M.gib();
        break;
    }
  }
}

/** Myocardial Infarction: a heart attack, coming on by stages */
class HeartFailure extends Disease {
  sound = false;
  override copy() {
    const D = super.copy() as HeartFailure;
    D.sound = this.sound;
    return D;
  }
  override stageAct() {
    super.stageAct();
    const H = this.affectedMob;
    if (!(H instanceof Carbon)) return void this.cure();
    const heart = H.contents.find((o) => o.isType("/obj/item/organ/heart") && (o as Atom & { owner?: unknown }).owner === H);
    const can = { ok: false };
    world.events.emit("canHeartattack", H, can);
    if (!heart || !can.ok) return void this.cure();
    if (this.stage <= 2) {
      if (prob(2)) chat(H, `<span class='warning'>You feel ${pick(["discomfort", "pressure", "a burning sensation", "pain"])} in your chest.</span>`);
      if (prob(2)) {
        chat(H, "<span class='warning'>You feel dizzy.</span>");
        H.confused += 6;
      }
      if (prob(3)) chat(H, `<span class='warning'>You feel ${pick(["full", "nauseated", "sweaty", "weak", "tired", "short on breath", "uneasy"])}.</span>`);
    } else if (this.stage <= 4) {
      if (!this.sound) {
        H.client?.sendSound({ file: "sound/health/slowbeat.ogg", volume: 40, channel: "heartbeat" });
        this.sound = true;
      }
      if (prob(3)) {
        chat(H, "<span class='danger'>You feel a sharp pain in your chest!</span>");
        if (prob(25)) H.vomit(95);
        H.emote("cough");
        H.paralyze(40);
        H.losebreath += 4;
      }
      if (prob(3)) {
        chat(H, "<span class='danger'>You feel very weak and dizzy...</span>");
        H.confused += 8;
        H.adjustStaminaLoss(40);
        H.emote("cough");
      }
    } else {
      H.client?.sendSound({ file: "", volume: 0, channel: "heartbeat", stop: true });
      H.client?.sendSound({ file: "sound/effects/singlebeat.ogg", volume: 100 });
      if (H.stat === Stat.Conscious) H.visibleMessage(`<span class='danger'>${e(H.name)} clutches at their chest as if their heart is stopping!</span>`, "<span class='userdanger'>You feel a terrible pain in your chest, as if your heart has stopped!</span>");
      H.adjustStaminaLoss(60);
      world.events.emit("setHeartattack", H, true);
      // A final chance to shock the heart before losing consciousness
      H.reagents.add("/datum/reagent/medicine/corazone", 3);
      this.cure();
    }
  }
}

/** Magnitis: a body that behaves like a magnet */
class Magnitis extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    const pull = (range: number, maxIter: number) => {
      for (const A of [...world.inRange(M, range)]) {
        if (A === M || A.isTurf()) continue;
        const movable = A as Atom & { anchored?: boolean; flags1?: number; step?(d: number): boolean; forceMove?(t: Atom): boolean };
        const isSilicon = A.isType("/mob/living/silicon") && !A.isType("/mob/living/silicon/ai");
        const conductive = A.isType("/obj") && !movable.anchored && !!((movable.flags1 ?? 0) & (1 << 5));
        if (!conductive && !isSilicon) continue;
        for (let i = 0, n = rand(1, maxIter); i < n; i++) stepTowards(movable, M);
      }
    };
    switch (this.stage) {
      case 2:
        if (prob(2)) chat(M, "<span class='danger'>You feel a slight shock course through your body.</span>");
        if (prob(2)) pull(2, 1);
        break;
      case 3:
        if (prob(2)) chat(M, "<span class='danger'>You feel a strong shock course through your body.</span>");
        if (prob(2)) chat(M, "<span class='danger'>You feel like clowning around.</span>");
        if (prob(4)) pull(4, 2);
        break;
      case 4:
        if (prob(2)) chat(M, "<span class='danger'>You feel a powerful shock course through your body.</span>");
        if (prob(2)) chat(M, "<span class='danger'>You query upon the nature of miracles.</span>");
        if (prob(8)) pull(6, 3);
        break;
    }
  }
}
function stepTowards(A: Atom & { forceMove?(t: Atom): boolean }, to: Atom) {
  const t = A.getTurf();
  const target = to.getTurf();
  if (!t || !target || t === target) return;
  const next = world.turfAt(t.x + Math.sign(target.x - t.x), t.y + Math.sign(target.y - t.y), t.z);
  if (next && !next.density && !next.contents.some((c) => c.density)) A.forceMove?.(next);
}

/** Parrot Possession: the vengeful spirit of a parrot speaks through its host */
class ParrotPossession extends Disease {
  parrot: (Living & { speakChance?: number; speechBuffer?: string[] }) | null = null;
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (!this.parrot || this.parrot.loc !== M) return void this.cure();
    if (prob(this.parrot.speakChance ?? 0) && this.parrot.speechBuffer?.length) say(M, pick(this.parrot.speechBuffer));
  }
  override cure(addResistance = true) {
    const M = this.affectedMob;
    if (M && this.parrot && this.parrot.loc === M) {
      this.parrot.forceMove(M.getTurf()!);
      M.visibleMessage(`<span class='danger'>${e(this.parrot.name)} is violently driven out of ${e(M.name)}!</span>`, `<span class='userdanger'>${e(this.parrot.name)} bursts out of your chest!</span>`);
    }
    super.cure(addResistance);
  }
}

/** Pierrot's Throat: HONK */
class PierrotThroat extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 1:
        if (prob(10)) chat(M, "<span class='danger'>You feel a little silly.</span>");
        break;
      case 2:
        if (prob(10)) chat(M, "<span class='danger'>You start seeing rainbows.</span>");
        break;
      case 3:
        if (prob(10)) chat(M, "<span class='danger'>Your thoughts are interrupted by a loud <b>HONK!</b></span>");
        break;
      case 4:
        if (prob(5)) say(M, pick(["HONK!", "Honk!", "Honk.", "Honk?", "Honk!!", "Honk?!", "Honk..."]));
        break;
    }
  }
  /** handle_speech() on COMSIG_MOB_SAY: words become HONK */
  handleSpeech(args: { message: string; spans: string[] }) {
    const split = args.message.split(" ");
    let applied = 0;
    for (let i = 0; i < split.length; i++) {
      if (!prob(3 * this.stage)) continue;
      if (/[*;:]/.test(split[i])) continue;
      split[i] = "HONK";
      if (applied++ > this.stage) break;
    }
    if (applied && !args.spans.includes("clown")) args.spans.push("clown");
    args.message = split.join(" ");
  }
}
world.events.on("mobSay", (m: Living, args: { message: string; spans: string[] }) => {
  if (!(m instanceof Living)) return;
  for (const D of diseasesOf(m)) if (D instanceof PierrotThroat) D.handleSpeech(args);
});

/** Retrovirus: scrambles its host's DNA. Rest or mutadone */
class DnaRetrovirus extends Disease {
  restcure = false;
  constructor(path?: string) {
    super(path);
    this.agent = `Virus class ${pick(["A", "B", "C", "D", "E", "F"])}${pick(["A", "B", "C", "D", "E", "F"])}-${rand(50, 300)}`;
    if (prob(40)) this.cures = ["/datum/reagent/medicine/mutadone"];
    else this.restcure = true;
  }
  override copy() {
    const D = super.copy() as DnaRetrovirus;
    D.restcure = this.restcure;
    D.agent = this.agent;
    return D;
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    const rest = (chance: number) => {
      if (this.restcure && notStanding(M) && prob(chance)) {
        chat(M, "<span class='notice'>You feel better.</span>");
        this.cure();
        return true;
      }
      return false;
    };
    const scramble = (min: number, max: number) => world.events.emit("scrambleDna", M, prob(50), rand(min, max));
    switch (this.stage) {
      case 1:
        if (rest(30)) return;
        if (prob(8)) chat(M, "<span class='danger'>Your head hurts.</span>");
        if (prob(9)) chat(M, "You feel a tingling sensation in your chest.");
        if (prob(9)) chat(M, "<span class='danger'>You feel angry.</span>");
        break;
      case 2:
        if (rest(20)) return;
        if (prob(8)) chat(M, "<span class='danger'>Your skin feels loose.</span>");
        if (prob(10)) chat(M, "You feel very strange.");
        if (prob(4)) {
          chat(M, "<span class='danger'>You feel a stabbing pain in your head!</span>");
          M.unconscious(40);
        }
        if (prob(4)) chat(M, "<span class='danger'>Your stomach churns.</span>");
        break;
      case 3:
        if (rest(20)) return;
        if (prob(10)) chat(M, "<span class='danger'>Your entire body vibrates.</span>");
        if (prob(35)) scramble(15, 45);
        break;
      case 4:
        if (rest(5)) return;
        if (prob(60)) scramble(50, 75);
        break;
    }
  }
}

/** The Rhumba Beat: chick chicky boom */
class RhumbaBeat extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (M.ckey === "rosham") return void this.cure();
    switch (this.stage) {
      case 2:
        if (prob(45)) M.adjustFireLoss(5);
        if (prob(1)) chat(M, "<span class='danger'>You feel strange...</span>");
        break;
      case 3:
        if (prob(5)) chat(M, "<span class='danger'>You feel the urge to dance...</span>");
        else if (prob(5)) M.emote("gasp");
        else if (prob(10)) chat(M, "<span class='danger'>You feel the need to chick chicky boom...</span>");
        break;
      case 4:
        if (prob(20)) {
          if (prob(50)) {
            M.adjustFireStacks(2);
            M.igniteMob();
          } else {
            M.emote("gasp");
            chat(M, "<span class='danger'>You feel a burning beat inside...</span>");
          }
        }
        break;
      case 5:
        chat(M, "<span class='danger'>Your body is unable to contain the Rhumba Beat...</span>");
        // As strong as a level one fireball
        if (prob(50)) explosion(M.getTurf(), -1, 0, 2, 3, false, false, 2);
        break;
    }
  }
}

/** Fungal tuberculosis: the lungs give out */
class Tuberculosis extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(2)) {
          M.emote("cough");
          chat(M, "<span class='danger'>Your chest hurts.</span>");
        }
        if (prob(2)) chat(M, "<span class='danger'>Your stomach violently rumbles!</span>");
        if (prob(5)) chat(M, "<span class='danger'>You feel a cold sweat form.</span>");
        break;
      case 4:
        if (prob(2)) {
          chat(M, "<span class='userdanger'>You see four of everything</span>");
          M.dizziness = Math.max(M.dizziness, 5);
        }
        if (prob(2)) {
          chat(M, "<span class='danger'>You feel a sharp pain from your lower chest!</span>");
          M.adjustOxyLoss(5);
          M.emote("gasp");
        }
        if (prob(10)) {
          chat(M, "<span class='danger'>You feel air escape from your lungs painfully.</span>");
          M.adjustOxyLoss(25);
          M.emote("gasp");
        }
        break;
      case 5:
        if (prob(2)) {
          chat(M, `<span class='userdanger'>${pick(["You feel your heart slowing...", "You relax and slow your heartbeat."])}</span>`);
          M.adjustStaminaLoss(70);
        }
        if (prob(10)) {
          M.adjustStaminaLoss(100);
          M.visibleMessage(`<span class='warning'>${e(M.name)} faints!</span>`, "<span class='userdanger'>You surrender yourself and feel at peace...</span>");
          M.sleeping(M.amountSleeping() + 100);
        }
        if (prob(2)) {
          chat(M, "<span class='userdanger'>You feel your mind relax and your thoughts drift!</span>");
          M.confused = Math.min(100, M.confused + 8);
        }
        if (prob(10)) (M as Living & { vomit?(n: number): void }).vomit?.(20);
        if (prob(3) && M instanceof Human) {
          chat(M, `<span class='warning'><i>${pick(["Your stomach silently rumbles...", "Your stomach seizes up and falls limp, muscles dead and lifeless.", "You could eat a crayon"])}</i></span>`);
          M.overeatduration = Math.max(M.overeatduration - 100, 0);
          M.nutrition = Math.max(0, M.nutrition - 100);
        }
        if (prob(15)) {
          chat(M, `<span class='danger'>${pick(["You feel uncomfortably hot...", "You feel like unzipping your jumpsuit", "You feel like taking off some clothes..."])}</span>`);
          M.bodytemperature += 40;
        }
        break;
    }
  }
}

/** Wizarditis: the host thinks they're a wizard, dresses like one, and may even teleport */
class Wizarditis extends Disease {
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(1) && prob(50)) say(M, pick(["You shall not pass!", "Expeliarmus!", "By Merlins beard!", "Feel the power of the Dark Side!"]));
        if (prob(1) && prob(50)) chat(M, `<span class='danger'>You feel ${pick(["that you don't have enough mana", "that the winds of magic are gone", "an urge to summon familiar"])}.</span>`);
        break;
      case 3:
        if (prob(1) && prob(50)) say(M, pick(["NEC CANTIO!", "AULIE OXIN FIERA!", "STI KALY!", "TARCOL MINTI ZHERI!"]));
        if (prob(1) && prob(50)) chat(M, `<span class='danger'>You feel ${pick(["the magic bubbling in your veins", "that this location gives you a +1 to INT", "an urge to summon familiar"])}.</span>`);
        break;
      case 4:
        if (prob(1)) {
          say(M, pick(["NEC CANTIO!", "AULIE OXIN FIERA!", "STI KALY!", "EI NATH!"]));
          return;
        }
        if (prob(1) && prob(50)) {
          chat(M, `<span class='danger'>You feel ${pick(["the tidal wave of raw power building inside", "that this location gives you a +2 to INT and +1 to WIS", "an urge to teleport"])}.</span>`);
          this.spawnWizardClothes(50);
        }
        if (prob(1) && prob(1)) this.teleport();
        break;
    }
  }
  spawnWizardClothes(chance = 0) {
    const M = this.affectedMob;
    if (M instanceof Human) {
      const swap = (slot: "head" | "wear_suit" | "shoes", path: string) => {
        const cur = M.slots[slot];
        if (cur?.isType(path)) return;
        if (cur && !M.dropItem(cur)) cur.qdel();
        M.equipToSlot(world.spawn<Item>(path, M), slot);
      };
      if (prob(chance)) return swap("head", "/obj/item/clothing/head/wizard");
      if (prob(chance)) return swap("wear_suit", "/obj/item/clothing/suit/wizrobe");
      if (prob(chance)) return swap("shoes", "/obj/item/clothing/shoes/sandal/magic");
    } else if (M && prob(chance)) {
      const S = world.spawn<Item>("/obj/item/staff", M);
      if (!M.putInHands(S)) S.qdel();
    }
  }
  teleport() {
    const M = this.affectedMob;
    const here = M?.getTurf();
    if (!M || !here) return;
    const areas = new Map<string, import("../../engine/turf").Turf[]>();
    for (const T of world.turfsInRange(here, 80)) {
      const A = T.area;
      if (!A || A.type.startsWith("/area/space") || T.isType("/turf/open/space") || T.density) continue;
      if (T.contents.some((o) => o.isType("/obj") && o.density)) continue;
      let l = areas.get(A.type);
      if (!l) areas.set(A.type, (l = []));
      l.push(T);
    }
    if (!areas.size) return;
    const type = pick([...areas.keys()]);
    const L = areas.get(type)!;
    say(M, `SCYAR NILA ${String(L[0].area?.name ?? "").toUpperCase()}!`);
    M.forceMove(pick(L));
  }
}

// ---- making diseases by type ----

const CLASSES: Record<string, new (path?: string) => Disease> = {
  "/datum/disease/anxiety": Anxiety,
  "/datum/disease/appendicitis": Appendicitis,
  "/datum/disease/beesease": Beesease,
  "/datum/disease/brainrot": Brainrot,
  "/datum/disease/cold": Cold,
  "/datum/disease/cold9": Cold9,
  "/datum/disease/decloning": Decloning,
  "/datum/disease/dnaspread": DnaSpread,
  "/datum/disease/fake_gbs": FakeGbs,
  "/datum/disease/flu": Flu,
  "/datum/disease/fluspanish": FluSpanish,
  "/datum/disease/gastrolosis": Gastrolosis,
  "/datum/disease/gbs": Gbs,
  "/datum/disease/heart_failure": HeartFailure,
  "/datum/disease/magnitis": Magnitis,
  "/datum/disease/parrot_possession": ParrotPossession,
  "/datum/disease/pierrot_throat": PierrotThroat,
  "/datum/disease/dna_retrovirus": DnaRetrovirus,
  "/datum/disease/rhumba_beat": RhumbaBeat,
  "/datum/disease/tuberculosis": Tuberculosis,
  "/datum/disease/wizarditis": Wizarditis,
};
/** Other modules register their disease classes (virology's advance diseases, the transformations) */
export function registerDiseaseClass(path: string, C: new (path?: string) => Disease) {
  CLASSES[path] = C;
}

/** new path(): a disease of a type, or of the nearest registered ancestor */
export function makeDisease(path: string): Disease {
  let p = path;
  while (p && !CLASSES[p]) p = p.slice(0, p.lastIndexOf("/"));
  const C = CLASSES[p] ?? Disease;
  return new C(path);
}

// ---- the table diseases: diseases defined as stages of symptoms (the transformations and the vm additions) ----

type Spread = "airborne" | "contact" | "blood" | "none";
export interface Symptom {
  /** Chance per disease tick (every two seconds) */
  chance: number;
  msg?: string;
  emote?: string;
  effect?(m: Living): void;
}
export interface DiseaseDef {
  id: string;
  name: string;
  agent: string;
  desc: string;
  severity: string;
  cureText: string;
  cures: string[];
  maxStages: number;
  stageProb: number;
  spread: Spread;
  selfCure: number;
  /** Symptoms by stage (index 0 is stage 1); each stage also has the ones below it */
  symptoms: Symptom[][];
  hidden?: boolean;
  symptomPaths?: string[];
}
const DEFS = new Map<string, DiseaseDef>();
/** Register a table disease (virology's engineered diseases, the sentient disease) */
export function registerDisease(d: DiseaseDef) {
  DEFS.set(d.id, d);
}
export function diseaseDef(id: string): DiseaseDef | null {
  return DEFS.get(id) ?? null;
}
const BUILDERS: (() => void)[] = [];
/** A table disease whose original vars (name, cures, stages) come from the typetree datum at `path` */
export function defineDisease(d: Partial<DiseaseDef> & { id: string; symptoms: Symptom[][] }, path = `/datum/disease/${d.id}`) {
  const build = () => {
    const v = typeExists(path) ? resolvedVars(path) : {};
    DEFS.set(d.id, {
      name: String(v.name ?? d.id),
      agent: String(v.agent ?? "unknown"),
      desc: String(v.desc ?? ""),
      severity: String(v.severity ?? "Minor"),
      cureText: String(v.cureText ?? "Unknown"),
      cures: listOf(v.cures),
      maxStages: Number(v.maxStages ?? d.symptoms.length),
      stageProb: Number(v.stageProb ?? 4),
      spread: "airborne",
      selfCure: 0,
      ...d,
    });
  };
  build();
  BUILDERS.push(build);
}
/** Called at boot after the typetree loads */
export function loadDiseaseVars() {
  for (const b of BUILDERS) b();
  return BUILDERS.length;
}

const SPREAD_FLAGS: Record<Spread, number> = {
  airborne: DISEASE_SPREAD_BLOOD | DISEASE_SPREAD_CONTACT_FLUIDS | DISEASE_SPREAD_CONTACT_SKIN | DISEASE_SPREAD_AIRBORNE,
  contact: DISEASE_SPREAD_BLOOD | DISEASE_SPREAD_CONTACT_FLUIDS | DISEASE_SPREAD_CONTACT_SKIN,
  blood: DISEASE_SPREAD_BLOOD,
  none: DISEASE_SPREAD_NON_CONTAGIOUS,
};
/** A disease from a table definition */
export class TableDisease extends Disease {
  table: DiseaseDef;
  constructor(table: DiseaseDef) {
    super(`/datum/disease/${table.id}`);
    this.table = table;
    this.name = table.name;
    this.agent = table.agent;
    this.desc = table.desc;
    this.severity = table.severity;
    this.cureText = table.cureText;
    this.cures = [...table.cures];
    this.maxStages = table.maxStages;
    this.stageProb = table.stageProb;
    this.spreadFlags = SPREAD_FLAGS[table.spread];
    this.spreadText = { airborne: "Airborne", contact: "On contact", blood: "Blood", none: "None" }[table.spread];
    if (table.hidden) this.visibilityFlags |= HIDDEN_SCANNER;
    this.bypassesImmunity = true;
  }
  override get id() {
    return this.table.id;
  }
  /** The symptom paths of an engineered table disease */
  get symptomPaths(): string[] {
    return this.table.symptomPaths ?? [];
  }
  override copy(): Disease {
    const D = new TableDisease(this.table);
    D.carrier = this.carrier;
    return D;
  }
  override getDiseaseId() {
    return `/datum/disease/${this.table.id}`;
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M || this.carrier) return;
    if (this.stage === 1 && this.table.selfCure && prob(this.table.selfCure)) return void this.cure();
    for (let s = 0; s < Math.min(this.stage, this.table.symptoms.length); s++) {
      for (const sym of this.table.symptoms[s]) {
        if (!prob(sym.chance)) continue;
        if (sym.msg) chat(M, `<span class='warning'>${sym.msg}</span>`);
        if (sym.emote) M.emote(sym.emote, false);
        sym.effect?.(M);
      }
    }
  }
}

// ---- the old id-based helpers, kept for the code that infects and cures by name ----

/** A disease by id: a table disease, or a /datum/disease type */
export function diseaseById(id: string): Disease | null {
  const t = DEFS.get(id);
  if (t) return new TableDisease(t);
  const path = id.startsWith("/datum/disease") ? id : `/datum/disease/${id}`;
  if (CLASSES[path] || typeExists(path)) return makeDisease(path);
  return null;
}

/** ForceContractDisease() by id; `bypassImmunity` for conditions that aren't viruses */
export function infect(m: Living, id: string | Disease, bypassImmunity = false): boolean {
  const D = typeof id === "string" ? diseaseById(id) : id;
  if (!D) return false;
  if (bypassImmunity) D.bypassesImmunity = true;
  return forceContractDisease(m, D, typeof id !== "string");
}

/** Cure a mob of a disease by id, or of everything */
export function cure(m: Living, id?: string) {
  for (const D of [...diseasesOf(m)]) if (!id || D.id === id) D.cure(false);
}

/** Kept for code that refers to an infection: a disease in a mob */
export type Infection = Disease;

world.events.on("healthScan", (m: Living, lines: string[]) => {
  for (const D of diseasesOf(m)) {
    if (D.visibilityFlags & HIDDEN_SCANNER) continue;
    lines.push(`<span class='alert'><b>Warning: ${e(D.form)} detected</b><br>Name: ${e(D.name)}.<br>Type: ${e(D.spreadText)}.<br>Stage: ${D.stage}/${D.maxStages}.<br>Possible Cure: ${e(D.cureText)}</span>`);
  }
});
world.events.on("roundStart", () => activeDiseases.clear());

// TR_KEEPVIRUS: a mob changing bodies (monkeyize, humanize) takes its diseases along
world.events.on("transferDiseases", (from: Living, to: Living) => {
  const list = diseasesOf(from);
  const dest = diseasesOf(to);
  for (const D of list.splice(0)) {
    dest.push(D);
    D.affectedMob = to;
  }
});

// carbon/attack_paw(): skin contact with a monkey's paw
world.events.on("pawContact", (C: Living, M: Living, exposed: boolean) => {
  if (exposed) for (const D of [...diseasesOf(C)]) if (D.spreadFlags & DISEASE_SPREAD_CONTACT_SKIN && prob(85)) contactContractDisease(M, D);
  for (const D of [...diseasesOf(M)]) if (D.spreadFlags & DISEASE_SPREAD_CONTACT_SKIN) contactContractDisease(C, D);
});

// carbon/attack_paw(): a successful monkey bite passes on every disease the monkey has
world.events.on("monkeyBite", (M: Living, target: Living) => {
  if (!(target instanceof Living)) return;
  for (const D of [...diseasesOf(M)]) forceContractDisease(target, D);
});

// blood/reaction_mob(): viruses in blood that touches someone, or is drunk or injected
world.events.on("bloodViruses", (m: Living, method: number, viruses: unknown[]) => {
  for (const v of viruses ?? []) {
    const D = typeof v === "string" ? diseaseById(v) : v instanceof Disease ? v : null;
    if (!D) continue;
    if (D.spreadFlags & (DISEASE_SPREAD_SPECIAL | DISEASE_SPREAD_NON_CONTAGIOUS)) continue;
    // TOUCH and VAPOR are 1 and 3
    if ((method === 1 || method === 3) && D.spreadFlags & DISEASE_SPREAD_CONTACT_FLUIDS) contactContractDisease(m, D);
    else forceContractDisease(m, D);
  }
});

/** The china virus (feature list): a preserved sample of the virus that locked down old earth */
// todo: make this better
defineDisease({
  id: "ancient_coronavirus",
  name: "Ancient Coronavirus",
  agent: "SARS-CoV-2 (Preserved Sol Strain)",
  desc: "An ancient virus from the early 21st century that once locked down nearly the entire world of old Earth.",
  severity: "Medium",
  cureText: "Spaceacillin",
  cures: ["/datum/reagent/medicine/spaceacillin"],
  maxStages: 4,
  stageProb: 3,
  spread: "airborne",
  symptoms: [
    [{ chance: 6, emote: "cough" }],
    [{ chance: 6, emote: "cough" }, { chance: 4, msg: "You feel feverish.", effect: (m) => (m.bodytemperature += 4) }],
    [{ chance: 4, msg: "Your food tastes like... nothing at all." }, { chance: 3, msg: "You feel exhausted.", effect: (m) => m.adjustStaminaLoss?.(10) }],
    [{ chance: 4, msg: "<span class='danger'>You can't catch your breath!</span>", effect: (m) => m.adjustOxyLoss(4) }],
  ],
});


/** Culture bottles: blood carrying a new disease of their spawned_disease type */
export class VirusBottle extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bottle";
  spawnedDisease: string | null = null;
  override initialize() {
    super.initialize();
    const sd = pathOf(this.spawnedDisease);
    if (!sd) return;
    const id = sd.replace("/datum/disease/", "");
    const virus = DEFS.has(id) ? diseaseById(id) : makeDisease(sd);
    if (virus) this.reagents.add("/datum/reagent/blood", 20, { viruses: [virus] });
  }
}

//todo: remove this garbage and clean up corona virus
const CHINA_VIRUS = "/obj/item/reagent_containers/glass/bottle/ancient_coronavirus";
defineType(CHINA_VIRUS, "/obj/item/reagent_containers/glass/bottle", {
  name: "Ancient Coronavirus culture bottle",
  desc: "A small, very old bottle stamped with faded biohazard warnings. Contains a preserved culture of the virus that locked down the whole world of old Earth back in the early 21st century. Someone at CentCom thought this was a good thing to ship to a space station.",
  spawnedDisease: "/datum/disease/ancient_coronavirus",
});
PACK_EXTRAS["/datum/supply_pack/medical/virus"] = [CHINA_VIRUS];

registerType("/obj/item/reagent_containers/glass/bottle", VirusBottle);
