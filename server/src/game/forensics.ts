// Forensics. Ported from datums/components/forensics.dm and modules/detectivework: everything you touch keeps your
// fingerprints (unless you wear gloves, which take the prints themselves and leave fibres), clothes shed fibres,
// blood gets on weapons and the people swinging them, and the detective's scanner reads it all back. Admins can see
// the hidden prints (who really touched it, gloves or not). Cleaning washes blood off; only something strong gets
// rid of prints and fibres
import { world } from "../engine/world";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { registerType } from "../engine/registry";
import { resolvedVars } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Reagents } from "./reagents/holder";
import { ReagentMethod } from "./reagents/reagent";
import { stationTime, prob } from "./util";

const e = escapeHtml;
export const CLEAN_WEAK = 2, CLEAN_MEDIUM = 3, CLEAN_STRONG = 4, CLEAN_IMPRESSIVE = 5;
export const CLEAN_STRENGTH_BLOOD = CLEAN_WEAK;
const CLEAN_STRENGTH_FINGERPRINTS = CLEAN_IMPRESSIVE, CLEAN_STRENGTH_FIBERS = CLEAN_IMPRESSIVE;
const CHEST = 2, HANDS = 128 | 256;

export interface ForensicData {
  fingerprints: Set<string>;
  /** ckey -> "First: name[time](gloves). Ckey: x Last: ..." for admins */
  hiddenprints: Map<string, string>;
  /** DNA -> blood type */
  bloodDNA: Map<string, string>;
  fibers: Set<string>;
  lastCkey: string | null;
}
const DATA = new WeakMap<Atom, ForensicData>();
export function forensics(a: Atom): ForensicData {
  let d = DATA.get(a);
  if (!d) DATA.set(a, (d = { fingerprints: new Set(), hiddenprints: new Map(), bloodDNA: new Map(), fibers: new Set(), lastCkey: null }));
  return d;
}
export const peek = (a: Atom) => DATA.get(a) ?? null;

/** add_hiddenprint(): the admin trail, gloves or no gloves */
export function addHiddenprint(a: Atom, m: Mob) {
  if (!m.ckey) return;
  const d = forensics(a);
  const gloves = m instanceof Human && m.slots.gloves ? "(gloves)" : "";
  const stamp = `${m instanceof Human ? m.realName : m.name}[${stationTime(world.time)}]${gloves}. Ckey: ${m.ckey}`;
  const old = d.hiddenprints.get(m.ckey);
  d.hiddenprints.set(m.ckey, !old ? `First: ${stamp}` : `${old.split(" Last: ")[0]} Last: ${stamp}`);
  d.lastCkey = m.ckey;
}
/** fingerprintslast: the ckey of whoever last touched it */
export function fingerprintsLast(a: Atom | null | undefined) {
  return a ? (DATA.get(a)?.lastCkey ?? null) : null;
}
/** add_fibers(): what you're wearing rubs off, a bit more readily on items */
export function addFibers(a: Atom, h: Human) {
  const d = forensics(a);
  const mult = a instanceof Item ? 1.2 : 1;
  const add = (text: string, chance: number) => {
    if (!d.fibers.has(text) && prob(chance * mult)) d.fibers.add(text);
  };
  const suit = h.slots.wear_suit;
  const under = h.slots.w_uniform;
  const gloves = h.slots.gloves;
  const covers = (i: Item, bits: number) => (i.bodyPartsCovered & bits) !== 0;
  if (suit) {
    add(`Material from a ${suit.name}.`, 10);
    if (!covers(suit, CHEST) && under) add(`Fibers from a ${under.name}.`, 12);
    if (!covers(suit, HANDS) && gloves) add(`Material from a pair of ${gloves.name}.`, 20);
  } else if (under) {
    add(`Fibers from a ${under.name}.`, 15);
    if (gloves) add(`Material from a pair of ${gloves.name}.`, 20);
  } else if (gloves) add(`Material from a pair of ${gloves.name}.`, 20);
  // Bloody hands and bloody gloves leave marks
  const src = gloves ?? h;
  const bh = src === h ? (h as Human & { bloodyHands?: number }).bloodyHands ?? 0 : (gloves as Item & { transferBlood?: number }).transferBlood ?? 0;
  const blood = peek(src)?.bloodDNA;
  if (bh > 1 && blood?.size) {
    const before = forensics(a).bloodDNA.size;
    addBloodDNA(a, blood);
    if (forensics(a).bloodDNA.size > before) {
      if (src === h) (h as Human & { bloodyHands?: number }).bloodyHands = bh - 1;
      else (gloves as Item & { transferBlood?: number }).transferBlood = bh - 1;
    }
  }
}
/** add_fingerprint(): prints, unless gloves take them instead */
export function addFingerprint(a: Atom, m: Mob, ignoreGloves = false) {
  if (!(m instanceof Living) || a === (m as Atom)) return;
  addHiddenprint(a, m);
  if (!(m instanceof Human)) return;
  addFibers(a, m);
  const gloves = m.slots.gloves as (Item & { transferPrints?: boolean }) | null;
  if (gloves && !ignoreGloves && !gloves.transferPrints) {
    addFingerprint(gloves, m, true);
    return;
  }
  if (m.fingerprint) forensics(a).fingerprints.add(m.fingerprint);
}
/** Things whose add_blood_DNA() refuses blood (the syndicate tome) */
const bloodProof = new WeakSet<Atom>();
export function makeBloodProof(a: Atom) {
  bloodProof.add(a);
}

