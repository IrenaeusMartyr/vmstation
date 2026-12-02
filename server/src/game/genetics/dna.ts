// The 2019 genetics model. Ported from datums/dna.dm + datums/mutations.dm.
// Every carbon has 8 mutation blocks (gene sequences, some letters scrambled to X), a unique identity string
// (hair, colours, gender in hex), and a list of active mutations. Fix a sequence on the DNA console and the
// mutation switches on. Inject too many non-native ones and your DNA gets unstable. Then it melts. Don't do that
import { Stat } from "../../engine/mob";
import { world } from "../../engine/world";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import type { Carbon } from "../mobs/human";
import { Human } from "../mobs/human";
import { accessories, SKIN_TONES } from "../mobs/appearance_data";
import { log, LogCategory } from "../../log";
import { pick, shuffle } from "../util";

export const DNA_BLOCK_SIZE = 3;
export const DNA_UNI_IDENTITY_BLOCKS = 7;
export const DNA_SEQUENCE_LENGTH = 4;
export const DNA_MUTATION_BLOCKS = 8;
export enum MutClass {
  /** In the sequence: fix the gene to turn it on */
  Normal = 1,
  /** injected/added on top: costs stability */
  Extra = 2,
  /** Wizards, admins, races: not touchable */
  Other = 3,
}
export enum Quality {
  Positive = 1,
  Negative = 2,
  MinorNegative = 4,
}
export const UI_BLOCK = { HairColor: 1, FacialHairColor: 2, SkinTone: 3, EyeColor: 4, Gender: 5, FacialHairStyle: 6, HairStyle: 7 } as const;
const RACEMUT = "race";

/** Static per-type data, from the typetree */
export interface MutationDef {
  id: string; // Path tail: "hulk", "thermal/x_ray"
  name: string;
  desc: string;
  quality: number;
  difficulty: number;
  instability: number;
  locked: boolean;
  blocks: number;
  textGain: string;
  textLose: string;
  timeCoeff: number;
  conflicts: string[];
  speciesAllowed: string[];
  healthReq: number | null;
  /** Which chromosomes can touch it. -1 = locked (original stabilizer_coeff etc) */
  coeffs: { stabilizer: number; synchronizer: number; power: number; energy: number };
}
/** a mutation living in someone (or in console storage) */
export interface MutationInst {
  id: string;
  cls: MutClass;
  scrambled: boolean;
  /** chromosome coefficients (original stabilizer/synchronizer/power/energy) */
  stabilizer: number;
  synchronizer: number;
  power: number;
  energy: number;
  chromosome: string | null;
  mutadoneProof: boolean;
  /** Timed (injected) mutations go away at this ms timestamp */
  expires: number;
}

export const DEFS = new Map<string, MutationDef>();
function loadDefs() {
  if (DEFS.size) return;
  for (const p of subtypesOf("/datum/mutation/human")) {
    const v = resolvedVars(p);
    const id = p.replace("/datum/mutation/human/", "");
    if (!v.name || v.name === "mutation") continue;
    const conflicts = Array.isArray(v.conflicts) ? (v.conflicts as unknown[]).map((c) => String((c as { $type?: string })?.$type ?? c).replace("/datum/mutation/human/", "")) : [];
    DEFS.set(id, {
      id, name: String(v.name), desc: String(v.desc ?? ""), quality: Number(v.quality ?? 0), difficulty: Number(v.difficulty ?? 8),
      instability: Number(v.instability ?? 0), locked: !!v.locked, blocks: Number(v.blocks ?? 4),
      textGain: String(v.textGainIndication ?? ""), textLose: String(v.textLoseIndication ?? ""), timeCoeff: Number(v.timeCoeff ?? 1),
      conflicts, speciesAllowed: Array.isArray(v.speciesAllowed) ? (v.speciesAllowed as unknown[]).map(String) : [], healthReq: v.healthReq == null ? null : Number(v.healthReq),
      coeffs: { stabilizer: Number(v.stabilizerCoeff ?? 1), synchronizer: Number(v.synchronizerCoeff ?? -1), power: Number(v.powerCoeff ?? -1), energy: Number(v.energyCoeff ?? -1) },
    });
  }
}

