// The DNA datum. Ported from datums/dna.dm and the DNA parts of mob/living/carbon/life.dm.
//
// Every carbon has a unique identity (hair, colours, skin tone and gender as hex blocks), a structural index of
// eight gene sequences with some letters knocked out to X, and its active mutations. A sequence that reads true
// switches its mutation on; mutations added on top (MUT_EXTRA) cost genetic stability, and at zero stability the
// body starts to melt. Unique enzymes, blood type and real name stay on the human, as the rest of the port reads them
// there; the accessors below read and write them through the DNA as the original did.
import { createHash } from "node:crypto";
import { world } from "../../engine/world";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { accessories, SKIN_TONES } from "../mobs/appearance_data";
import { randomBloodType } from "../mobs/names";
import { log, LogCategory } from "../../log";
import { pick, prob, shuffle } from "../util";
import { speciesHooks, newSpecies, type Species } from "../mobs/species";
import {
  type Mutation, makeMutation, getSequence, getInitializedMutation, createSequence, setupGenetics,
  goodMutations, badMutations, notGoodMutations, getMutationStabilizer,
  MUT_NORMAL, MUT_EXTRA, MUT_OTHER, POSITIVE, NEGATIVE, MINOR_NEGATIVE, RACEMUT, DWARFISM,
} from "./mutation";

export const DNA_BLOCK_SIZE = 3;
export const DNA_UNI_IDENTITY_BLOCKS = 7;
export const DNA_HAIR_COLOR_BLOCK = 1;
export const DNA_FACIAL_HAIR_COLOR_BLOCK = 2;
export const DNA_SKIN_TONE_BLOCK = 3;
export const DNA_EYE_COLOR_BLOCK = 4;
export const DNA_GENDER_BLOCK = 5;
export const DNA_FACIAL_HAIR_STYLE_BLOCK = 6;
export const DNA_HAIR_STYLE_BLOCK = 7;
export const DNA_STRUC_ENZYMES_BLOCKS = 19;
export const DNA_UNIQUE_ENZYMES_LEN = 32;
export const DNA_MUTATION_BLOCKS = 8;
export const G_MALE = 1;
export const G_FEMALE = 2;
export const G_PLURAL = 3;
/** Keys of dna.temporary_mutations */
export const UI_CHANGED = "ui changed";
export const UE_CHANGED = "ue changed";

const HEX = "0123456789abcdef";
const hairStyles = () => accessories("hair").map((a) => a.name);
const facialHairStyles = () => accessories("facial_hair").map((a) => a.name);
const skinTones = () => Object.keys(SKIN_TONES);

export class DNA {
  holder: Carbon;
  uniIdentity = "";
  /** Mutation type to its (possibly chipped) gene sequence, DNA_MUTATION_BLOCKS of them */
  mutationIndex = new Map<string, string>();
  /** Every active mutation */
  mutations: Mutation[] = [];
  /** Temporary changes to the UI or UE, and when they wear off */
  temporaryMutations = new Map<string, number>();
  /** What the temporary changes replaced */
  previous: { UI?: string; UE?: string; name?: string; bloodType?: string } = {};
  stability = 100;
  /** Mutagen'd: the genes can't be scanned while active */
  scrambled = false;

  constructor(holder: Carbon) {
    this.holder = holder;
  }

  // ---- the identity kept on the body ----
  private get body() {
    return this.holder as Carbon & { dnaUE?: string; bloodType?: string; features?: Record<string, string> };
  }
  get uniqueEnzymes() {
    return this.body.dnaUE ?? "";
  }
  set uniqueEnzymes(v: string) {
    this.body.dnaUE = v;
  }
  get bloodType() {
    return this.body.bloodType ?? "";
  }
  set bloodType(v: string) {
    this.body.bloodType = v;
  }
  /** Whose DNA it is. A human's own name; what isn't human remembers the human it was */
  private carriedName: string | null = null;
  /** The species of the human this was, which it becomes again */
  private carriedSpecies: string | null = null;
  get realName() {
    return this.carriedName ?? this.holder.realName;
  }
  set realName(v: string) {
    if (this.holder instanceof Human) this.holder.realName = v;
    else this.carriedName = v;
  }