/** add_blood_DNA() */
export function addBloodDNA(a: Atom, dna: Map<string, string>) {
  if (!dna.size || bloodProof.has(a)) return;
  if (a.isTurf()) {
    // The floor gets a splatter that carries the blood
    let splat = a.contents.find((c) => c.isType("/obj/effect/decal/cleanable/blood"));
    if (!splat) splat = world.spawn("/obj/effect/decal/cleanable/blood/splatter", a);
    for (const [k, v] of dna) forensics(splat).bloodDNA.set(k, v);
    return;
  }
  if (a instanceof Human) {
    const clothes = a.slots.wear_suit ?? a.slots.w_uniform;
    if (clothes) addBloodDNA(clothes, dna);
    if (a.slots.gloves) addBloodDNA(a.slots.gloves, dna);
    else {
      for (const [k, v] of dna) forensics(a).bloodDNA.set(k, v);
      (a as Human & { bloodyHands?: number }).bloodyHands = 2 + Math.floor(Math.random() * 3);
    }
    return;
  }
  for (const [k, v] of dna) forensics(a).bloodDNA.set(k, v);
  if (a.isType("/obj/item/clothing/gloves")) (a as Item & { transferBlood?: number }).transferBlood = 2 + Math.floor(Math.random() * 3);
}
/** get_blood_dna_list(): a mob's blood for the blood_DNA lists, empty for anything that doesn't bleed blood */
export function bloodOf(m: Atom): Map<string, string> {
  if (m.isType("/mob/living/silicon")) return new Map([["MOTOR OIL", "SAE 5W-30"]]);
  if (m.isType("/mob/living/carbon/alien")) return new Map([["UNKNOWN DNA", "X*"]]);
  if (!(m instanceof Living) || m.getBloodId() !== "/datum/reagent/blood") return new Map();
  if (!m.isType("/mob/living/carbon")) return new Map([["ANIMAL DNA", "Y-"]]);
  if (m instanceof Human) return new Map([[m.dnaUE, m.bloodType]]);
  return new Map([["UNKNOWN DNA", "X*"]]);
}
/** clean_act() */
export function cleanAct(a: Atom, strength: number) {
  const d = peek(a);
  if (!d) return;
  if (strength >= CLEAN_STRENGTH_FINGERPRINTS) d.fingerprints.clear();
  if (strength >= CLEAN_STRENGTH_BLOOD) d.bloodDNA.clear();
  if (strength >= CLEAN_STRENGTH_FIBERS) d.fibers.clear();
}
/** transfer_fingerprints_to() */
export function transferFingerprints(from: Atom, to: Atom) {
  const f = peek(from);
  if (!f) return;
  const t = forensics(to);
  for (const p of f.fingerprints) t.fingerprints.add(p);
  for (const [k, v] of f.hiddenprints) t.hiddenprints.set(k, v);
  t.lastCkey = f.lastCkey;
}

