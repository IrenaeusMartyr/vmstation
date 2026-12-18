// Forensics. Ported from datums/components/forensics.dm and modules/detectivework: everything you touch keeps your
// fingerprints (unless you wear gloves, which take the prints themselves and leave fibres), clothes shed fibres,
// blood gets on weapons and the people swinging them, and the detective's scanner reads it all back. Admins can see
// the hidden prints (who really touched it, gloves or not). Cleaning washes blood off; only something strong gets
// rid of prints and fibres
import { Gloves, Shoes } from "./items/items";
import { world } from "../engine/world";
import { escapeHtml, Atom } from "../engine/atom";
import { Mob, NODROP } from "../engine/mob";
import { globalProc } from "../engine/datum";
import { BodyCover, Item, SuicideDamage } from "../engine/item";
import { registerType } from "../engine/registry";
import { resolvedVars } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Reagents } from "./reagents/holder";
import { ReagentMethod } from "./reagents/reagent";
import { GlassContainer } from "./reagents/containers";
import { Intent } from "../engine/mob";
import { capitalize, paperPlain, pThem, pTheyre, prob, rand, stationClock, stationTimeDs, theName } from "./util";
import { distance } from "../engine/movable";
import { timeStamp } from "./investigate";
import { AIEye } from "./silicon/ai_eye";

const e = escapeHtml;
import { MAX_SHOE_BLOODINESS } from "./blood_states";
import { CLEAN_MEDIUM, CLEAN_STRENGTH_BLOOD, CLEAN_STRENGTH_FIBERS, CLEAN_STRENGTH_FINGERPRINTS } from "./cleaning_defines";
export { CLEAN_WEAK, CLEAN_MEDIUM, CLEAN_STRONG, CLEAN_IMPRESSIVE, CLEAN_STRENGTH_BLOOD } from "./cleaning_defines";

export interface ForensicData {
  fingerprints: Set<string>;
  /** userkey -> "First: name[time](gloves). Userkey: x Last: ..." for admins */
  hiddenprints: Map<string, string>;
  /** DNA -> blood type */
  bloodDNA: Map<string, string>;
  fibers: Set<string>;
  lastUserkey: string | null;
}
const DATA = new WeakMap<Atom, ForensicData>();
export function forensics(a: Atom): ForensicData {
  let d = DATA.get(a);
  if (!d) DATA.set(a, (d = { fingerprints: new Set(), hiddenprints: new Map(), bloodDNA: new Map(), fibers: new Set(), lastUserkey: null }));
  return d;
}
export const peek = (a: Atom) => DATA.get(a) ?? null;