  /** transfer_identity() */
  transferIdentity(destination: Carbon, transferSE = false) {
    const D = getDNA(destination);
    D.uniqueEnzymes = this.uniqueEnzymes;
    D.uniIdentity = this.uniIdentity;
    D.bloodType = this.bloodType;
    const species = this.holder instanceof Human ? this.holder.species.type : this.carriedSpecies;
    if (species) {
      if (destination instanceof Human) destination.setSpecies(species, false);
      else D.carriedSpecies = species;
    }
    if (this.body.features) D.body.features = { ...this.body.features };
    D.realName = this.realName;
    D.temporaryMutations = new Map(this.temporaryMutations);
    if (transferSE) D.mutationIndex = this.mutationIndex;
  }

  /** copy_dna() */
  copyDna(newDna: DNA) {
    newDna.uniqueEnzymes = this.uniqueEnzymes;
    newDna.mutationIndex = this.mutationIndex;
    newDna.uniIdentity = this.uniIdentity;
    newDna.bloodType = this.bloodType;
    newDna.realName = this.realName;
    newDna.mutations = [...this.mutations];
  }

  /** add_mutation(): class decides player access, time is the milliseconds until it removes itself */
  addMutation(mutation: string | Mutation, cls = MUT_OTHER, time = 0) {
    const mutationType = typeof mutation === "string" ? mutation : mutation.type;
    if (this.getMutation(mutationType)) return undefined;
    return this.forceGive(makeMutation(mutationType).init(cls, time, typeof mutation === "string" ? null : mutation));
  }
  removeMutation(mutationType: string) {
    return this.forceLose(this.getMutation(mutationType));
  }
  checkMutation(mutationType: string) {
    return this.getMutation(mutationType);
  }
  removeAllMutations(classes = [MUT_NORMAL, MUT_EXTRA, MUT_OTHER], mutadone = false) {
    this.removeMutationGroup(this.mutations, classes, mutadone);
    this.scrambled = false;
  }
  removeMutationGroup(group: Mutation[] | null, classes = [MUT_NORMAL, MUT_EXTRA, MUT_OTHER], mutadone = false) {
    if (!group) return;
    for (const HM of [...group]) if (classes.includes(HM.cls) && !(HM.mutadoneProof && mutadone)) this.forceLose(HM);
  }

  /** generate_uni_identity() */
  generateUniIdentity() {
    const L: (string | undefined)[] = new Array(DNA_UNI_IDENTITY_BLOCKS + 1);
    const g = (this.holder as Carbon & { gender?: string }).gender;
    L[DNA_GENDER_BLOCK] = constructBlock(g === "male" ? G_MALE : g === "female" ? G_FEMALE : G_PLURAL, 3);
    if (this.holder instanceof Human) {
      const H = this.holder;
      const hair = hairStyles();
      const facial = facialHairStyles();
      const tones = skinTones();
      L[DNA_HAIR_STYLE_BLOCK] = constructBlock(hair.indexOf(H.hairStyle) + 1, hair.length);
      L[DNA_HAIR_COLOR_BLOCK] = sanitizeHexcolor(H.hairColor);
      L[DNA_FACIAL_HAIR_STYLE_BLOCK] = constructBlock(facial.indexOf(H.facialHairStyle) + 1, facial.length);
      L[DNA_FACIAL_HAIR_COLOR_BLOCK] = sanitizeHexcolor(H.facialHairColor);
      L[DNA_SKIN_TONE_BLOCK] = constructBlock(tones.indexOf(H.skinTone) + 1, tones.length);
      L[DNA_EYE_COLOR_BLOCK] = sanitizeHexcolor(H.eyeColor);
    }
    let out = "";
    for (let i = 1; i <= DNA_UNI_IDENTITY_BLOCKS; i++) out += L[i] ?? randomString(DNA_BLOCK_SIZE, HEX);
    return out;
  }

  /** generate_dna_blocks(): seven random genes from the pools, plus the race gene, in a random order */
  generateDnaBlocks() {
    setupGenetics();
    const mutationsTemp = [...goodMutations, ...badMutations, ...notGoodMutations];
    if (this.holder instanceof Human) {
      const bonus = getInitializedMutation(inertMutationOf(this.holder.species));
      if (bonus) mutationsTemp.push(bonus);
    }
    if (!mutationsTemp.length) return;
    this.mutationIndex.clear();
    const shuffled = shuffle(mutationsTemp);
    if (this.holder.isType("/mob/living/carbon/monkey")) {
      if (!this.mutations.some((M) => M.type === RACEMUT)) this.mutations.push(makeMutation(RACEMUT).init(MUT_NORMAL));
      this.mutationIndex.set(RACEMUT, getSequence(RACEMUT));
    } else this.mutationIndex.set(RACEMUT, createSequence(RACEMUT, false));
    for (let i = 2; i <= DNA_MUTATION_BLOCKS; i++) {
      const M = shuffled[i - 1];
      if (!M) break;
      this.mutationIndex.set(M.type, createSequence(M.type, false, M.difficulty));
    }
    this.mutationIndex = new Map(shuffle([...this.mutationIndex]));
  }

