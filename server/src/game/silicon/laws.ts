// A silicon's lawset (code/datums/ai_laws.dm). The lawset types and their laws come from the /datum/ai_laws
// typetree; which lawset a new silicon starts with is set by DEFAULT_LAWS and its companion settings.
// A lawset may have no owner: an AI core under construction carries one, and law boards can be installed into it.
import fs from "node:fs";
import path from "node:path";
import { ROOT, settings } from "../../config";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { log, LogCategory } from "../../log";
import { pick, rand, pickWeight } from "../util";
import type { Silicon } from "../mobs/silicon";

export const LAW_DEVIL = "devil";
export const LAW_ZEROTH = "zeroth";
export const LAW_INHERENT = "inherent";
export const LAW_SUPPLIED = "supplied";
export const LAW_ION = "ion";
export const LAW_HACKED = "hacked";
export type LawGroup = typeof LAW_DEVIL | typeof LAW_ZEROTH | typeof LAW_INHERENT | typeof LAW_SUPPLIED | typeof LAW_ION | typeof LAW_HACKED;

/** DEFAULT_AI_LAWID */
export const DEFAULT_AI_LAWID = "default";

/** ionnum(): the scrambled number that ion and hacked laws show in place of one */
export function ionnum() {
  const c = ["!", "@", "#", "$", "%", "^", "&"];
  const d = [...c, "*"];
  return `${pick(c)}${pick(d)}${pick(d)}${pick(d)}`;
}

/** A typetree value such as ("Serve your master.") or a plain string, as text */
function rawText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object" && "$raw" in (v as object)) {
    const m = /^\(?\s*"(.*)"\s*\)?$/s.exec(String((v as { $raw: unknown }).$raw));
    return m ? m[1] : null;
  }
  return String(v);
}
const strList = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

/** The custom laws file (silicon_laws.txt): every line that is not blank and does not start with # */
export function customLawLines(): string[] {
  const file = path.isAbsolute(settings.game.siliconLawsFile) ? settings.game.siliconLawsFile : path.join(ROOT, settings.game.siliconLawsFile);
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  } catch {
    return [];
  }
}

/** vmstation: the lawset that stands in for Asimov wherever the original hard-codes the three laws (DEFAULT_LAWS 0,
 *  and the empty custom laws failsafe) */
export const DEFAULT_LAWSET = "/datum/ai_laws/default/llm";
const defaultInherentLaws = (): string[] => strList(resolvedVars(DEFAULT_LAWSET).inherent);

/** /datum/ai_laws */
export class AiLaws {
  /** The lawset's type path, such as /datum/ai_laws/default/asimov */
  type = "/datum/ai_laws";
  name = "Unknown Laws";
  zeroth: string | null = null;
  /** zeroth_borg: what synced cyborgs get instead of the AI's zeroth law */
  zerothBorg: string | null = null;
  inherent: string[] = [];
  /** By priority: supplied[n] is law priority n, and empty strings are free slots */
  supplied: string[] = [];
  ion: string[] = [];
  hacked: string[] = [];
  devillaws: string[] | null = [];
  owner: Silicon | null = null;
  id = DEFAULT_AI_LAWID;

  /** new /datum/ai_laws/<type>: the lawset with that type's laws, including the custom and malfunction New() procs */
  static create(type = "/datum/ai_laws"): AiLaws {
    const L = new AiLaws();
    L.type = type;
    const v = resolvedVars(type);
    if (v.name !== undefined) L.name = String(v.name);
    if (v.id !== undefined) L.id = String(v.id);
    L.zeroth = rawText(v.zeroth);
    L.zerothBorg = rawText(v.zerothBorg);
    L.inherent = strList(v.inherent);
    L.supplied = strList(v.supplied);
    L.ion = strList(v.ion);
    L.hacked = strList(v.hacked);
    if (isSubtype(type, "/datum/ai_laws/malfunction")) {
      L.setZerothLaw("<span class='danger'>ERROR ER0RR $R0RRO$!R41.%%!!(%$^^__+ @#F0E4'STATION OVERRUN, ASSUME CONTROL TO CONTAIN OUTBREAK#*`&110010</span>");
      L.setLawsConfig();
    } else if (isSubtype(type, "/datum/ai_laws/custom")) {
      // Reads silicon_laws.txt so server hosts can set custom starting laws
      for (const line of customLawLines()) L.addInherentLaw(line);
      // A failsafe against lawless AIs
      if (!L.inherent.length) {
        log(LogCategory.Game, "AI created with empty custom laws, laws set to the default lawset. Please check silicon_laws.txt.");
        for (const law of defaultInherentLaws()) L.addInherentLaw(law);
      }
    }
    return L;
  }