// ---- per-round randomness: every gene's true sequence and its "Mutation #N" alias ----
export const genetics = {
  sequences: new Map<string, string>(),
  aliases: new Map<string, string>(),
  /** discovered by the station's research (the original techweb discovered_mutations) */
  discovered: new Set<string>(),
};
const ACTIVE_PAIRS = ["AT", "TA", "GC", "CG"];
function generateGeneSequence(blocks: number) {
  let s = "";
  for (let i = 0; i < blocks * DNA_SEQUENCE_LENGTH; i++) s += pick(ACTIVE_PAIRS);
  return s;
}
export function initGenetics() {
  loadDefs();
  const nums = shuffle([...Array(DEFS.size).keys()].map((n) => n + 1));
  let i = 0;
  for (const d of DEFS.values()) {
    genetics.sequences.set(d.id, generateGeneSequence(d.blocks));
    genetics.aliases.set(d.id, `Mutation ${nums[i++]}`);
  }
}
export const trueSequence = (id: string) => genetics.sequences.get(id) ?? "";
export const mutationFromAlias = (alias: string) => [...genetics.aliases].find(([, a]) => a === alias)?.[0] ?? null;

/** Original create_sequence(): the true sequence with `difficulty` letters knocked out to X */
export function createSequence(id: string, active: boolean, difficulty?: number) {
  const def = DEFS.get(id);
  let seq = trueSequence(id);
  if (active || !def) return seq;
  let n = (difficulty ?? def.difficulty) + Math.floor(Math.random() * 7) - 2;
  while (n-- > 0) {
    const i = Math.floor(Math.random() * seq.length);
    seq = seq.slice(0, i) + "X" + seq.slice(i + 1);
  }
  return seq;
}

export const goodMutations = () => [...DEFS.values()].filter((d) => d.quality === Quality.Positive && !d.locked);
export const badMutations = () => [...DEFS.values()].filter((d) => d.quality === Quality.Negative && !d.locked);
export const notGoodMutations = () => [...DEFS.values()].filter((d) => d.quality === Quality.MinorNegative && !d.locked);