  /** generate_unique_enzymes() */
  generateUniqueEnzymes() {
    if (this.holder instanceof Living) {
      return createHash("md5").update(this.holder.realName ?? "").digest("hex");
    }
    return randomString(DNA_UNIQUE_ENZYMES_LEN, HEX);
  }

  /** update_ui_block(): one block of the identity rewritten from the body */
  updateUiBlock(blocknumber: number) {
    if (!blocknumber || !(this.holder instanceof Human)) return;
    const H = this.holder;
    const set = (v: string) => (this.uniIdentity = setblock(this.uniIdentity, blocknumber, v));
    switch (blocknumber) {
      case DNA_HAIR_COLOR_BLOCK:
        return set(sanitizeHexcolor(H.hairColor));
      case DNA_FACIAL_HAIR_COLOR_BLOCK:
        return set(sanitizeHexcolor(H.facialHairColor));
      case DNA_SKIN_TONE_BLOCK:
        return set(constructBlock(skinTones().indexOf(H.skinTone) + 1, skinTones().length));
      case DNA_EYE_COLOR_BLOCK:
        return set(sanitizeHexcolor(H.eyeColor));
      case DNA_GENDER_BLOCK:
        return set(constructBlock(H.gender === "male" ? G_MALE : H.gender === "female" ? G_FEMALE : G_PLURAL, 3));
      case DNA_FACIAL_HAIR_STYLE_BLOCK:
        return set(constructBlock(facialHairStyles().indexOf(H.facialHairStyle) + 1, facialHairStyles().length));
      case DNA_HAIR_STYLE_BLOCK:
        return set(constructBlock(hairStyles().indexOf(H.hairStyle) + 1, hairStyles().length));
    }
  }

  /** force_give(): use addMutation or activateMutation instead. Returns true when the mutation was refused */
  forceGive(HM: Mutation | null) {
    let refused: boolean | undefined;
    if (this.holder && HM) {
      if (HM.cls === MUT_NORMAL) this.setSe(true, HM);
      refused = HM.onAcquiring(this.holder as Human);
      if (refused) HM.qdel();
      this.updateInstability();
    }
    return refused;
  }

  /** force_lose(): use removeMutation instead */
  forceLose(HM: Mutation | null) {
    if (!this.holder || !HM || !this.mutations.includes(HM)) return undefined;
    // Cluwne-banned players keep their genes, whatever the geneticist does (game/cluwne.ts)
    if ((this.holder.client?.cluwneUntil ?? 0) > Date.now()) return true;
    this.setSe(false, HM);
    const out = HM.onLosing(this.holder as Human);
    this.updateInstability(false);
    return out;
  }

  /** is_same_as() */
  isSameAs(D: DNA) {
    if (this.uniIdentity !== D.uniIdentity || this.realName !== D.realName) return false;
    if (this.mutationIndex.size !== D.mutationIndex.size || [...this.mutationIndex].some(([k, v]) => D.mutationIndex.get(k) !== v)) return false;
    const a = this.holder as Carbon & { speciesId?: string; features?: Record<string, string> };
    const b = D.holder as Carbon & { speciesId?: string; features?: Record<string, string> };
    return a.speciesId === b.speciesId && JSON.stringify(a.features) === JSON.stringify(b.features) && this.bloodType === D.bloodType;
  }

  /** update_instability(): extra mutations cost stability; at zero the DNA melts */
  updateInstability(alert = true) {
    this.stability = 100;
    for (const M of this.mutations) if (M.cls === MUT_EXTRA) this.stability -= M.instability * getMutationStabilizer(M);
    const holder = this.holder;
    if (!holder) return;
    let message = "";
    if (alert) {
      const s = this.stability;
      if (s >= 70 && s <= 90) message = "<span class='warning'>You shiver.</span>";
      else if (s >= 60 && s <= 69) message = "<span class='warning'>You feel cold.</span>";
      else if (s >= 40 && s <= 59) message = "<span class='warning'>You feel sick.</span>";
      else if (s >= 20 && s <= 39) message = "<span class='warning'>It feels like your skin is moving.</span>";
      else if (s >= 1 && s <= 19) message = "<span class='warning'>You can feel your cells burning.</span>";
      else if (s <= 0) message = "<span class='boldwarning'>You can feel your DNA exploding, we need to do something fast!</span>";
    }
    if (this.stability <= 0) world.events.emit("applyStatusEffect", holder, "dna_melt");
    if (message) holder.toChat(message);
  }

