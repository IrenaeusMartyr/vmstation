// The mutation datum. Ported from datums/mutations.dm, __HELPERS/dna.dm, _globalvars/genetics.dm,
// SSatoms.setupGenetics() and datums/mutations/_combined.dm.
//
// Every /datum/mutation/human type has one initialised instance in allMutations (used for its name, sequence and
// alias), and each mob that has the mutation active holds its own instance in dna.mutations. A mutation can grant a
// spell, draw a visual indicator, hook the owner's unarmed and ranged attacks, and tick on Life().
import { Datum } from "../../engine/datum";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import type { Human } from "../mobs/human";
import type { Spell } from "../spells/spell";
import { pick, shuffle } from "../util";
import { getDNA, hasDNA } from "./dna";

export const MUT_NORMAL = 1;
export const MUT_EXTRA = 2;
export const MUT_OTHER = 3;

export const POSITIVE = 1;
export const NEGATIVE = 2;
export const MINOR_NEGATIVE = 4;

export const CHROMOSOME_NEVER = 0;
export const CHROMOSOME_NONE = 1;
export const CHROMOSOME_USED = 2;

export const DNA_SEQUENCE_LENGTH = 4;
/** Overlay layers, by the original's index (a higher index draws lower) */
export const MUTATIONS_LAYER = 28;
export const FRONT_MUTATIONS_LAYER = 23;
export const CHAMELEON_MUTATION_DEFAULT_TRANSPARENCY = 204;

export const MUT = "/datum/mutation/human";
export const RACEMUT = `${MUT}/race`;
export const HULK = `${MUT}/hulk`;
export const XRAY = `${MUT}/thermal/x_ray`;
export const SPACEMUT = `${MUT}/space_adaptation`;
export const TK = `${MUT}/telekinesis`;
export const NERVOUS = `${MUT}/nervousness`;
export const EPILEPSY = `${MUT}/epilepsy`;
export const MUTATE = `${MUT}/bad_dna`;
export const COUGH = `${MUT}/cough`;
export const DWARFISM = `${MUT}/dwarfism`;
export const GIGANTISM = `${MUT}/gigantism`;
export const CLOWNMUT = `${MUT}/clumsy`;
export const TOURETTES = `${MUT}/tourettes`;
export const DEAFMUT = `${MUT}/deaf`;
export const BLINDMUT = `${MUT}/blind`;
export const LASEREYES = `${MUT}/laser_eyes`;
export const CHAMELEON = `${MUT}/chameleon`;
export const WACKY = `${MUT}/wacky`;
export const MUT_MUTE = `${MUT}/mute`;
export const SMILE = `${MUT}/smile`;
export const STONER = `${MUT}/stoner`;
export const UNINTELLIGIBLE = `${MUT}/unintelligible`;
export const SWEDISH = `${MUT}/swedish`;
export const CHAV = `${MUT}/chav`;
export const ELVIS = `${MUT}/elvis`;
export const RADIOACTIVE = `${MUT}/radioactive`;
export const GLOWY = `${MUT}/glow`;
export const TELEPATHY = `${MUT}/telepathy`;
export const FIREBREATH = `${MUT}/firebreath`;
export const VOID = `${MUT}/void`;
export const STRONG = `${MUT}/strong`;
export const FIRESWEAT = `${MUT}/fire`;
export const THERMAL = `${MUT}/thermal`;
export const ANTENNA = `${MUT}/antenna`;
export const PARANOIA = `${MUT}/paranoia`;
export const MINDREAD = `${MUT}/mindreader`;
export const INSULATED = `${MUT}/insulated`;
export const SHOCKTOUCH = `${MUT}/shock`;
export const OLFACTION = `${MUT}/olfaction`;
export const ACIDFLESH = `${MUT}/acidflesh`;
export const BADBLINK = `${MUT}/badblink`;
export const SPASTIC = `${MUT}/spastic`;
export const EXTRASTUN = `${MUT}/extrastun`;
export const GELADIKINESIS = `${MUT}/geladikinesis`;
export const CRYOKINESIS = `${MUT}/cryokinesis`;
export const NEARSIGHTED = `${MUT}/nearsight`;