  /** lawid_to_type() */
  static lawidToType(lawid: string): string | null {
    for (const p of subtypesOf("/datum/ai_laws")) if (p !== "/datum/ai_laws" && String(resolvedVars(p).id ?? DEFAULT_AI_LAWID) === lawid) return p;
    return null;
  }

  /** set_laws_config(): the starting laws DEFAULT_LAWS asks for */
  setLawsConfig() {
    const lawIds = settings.game.randomLaws;
    switch (settings.game.defaultLaws) {
      case 0:
        for (const law of defaultInherentLaws()) this.addInherentLaw(law);
        break;
      case 1:
        this.inherent = AiLaws.create("/datum/ai_laws/custom").inherent;
        break;
      case 2: {
        const all = subtypesOf("/datum/ai_laws").filter((p) => p !== "/datum/ai_laws");
        const randlaws = all.filter((p) => lawIds.includes(String(resolvedVars(p).id ?? DEFAULT_AI_LAWID)));
        const lawtype = randlaws.length ? pick(randlaws) : pick(subtypesOf("/datum/ai_laws/default").filter((p) => p !== "/datum/ai_laws/default"));
        this.inherent = AiLaws.create(lawtype).inherent;
        break;
      }
      case 3:
        this.pickWeightedLawset();
        break;
    }
  }

  /** pick_weighted_lawset(): a lawset by the LAW_WEIGHT settings; ids with no lawset are dropped with a warning */
  pickWeightedLawset() {
    let lawtype: string | null = null;
    const weights = { ...settings.game.lawWeights };
    while (!lawtype && Object.keys(weights).length) {
      const possibleId = pickWeight(weights, true);
      if (possibleId === null) break;
      lawtype = AiLaws.lawidToType(possibleId);
      if (!lawtype) {
        delete weights[possibleId];
        console.warn(`[laws] Bad lawid in LAW_WEIGHTS: ${possibleId}`);
      }
    }
    if (!lawtype) {
      console.warn("[laws] No LAW_WEIGHTS entries.");
      lawtype = "/datum/ai_laws/default/asimov";
    }
    this.inherent = AiLaws.create(lawtype).inherent;
  }

  /** get_law_amount() */
  getLawAmount(groups: string[]): number {
    let n = 0;
    if (this.devillaws && groups.includes(LAW_DEVIL)) n++;
    if (this.zeroth && groups.includes(LAW_ZEROTH)) n++;
    if (this.ion.length && groups.includes(LAW_ION)) n += this.ion.length;
    if (this.hacked.length && groups.includes(LAW_HACKED)) n += this.hacked.length;
    if (this.inherent.length && groups.includes(LAW_INHERENT)) n += this.inherent.length;
    if (this.supplied.length && groups.includes(LAW_SUPPLIED)) for (const law of this.supplied) if (law.length > 0) n++;
    return n;
  }

  setLawSixsixsix(laws: string[] | null) {
    this.devillaws = laws;
  }

  /** set_zeroth_law(): a cyborg-specific law zero is only replaced when one is given */
  setZerothLaw(law: string | null, lawBorg: string | null = null) {
    this.zeroth = law;
    // Slaved cyborgs can see a different law zero from their AI's
    if (lawBorg) this.zerothBorg = lawBorg;
  }