  /** update_dna_identity() */
  updateDnaIdentity() {
    this.uniIdentity = this.generateUniIdentity();
    this.uniqueEnzymes = this.generateUniqueEnzymes();
  }

  /** initialize_dna() */
  initializeDna(newbloodType: string | null = null, skipIndex = false) {
    if (newbloodType) this.bloodType = newbloodType;
    this.uniqueEnzymes = this.generateUniqueEnzymes();
    this.uniIdentity = this.generateUniIdentity();
    if (!skipIndex) this.generateDnaBlocks();
  }

  /** check_block(): switches the mutation on or off to match its sequence */
  checkBlock(mutation: string) {
    const HM = this.getMutation(mutation);
    if (this.checkBlockString(mutation)) {
      if (!HM) return this.addMutation(mutation, MUT_NORMAL);
      return undefined;
    }
    return this.forceLose(HM);
  }

  /** get_mutation(): the active mutation of a type, if there is one */
  getMutation(A: string) {
    return this.mutations.find((HM) => HM.type === A) ?? null;
  }

  checkBlockString(mutation: string) {
    if (this.mutationIndex.size > DNA_MUTATION_BLOCKS || !this.mutationIndex.has(mutation)) return false;
    return this.isGeneActive(mutation);
  }

  isGeneActive(mutation: string) {
    return this.mutationIndex.get(mutation) === getSequence(mutation);
  }

  /** set_se(): writes the true sequence in, or chips it again */
  setSe(on: boolean, HM: Mutation | null) {
    if (!HM || !this.mutationIndex.has(HM.type) || this.mutationIndex.size < DNA_MUTATION_BLOCKS) return undefined;
    if (on) this.mutationIndex.set(HM.type, getSequence(HM.type));
    else if (getSequence(HM.type) === this.mutationIndex.get(HM.type)) this.mutationIndex.set(HM.type, createSequence(HM.type, false, HM.difficulty));
    return true;
  }

  /** activate_mutation(): only for mutations already in the sequence; returns a boolean, not a new mob */
  activateMutation(mutation: string | Mutation | null) {
    if (!mutation) return false;
    const mutationType = typeof mutation === "string" ? mutation : mutation.type;
    if (!this.mutationInSequence(mutationType)) return false;
    this.addMutation(mutation, MUT_NORMAL);
    return true;
  }

  mutationInSequence(mutation: string | Mutation | null) {
    if (!mutation) return false;
    return this.mutationIndex.has(typeof mutation === "string" ? mutation : mutation.type);
  }
}

/** /datum/dna/stored: a brain's stored DNA, which never changes its mutations */
export class StoredDNA extends DNA {
  override addMutation() {
    return undefined;
  }
  override removeMutation() {
    return undefined;
  }
  override checkMutation() {
    return null;
  }
  override removeAllMutations() {}
  override removeMutationGroup() {}
}

// ---- attaching DNA to carbons: has_dna() and create_dna() ----

const dnaOf = new WeakMap<Carbon, DNA>();
/** The carbon's DNA, created and initialised the first time it's asked for */
export function getDNA(c: Carbon): DNA {
  let d = dnaOf.get(c);
  if (!d) {
    d = new DNA(c);
    dnaOf.set(c, d);
    setupGenetics();
    d.uniIdentity = d.generateUniIdentity();
    if (!(c instanceof Human)) {
      d.uniqueEnzymes = d.generateUniqueEnzymes();
      d.bloodType = randomBloodType();
    }
    d.generateDnaBlocks();
  }
  return d;
}
export function setDNA(c: Carbon, d: DNA) {
  dnaOf.set(c, d);
}
/** has_dna(): every carbon has DNA from creation (create_dna()), so it's made here the first time it's asked for */
export function hasDNA(c: Carbon) {
  if (dnaOf.has(c)) return true;
  if (!(c instanceof Carbon) || c.destroyed) return false;
  getDNA(c);
  return true;
}