/** A mutation's overlay on its owner (mutable_appearance('icons/effects/genetics.dmi', state, layer)) */
export interface VisualIndicator {
  icon: string;
  state: string;
  layer: number;
}

/** /datum/mutation/human */
export abstract class Mutation extends Datum {
  name = "mutation";
  desc = "A mutation.";
  /** Kept out of the random gene pool */
  locked = false;
  quality = 0;
  getChance = 100;
  lowestValue = 256 * 8;
  textGainIndication = "";
  textLoseIndication = "";
  /** The spell type it grants, then the granted spell */
  power: string | Spell | null = null;
  /** Which mutation overlay layer it draws on */
  layerUsed = MUTATIONS_LAYER;
  /** Restricts it to these species ids */
  speciesAllowed: string[] = [];
  /** The minimum health needed to gain it */
  healthReq: number | null = null;
  /** A body zone the owner must have */
  limbReq: string | null = null;
  /** Coefficient for timed (injected) mutations */
  timeCoeff = 1;
  dna: import("./dna").DNA | null = null;
  owner: Human | null = null;
  /** Instability the holder gets while it isn't native */
  instability = 0;
  /** How many blocks of gene sequence it has */
  blocks = 4;
  /** How many letters are missing from a fresh sequence */
  difficulty = 8;
  /** Removes itself when its timer runs out */
  timed = false;
  /** "Mutation #49": decided every round to tell undiscovered mutations apart */
  alias = "";
  /** Taken from mutagen: the console can't read it while active */
  scrambled = false;
  /** MUT_NORMAL, MUT_EXTRA or MUT_OTHER */
  cls = MUT_OTHER;
  /** Mutation types it can't be active alongside (listed both ways) */
  conflicts: string[] = [];
  /** Carried over by cloning */
  allowTransfer = false;
  canChromosome = CHROMOSOME_NONE;
  chromosomeName: string | null = null;
  /** The chromosome coefficients have been applied to the power */
  modified = false;
  mutadoneProof = false;
  /** Chromosome coefficients: -1 means a chromosome can't change it */
  stabilizerCoeff = 1;
  synchronizerCoeff = -1;
  powerCoeff = -1;
  energyCoeff = -1;

  /** New(class_, timer, copymut) */
  init(cls = MUT_OTHER, timer = 0, copymut: Mutation | null = null) {
    this.cls = cls;
    if (timer) {
      this.addTimer(() => this.remove(), timer);
      this.timed = true;
    }
    if (copymut) this.copyMutation(copymut);
    return this;
  }

  /** The initial value of a var, from a fresh instance of the type */
  initialOf<K extends keyof this>(key: K): this[K] {
    const fresh = makeMutation(this.type) as unknown as this;
    return fresh[key];
  }

  /** on_acquiring(): returns true when the mutation is refused */
  onAcquiring(H: Human): boolean {
    const dna = H && hasDNA(H) ? getDNA(H) : null;
    if (!H || !dna || H.stat === Stat.Dead || dna.mutations.includes(this)) return true;
    if (this.speciesAllowed.length && !this.speciesAllowed.includes(H.speciesId)) return true;
    if (this.healthReq !== null && H.health < this.healthReq) return true;
    if (this.limbReq && !mutationHooks.getBodypart(H, this.limbReq)) return true;
    // Conflicting powers
    for (const M of dna.mutations) {
      for (const conflicter of M.conflicts) {
        if (conflicter === this.type) {
          H.toChat("<span class='warning'>You feel your genes resisting something.</span>");
          return true;
        }
      }
    }
    this.owner = H;
    this.dna = dna;
    dna.mutations.push(this);
    if (this.textGainIndication) H.toChat(this.textGainIndication);
    if (this.getVisualIndicator()) H.updateIcon();
    // The checks above keep magic off hulks
    this.grantSpell();
    // Children calling the parent first need to finish before the chromosome is applied. The original passes its 5 as
    // an argument to modify() rather than as the wait, so this runs on the next tick
    if (!this.modified) this.addTimer(() => this.modify(), 0);
    return false;
  }

  getVisualIndicator(): VisualIndicator | null {
    return null;
  }