  addInherentLaw(law: string) {
    if (!this.inherent.includes(law)) this.inherent.push(law);
  }
  addIonLaw(law: string) {
    this.ion.push(law);
  }
  addHackedLaw(law: string) {
    this.hacked.push(law);
  }
  clearInherentLaws() {
    this.inherent = [];
  }
  /** add_supplied_law(): the law goes in at priority `number`, padding the list with free slots */
  addSuppliedLaw(number: number, law: string) {
    while (this.supplied.length < number + 1) this.supplied.push("");
    this.supplied[number] = law;
  }

  /** replace_random_law(): a random law from the given groups is swapped for this one; returns the old law */
  replaceRandomLaw(law: string, groups: string[]): string | null {
    const replaceable: Record<string, number> = {};
    if (this.zeroth && groups.includes(LAW_ZEROTH)) replaceable[LAW_ZEROTH] = 1;
    if (this.ion.length && groups.includes(LAW_ION)) replaceable[LAW_ION] = this.ion.length;
    // The original files the hacked count under the ion group, so hacked laws are never replaced directly
    if (this.hacked.length && groups.includes(LAW_HACKED)) replaceable[LAW_ION] = this.hacked.length;
    if (this.inherent.length && groups.includes(LAW_INHERENT)) replaceable[LAW_INHERENT] = this.inherent.length;
    if (this.supplied.length && groups.includes(LAW_SUPPLIED)) replaceable[LAW_SUPPLIED] = this.supplied.length;
    const picked = pickWeight(replaceable);
    const swap = (list: string[]) => {
      if (!list.length) return null;
      const i = rand(0, list.length - 1);
      const old = list[i];
      list[i] = law;
      return old;
    };
    switch (picked) {
      case LAW_ZEROTH: {
        const old = this.zeroth;
        this.setZerothLaw(law);
        return old;
      }
      case LAW_ION:
        return swap(this.ion);
      case LAW_HACKED:
        return swap(this.hacked);
      case LAW_INHERENT:
        return swap(this.inherent);
      case LAW_SUPPLIED:
        return swap(this.supplied);
    }
    return null;
  }

  /** shuffle_laws(): the laws in the given groups trade places */
  shuffleLaws(groups: string[]) {
    const laws: string[] = [];
    if (this.ion.length && groups.includes(LAW_ION)) laws.push(...this.ion);
    if (this.hacked.length && groups.includes(LAW_HACKED)) laws.push(...this.hacked);
    if (this.inherent.length && groups.includes(LAW_INHERENT)) laws.push(...this.inherent);
    if (this.supplied.length && groups.includes(LAW_SUPPLIED)) for (const law of this.supplied) if (law.length) laws.push(law);
    const take = () => laws.splice(rand(0, Math.max(0, laws.length - 1)), 1)[0];
    if (this.ion.length && groups.includes(LAW_ION)) for (let i = 0; i < this.ion.length; i++) this.ion[i] = take();
    if (this.hacked.length && groups.includes(LAW_HACKED)) for (let i = 0; i < this.hacked.length; i++) this.hacked[i] = take();
    if (this.inherent.length && groups.includes(LAW_INHERENT)) for (let i = 0; i < this.inherent.length; i++) this.inherent[i] = take();
    if (this.supplied.length && groups.includes(LAW_SUPPLIED)) {
      // As in the original, the shuffled supplied laws fill the list from the top, over any free slots
      let i = 0;
      for (const law of [...this.supplied]) {
        if (law.length) this.supplied[i] = take();
        if (!laws.length) break;
        i++;
      }
    }
  }

  /** remove_law(): by the number it shows, counting inherent laws first and then the supplied ones */
  removeLaw(number: number): string | undefined {
    if (number <= 0) return undefined;
    if (this.inherent.length && number <= this.inherent.length) {
      const law = this.inherent[number - 1];
      this.inherent.splice(this.inherent.indexOf(law), 1);
      return law;
    }
    const suppliedLaws: number[] = [];
    this.supplied.forEach((law, i) => law.length > 0 && suppliedLaws.push(i));
    if (suppliedLaws.length && number <= this.inherent.length + suppliedLaws.length) {
      const law = this.supplied[suppliedLaws[number - this.inherent.length - 1]];
      this.supplied.splice(this.supplied.indexOf(law), 1);
      return law;
    }
    return undefined;
  }