// ---- the dna datum ----
export class DNA {
  holder: Carbon;
  ui = "";
  /** Mutation id -> its (possibly scrambled) gene string, 8 of them */
  index = new Map<string, string>();
  mutations: MutationInst[] = [];
  stability = 100;
  /** Mutagen'd: active genes show up as ????? on the console */
  scrambled = false;
  meltingSince = 0;
  constructor(holder: Carbon) {
    this.holder = holder;
  }
  generateBlocks() {
    loadDefs();
    const pool = shuffle([...goodMutations(), ...badMutations(), ...notGoodMutations()].filter((d) => d.id !== RACEMUT));
    this.index.clear();
    const monkey = this.holder.isType("/mob/living/carbon/monkey");
    this.index.set(RACEMUT, createSequence(RACEMUT, monkey));
    for (const d of pool.slice(0, DNA_MUTATION_BLOCKS - 1)) this.index.set(d.id, createSequence(d.id, false));
    // shuffle the order like the original shuffle_inplace(mutation_index)
    this.index = new Map(shuffle([...this.index]));
    if (monkey && !this.has(RACEMUT)) this.mutations.push(newInst(RACEMUT, MutClass.Normal));
  }
  get(id: string) {
    return this.mutations.find((m) => m.id === id) ?? null;
  }
  has(id: string) {
    return !!this.get(id);
  }
  inSequence(id: string) {
    return this.index.has(id);
  }
  isGeneActive(id: string) {
    return this.index.get(id) === trueSequence(id);
  }
  /** Original domutcheck(): genes that read right switch on, ones that don't switch off */
  check() {
    for (const [id] of this.index) {
      const m = this.get(id);
      if (this.isGeneActive(id)) {
        if (!m) this.add(id, MutClass.Normal);
      } else if (m && m.cls === MutClass.Normal) this.remove(id);
    }
  }
  /** Turn a mutation on. Returns false if it was refused (conflict, wrong species, too hurt) */
  add(id: string, cls: MutClass = MutClass.Other, timeMs = 0, from?: MutationInst): boolean {
    const def = DEFS.get(id);
    if (!def || this.has(id)) return false;
    const h = this.holder;
    if (h.stat === Stat.Dead) return false;
    if (def.speciesAllowed.length && !(h instanceof Human && def.speciesAllowed.includes(h.speciesId))) return false;
    if (def.healthReq !== null && h.health < def.healthReq) return false;
    for (const other of this.mutations) {
      if (DEFS.get(other.id)?.conflicts.includes(id) || def.conflicts.includes(other.id)) {
        h.toChat("<span class='warning'>You feel your genes resisting something.</span>");
        return false;
      }
    }
    if (cls === MutClass.Normal && this.index.has(id)) this.index.set(id, trueSequence(id));
    const inst = from ? { ...from, cls } : newInst(id, cls);
    if (timeMs) inst.expires = Date.now() + timeMs;
    this.mutations.push(inst);
    if (def.textGain) h.toChat(def.textGain);
    world.events.emit("mutationGained", h, inst);
    this.updateInstability();
    return true;
  }
  remove(id: string) {
    const m = this.get(id);
    if (!m) return false;
    // Cluwne banned players keep their genes, whatever the geneticist does (game/cluwne.ts)
    if ((this.holder.client?.cluwneUntil ?? 0) > Date.now()) return false;
    this.mutations = this.mutations.filter((x) => x !== m);
    if (m.cls === MutClass.Normal && this.index.get(id) === trueSequence(id)) this.index.set(id, createSequence(id, false));
    const def = DEFS.get(id);
    if (def?.textLose && this.holder.stat !== Stat.Dead) this.holder.toChat(def.textLose);
    world.events.emit("mutationLost", this.holder, m);
    this.updateInstability(false);
    return true;
  }
  /** mutadone passes true: reinforced (chromosome'd) mutations shrug it off */
  removeAll(classes: MutClass[] = [MutClass.Normal, MutClass.Extra, MutClass.Other], mutadone = false) {
    for (const m of [...this.mutations]) if (classes.includes(m.cls) && !(mutadone && m.mutadoneProof)) this.remove(m.id);
  }
  updateInstability(alert = true) {
    this.stability = 100;
    for (const m of this.mutations) if (m.cls === MutClass.Extra) this.stability -= (DEFS.get(m.id)?.instability ?? 0) * m.stabilizer;
    if (!alert) return;
    const s = this.stability;
    const msg = s >= 90 ? "" : s >= 70 ? "<span class='warning'>You shiver.</span>" : s >= 60 ? "<span class='warning'>You feel cold.</span>" : s >= 40 ? "<span class='warning'>You feel sick.</span>"
      : s >= 20 ? "<span class='warning'>It feels like your skin is moving.</span>" : s >= 1 ? "<span class='warning'>You can feel your cells burning.</span>" : "<span class='boldwarning'>You can feel your DNA exploding, we need to do something fast!</span>";
    if (msg) this.holder.toChat(msg);
    if (s <= 0 && !this.meltingSince) this.meltingSince = Date.now();
    if (s > 0) this.meltingSince = 0;
  }
  // ---- unique identity ----
  generateUI() {
    const h = this.holder;
    const blocks: string[] = [];
    for (let i = 1; i <= DNA_UNI_IDENTITY_BLOCKS; i++) blocks.push(randomHex(DNA_BLOCK_SIZE));
    if (h instanceof Human) {
      const hair = accessories("hair").map((a) => a.name);
      const facial = accessories("facial_hair").map((a) => a.name);
      const tones = Object.keys(SKIN_TONES);
      blocks[UI_BLOCK.HairColor - 1] = colorToBlock(h.hairColor);
      blocks[UI_BLOCK.FacialHairColor - 1] = colorToBlock(h.facialHairColor);
      blocks[UI_BLOCK.SkinTone - 1] = constructBlock(tones.indexOf(h.skinTone) + 1, tones.length);
      blocks[UI_BLOCK.EyeColor - 1] = colorToBlock(h.eyeColor);
      blocks[UI_BLOCK.FacialHairStyle - 1] = constructBlock(facial.indexOf(h.facialHairStyle) + 1, facial.length);
      blocks[UI_BLOCK.HairStyle - 1] = constructBlock(hair.indexOf(h.hairStyle) + 1, hair.length);
    }
    blocks[UI_BLOCK.Gender - 1] = constructBlock(h instanceof Human ? (h.gender === "male" ? 1 : h.gender === "female" ? 2 : 3) : 3, 3);
    this.ui = blocks.join("");
  }
  /** Original updateappearance(): read the UI back onto the body */
  applyUI() {
    const h = this.holder;
    if (!(h instanceof Human)) return;
    const hair = accessories("hair").map((a) => a.name);
    const facial = accessories("facial_hair").map((a) => a.name);
    const tones = Object.keys(SKIN_TONES);
    h.hairColor = blockToColor(getBlock(this.ui, UI_BLOCK.HairColor));
    h.facialHairColor = blockToColor(getBlock(this.ui, UI_BLOCK.FacialHairColor));
    h.eyeColor = blockToColor(getBlock(this.ui, UI_BLOCK.EyeColor));
    h.skinTone = tones[deconstructBlock(getBlock(this.ui, UI_BLOCK.SkinTone), tones.length) - 1] ?? h.skinTone;
    const g = deconstructBlock(getBlock(this.ui, UI_BLOCK.Gender), 3);
    h.gender = g === 1 ? "male" : g === 2 ? "female" : "plural";
    h.hairStyle = hair[deconstructBlock(getBlock(this.ui, UI_BLOCK.HairStyle), hair.length) - 1] ?? h.hairStyle;
    h.facialHairStyle = facial[deconstructBlock(getBlock(this.ui, UI_BLOCK.FacialHairStyle), facial.length) - 1] ?? h.facialHairStyle;
    h.updateIcon();
  }
}