  /** on_attack_hand(): a nonzero return replaces the unarmed attack */
  onAttackHand(_target: Atom, _proximity: boolean): number {
    return 0;
  }
  onRangedAttack(_target: Atom, _params?: Record<string, unknown>) {}
  onLife() {}

  /** on_losing(): returns true when it wasn't removed */
  onLosing(owner: Human | null): boolean {
    const dna = owner && hasDNA(owner) ? getDNA(owner) : null;
    if (owner && dna) {
      const i = dna.mutations.indexOf(this);
      if (i >= 0) {
        dna.mutations.splice(i, 1);
        if (this.textLoseIndication && owner.stat !== Stat.Dead) owner.toChat(this.textLoseIndication);
        if (this.getVisualIndicator()) owner.updateIcon();
        if (this.power && typeof this.power !== "string") {
          mutationHooks.removeSpell(owner, this.power.type);
          this.qdel();
        }
        return false;
      }
    }
    return true;
  }

  /** modify(): applies the chromosome to the granted power without removing and readding the mutation */
  modify() {
    if (this.modified || !this.power || typeof this.power === "string" || !this.owner) return;
    this.power.chargeMax *= getMutationEnergy(this);
    this.power.chargeCounter *= getMutationEnergy(this);
    this.modified = true;
  }

  copyMutation(HM: Mutation | null) {
    if (!HM) return;
    this.chromosomeName = HM.chromosomeName;
    this.stabilizerCoeff = HM.stabilizerCoeff;
    this.synchronizerCoeff = HM.synchronizerCoeff;
    this.powerCoeff = HM.powerCoeff;
    this.energyCoeff = HM.energyCoeff;
    this.mutadoneProof = HM.mutadoneProof;
    this.canChromosome = HM.canChromosome;
  }

  removeChromosome() {
    const fresh = makeMutation(this.type);
    this.stabilizerCoeff = fresh.stabilizerCoeff;
    this.synchronizerCoeff = fresh.synchronizerCoeff;
    this.powerCoeff = fresh.powerCoeff;
    this.energyCoeff = fresh.energyCoeff;
    this.mutadoneProof = fresh.mutadoneProof;
    this.canChromosome = fresh.canChromosome;
    this.chromosomeName = null;
  }

  remove() {
    if (this.dna) this.dna.forceLose(this);
    else this.qdel();
  }

  /** grant_spell(): the power, on the genetic action background in the Genetic panel */
  grantSpell(): boolean {
    if (typeof this.power !== "string" || !this.owner) return false;
    const S = mutationHooks.createSpell(this.power);
    S.actionBackgroundIconState = "bg_tech_blue_on";
    S.panel = "Genetic";
    this.power = S;
    S.init();
    mutationHooks.addSpell(this.owner, S);
    return true;
  }
}

/** The spell and bodypart procs, set by genetics/mutations.ts so this module stays light to import */
export const mutationHooks = {
  createSpell: (_path: string): Spell => {
    throw new Error("genetics/mutations.ts not loaded");
  },
  addSpell: (_m: Human, _S: Spell) => {},
  removeSpell: (_m: Human, _type: string) => {},
  getBodypart: (_H: Human, _zone: string): unknown => null,
};

// GET_MUTATION_STABILIZER() and friends: an unset coefficient counts as 1
export const getMutationStabilizer = (A: Mutation) => (A.stabilizerCoeff < 0 ? 1 : A.stabilizerCoeff);
export const getMutationSynchronizer = (A: Mutation) => (A.synchronizerCoeff < 0 ? 1 : A.synchronizerCoeff);
export const getMutationPower = (A: Mutation) => (A.powerCoeff < 0 ? 1 : A.powerCoeff);
export const getMutationEnergy = (A: Mutation) => (A.energyCoeff < 0 ? 1 : A.energyCoeff);

// ---- the registry and the per-round globals ----

const MUTATION_TYPES = new Map<string, new () => Mutation>();
export function registerMutation(C: new () => Mutation) {
  MUTATION_TYPES.set(new C().type, C);
}
/** new path(): a fresh, unattached mutation */
export function makeMutation(path: string): Mutation {
  const C = MUTATION_TYPES.get(path);
  if (!C) throw new Error(`No mutation type ${path}`);
  return new C();
}
export function mutationTypeExists(path: string) {
  return MUTATION_TYPES.has(path);
}
/** subtypesof(/datum/mutation/human) */
export function mutationTypes(): string[] {
  return [...MUTATION_TYPES.keys()];
}