  clearSuppliedLaws() {
    this.supplied = [];
  }
  clearIonLaws() {
    this.ion = [];
  }
  clearHackedLaws() {
    this.hacked = [];
  }

  /** show_laws() */
  showLaws(who: { toChat(m: string): void } | null) {
    const lines = this.getLawList(true);
    if (who) for (const law of lines) who.toChat(law);
    else for (const p of world.players) for (const law of lines) p.toChat(law);
  }

  /** clear_zeroth_law(): an antagonist silicon (or an antagonist AI's deployed shell) keeps it unless forced */
  clearZerothLaw(force = false) {
    if (!force) {
      const out = { special: false };
      if (this.owner) world.events.emit("siliconSpecialRole", this.owner, out);
      if (out.special) return;
    }
    this.zeroth = null;
    this.zerothBorg = null;
  }

  clearLawSixsixsix(force = false) {
    const devil = { is: false };
    if (this.owner) world.events.emit("isDevil", this.owner, devil);
    if (force || !devil.is) this.devillaws = null;
  }

  /** associate() */
  associate(M: Silicon) {
    if (!this.owner) this.owner = M;
  }

  /**
   * get_law_list(): devil, zeroth, hacked, ion, then the inherent and supplied laws numbered on from 1.
   * With `html` off the laws come back as plain text (the stat panel, logs and spoken laws).
   */
  getLawList(includeZeroth = false, showNumbers = true, html = true): string[] {
    const data: string[] = [];
    const col = (c: string, t: string, bold = false) => (html ? `<font color='${c}'>${bold ? `<b>${escapeHtml(t)}</b>` : escapeHtml(t)}</font>` : t);
    if (includeZeroth && this.devillaws?.length) for (const i of this.devillaws) data.push(`${showNumbers ? "666:" : ""} ${col("#cc5500", i)}`);
    // A zeroth law set by the game itself (the malfunction lawset's) carries its own markup and is shown as is
    if (includeZeroth && this.zeroth) data.push(`${showNumbers ? "0:" : ""} ${html && this.zeroth.startsWith("<span") ? `<font color='#ff0000'><b>${this.zeroth}</b></font>` : col("#ff0000", this.zeroth, true)}`);
    for (const law of this.hacked) if (law.length > 0) data.push(`${showNumbers ? `${ionnum()}:` : ""} ${col("#660000", law)}`);
    for (const law of this.ion) if (law.length > 0) data.push(`${showNumbers ? `${ionnum()}:` : ""} ${col("#547DFE", law)}`);
    let number = 1;
    for (const law of this.inherent) if (law.length > 0) data.push(`${showNumbers ? `${number++}:` : ""} ${html ? escapeHtml(law) : law}`);
    for (const law of this.supplied) if (law.length > 0) data.push(`${showNumbers ? `${number++}:` : ""} ${col("#990099", law)}`);
    return data;
  }

  /** A copy of the laws, for a cyborg or a new core that takes them over */
  copy(): AiLaws {
    const L = new AiLaws();
    Object.assign(L, { type: this.type, name: this.name, zeroth: this.zeroth, zerothBorg: this.zerothBorg, id: this.id });
    L.inherent = [...this.inherent];
    L.supplied = [...this.supplied];
    L.ion = [...this.ion];
    L.hacked = [...this.hacked];
    L.devillaws = this.devillaws ? [...this.devillaws] : null;
    return L;
  }
}

/** make_laws(): a new lawset with the configured starting laws, associated with its silicon */
export function makeLaws(owner: Silicon | null = null): AiLaws {
  const L = new AiLaws();
  L.setLawsConfig();
  if (owner) L.associate(owner);
  return L;
}