// ---- mob procs ----

/** updateappearance(): reads the unique identity back onto the body */
export function updateappearance(C: Carbon, iconUpdate = true, _mutcolorUpdate = false, mutationsOverlayUpdate = false) {
  if (!hasDNA(C)) return;
  const D = getDNA(C);
  const g = deconstructBlock(getblock(D.uniIdentity, DNA_GENDER_BLOCK), 3);
  const G = C as Carbon & { gender?: string };
  G.gender = g === G_MALE ? "male" : g === G_FEMALE ? "female" : "plural";
  if (!(C instanceof Human)) return;
  const structure = D.uniIdentity;
  C.hairColor = hexBlockToColour(getblock(structure, DNA_HAIR_COLOR_BLOCK));
  C.facialHairColor = hexBlockToColour(getblock(structure, DNA_FACIAL_HAIR_COLOR_BLOCK));
  C.skinTone = skinTones()[deconstructBlock(getblock(structure, DNA_SKIN_TONE_BLOCK), skinTones().length) - 1] ?? C.skinTone;
  C.eyeColor = hexBlockToColour(getblock(structure, DNA_EYE_COLOR_BLOCK));
  C.facialHairStyle = facialHairStyles()[deconstructBlock(getblock(structure, DNA_FACIAL_HAIR_STYLE_BLOCK), facialHairStyles().length) - 1] ?? C.facialHairStyle;
  C.hairStyle = hairStyles()[deconstructBlock(getblock(structure, DNA_HAIR_STYLE_BLOCK), hairStyles().length) - 1] ?? C.hairStyle;
  if (iconUpdate) {
    C.updateIcon();
    if (mutationsOverlayUpdate) updateMutationsOverlay(C);
  }
}

/** domutcheck(): every gene in the index switched on or off to match */
export function domutcheck(C: Carbon) {
  if (!hasDNA(C)) return;
  const D = getDNA(C);
  for (const mutation of [...D.mutationIndex.keys()]) {
    D.checkBlock(mutation);
    // Monkeyized or humanized: there's a new mob coming, so stop here
    if (C.destroyed || C.notransform) return;
  }
  updateMutationsOverlay(C);
}

/** update_mutations_overlay(): mutations the species can't have are lost, and the indicators redrawn */
export function updateMutationsOverlay(C: Carbon) {
  if (!(C instanceof Human) || !hasDNA(C)) return;
  const D = getDNA(C);
  for (const CM of [...D.mutations]) if (CM.speciesAllowed.length && !CM.speciesAllowed.includes(C.speciesId)) D.forceLose(CM);
  C.updateIcon();
}

/** The overlays a human's mutations draw (their visual indicators) */
export function mutationOverlays(C: Carbon) {
  if (!hasDNA(C)) return [];
  const out: { icon: string; state: string; layer: number }[] = [];
  for (const M of getDNA(C).mutations) {
    const V = M.getVisualIndicator();
    if (V) out.push(V);
  }
  return out;
}

/** randmut(): a random mutation from the candidates */
export function randmut(C: Carbon, candidates: string[]) {
  if (!hasDNA(C)) return undefined;
  return getDNA(C).addMutation(pick(candidates));
}

/** easy_randmut(): a random mutation of the given qualities, from the holder's own sequence unless told otherwise */
export function easyRandmut(C: Carbon, quality = POSITIVE + NEGATIVE + MINOR_NEGATIVE, scrambled = true, sequence = true, excludeMonkey = true) {
  if (!hasDNA(C)) return undefined;
  setupGenetics();
  const D = getDNA(C);
  const mutations: Mutation[] = [];
  if (quality & POSITIVE) mutations.push(...goodMutations);
  if (quality & NEGATIVE) mutations.push(...badMutations);
  if (quality & MINOR_NEGATIVE) mutations.push(...notGoodMutations);
  let possible: string[] = [];
  for (const A of mutations) if ((!sequence || D.mutationInSequence(A.type)) && !D.getMutation(A.type) && !possible.includes(A.type)) possible.push(A.type);
  if (excludeMonkey) possible = possible.filter((p) => p !== RACEMUT);
  if (!possible.length) return undefined;
  const mutation = pick(possible);
  D.activateMutation(mutation);
  if (scrambled) {
    const HM = D.getMutation(mutation);
    if (HM) HM.scrambled = true;
  }
  return true;
}