/** GLOB.all_mutations: type to its initialised instance */
export const allMutations = new Map<string, Mutation>();
/** GLOB.full_sequences: type to its correct sequence */
export const fullSequences = new Map<string, string>();
export const goodMutations: Mutation[] = [];
export const badMutations: Mutation[] = [];
export const notGoodMutations: Mutation[] = [];
/** GLOB.alias_mutations: alias to type */
export const aliasMutations = new Map<string, string>();
/** The science techweb's discovered_mutations: mutation types the station's research has named */
export const discoveredMutations = new Set<string>();
/** GLOB.mutation_recipes: "typeA; typeB" to the result type */
export const mutationRecipes = new Map<string, string>();

/** GET_INITIALIZED_MUTATION() */
export const getInitializedMutation = (A: string) => {
  if (!allMutations.size) setupGenetics();
  return allMutations.get(A) ?? null;
};
/** GET_SEQUENCE() */
export const getSequence = (A: string) => {
  if (!allMutations.size) setupGenetics();
  return fullSequences.get(A) ?? "";
};
/** GET_MUTATION_TYPE_FROM_ALIAS() */
export const getMutationTypeFromAlias = (A: string) => aliasMutations.get(A) ?? null;

/** _combined.dm: the gene recipes */
const GENE_RECIPES: [string, string][] = [
  [`${STRONG}; ${RADIOACTIVE}`, HULK],
  [`${THERMAL}; ${RADIOACTIVE}`, XRAY],
  [`${ANTENNA}; ${PARANOIA}`, MINDREAD],
  [`${INSULATED}; ${RADIOACTIVE}`, SHOCKTOUCH],
];

/** SSatoms.setupGenetics(): aliases, sequences and the good, bad and minor pools */
export function setupGenetics() {
  if (allMutations.size) return;
  for (const [required, result] of GENE_RECIPES) mutationRecipes.set(required, result);
  const mutations = shuffle(mutationTypes());
  mutations.forEach((path, i) => {
    const B = makeMutation(path);
    B.alias = `Mutation ${i + 1}`;
    allMutations.set(B.type, B);
    fullSequences.set(B.type, generateGeneSequence(B.blocks));
    aliasMutations.set(B.alias, B.type);
    if (B.locked) return;
    if (B.quality === POSITIVE) goodMutations.push(B);
    else if (B.quality === NEGATIVE) badMutations.push(B);
    else if (B.quality === MINOR_NEGATIVE) notGoodMutations.push(B);
  });
}

/** get_mixed_mutation(): the recipe two mutations make together, if any */
export function getMixedMutation(mutation1: string | null, mutation2: string | null): string | null {
  if (!mutation1 || !mutation2 || mutation1 === mutation2) return null;
  for (const [A, result] of mutationRecipes) if (A.includes(mutation1) && A.includes(mutation2)) return result;
  return null;
}

/** generate_gene_sequence(): a fully active sequence */
export function generateGeneSequence(length = 4) {
  const activeSequences = ["AT", "TA", "GC", "CG"];
  let sequence = "";
  for (let i = 0; i < length * DNA_SEQUENCE_LENGTH; i++) sequence += pick(activeSequences);
  return sequence;
}

/** create_sequence(): a chipped copy of the true sequence, with letters knocked out to X */
export function createSequence(mutation: string, active: boolean, difficulty = 0) {
  if (!difficulty) {
    // Leaves the possibility to change difficulty mid-round
    const A = getInitializedMutation(mutation);
    if (!A) return "";
    difficulty = A.difficulty;
  }
  difficulty += Math.floor(Math.random() * 7) - 2;
  let sequence = getSequence(mutation);
  if (active) return sequence;
  while (difficulty > 0) {
    const randnum = 1 + Math.floor(Math.random() * sequence.length);
    sequence = sequence.slice(0, randnum - 1) + "X" + sequence.slice(randnum);
    difficulty--;
  }
  return sequence;
}

world.events.on("roundStart", () => setupGenetics());