/** copy_evidences(): a stack taking in another keeps its blood and prints */
export function copyEvidences(from: Atom, to: Atom) {
  const f = peek(from);
  if (f) addBloodDNA(to, f.bloodDNA);
  transferFingerprints(from, to);
}

// Everything you touch, and everything you touch it with
world.events.on("touched", (a: Atom, m: Mob, item: Item | null) => {
  addFingerprint(a, m);
  if (item) addFingerprint(item, m);
});
world.events.on("cleanAct", (a: Atom, strength: number) => cleanAct(a, strength));

// ---- the forensic scanner ----
export class ForensicScanner extends Item {
  override type = "/obj/item/detective_scanner";
  scanning = false;
  log: string[] = [];
  range = 8;
  forensicPrintCount = 0;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.addAction({ id: `detscan_${this.id}`, name: "Display Forensic Scanner Results", icon: this.icon, state: this.iconState, use: (m) => this.displayResults(m) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`detscan_${this.id}`);
  }
  override attackSelf(user: Mob) {
    if (!this.log.length || this.scanning) return user.toChat("<span class='notice'>The scanner has no logs or is in use.</span>");
    this.scanning = true;
    user.toChat("<span class='notice'>Printing report, please wait...</span>");
    this.addTimer(() => this.printReport(), 100);
  }
  printReport() {
    const paper = world.spawn<Item & { info?: string; setText?(t: string): void }>("/obj/item/paper", this.getTurf());
    const n = ++this.forensicPrintCount;
    paper.name = `FR-${n} 'Forensic Record'`;
    const html = `<center><B>Forensic Record - (FR-${n})</B></center><HR><BR>${this.log.join("<BR>")}<HR><B>Notes:</B><BR>`;
    if (paper.setText) paper.setText(html);
    else paper.info = html;
    const holder = this.loc;
    if (holder && (holder as Mob).isMob?.()) {
      (holder as Mob).putInHands(paper);
      (holder as Mob).toChat("<span class='notice'>Report printed. Log cleared.</span>");
    }
    this.log = [];
    this.scanning = false;
  }
  override attack() {}
  override afterAttack(target: Atom, user: Mob) {
    void this.scan(target, user);
  }
  /** scan(): prints, blood, fibres and reagents, read out a few seconds apart */
  async scan(a: Atom, user: Mob) {
    if (this.scanning || this.loc !== user) return;
    if (Math.max(Math.abs(a.x - user.x), Math.abs(a.y - user.y)) > this.range || a.z !== user.z) return;
    const ut = user.getTurf();
    const at = a.getTurf();
    if (!ut || !at || !world.lineOfSight(ut, at)) return;
    this.scanning = true;
    user.visibleMessage(`${e(user.name)} points the ${e(this.name)} at ${e(a.name)} and performs a forensic scan.`);
    user.toChat(`<span class='notice'>You scan ${e(a.name)}. The scanner is now analysing the results...</span>`);
    const d = peek(a);
    let prints: string[] = [];
    const blood = new Map(d?.bloodDNA ?? []);
    const fibers = [...(d?.fibers ?? [])];
    const reagents: [string, number][] = [];
    if (a instanceof Human) {
      if (!a.slots.gloves && a.fingerprint) prints = [a.fingerprint];
    } else if (!(a as Mob).isMob?.()) {
      prints = [...(d?.fingerprints ?? [])];
      const r = (a as Atom & { reagents?: Reagents }).reagents;
      for (const x of r?.list ?? []) {
        reagents.push([String(resolvedVars(x.type).name ?? x.type), x.volume]);
        const data = (x as { data?: { bloodDNA?: string; bloodType?: string } }).data;
        if (x.type === "/datum/reagent/blood" && data?.bloodDNA) blood.set(data.bloodDNA, data.bloodType ?? "?");
      }
    }
    const wait = () => new Promise((res) => setTimeout(res, process.env.VMSTATION_ENV === "testing" ? 1 : 3000));
    let found = false;
    this.addLog(`<B>${stationTime(world.time)} - ${e(a.name)}</B>`, user, false);
    if (prints.length) {
      await wait();
      this.addLog("<span class='info'><B>Prints:</B></span>", user);
      for (const p of prints) this.addLog(e(p), user);
      found = true;
    }
    if (blood.size) {
      await wait();
      this.addLog("<span class='info'><B>Blood:</B></span>", user);
      for (const [k, v] of blood) this.addLog(`Type: <font color='red'>${e(v)}</font> DNA: <font color='red'>${e(k)}</font>`, user);
      found = true;
    }
    if (fibers.length) {
      await wait();
      this.addLog("<span class='info'><B>Fibers:</B></span>", user);
      for (const f of fibers) this.addLog(e(f), user);
      found = true;
    }
    if (reagents.length) {
      await wait();
      this.addLog("<span class='info'><B>Reagents:</B></span>", user);
      for (const [n, v] of reagents) this.addLog(`Reagent: <font color='red'>${e(n)}</font> Volume: <font color='red'>${v}</font>`, user);
      found = true;
    }
    if (!found) {
      this.addLog("<I># No forensic traces found #</I>", user, false);
      user.toChat(`<span class='warning'>Unable to locate any fingerprints, materials, fibers, or blood on ${e(a.name)}!</span>`);
    } else user.toChat(`<span class='notice'>You finish scanning ${e(a.name)}.</span>`);
    this.addLog("---------------------------------------------------------", user, false);
    this.scanning = false;
  }
  addLog(msg: string, user: Mob, broadcast = true) {
    if (broadcast && this.loc === user) user.toChat(msg);
    this.log.push(`&nbsp;&nbsp;${msg}`);
  }
  override altClick(user: Mob) {
    if (!user.holds(this)) return false;
    if (!this.log.length) return user.toChat("<span class='notice'>Cannot clear logs, the scanner has no logs.</span>"), true;
    if (this.scanning) return user.toChat("<span class='notice'>Cannot clear logs, the scanner is in use.</span>"), true;
    user.toChat("<span class='notice'>The scanner logs are cleared.</span>");
    this.log = [];
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.log.length && !this.scanning) out.push("<span class='notice'>Alt-click to clear scanner logs.</span>");
    return out;
  }
  displayResults(user: Mob) {
    if (!this.log.length) return user.toChat("<span class='notice'>Cannot display logs, the scanner has no logs.</span>");
    if (this.scanning) return user.toChat("<span class='notice'>Cannot display logs, the scanner is in use.</span>");
    user.toChat("<span class='notice'><B>Scanner Report</B></span>");
    for (const l of this.log) user.toChat(l);
  }
}