/** randmuti(): scribbles over one block of the unique identity */
export function randmuti(C: Carbon) {
  if (!hasDNA(C)) return;
  const D = getDNA(C);
  const num = 1 + Math.floor(Math.random() * DNA_UNI_IDENTITY_BLOCKS);
  D.uniIdentity = setblock(D.uniIdentity, num, randomString(DNA_BLOCK_SIZE, HEX));
  updateappearance(C, true, false, true);
}

/** clean_dna() */
export function cleanDna(C: Carbon) {
  if (!hasDNA(C)) return;
  getDNA(C).removeAllMutations();
}

/** clean_randmut() */
export function cleanRandmut(C: Carbon, candidates: string[]) {
  cleanDna(C);
  randmut(C, candidates);
}

/** scramble_dna(): the structural enzymes regenerated, or the identity's blocks randomised, by chance */
export function scrambleDna(M: Carbon, ui = false, se = false, probability = 0) {
  if (!hasDNA(M)) return false;
  const D = getDNA(M);
  if (se) {
    for (let i = 1; i <= DNA_MUTATION_BLOCKS; i++) if (prob(probability)) D.generateDnaBlocks();
    domutcheck(M);
  }
  if (ui) {
    for (let i = 1; i <= DNA_UNI_IDENTITY_BLOCKS; i++) if (prob(probability)) D.uniIdentity = setblock(D.uniIdentity, i, randomString(DNA_BLOCK_SIZE, HEX));
    updateappearance(M, true, false, true);
  }
  return true;
}
world.events.on("scrambleDna", (M: Carbon, ui: boolean, probability: number) => void scrambleDna(M, ui, !ui, probability));

/** hardset_dna(): a new identity forced on a human (cloners, changelings, DNA injectors) */
export function hardsetDna(H: Human, opts: { ui?: string | null; mutationIndex?: Map<string, string> | null; newrealName?: string | null; newbloodType?: string | null; species?: Species | string | null; newfeatures?: Record<string, string> | null; mutations?: Mutation[] | null; forceTransferMutations?: boolean }) {
  const D = getDNA(H);
  if (opts.newfeatures) H.features = { ...opts.newfeatures };
  if (opts.species) {
    const from = opts.species;
    const fresh = newSpecies(typeof from === "string" ? from : from.type);
    if (typeof from !== "string") fresh.copyPropertiesFrom(from);
    H.setSpecies(fresh, false);
  }
  if (opts.newrealName) {
    H.realName = opts.newrealName;
    D.uniqueEnzymes = D.generateUniqueEnzymes();
  }
  if (opts.newbloodType) D.bloodType = opts.newbloodType;
  if (opts.ui) {
    D.uniIdentity = opts.ui;
    updateappearance(H, false);
  }
  if (opts.mutationIndex?.size) {
    D.mutationIndex = new Map(opts.mutationIndex);
    domutcheck(H);
  }
  if (opts.species || opts.newfeatures || opts.ui) {
    H.updateIcon();
    updateMutationsOverlay(H);
  }
  // Exotic mutations come through force_give; this can break conditional ones, so cloners shouldn't force it
  for (const HM of opts.mutations ?? []) if (HM.allowTransfer || opts.forceTransferMutations) D.forceGive(makeMutation(HM.type).init(HM.cls, 0, HM));
}

// ---- handle_mutations_and_radiation(): the temporary identity changes wear off ----

world.events.on("carbonMutations", (C: Living) => {
  if (!(C instanceof Carbon) || !hasDNA(C)) return;
  const D = getDNA(C);
  if (!D.temporaryMutations.size) return;
  for (const [mut, until] of [...D.temporaryMutations]) {
    if (until >= world.time) continue;
    if (mut === UI_CHANGED) {
      if (D.previous.UI) {
        D.uniIdentity = mergeText(D.uniIdentity, D.previous.UI);
        updateappearance(C, true, false, true);
        delete D.previous.UI;
      }
      D.temporaryMutations.delete(mut);
      continue;
    }
    if (mut === UE_CHANGED) {
      if (D.previous.name) {
        C.realName = D.previous.name;
        C.name = C.realName;
        delete D.previous.name;
      }
      if (D.previous.UE) {
        D.uniqueEnzymes = D.previous.UE;
        delete D.previous.UE;
      }
      if (D.previous.bloodType) {
        D.bloodType = D.previous.bloodType;
        delete D.previous.bloodType;
      }
      D.temporaryMutations.delete(mut);
      continue;
    }
  }
  for (const HM of [...D.mutations]) if (HM.timed) D.removeMutation(HM.type);
});