/** add_hiddenprint(): the admin trail, gloves or no gloves */
export function addHiddenprint(a: Atom, who: Mob) {
  addHiddenprintOn(a, who);
}
Reagents.addHiddenprint = (a, who) => addHiddenprintOn(a, who);
function addHiddenprintOn(a: Atom, who: Mob) {
  const m = livingToucher(who);
  if (!m?.userkey) return;
  const d = forensics(a);
  const gloves = m instanceof Human && m.slots.gloves ? "(gloves)" : "";
  const stamp = `${m.realName}[${timeStamp()}]${gloves}. Userkey: ${m.userkey}`;
  const old = d.hiddenprints.get(m.userkey);
  d.hiddenprints.set(m.userkey, !old ? `First: ${stamp}` : `${old.split(" Last: ")[0]} Last: ${stamp}`);
  d.lastUserkey = m.userkey;
}
/** fingerprintslast: the userkey of whoever last touched it */
export function fingerprintsLast(a: Atom | null | undefined) {
  return a ? (DATA.get(a)?.lastUserkey ?? null) : null;
}
/** get_mob_by_key(fingerprintslast): the mob of whoever touched it last, if they're here */
export function lastToTouch(a: Atom): Mob | null {
  const userkey = fingerprintsLast(a);
  return userkey ? ([...world.players].find((p) => p.userkey === userkey)?.mob ?? null) : null;
}
/** "\\a [thing]": no article for proper names */
function article(name: string) {
  return /^[A-Z]/.test(name) ? name : `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}
/** The component's add_fibers(): what you're wearing rubs off. Its item multiplier checks the component itself for
 * being an item, so it's always 1 */
export function addFibers(a: Atom, h: Human) {
  // atom/add_fibers(): bloodied gloves, or bare bloody hands, stain what they touch; they only get less bloody if
  // what they touched wasn't already
  const G = h.slots.gloves;
  if (G instanceof Gloves) {
    const blood = peek(G)?.bloodDNA ?? new Map<string, string>();
    const old = blood.size;
    if (G.transferBlood > 1 && addBloodDNA(a, blood) && blood.size > old) G.transferBlood--;
  } else if (h.bloodyHands > 1) {
    const blood = peek(h)?.bloodDNA ?? new Map<string, string>();
    const old = blood.size;
    if (addBloodDNA(a, blood) && blood.size > old) h.bloodyHands--;
  }
  const d = forensics(a);
  const add = (text: string, chance: number) => {
    if (prob(chance) && !d.fibers.has(text)) d.fibers.add(text);
  };
  const suit = h.slots.wear_suit;
  const under = h.slots.w_uniform;
  const gloves = h.slots.gloves;
  const covers = (i: Item, bits: number) => (i.bodyPartsCovered & bits) !== 0;
  if (suit) {
    add(`Material from ${article(suit.name)}.`, 10);
    if (!covers(suit, BodyCover.Chest) && under) add(`Fibers from ${article(under.name)}.`, 12);
    if (!covers(suit, BodyCover.Hands) && gloves) add(`Material from a pair of ${gloves.name}.`, 20);
  } else if (under) {
    add(`Fibers from ${article(under.name)}.`, 15);
    if (gloves) add(`Material from a pair of ${gloves.name}.`, 20);
  } else if (gloves) add(`Material from a pair of ${gloves.name}.`, 20);
}
/** An AI's eye leaves its AI's prints; anything else that isn't living leaves none */
function livingToucher(m: Mob): Living | null {
  if (m instanceof AIEye) return m.ai;
  return m instanceof Living ? m : null;
}
/** add_fingerprint(): prints, unless gloves take them instead */
export function addFingerprint(a: Atom, who: Mob, ignoreGloves = false) {
  const m = livingToucher(who);
  if (!m) return;
  addHiddenprint(a, m);
  if (!(m instanceof Human)) return;
  addFibers(a, m);
  const gloves = m.slots.gloves as Gloves | null | undefined;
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

/** add_blood_DNA(): whether the blood took */
export function addBloodDNA(a: Atom, dna: Map<string, string>): boolean {
  if (bloodProof.has(a)) return false;
  if (a.isTurf()) {
    // The floor gets a splatter that carries the blood, even of nothing
    let splat = a.contents.find((c) => c.isType("/obj/effect/decal/cleanable/blood/splatter"));
    if (!splat) splat = world.spawn("/obj/effect/decal/cleanable/blood/splatter", a);
    addBloodDNA(splat, dna);
    return true; // we bloodied the floor
  }
  if (a instanceof Human) {
    const clothes = a.slots.wear_suit ?? a.slots.w_uniform;
    if (clothes) addBloodDNA(clothes, dna);
    if (a.slots.gloves) addBloodDNA(a.slots.gloves, dna);
    else if (dna.size) {
      for (const [k, v] of dna) forensics(a).bloodDNA.set(k, v);
      a.bloodyHands = rand(2, 4);
    }
    // update_inv_gloves(): handles bloody hands overlays and updating
    a.updateIcon();
    return true;
  }
  // Only objects hold blood; other mobs and areas don't
  if (!a.isType("/obj")) return false;
  const wasBloody = !!peek(a)?.bloodDNA.size;
  for (const [k, v] of dna) forensics(a).bloodDNA.set(k, v);
  // the blood decal component, applied the first time
  if (a instanceof Item && !wasBloody && dna.size) {
    a.updateIcon();
    a.updateSlotIcon();
  }
  // Gloves are good for a few bloody prints, blood or no blood
  if (a instanceof Gloves) a.transferBlood = rand(2, 4);
  return dna.size > 0;
}
/** return_blood_DNA(): a copy of the blood on it */
export function returnBloodDNA(a: Atom): Map<string, string> {
  return new Map(peek(a)?.bloodDNA ?? []);
}
/** blood/replace_decal(): a new blood decal's blood and bloodiness go into the one already there */
export function bloodReplaceDecal(B: Atom & { bloodiness: number }, C: Atom & { bloodiness: number }) {
  addBloodDNA(C, returnBloodDNA(B));
  if (B.bloodiness && C.bloodiness < MAX_SHOE_BLOODINESS) C.bloodiness += B.bloodiness;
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
/** add_mob_blood(): the mob's blood on it, if they have any */
world.events.on("addMobBlood", (a: Atom, M: Living) => {
  const blood = bloodOf(M);
  if (blood.size) addBloodDNA(a, blood);
});
/** check_blood(): an item with blood DNA wears the blood decal, which reads "blood-stained" on examine */
Atom.bloodStained = (A) => A instanceof Item && !!peek(A)?.bloodDNA.size;
/** The human's own blood_DNA, put there by add_blood_DNA() with no gloves on: blood-stained hands */
Living.bloodDnaOnBody = (L) => !!peek(L)?.bloodDNA.size;

/** clean_act() */
export function cleanAct(a: Atom, strength: number) {
  const d = peek(a);
  if (!d) return;
  if (strength >= CLEAN_STRENGTH_FINGERPRINTS) d.fingerprints.clear();
  if (strength >= CLEAN_STRENGTH_BLOOD && d.bloodDNA.size) {
    d.bloodDNA.clear();
    // the blood decal's clean_react()
    if (a instanceof Item) {
      a.updateIcon();
      a.updateSlotIcon();
    }
  }
  if (strength >= CLEAN_STRENGTH_FIBERS) d.fibers.clear();
}
/** transfer_fingerprints_to() */
export function transferFingerprints(from: Atom, to: Atom) {
  const f = peek(from);
  const t = forensics(to);
  for (const p of f?.fingerprints ?? []) t.fingerprints.add(p);
  for (const [k, v] of f?.hiddenprints ?? []) t.hiddenprints.set(k, v);
  t.lastUserkey = f?.lastUserkey ?? null;
}

/** copy_evidences(): a stack taking in another keeps its blood and prints */
export function copyEvidences(from: Atom, to: Atom) {
  const f = peek(from);
  if (f) addBloodDNA(to, f.bloodDNA);
  transferFingerprints(from, to);
}

// Everything you touch, and everything you touch it with
// transfer_fingerprints_to(), for those who can't import this module
world.events.on("transferFingerprints", (from: Atom, to: Atom) => transferFingerprints(from, to));
world.events.on("touched", (a: Atom, m: Mob, item: Item | null) => {
  addFingerprint(a, m);
  if (item) addFingerprint(item, m);
});
world.events.on("cleanAct", (a: Atom, strength: number) => {
  cleanAct(a, strength);
  // shoes/clean_blood(), registered on COMSIG_COMPONENT_CLEAN_ACT
  if (a instanceof Shoes) a.cleanBlood(strength);
  if (strength < CLEAN_STRENGTH_BLOOD) return;
  // gloves/clean_blood()
  if (a instanceof Gloves) a.transferBlood = 0;
  // human/clean_blood(): the gloves get cleaned instead of the hands
  if (a instanceof Human) {
    const G = a.slots.gloves;
    if (G) {
      world.events.emit("cleanAct", G, CLEAN_STRENGTH_BLOOD);
      a.updateIcon();
    } else if (a.bloodyHands) {
      a.bloodyHands = 0;
      a.updateIcon();
    }
  }
});

/** station_time_timestamp(): station time as hh:mm:ss */
function stationTimestamp() {
  const t = Math.floor(stationTimeDs() / 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`;
}
/** get_timestamp(): the seconds again, of the game clock */
function getTimestamp() {
  return `:${String(Math.floor((world.time + stationClock.offset) / 10) % 60).padStart(2, "0")}`;
}