// ---- evidence bags ----
export class EvidenceBag extends Item {
  override type = "/obj/item/evidencebag";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || this.loc === target || !(target instanceof Item)) return;
    this.bag(target, user);
  }
  override attackBy(item: Item, user: Mob) {
    if (this.bag(item, user)) return true;
    return super.attackBy(item, user);
  }
  bag(i: Item, user: Mob): boolean {
    if (i.anchored) return false;
    if (i instanceof EvidenceBag) return user.toChat("<span class='notice'>You find putting an evidence bag in another evidence bag to be slightly absurd.</span>"), true;
    if (i.wClass > 3) return user.toChat(`<span class='notice'>${e(i.name)} won't fit in ${e(this.name)}.</span>`), true;
    if (this.contents.length) return user.toChat(`<span class='notice'>${e(this.name)} already has something inside it.</span>`), true;
    const holder = i.loc as (Mob & { unequip?(i: Item, f?: boolean): unknown }) | null;
    if (holder?.isMob?.()) holder.unequip?.(i, true);
    user.visibleMessage(`${e(user.name)} puts ${e(i.name)} into ${e(this.name)}.`, `<span class='notice'>You put ${e(i.name)} inside ${e(this.name)}.</span>`, "<span class='italics'>You hear a rustle as someone puts something into a plastic bag.</span>");
    i.forceMove(this);
    this.iconState = "evidence";
    this.desc = `An evidence bag containing ${i.name}. ${i.desc ?? ""}`;
    this.wClass = i.wClass;
    this.updateIcon();
    return true;
  }
  override buildOverlays() {
    const i = this.contents[0] as Item | undefined;
    return i ? [{ icon: i.icon, state: i.iconState, layer: 0.1 }, { icon: this.icon, state: "evidence", layer: 0.2 }] : [];
  }
  override attackSelf(user: Mob) {
    const i = this.contents[0] as Item | undefined;
    if (!i) {
      user.toChat(`${e(this.name)} is empty.`);
      return;
    }
    user.visibleMessage(`${e(user.name)} takes ${e(i.name)} out of ${e(this.name)}.`, `<span class='notice'>You take ${e(i.name)} out of ${e(this.name)}.</span>`, "<span class='italics'>You hear someone rustle around in a plastic bag, and remove something.</span>");
    i.forceMove(user.getTurf());
    user.putInHands(i);
    this.wClass = 1;
    this.iconState = "evidenceobj";
    this.desc = "An empty evidence bag.";
    this.updateIcon();
  }
}