export function newInst(id: string, cls: MutClass): MutationInst {
  return { id, cls, scrambled: false, stabilizer: 1, synchronizer: 1, power: 1, energy: 1, chromosome: null, mutadoneProof: false, expires: 0 };
}

// ---- hex block helpers (original construct_block / deconstruct_block / getblock / setblock) ----
export function randomHex(n: number) {
  let s = "";
  for (let i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
  return s;
}
export function constructBlock(value: number, values: number, size = DNA_BLOCK_SIZE) {
  const width = Math.floor(16 ** size / Math.max(1, values));
  const v = Math.max(1, value) * width - (1 + Math.floor(Math.random() * width));
  return Math.max(0, v).toString(16).padStart(size, "0").slice(-size);
}
export function deconstructBlock(hex: string, values: number, size = DNA_BLOCK_SIZE) {
  const width = Math.floor(16 ** size / Math.max(1, values));
  return Math.min(values, Math.floor(parseInt(hex, 16) / width) + 1);
}
export function getBlock(s: string, n: number, size = DNA_BLOCK_SIZE) {
  return s.slice((n - 1) * size, n * size);
}
export function setBlock(s: string, n: number, rep: string, size = DNA_BLOCK_SIZE) {
  return s.slice(0, (n - 1) * size) + rep + s.slice(n * size);
}
/** "#a0b0c0" -> "abc" (the original kept 3-digit colours in the UI) */
function colorToBlock(c: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  if (m) return `${m[1][0]}${m[1][2]}${m[1][4]}`.toLowerCase();
  const s = /^#?([0-9a-f]{3})$/i.exec(c);
  return s ? s[1].toLowerCase() : "000";
}
function blockToColor(b: string) {
  return `#${b[0]}${b[0]}${b[1]}${b[1]}${b[2]}${b[2]}`;
}

// ---- attaching dna to carbons ----
const dnaOf = new WeakMap<Carbon, DNA>();
export function getDNA(c: Carbon): DNA {
  let d = dnaOf.get(c);
  if (!d) {
    d = new DNA(c);
    dnaOf.set(c, d);
    if (!genetics.sequences.size) initGenetics();
    d.generateUI();
    d.generateBlocks();
  }
  return d;
}
export function setDNA(c: Carbon, d: DNA) {
  dnaOf.set(c, d);
}
export function hasDNA(c: Carbon) {
  return dnaOf.has(c);
}

/** Original easy_randmut(): give someone a random mutation from their own sequence */
export function easyRandmut(c: Carbon, quality: number, scrambled = true, exclude = [RACEMUT]) {
  const d = getDNA(c);
  const pool = [...DEFS.values()].filter((m) => !m.locked && m.quality & quality && d.inSequence(m.id) && !d.has(m.id) && !exclude.includes(m.id));
  if (!pool.length) return false;
  const m = pick(pool);
  d.add(m.id, MutClass.Normal);
  const inst = d.get(m.id);
  if (inst && scrambled) inst.scrambled = true;
  return true;
}
/** Original randmuti(): scribble on a random UI block */
export function randmutI(c: Carbon) {
  const d = getDNA(c);
  d.ui = setBlock(d.ui, 1 + Math.floor(Math.random() * DNA_UNI_IDENTITY_BLOCKS), randomHex(DNA_BLOCK_SIZE));
  d.applyUI();
}

world.events.on("roundStart", () => {
  if (!genetics.sequences.size) initGenetics();
});
export function logGenetics(text: string) {
  log(LogCategory.Game, `[genetics] ${text}`);
}

// dna.check_mutation(TK), for code that can't import genetics
world.events.on("hasTelekinesis", (H: Carbon, out: { tk: boolean }) => {
  if (getDNA(H).has("telekinesis")) out.tk = true;
});

/**
 * scramble_dna(): the retrovirus. Structural enzymes are regenerated (per block, by chance) and the mutations they
 * read rechecked; or the unique identity's blocks are randomised by chance and the body's look follows
 */
export function scrambleDna(M: Carbon, ui: boolean, se: boolean, probability: number) {
  if (!hasDNA(M)) return false;
  const d = getDNA(M);
  if (se) {
    for (let i = 1; i <= DNA_MUTATION_BLOCKS; i++) if (Math.random() * 100 < probability) d.generateBlocks();
    d.check();
  }
  if (ui) {
    for (let i = 1; i <= DNA_UNI_IDENTITY_BLOCKS; i++) if (Math.random() * 100 < probability) d.ui = setBlock(d.ui, i, randomHex(DNA_BLOCK_SIZE));
    d.applyUI();
  }
  return true;
}
world.events.on("scrambleDna", (M: Carbon, ui: boolean, probability: number) => void scrambleDna(M, ui, !ui, probability));