// ---- the forensic scanner ----
export class ForensicScanner extends Item {
  override type = "/obj/item/detective_scanner";
  scanning = false;
  log: string[] = [];
  /** The same log as it is printed: paper is markdown */
  paperLog: string[] = [];
  range = 8;
  viewCheck = true;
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
    const paper = world.spawn<Item & { info: string }>("/obj/item/paper", this.getTurf());
    const n = ++this.forensicPrintCount;
    paper.name = `FR-${n} 'Forensic Record'`;
    paper.info = `{center}**Forensic Record - (FR-${n})**{/center}\n---\n\n${this.paperLog.join("\n")}\n---\n**Notes:**\n`;
    const holder = this.loc;
    if (holder && (holder as Mob).isMob?.()) {
      (holder as Mob).putInHands(paper);
      (holder as Mob).toChat("<span class='notice'>Report printed. Log cleared.</span>");
    }
    this.log = [];
    this.paperLog = [];
    this.scanning = false;
  }
  override attack() {}
  override afterAttack(target: Atom, user: Mob) {
    void this.scan(target, user);
  }
  /** scan(): prints, blood, fibres and reagents, read out to whoever holds the scanner a few seconds apart */
  async scan(A: Atom, user: Mob) {
    if (this.scanning) return;
    // Can remotely scan objects and mobs
    if (distance(A, user) > this.range || (this.viewCheck && !world.inView(user, A, this.range)) || this.loc !== user) return;
    this.scanning = true;
    user.visibleMessage(`${e(capitalize(theName(user.name)))} points the ${e(this.name)} at ${e(theName(A.name))} and performs a forensic scan.`);
    user.toChat(`<span class='notice'>You scan ${e(theName(A.name))}. The scanner is now analysing the results...</span>`);
    const d = peek(A);
    let fingerprints: string[] = [];
    const blood = new Map(d?.bloodDNA ?? []);
    const fibers = [...(d?.fibers ?? [])];
    const reagents = new Map<string, number>();
    const targetName = A.name;
    if (A instanceof Human) {
      if (!A.slots.gloves) fingerprints.push(A.fingerprint);
    } else if (!A.isType("/mob")) {
      fingerprints = [...(d?.fingerprints ?? [])];
      // Only get reagents from non-mobs
      const r = (A as Atom & { reagents?: Reagents }).reagents;
      for (const R of r?.list ?? []) {
        reagents.set(String(resolvedVars(R.type).name ?? R.type), R.volume);
        // Blood data from the blood reagent
        const data = (R as { data?: { bloodDNA?: string; bloodType?: string } }).data;
        if (R.type === "/datum/reagent/blood" && data?.bloodDNA && data.bloodType) blood.set(data.bloodDNA, data.bloodType);
      }
    }
    const sleep = () => new Promise<void>((r) => globalProc.addTimer(r, 30));
    let foundSomething = false;
    this.addLog(`<B>${stationTimestamp()}${getTimestamp()} - ${e(targetName)}</B>`, `**${stationTimestamp()}${getTimestamp()} - ${paperPlain(targetName)}**`, false);
    if (fingerprints.length) {
      await sleep();
      this.addLog("<span class='info'><B>Prints:</B></span>", "**Prints:**");
      for (const finger of fingerprints) this.addLog(e(finger), paperPlain(finger));
      foundSomething = true;
    }
    if (blood.size) {
      await sleep();
      this.addLog("<span class='info'><B>Blood:</B></span>", "**Blood:**");
      foundSomething = true;
      for (const [B, type] of blood) this.addLog(`Type: <font color='red'>${e(type)}</font> DNA: <font color='red'>${e(B)}</font>`, `Type: {ink=red;Verdana}${paperPlain(type)}{/ink} DNA: {ink=red;Verdana}${paperPlain(B)}{/ink}`);
    }
    if (fibers.length) {
      await sleep();
      this.addLog("<span class='info'><B>Fibers:</B></span>", "**Fibers:**");
      for (const fiber of fibers) this.addLog(e(fiber), paperPlain(fiber));
      foundSomething = true;
    }
    if (reagents.size) {
      await sleep();
      this.addLog("<span class='info'><B>Reagents:</B></span>", "**Reagents:**");
      for (const [R, volume] of reagents) this.addLog(`Reagent: <font color='red'>${e(R)}</font> Volume: <font color='red'>${volume}</font>`, `Reagent: {ink=red;Verdana}${paperPlain(R)}{/ink} Volume: {ink=red;Verdana}${volume}{/ink}`);
      foundSomething = true;
    }
    // Get a new user
    const holder = this.loc instanceof Mob ? this.loc : null;
    if (!foundSomething) {
      // Don't display this to the holder
      this.addLog("<I># No forensic traces found #</I>", "*# No forensic traces found #*", false);
      holder?.toChat(`<span class='warning'>Unable to locate any fingerprints, materials, fibers, or blood on ${e(theName(targetName))}!</span>`);
    } else holder?.toChat(`<span class='notice'>You finish scanning ${e(theName(targetName))}.</span>`);
    this.addLog("---------------------------------------------------------", "---------------------------------------------------------", false);
    this.scanning = false;
  }
  /** add_log(): to whoever is holding it, and into the log; `printed` is the line as the printed report has it */
  addLog(msg: string, printed: string, broadcast = true) {
    if (!this.scanning) throw new Error(`${this.name} is adding a log when it was never put in scanning mode!`);
    if (broadcast && this.loc instanceof Mob) this.loc.toChat(msg);
    this.log.push(`&nbsp;&nbsp;${msg}`);
    this.paperLog.push(printed);
  }
  override altClick(user: Mob) {
    // Best way for checking if a player can use while not incapacitated, etc
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return true;
    if (!this.log.length) return user.toChat("<span class='notice'>Cannot clear logs, the scanner has no logs.</span>"), true;
    if (this.scanning) return user.toChat("<span class='notice'>Cannot clear logs, the scanner is in use.</span>"), true;
    user.toChat("<span class='notice'>The scanner logs are cleared.</span>");
    this.log = [];
    this.paperLog = [];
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
    if (!proximity || this.loc === target) return;
    this.evidencebagEquip(target, user);
  }
  override attackBy(item: Item, user: Mob) {
    return this.evidencebagEquip(item, user);
  }
  /** handle_atom_del(): what was inside is gone */
  override handleAtomDel(_A: Atom) {
    this.cutOverlays();
    this.wClass = Number(resolvedVars(this.type).wClass);
    this.iconState = String(resolvedVars(this.type).iconState);
    this.desc = String(resolvedVars(this.type).desc);
  }
  /** evidencebagEquip() */
  evidencebagEquip(I: Atom, user: Mob): boolean {
    if (!(I instanceof Item) || I.anchored) return false;
    if (I instanceof EvidenceBag) {
      user.toChat("<span class='notice'>You find putting an evidence bag in another evidence bag to be slightly absurd.</span>");
      // Now this is podracing
      return true;
    }
    if (I.wClass > 3) {
      user.toChat(`<span class='notice'>${e(I.name)} won't fit in ${e(this.name)}.</span>`);
      return false;
    }
    if (this.contents.length) {
      user.toChat(`<span class='notice'>${e(this.name)} already has something inside it.</span>`);
      return false;
    }
    // If it isn't on the floor: in our hands or a box, or give up
    if (!I.loc?.isTurf()) {
      const box = I.loc as (Atom & { removeFromStorage?(i: Item, u: Mob): void }) | null;
      if (box?.isType("/obj/item/storage")) box.removeFromStorage?.(I, user);
      if (!dropItemToGround(user, I)) return false;
    }
    user.visibleMessage(`${e(user.name)} puts ${e(I.name)} into ${e(this.name)}.`, `<span class='notice'>You put ${e(I.name)} inside ${e(this.name)}.</span>`, "<span class='italics'>You hear a rustle as someone puts something into a plastic bag.</span>");
    this.iconState = "evidence";
    // Should look nicer for transparent stuff
    this.addOverlay({ icon: I.icon, state: I.iconState, layer: 0.1 });
    this.addOverlay({ icon: this.icon, state: "evidence", layer: 0.2 });
    this.desc = `An evidence bag containing ${I.name}. ${I.desc ?? ""}`;
    I.forceMove(this);
    this.wClass = I.wClass;
    return true;
  }
  override attackSelf(user: Mob) {
    const I = this.contents[0] as Item | undefined;
    if (I) {
      user.visibleMessage(`${e(user.name)} takes ${e(I.name)} out of ${e(this.name)}.`, `<span class='notice'>You take ${e(I.name)} out of ${e(this.name)}.</span>`, "<span class='italics'>You hear someone rustle around in a plastic bag, and remove something.</span>");
      this.cutOverlays();
      user.putInHands(I);
      this.wClass = 1;
      this.iconState = "evidenceobj";
      this.desc = "An empty evidence bag.";
    } else {
      user.toChat(`${e(this.name)} is empty.`);
      this.iconState = "evidenceobj";
    }
    this.updateIcon();
  }
}