// ---- the damp rag ----
export class Rag extends Item {
  override type = "/obj/item/reagent_containers/glass/rag";
  reagents = new Reagents(5, this);
  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof Living && target.isType("/mob/living/carbon") && this.reagents.total) {
      const c = target as Living & { reagents?: Reagents; isMouthCovered?(): boolean };
      if (user.intent === "harm" && !c.isMouthCovered?.() && c.reagents) {
        this.reagents.transferTo(c.reagents, this.reagents.total, 1, true, false, ReagentMethod.Ingest);
        c.visibleMessage(`<span class='danger'>${e(user.name)} has smothered ${e(c.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} has smothered you with ${e(this.name)}!</span>`, "<span class='italics'>You hear some struggling and muffled cries of surprise.</span>");
      } else {
        this.reagents.reaction(c, ReagentMethod.Touch);
        this.reagents.clear();
        c.visibleMessage(`<span class='notice'>${e(user.name)} has touched ${e(c.name)} with ${e(this.name)}.</span>`);
      }
      return;
    }
    if (this.loc !== user) return;
    user.visibleMessage(`${e(user.name)} starts to wipe down ${e(target.name)} with ${e(this.name)}!`, `<span class='notice'>You start to wipe down ${e(target.name)} with ${e(this.name)}...</span>`);
    if (!(await user.doAfter(30, target))) return;
    user.visibleMessage(`${e(user.name)} finishes wiping off ${e(target.name)}!`, `<span class='notice'>You finish wiping off ${e(target.name)}.</span>`);
    cleanAct(target, CLEAN_MEDIUM);
  }
}

registerType("/obj/item/detective_scanner", ForensicScanner);
registerType("/obj/item/evidencebag", EvidenceBag);
registerType("/obj/item/reagent_containers/glass/rag", Rag);