// ---- helpers ----

/** getleftblocks(), getrightblocks(), getblock() and setblock() */
export function getblock(input: string, blocknumber: number, blocksize = DNA_BLOCK_SIZE) {
  return input.slice(blocksize * (blocknumber - 1), blocksize * blocknumber);
}
export function setblock(istring: string, blocknumber: number, replacement: string, blocksize = DNA_BLOCK_SIZE) {
  if (!istring || !blocknumber || !replacement || !blocksize) return istring;
  return istring.slice(0, blocksize * (blocknumber - 1)) + replacement + istring.slice(blocksize * blocknumber);
}

/** construct_block(): a value from 1 to values, as a random hex number within its slice */
export function constructBlock(value: number, values: number, blocksize = DNA_BLOCK_SIZE) {
  const width = Math.floor(16 ** blocksize / values);
  if (value < 1) value = 1;
  value = value * width - (1 + Math.floor(Math.random() * width));
  return num2hex(value, blocksize);
}
/** deconstruct_block(): the hex back to a value from 1 to values */
export function deconstructBlock(value: string, values: number, blocksize = DNA_BLOCK_SIZE) {
  const width = Math.floor(16 ** blocksize / values);
  let v = Math.floor(parseInt(value, 16) / width) + 1;
  if (v > values) v = values;
  return v;
}

function num2hex(value: number, len: number) {
  return Math.max(0, Math.floor(value)).toString(16).padStart(len, "0").slice(-len);
}
export function randomString(len: number, chars: string) {
  let s = "";
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
/** sanitize_hexcolor(): the three-digit colour the identity stores */
export function sanitizeHexcolor(c: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c ?? "");
  if (m) return `${m[1][0]}${m[1][2]}${m[1][4]}`.toLowerCase();
  const s = /^#?([0-9a-f]{3})$/i.exec(c ?? "");
  return s ? s[1].toLowerCase() : "000";
}
function hexBlockToColour(b: string) {
  const c = sanitizeHexcolor(b);
  return `#${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}`;
}
/** merge_text(): the second string over the first, except where it has the null character */
export function mergeText(into: string, from: string, nullChar = "_") {
  let out = "";
  for (let i = 0; i < into.length; i++) out += from[i] === nullChar ? into[i] : from[i] ?? "";
  return out;
}

/** The species' inert_mutation: dwarfism by default */
export function inertMutationOf(species: { inertMutation?: string }) {
  return species.inertMutation ?? DWARFISM;
}

/** on_species_loss(): a different inert mutation takes the old one's place in the index */
world.events.on("speciesChanged", (H: Human, old: { inertMutation?: string }) => {
  if (!hasDNA(H)) return;
  const D = getDNA(H);
  const from = inertMutationOf(old);
  const to = inertMutationOf(H.species);
  if (from === to || !D.mutationIndex.size || !D.mutationIndex.has(from)) return;
  D.removeMutation(from);
  // Kept at the same spot, so there are no shortcuts
  D.mutationIndex = new Map([...D.mutationIndex].map(([k, v]) => (k === from ? [to, createSequence(to, false)] : [k, v])));
});

export function logGenetics(text: string) {
  log(LogCategory.Game, `[genetics] ${text}`);
}

/** The genetic instability's horrible fate, for code that can't import the mutation behaviours */
export const geneticsHooks = {
  somethingHorrible: (_H: Human, _ignoreStability: boolean) => {},
};

// human/fully_heal(): only the good mutations stay
world.events.on("humanFullyHeal", (H: Human) => {
  const dna = getDNA(H);
  for (const HM of [...dna.mutations]) if (HM.quality !== POSITIVE) dna.removeMutation(HM.type);
});

// drop_limb(): some mutations require having specific limbs to be kept
world.events.on("limbReqLost", (C: Carbon, zone: string) => {
  const dna = (C as Carbon & { dna?: DNA | null }).dna;
  if (!dna) return;
  for (const MT of [...dna.mutations]) if (MT.limbReq && MT.limbReq === zone) dna.forceLose(MT);
});

speciesHooks.easyRandmut = (H, quality) => void easyRandmut(H, quality);
speciesHooks.randmuti = randmuti;
speciesHooks.domutcheck = domutcheck;
