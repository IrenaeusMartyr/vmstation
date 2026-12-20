// Advanced diseases (datums/diseases/advance/advance.dm, presets.dm, symptoms/symptoms.dm). An engineered disease is
// a set of up to six symptoms; their stealth, resistance, stage speed and transmittability add up to the disease's
// properties, which decide how it spreads, how fast it progresses, whether scanners see it, and what cures it. Each
// symptom acts on its own delay, and many grow stronger past thresholds of those properties. The symptoms themselves
// are in symptoms.ts.
import { world } from "../../engine/world";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import type { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { pick, rand, prob, shuffle } from "../util";
import { REAGENTS } from "../reagents/holder";
import {
  Disease, diseasesOf, registerDiseaseClass, makeDisease, HIDDEN_SCANNER,
  DISEASE_SPREAD_NON_CONTAGIOUS, DISEASE_SPREAD_SPECIAL, DISEASE_SPREAD_BLOOD, DISEASE_SPREAD_CONTACT_FLUIDS, DISEASE_SPREAD_CONTACT_SKIN, DISEASE_SPREAD_AIRBORNE,
  DISEASE_SEVERITY_POSITIVE, DISEASE_SEVERITY_NONTHREAT, DISEASE_SEVERITY_MINOR, DISEASE_SEVERITY_MEDIUM, DISEASE_SEVERITY_HARMFUL, DISEASE_SEVERITY_DANGEROUS, DISEASE_SEVERITY_BIOHAZARD,
} from "./disease";

/** DISEASE_LIMIT: how many advanced diseases a mob can carry */
export const DISEASE_LIMIT = 1;
/** VIRUS_SYMPTOM_LIMIT */
export const VIRUS_SYMPTOM_LIMIT = 6;

/** advance_cures: by resistance level, from easy to hard */
export const ADVANCE_CURES: string[][] = [
  ["/datum/reagent/copper", "/datum/reagent/silver", "/datum/reagent/iodine", "/datum/reagent/iron", "/datum/reagent/carbon"],
  ["/datum/reagent/potassium", "/datum/reagent/consumable/ethanol", "/datum/reagent/lithium", "/datum/reagent/silicon", "/datum/reagent/bromine"],
  ["/datum/reagent/consumable/sodiumchloride", "/datum/reagent/consumable/sugar", "/datum/reagent/consumable/orangejuice", "/datum/reagent/consumable/tomatojuice", "/datum/reagent/consumable/milk"],
  ["/datum/reagent/medicine/spaceacillin", "/datum/reagent/medicine/salglu_solution", "/datum/reagent/medicine/epinephrine", "/datum/reagent/medicine/charcoal"],
  ["/datum/reagent/oil", "/datum/reagent/medicine/synaptizine", "/datum/reagent/medicine/mannitol", "/datum/reagent/drug/space_drugs", "/datum/reagent/cryptobiolin"],
  ["/datum/reagent/phenol", "/datum/reagent/medicine/inacusiate", "/datum/reagent/medicine/oculine", "/datum/reagent/medicine/antihol"],
  ["/datum/reagent/medicine/leporazine", "/datum/reagent/toxin/mindbreaker", "/datum/reagent/medicine/corazone"],
  ["/datum/reagent/pax", "/datum/reagent/drug/happiness", "/datum/reagent/medicine/ephedrine"],
  ["/datum/reagent/toxin/lipolicide", "/datum/reagent/medicine/sal_acid"],
  ["/datum/reagent/medicine/haloperidol", "/datum/reagent/drug/aranesp", "/datum/reagent/medicine/diphenhydramine"],
  ["/datum/reagent/medicine/modafinil", "/datum/reagent/toxin/anacea"],
];

// ---- symptoms.dm ----

/** SSdisease.list_symptoms: every symptom type, its index its id */
let SYMPTOM_TYPES: string[] | null = null;
export function symptomTypes(): string[] {
  SYMPTOM_TYPES ??= subtypesOf("/datum/symptom").filter((p) => p !== "/datum/symptom");
  return SYMPTOM_TYPES;
}
const SYMPTOM_CLASSES = new Map<string, new (path: string) => Symptom>();
/** symptoms.ts registers each symptom's class */
export function registerSymptom(path: string, C: new (path: string) => Symptom) {
  SYMPTOM_CLASSES.set(path, C);
}
/** new symptom_type */
export function makeSymptom(path: string): Symptom {
  let p = path;
  while (p && !SYMPTOM_CLASSES.has(p)) p = p.slice(0, p.lastIndexOf("/"));
  const C = SYMPTOM_CLASSES.get(p) ?? Symptom;
  return new C(path);
}

/** /datum/symptom */
export class Symptom {
  path: string;
  name = "";
  desc = "If you see this something went very wrong.";
  thresholdDesc = "";
  stealth = 0;
  resistance = 0;
  stageSpeed = 0;
  transmittable = 0;
  level = 0;
  severity = 0;
  id = "";
  baseMessageChance = 10;
  suppressWarning = false;
  nextActivation = 0;
  symptomDelayMin = 1;
  symptomDelayMax = 1;
  power = 1;
  neutered = false;
  /** Can appear from GenerateSymptoms() */
  naturallyOccuring = true;

  constructor(path: string) {
    this.path = path;
    const v = resolvedVars(path);
    const num = (x: unknown, d: number) => (typeof x === "number" ? x : d);
    this.name = String(v.name ?? this.name);
    this.desc = String(v.desc ?? this.desc);
    this.thresholdDesc = String(v.thresholdDesc ?? "");
    this.stealth = num(v.stealth, 0);
    this.resistance = num(v.resistance, 0);
    this.stageSpeed = num(v.stageSpeed, 0);
    this.transmittable = num(v.transmittable, 0);
    this.level = num(v.level, 0);
    this.severity = num(v.severity, 0);
    this.baseMessageChance = num(v.baseMessageChance, this.baseMessageChance);
    this.symptomDelayMin = num(v.symptomDelayMin, this.symptomDelayMin);
    this.symptomDelayMax = num(v.symptomDelayMax, this.symptomDelayMax);
    this.power = num(v.power, this.power);
    this.naturallyOccuring = v.naturallyOccuring === undefined ? true : !!v.naturallyOccuring;
    const i = symptomTypes().indexOf(path);
    this.id = String(i + 1);
  }

  /** Start(): not instantly on infection */
  start(_A: AdvanceDisease): boolean {
    if (this.neutered) return false;
    this.nextActivation = world.time + rand(this.symptomDelayMin * 10, this.symptomDelayMax * 10) * 100;
    return true;
  }
  end(_A: AdvanceDisease): boolean {
    return !this.neutered;
  }
  /** Activate(): on its delay */
  activate(_A: AdvanceDisease): boolean {
    if (this.neutered) return false;
    if (world.time < this.nextActivation) return false;
    this.nextActivation = world.time + rand(this.symptomDelayMin * 10, this.symptomDelayMax * 10) * 100;
    return true;
  }
  onStageChange(_newStage: number, _A: AdvanceDisease): boolean {
    return !this.neutered;
  }
  copy(): Symptom {
    const S = makeSymptom(this.path);
    S.name = this.name;
    S.id = this.id;
    S.neutered = this.neutered;
    return S;
  }
  generateThresholdDesc() {}
  /** For symptoms that need to act before processing (changing biotypes) */
  onAdd(_A: AdvanceDisease) {}
  onRemove(_A: AdvanceDisease) {}
}

// ---- advance.dm ----

/** SSdisease.archive_diseases: one of each disease by id, named as the virologists named them */
export const archiveDiseases = new Map<string, AdvanceDisease>();

export class AdvanceDisease extends Disease {
  properties: Record<string, number> = {};
  symptoms: Symptom[] = [];
  advId = "";
  processing = false;
  /** Set false to prevent most in-game ways of altering it */
  mutable = true;
  /** So new cures are only set when the resistance changes */
  oldres: number | null = null;

  constructor(path = "/datum/disease/advance", symptoms: Symptom[] | null = null) {
    super(path);
    if (path === "/datum/disease/advance" || path.startsWith("/datum/disease/advance")) {
      this.name = this.name || "Unknown";
      this.maxStages = this.maxStages || 5;
      if (!this.viableMobtypes.length) this.viableMobtypes = ["/mob/living/carbon/human", "/mob/living/carbon/monkey"];
    }
    if (symptoms) this.symptoms = symptoms;
    this.refresh();
  }

  override get id() {
    return this.getDiseaseId();
  }

  override destroy() {
    if (this.processing) for (const S of this.symptoms) S.end(this);
    super.destroy();
  }

  /** try_infect(): a host carries one advanced disease; a stronger one bullies its way in */
  override tryInfect(infectee: Living, makeCopy = true): boolean {
    const advanced = diseasesOf(infectee).filter((D): D is AdvanceDisease => D instanceof AdvanceDisease);
    const replaceNum = advanced.length + 1 - DISEASE_LIMIT;
    if (replaceNum > 0) {
      advanced.sort((a, b) => a.totalResistance() - b.totalResistance());
      for (let i = 0; i < replaceNum; i++) {
        const competition = advanced[i];
        if (this.totalTransmittable() > competition.totalResistance()) competition.cure(false);
        else return false;
      }
    }
    this.infect(infectee, makeCopy);
    return true;
  }

  override stageAct() {
    super.stageAct();
    if (this.carrier || !this.affectedMob) return;
    if (!this.symptoms.length) return;
    if (!this.processing) {
      this.processing = true;
      for (const S of this.symptoms) S.start(this);
    }
    for (const S of [...this.symptoms]) {
      if (!this.affectedMob) return;
      S.activate(this);
    }
  }

  override updateStage(newStage: number) {
    super.updateStage(newStage);
    for (const S of this.symptoms) S.onStageChange(newStage, this);
  }

  override isSame(D: Disease) {
    return D instanceof AdvanceDisease && this.getDiseaseId() === D.getDiseaseId();
  }

  override copy(): AdvanceDisease {
    // copy_type: the presets copy into plain advanced diseases; everything else copies into its own type
    const ct = resolvedVars(this.path).copyType as { $type?: string } | string | null | undefined;
    const copyPath = typeof ct === "string" ? ct : (ct?.$type ?? null);
    const A = copyPath || this.path === "/datum/disease/advance" ? new AdvanceDisease(copyPath ?? "/datum/disease/advance", []) : (makeDisease(this.path) as AdvanceDisease);
    A.name = this.name;
    A.visibilityFlags = this.visibilityFlags;
    A.diseaseFlags = this.diseaseFlags;
    A.spreadFlags = this.spreadFlags;
    A.form = this.form;
    A.desc = this.desc;
    A.agent = this.agent;
    A.spreadText = this.spreadText;
    A.cureText = this.cureText;
    A.maxStages = this.maxStages;
    A.stageProb = this.stageProb;
    A.viableMobtypes = [...this.viableMobtypes];
    A.cures = [...this.cures];
    A.infectivity = this.infectivity;
    A.cureChance = this.cureChance;
    A.bypassesImmunity = this.bypassesImmunity;
    A.permeabilityMod = this.permeabilityMod;
    A.severity = this.severity;
    A.requiredOrgans = [...this.requiredOrgans];
    A.needsAllCures = this.needsAllCures;
    A.strainData = { ...this.strainData };
    A.infectableBiotypes = [...this.infectableBiotypes];
    A.processDead = this.processDead;
    A.symptoms = this.symptoms.map((S) => S.copy());
    A.properties = { ...this.properties };
    A.advId = this.advId;
    A.mutable = this.mutable;
    A.oldres = this.oldres;
    return A;
  }

  override adminDetails() {
    return `${this.name} sym:${this.symptoms.map((S) => S.name).join(", ")} r:${this.totalResistance()} s:${this.totalStealth()} ss:${this.totalStageSpeed()} t:${this.totalTransmittable()}`;
  }

  /** Mix(): take on the other's symptoms */
  mix(D: AdvanceDisease) {
    if (this.isSame(D)) return;
    for (const S of shuffle([...D.symptoms])) this.addSymptom(S.copy());
  }

  hasSymptom(S: Symptom) {
    return this.symptoms.some((s) => s.path === S.path);
  }

  /** GenerateSymptoms(): naturally occurring symptoms between two levels, not already present */
  generateSymptoms(levelMin: number, levelMax: number, amountGet = 0): Symptom[] {
    const possible: Symptom[] = [];
    for (const path of symptomTypes()) {
      const S = makeSymptom(path);
      if (S.naturallyOccuring && S.level >= levelMin && S.level <= levelMax && !this.hasSymptom(S)) possible.push(S);
    }
    if (!possible.length) return [];
    let numberOf = amountGet;
    if (!amountGet) {
      numberOf = 1;
      while (prob(20)) numberOf++;
    }
    const out: Symptom[] = [];
    for (let i = 1; numberOf >= i && possible.length; i++) out.push(possible.splice(Math.floor(Math.random() * possible.length), 1)[0]);
    return out;
  }

  /** Refresh(): recompute the properties and the id, archiving (and possibly naming) a new strain */
  refresh(newName = false) {
    this.generateProperties();
    this.assignProperties();
    this.advId = "";
    const theId = this.getDiseaseId();
    if (!archiveDiseases.has(theId)) {
      archiveDiseases.set(theId, this);
      archiveDiseases.set(theId, this.copy());
      if (newName) this.assignName();
    }
  }

  generateProperties() {
    this.properties = { resistance: 0, stealth: 0, stage_rate: 0, transmittable: 0, severity: 0 };
    for (const S of this.symptoms) {
      this.properties.resistance += S.resistance;
      this.properties.stealth += S.stealth;
      this.properties.stage_rate += S.stageSpeed;
      this.properties.transmittable += S.transmittable;
      // Severity is the highest of the symptoms that aren't neutered
      if (!S.neutered) this.properties.severity = Math.max(this.properties.severity, S.severity);
    }
  }

  assignProperties() {
    const p = this.properties;
    if (p.stealth >= 2) this.visibilityFlags |= HIDDEN_SCANNER;
    else this.visibilityFlags &= ~HIDDEN_SCANNER;
    this.setSpread(Math.min(Math.max(2 ** (p.transmittable - this.symptoms.length), DISEASE_SPREAD_BLOOD), DISEASE_SPREAD_AIRBORNE));
    this.permeabilityMod = Math.max(Math.ceil(0.4 * p.transmittable), 1);
    // Between 10 and 20
    this.cureChance = 15 - Math.min(Math.max(p.resistance, -5), 5);
    this.stageProb = Math.max(p.stage_rate, 2);
    this.setSeverity(p.severity);
    this.generateCure();
  }

  setSpread(spreadId: number) {
    // The spread level rounds down to the flag at or below it
    const levels = [DISEASE_SPREAD_AIRBORNE, DISEASE_SPREAD_CONTACT_SKIN, DISEASE_SPREAD_CONTACT_FLUIDS, DISEASE_SPREAD_BLOOD, DISEASE_SPREAD_NON_CONTAGIOUS, DISEASE_SPREAD_SPECIAL];
    const id = levels.find((l) => spreadId >= l) ?? DISEASE_SPREAD_BLOOD;
    switch (id) {
      case DISEASE_SPREAD_NON_CONTAGIOUS:
        this.spreadFlags = DISEASE_SPREAD_NON_CONTAGIOUS;
        this.spreadText = "None";
        break;
      case DISEASE_SPREAD_SPECIAL:
        this.spreadFlags = DISEASE_SPREAD_SPECIAL;
        this.spreadText = "None";
        break;
      case DISEASE_SPREAD_BLOOD:
        this.spreadFlags = DISEASE_SPREAD_BLOOD;
        this.spreadText = "Blood";
        break;
      case DISEASE_SPREAD_CONTACT_FLUIDS:
        this.spreadFlags = DISEASE_SPREAD_BLOOD | DISEASE_SPREAD_CONTACT_FLUIDS;
        this.spreadText = "Fluids";
        break;
      case DISEASE_SPREAD_CONTACT_SKIN:
        this.spreadFlags = DISEASE_SPREAD_BLOOD | DISEASE_SPREAD_CONTACT_FLUIDS | DISEASE_SPREAD_CONTACT_SKIN;
        this.spreadText = "On contact";
        break;
      case DISEASE_SPREAD_AIRBORNE:
        this.spreadFlags = DISEASE_SPREAD_BLOOD | DISEASE_SPREAD_CONTACT_FLUIDS | DISEASE_SPREAD_CONTACT_SKIN | DISEASE_SPREAD_AIRBORNE;
        this.spreadText = "Airborne";
        break;
    }
  }

  setSeverity(levelSev: number) {
    if (levelSev <= 0) this.severity = DISEASE_SEVERITY_POSITIVE;
    else if (levelSev === 1) this.severity = DISEASE_SEVERITY_NONTHREAT;
    else if (levelSev === 2) this.severity = DISEASE_SEVERITY_MINOR;
    else if (levelSev === 3) this.severity = DISEASE_SEVERITY_MEDIUM;
    else if (levelSev === 4) this.severity = DISEASE_SEVERITY_HARMFUL;
    else if (levelSev === 5) this.severity = DISEASE_SEVERITY_DANGEROUS;
    else if (levelSev >= 6) this.severity = DISEASE_SEVERITY_BIOHAZARD;
    else this.severity = "Unknown";
  }

  /** GenerateCure(): a cure from the resistance level's row, only when that level changes */
  generateCure() {
    const res = Math.min(Math.max(Math.floor(this.properties.resistance - this.symptoms.length / 2), 1), ADVANCE_CURES.length);
    if (res === this.oldres) return;
    this.cures = [pick(ADVANCE_CURES[res - 1])];
    this.oldres = res;
    this.cureText = REAGENTS.get(this.cures[0])?.name ?? this.cures[0].split("/").pop()!;
  }

  /** Evolve(): a new symptom between two levels */
  evolve(minLevel: number, maxLevel: number, ignoreMutable = false) {
    if (!this.mutable && !ignoreMutable) return;
    const s = this.generateSymptoms(minLevel, maxLevel, 1)[0];
    if (s) {
      this.addSymptom(s);
      this.refresh(true);
    }
  }

  /** Devolve(): lose a symptom, if it has more than one */
  devolve(ignoreMutable = false) {
    if (!this.mutable && !ignoreMutable) return;
    if (this.symptoms.length > 1) {
      this.removeSymptom(pick(this.symptoms));
      this.refresh(true);
    }
  }

  /** Neuter(): a symptom stops working, but keeps its properties */
  neuter(ignoreMutable = false) {
    if (!this.mutable && !ignoreMutable) return;
    if (this.symptoms.length) {
      this.neuterSymptom(pick(this.symptoms));
      this.refresh(true);
    }
  }

  /** AssignName(): the archived strain's name */
  assignName(name = "Unknown") {
    const A = archiveDiseases.get(this.getDiseaseId());
    if (A) A.name = name;
  }

  /** GetDiseaseID(): its symptoms' ids, sorted (neutered ones marked) */
  override getDiseaseId(): string {
    if (!this.advId) this.advId = this.symptoms.map((S) => (S.neutered ? `${S.id}N` : S.id)).sort().join(":");
    return this.advId;
  }

  addSymptom(S: Symptom) {
    if (this.hasSymptom(S)) return;
    if (!(this.symptoms.length < VIRUS_SYMPTOM_LIMIT - 1 + rand(-1, 1))) this.removeSymptom(pick(this.symptoms));
    this.symptoms.push(S);
    S.onAdd(this);
  }
  removeSymptom(S: Symptom) {
    const i = this.symptoms.indexOf(S);
    if (i >= 0) this.symptoms.splice(i, 1);
    S.onRemove(this);
  }
  neuterSymptom(S: Symptom) {
    if (S.neutered) return;
    S.neutered = true;
    S.name += " (neutered)";
    S.onRemove(this);
  }

  totalStageSpeed() {
    return this.properties.stage_rate;
  }
  totalStealth() {
    return this.properties.stealth;
  }
  totalResistance() {
    return this.properties.resistance;
  }
  totalTransmittable() {
    return this.properties.transmittable;
  }
}

/** Advance_Mix(): diseases mixed together, as virus blood mixes */
export function advanceMix(list: AdvanceDisease[]): AdvanceDisease | null {
  const diseases = list.map((A) => A.copy());
  if (!diseases.length) return null;
  if (diseases.length <= 1) return pick(diseases);
  let i = 0;
  while (i < 20 && diseases.length > 1) {
    i++;
    const D1 = diseases.splice(Math.floor(Math.random() * diseases.length), 1)[0];
    const D2 = pick(diseases);
    D2.mix(D1);
  }
  const out = pick(diseases);
  out.refresh(true);
  return out;
}

// ---- presets.dm ----

/** The cold preset: sneezing */
export class AdvanceCold extends AdvanceDisease {
  constructor(path = "/datum/disease/advance/cold") {
    super(path, [makeSymptom("/datum/symptom/sneeze")]);
    this.name = "Cold";
  }
}
/** The flu preset: coughing */
export class AdvanceFlu extends AdvanceDisease {
  constructor(path = "/datum/disease/advance/flu") {
    super(path, [makeSymptom("/datum/symptom/cough")]);
    this.name = "Flu";
  }
}
/** A random disease for virus crates and events: up to some symptoms, of up to some level */
export class AdvanceRandom extends AdvanceDisease {
  constructor(path = "/datum/disease/advance/random", maxSymptoms = 0, maxLevel = 8) {
    super(path, []);
    if (!maxSymptoms) maxSymptoms = rand(1, VIRUS_SYMPTOM_LIMIT);
    const possible = symptomTypes().filter((p) => {
      const lvl = Number(resolvedVars(p).level ?? 0);
      return lvl > 0 && lvl <= maxLevel;
    });
    for (let i = 0; i < maxSymptoms && possible.length; i++) this.symptoms.push(makeSymptom(possible.splice(Math.floor(Math.random() * possible.length), 1)[0]));
    this.refresh();
    this.name = `Sample #${rand(1, 10000)}`;
  }
}

registerDiseaseClass("/datum/disease/advance", AdvanceDisease as unknown as new (path?: string) => Disease);
registerDiseaseClass("/datum/disease/advance/cold", AdvanceCold as unknown as new (path?: string) => Disease);
registerDiseaseClass("/datum/disease/advance/flu", AdvanceFlu as unknown as new (path?: string) => Disease);
registerDiseaseClass("/datum/disease/advance/random", AdvanceRandom as unknown as new (path?: string) => Disease);

/** AdminCreateVirus()'s outbreak: a custom virus given to a random crewmember on the station */
export function logVirus(text: string) {
  log(LogCategory.Game, `VIRUS: ${text}`);
}