/** dropItemToGround(): off whoever has it to their feet, held, worn or neither */
function dropItemToGround(user: Mob, I: Item): boolean {
  if (I.itemFlags & NODROP) return false;
  if (user.isHolding(I) || I.loc === user) {
    if (!(user instanceof Human ? user.dropItemToGround(I) : user.dropItem(I))) return false;
  } else {
    const T = user.getTurf();
    if (T) I.forceMove(T);
    I.dropped(user);
  }
  I.pixelX = rand(-6, 6);
  I.pixelY = rand(-6, 6);
  return true;
}

// ---- the damp rag ----
export class Rag extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/rag";
  override volume = 5;
  override amountPerTransferFromThis = 5;
  override possibleTransferAmounts: number[] = [];
  override spillable = false;

  override buildOverlays() {
    return [];
  }
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is smothering ${pThem(user)}self with ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Oxy;
  }
  override async afterAttack(A: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(A, user, proximity);
    if (!proximity) return;
    const C = A as Living & { reagents?: Reagents; isMouthCovered?(): boolean };
    if (A.isType("/mob/living/carbon") && C.reagents && this.reagents.total) {
      if (user.intent === Intent.Harm && !C.isMouthCovered?.()) {
        this.reagents.transferTo(C.reagents, this.reagents.total, 1, true, false, ReagentMethod.Ingest);
        C.visibleMessage(`<span class='danger'>${e(user.name)} has smothered ${e(theName(C.name))} with ${e(theName(this.name))}!</span>`, `<span class='userdanger'>${e(user.name)} has smothered you with ${e(theName(this.name))}!</span>`, "<span class='italics'>You hear some struggling and muffled cries of surprise.</span>");
      } else {
        this.reagents.reaction(C, ReagentMethod.Touch);
        this.reagents.clear();
        C.visibleMessage(`<span class='notice'>${e(user.name)} has touched ${e(theName(C.name))} with ${e(theName(this.name))}.</span>`);
      }
    } else if (this.loc === user) {
      user.visibleMessage(`${e(user.name)} starts to wipe down ${e(A.name)} with ${e(this.name)}!`, `<span class='notice'>You start to wipe down ${e(A.name)} with ${e(this.name)}...</span>`);
      if (!(await user.doAfter(30, A))) return;
      user.visibleMessage(`${e(user.name)} finishes wiping off ${e(A.name)}!`, `<span class='notice'>You finish wiping off ${e(A.name)}.</span>`);
      world.events.emit("cleanAct", A, CLEAN_MEDIUM);
    }
  }
}

registerType("/obj/item/detective_scanner", ForensicScanner);
registerType("/obj/item/evidencebag", EvidenceBag);
registerType("/obj/item/reagent_containers/glass/rag", Rag);
