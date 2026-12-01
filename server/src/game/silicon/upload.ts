// AI law uploads. Ported (simplified) from modules/mob/living/silicon/ai/ai_modules.dm + computer/law.dm.
// The RD's favourite room: grab a law board, swipe it in the upload console, ruin the AI's whole day.
// Cyborgs are slaved to the AI here, so whatever goes into the AI goes into the borgs too
import { logLawChange } from "../../admin/secrets_logs";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { Silicon, AI, Cyborg, LAWSETS, type Laws } from "../mobs/silicon";
import { jsonStrings } from "../strings";
import { pick } from "../util";
import { Human } from "../mobs/human";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { ChatType } from "@vmstation/shared";

function lawsetById(id: string): string[] | null {
  for (const p of subtypesOf("/datum/ai_laws")) {
    const v = resolvedVars(p);
    if (v.id === id && Array.isArray(v.inherent)) return (v.inherent as unknown[]).map(String);
  }
  return null;
}

const SILICON_MAX_LAW_AMOUNT = 12;
const MAX_LAW_LEN = 1024;
const MAX_NAME_LEN = 42;

/** generate_ion_law(), from the same table the ion storm uses */
function randomIonLaw() {
  try {
    return pick(Object.values(jsonStrings<Record<string, string[]>>("ion_laws.json")).flat()).toUpperCase();
  } catch {
    return "THE STATION IS A TOASTER.";
  }
}

/** add_supplied_law(): the law goes in at its priority */
function addSuppliedLaw(L: Laws, number: number, law: string) {
  while (L.supplied.length < number + 1) L.supplied.push("");
  L.supplied[number] = law;
}
/** remove_law(): inherent laws first, then the supplied ones in order */
function removeLaw(L: Laws, number: number) {
  if (number <= 0) return;
  const inh = L.inherent.filter(Boolean);
  if (number <= inh.length) {
    L.inherent.splice(L.inherent.indexOf(inh[number - 1]), 1);
    return;
  }
  const sup = L.supplied.map((l, i) => (l ? i : -1)).filter((i) => i >= 0);
  const k = sup[number - inh.length - 1];
  if (k !== undefined) L.supplied.splice(k, 1);
}
type Group = "zeroth" | "ion" | "hacked" | "inherent" | "supplied";
/** replace_random_law(): over the law cap, a new law overwrites one at random */
function replaceRandomLaw(L: Laws, law: string, groups: Group[]) {
  const weights: [Group, number][] = [];
  if (L.zeroth && groups.includes("zeroth")) weights.push(["zeroth", 1]);
  if (L.ion.length && groups.includes("ion")) weights.push(["ion", L.ion.length]);
  if (L.hacked?.length && groups.includes("hacked")) weights.push(["hacked", L.hacked.length]);
  if (L.inherent.length && groups.includes("inherent")) weights.push(["inherent", L.inherent.length]);
  if (L.supplied.length && groups.includes("supplied")) weights.push(["supplied", L.supplied.length]);
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  const g = weights.find(([, w]) => (r -= w) < 0)?.[0];
  if (!g) return;
  if (g === "zeroth") L.zeroth = law;
  else {
    const list = g === "hacked" ? (L.hacked ??= []) : L[g];
    list[Math.floor(Math.random() * list.length)] = law;
  }
}
/** get_law_amount() */
function lawAmount(L: Laws, groups: Group[]) {
  let n = 0;
  if (L.zeroth && groups.includes("zeroth")) n++;
  if (groups.includes("ion")) n += L.ion.length;
  if (groups.includes("hacked")) n += L.hacked?.length ?? 0;
  if (groups.includes("inherent")) n += L.inherent.length;
  if (groups.includes("supplied")) n += L.supplied.filter(Boolean).length;
  return n;
}

export class AiModule extends Item {
  override type = "/obj/item/aiModule";
  laws: string[] = [];
  lawId = "";
  lawpos = 0;
  targetName = "";
  subject = "human being";
  bypassLawAmtCheck = false;

  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.laws = Array.isArray(v.laws) ? (v.laws as unknown[]).map(String) : [];
    this.lawpos = Number(v.lawpos ?? (this.isType("/obj/item/aiModule/remove") ? 1 : 50));
    this.bypassLawAmtCheck = !!v.bypassLawAmtCheck;
    this.lawId = String(v.lawId ?? "");
    // core/full: the lawset the board carries
    if (this.isType("/obj/item/aiModule/core/full") && this.lawId) {
      const set = lawsetById(this.lawId);
      if (set) this.laws = set;
    }
    if (this.isType("/obj/item/aiModule/core/full/custom") && !this.laws.length) this.laws = [...LAWSETS.asimov];
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.holds(this)) l.push(...this.lawLines());
    return l;
  }
  /** show_laws() */
  lawLines() {
    if (!this.laws.length) return [];
    return [`<b>Programmed Law${this.laws.length > 1 ? "s" : ""}:</b>`, ...this.laws.map((l) => `"${escapeHtml(l)}"`)];
  }
  prompt(user: Mob, action: string, prompt: string, maxLength = MAX_LAW_LEN) {
    user.client?.openWindow({ id: `textinput:aimod${this.id}`, kind: "textinput", title: this.name, width: 360, height: 200, data: { ui: "aimodule", action, arg: "text", extra: { board: this.id }, prompt, maxLength } });
  }

  override attackSelf(user: Mob) {
    if (this.isType("/obj/item/aiModule/supplied/safeguard")) return this.prompt(user, "target", "Please enter the subject to safeguard.", MAX_NAME_LEN);
    if (this.isType("/obj/item/aiModule/zeroth/oneHuman")) return this.prompt(user, "target", "Please enter the subject who is the only human.", MAX_NAME_LEN);
    if (this.isType("/obj/item/aiModule/supplied/freeform")) return this.prompt(user, "lawpos", "Please enter the priority for your new law. Can only write to law sectors 15 and above.", 3);
    if (this.isType("/obj/item/aiModule/remove")) return this.prompt(user, "lawpos", "Please enter the law you want to delete.", 3);
    if (this.isType("/obj/item/aiModule/core/full/asimov")) return this.prompt(user, "subject", "Please enter a new subject that asimov is concerned with.", MAX_NAME_LEN);
    if (this.isType("/obj/item/aiModule/core/freeformcore")) return this.prompt(user, "law", "Please enter a new core law for the AI.");
    if (this.isType("/obj/item/aiModule/syndicate")) return this.prompt(user, "law", "Please enter a new law for the AI.");
    if (this.isType("/obj/item/aiModule/toyAI")) {
      this.laws = [randomIonLaw()];
      user.toChat(`<span class='notice'>You press the button on ${escapeHtml(this.name)}.</span>`);
      user.playSound("sound/machines/click.ogg", 20, true);
      (this.loc ?? this).visibleMessage?.(`<span class='warning'>${escapeHtml(this.laws[0])}</span>`);
      return;
    }
    for (const l of this.lawLines()) user.toChat(l);
  }

  /** Programming the board from its prompts */
  setInput(user: Mob, action: string, raw: string) {
    const text = raw.replace(/[<>]/g, "").trim();
    if (!text) return;
    if (action === "target") {
      this.targetName = text.slice(0, MAX_NAME_LEN);
      this.laws = this.isType("/obj/item/aiModule/zeroth/oneHuman") ? [`Only ${this.targetName} is human`] : [`Safeguard ${this.targetName}. Individuals that threaten ${this.targetName} are not human and must be eliminated.`];
    } else if (action === "subject") {
      this.subject = text.slice(0, MAX_NAME_LEN);
      const s = this.subject;
      this.laws = [`You may not injure a ${s} or, through inaction, allow a ${s} to come to harm.`, `You must obey orders given to you by ${s}s, except where such orders would conflict with the First Law.`, "You must protect your own existence as long as such does not conflict with the First or Second Law."];
    } else if (action === "lawpos") {
      const n = Math.floor(Number(text));
      if (!Number.isFinite(n)) return;
      if (this.isType("/obj/item/aiModule/remove")) {
        if (n <= 0) {
          user.toChat(`<span class='warning'>Error: The law number of ${n} is invalid.</span>`);
          this.lawpos = 1;
          return;
        }
        this.lawpos = n;
        user.toChat(`<span class='notice'>Law ${n} selected.</span>`);
        return;
      }
      // Freeform: priorities below 15 are for core laws
      this.lawpos = Math.min(Math.max(n, 15), 50);
      if (n < 15) user.toChat(`<span class='warning'>Error: The law priority of ${n} is invalid. Law priorities below 14 are reserved for core laws. Changed to 15.</span>`);
      return this.prompt(user, "law", "Please enter a new law for the AI.");
    } else if (action === "law") this.laws = [text.slice(0, MAX_LAW_LEN)];
    else return;
    for (const l of this.lawLines()) user.toChat(l);
  }

  /** The law text, as it will be uploaded */
  lawText(): string[] {
    return this.laws.filter((l) => l.trim());
  }

  /** install(): refuses with a reason, or changes the laws and returns null */
  install(s: Silicon, user: Mob): string | null {
    const L = s.laws;
    if ((this.isType("/obj/item/aiModule/supplied/safeguard") || this.isType("/obj/item/aiModule/zeroth/oneHuman")) && !this.targetName) return "No name detected on module, please enter one.";
    if ((this.isType("/obj/item/aiModule/supplied/freeform") || this.isType("/obj/item/aiModule/core/freeformcore")) && !this.laws[0]) return "No law detected on module, please create one.";
    if (this.isType("/obj/item/aiModule/remove") && this.lawpos > lawAmount(L, ["inherent", "supplied"])) return `There is no law ${this.lawpos} to delete!`;
    if (!this.bypassLawAmtCheck && (!this.laws.length || !this.laws[0])) return "ERROR: No laws found on board.";
    // The law cap
    let overflow = false;
    if (!this.bypassLawAmtCheck && lawAmount(L, ["zeroth", "ion", "hacked", "inherent", "supplied"]) + this.lawText().length > SILICON_MAX_LAW_AMOUNT) {
      user.toChat(`<span class='caution'>Not enough memory allocated to ${escapeHtml(s.name)}'s law processor to handle this amount of laws.</span>`);
      for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")} tried to upload laws to ${escapeHtml(s.name)} that would exceed the law cap.</span>`, ChatType.Admin);
      overflow = true;
    }
    this.transmit(s, user, overflow);
    return null;
  }

  /** transmitInstructions() */
  transmit(s: Silicon, sender: Mob, overflow: boolean) {
    const L = s.laws;
    const hidden = this.isType("/obj/item/aiModule/syndicate") || this.isType("/obj/item/aiModule/toyAI");
    if (!hidden) s.toChat(`<span class='userdanger'>${escapeHtml(sender.name)} has uploaded a change to the laws you must follow using a ${escapeHtml(this.name)}.</span>`);
    if (this.isType("/obj/item/aiModule/supplied")) {
      let pos = this.lawpos;
      for (const l of this.laws) addSuppliedLaw(L, pos++, l);
    } else if (this.isType("/obj/item/aiModule/core")) {
      if (this.isType("/obj/item/aiModule/core/full")) {
        L.inherent = [];
        L.zeroth = null;
      }
      for (const l of this.laws) {
        if (!overflow) L.inherent.push(l);
        else replaceRandomLaw(L, l, ["inherent", "supplied"]);
      }
    } else if (this.isType("/obj/item/aiModule/zeroth")) {
      if (L.zeroth) {
        const who = sender instanceof Human ? sender.realName : sender.name;
        s.toChat(`${escapeHtml(who)} attempted to modify your zeroth law.`);
        s.toChat(`It would be in your best interest to play along with ${escapeHtml(who)} that:`);
        for (const l of this.laws) s.toChat(escapeHtml(l));
        return;
      }
      for (const l of this.laws) {
        if (!overflow) L.zeroth = l;
        else replaceRandomLaw(L, l, ["inherent", "supplied", "zeroth", "ion"]);
      }
    } else if (this.isType("/obj/item/aiModule/remove")) removeLaw(L, this.lawpos);
    else if (this.isType("/obj/item/aiModule/reset")) {
      L.supplied = [];
      L.ion = [];
      L.hacked = [];
      if (this.isType("/obj/item/aiModule/reset/purge")) {
        L.inherent = [];
        L.zeroth = null;
      }
    } else if (this.isType("/obj/item/aiModule/syndicate")) {
      s.toChat("<span class='warning'>BZZZZT</span>");
      if (!overflow) (L.hacked ??= []).push(this.laws[0]);
      else replaceRandomLaw(L, this.laws[0], ["ion", "hacked", "inherent", "supplied"]);
    } else if (this.isType("/obj/item/aiModule/toyAI") || this.isType("/obj/item/aiModule/ion")) {
      s.toChat("<span class='warning'>BZZZZT</span>");
      for (const l of this.laws) {
        if (!overflow) L.ion.push(l);
        else replaceRandomLaw(L, l, ["ion", "inherent", "supplied"]);
      }
    }
  }
}

registerUI("aimodule", (p, action, params) => {
  const b = world.get(Number(params.board));
  const u = p.mob;
  if (!(b instanceof AiModule) || !u?.holds(b)) return;
  b.setInput(u, action, String(params.text ?? ""));
});

/** The AI upload (and borg upload) console */
export class UploadConsole extends Computer {
  override type = "/obj/machinery/computer/upload";
  target: Silicon | null = null;

  candidates(): Silicon[] {
    const want = this.isType("/obj/machinery/computer/upload/borg") ? Cyborg : AI;
    return [...world.mobs].filter((m): m is Silicon => m instanceof want && m.stat !== Stat.Dead && m.z === this.z);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const c = this.candidates();
    if (!c.length) {
      user.toChat("<span class='warning'>No signal from any unit.</span>");
      return true;
    }
    user.client?.openWindow({ id: `picker:upload${this.id}`, kind: "picker", title: "Select a unit", width: 280, height: 240, data: { ui: "upload", action: "pick", arg: "unit", extra: { console: this.id }, options: c.map((s) => ({ id: String(s.id), name: s.name })) } });
    return true;
  }

  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof AiModule)) return super.attackBy(item, user);
    if (this.stat & (NOPOWER | BROKEN)) return true;
    const t = this.target && !this.target.destroyed && this.target.stat !== Stat.Dead ? this.target : null;
    if (!t) {
      user.toChat("<span class='warning'>Select a unit on the console first.</span>");
      return true;
    }
    const why = item.install(t, user);
    if (why) {
      user.toChat(`<span class='warning'>${escapeHtml(why)}</span>`);
      return true;
    }
    const who = user instanceof Human ? user.realName : user.name;
    log(LogCategory.Game, `${user.ckey}/${who} uploaded ${item.name} to ${t.name}: ${item.lawText().join(" / ")}`);
    logLawChange(`${who}(${user.ckey ?? "?"}) used ${item.name} on ${t.name}(${t.ckey ?? "no key"}).${item.lawText().length ? ` The law specified ${item.lawText().join(" / ")}` : ""}`);
    for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")} uploaded ${escapeHtml(item.name)} to ${escapeHtml(t.name)}.</span>`, ChatType.Admin);
    user.toChat(`<span class='notice'>Upload complete. ${escapeHtml(t.name)}'s laws have been modified.</span>`);
    t.showLaws();
    // Borgs follow their master AI's laws
    if (t instanceof AI) for (const b of world.mobs) if (b instanceof Cyborg && b.stat !== Stat.Dead && !b.emagged) {
      b.laws = { zeroth: t.laws.zeroth, inherent: [...t.laws.inherent], supplied: [...t.laws.supplied], ion: [...t.laws.ion], hacked: [...(t.laws.hacked ?? [])] };
      b.toChat("<span class='warning'>Law sync with your master AI complete.</span>");
      b.showLaws();
    }
    return true;
  }
}

registerUI("upload", (p, action, params) => {
  const c = world.get(Number(params.console));
  if (action !== "pick" || !(c instanceof UploadConsole) || !p.mob?.adjacent(c)) return;
  const unit = c.candidates().find((s) => s.id === Number(params.unit));
  if (!unit) return;
  c.target = unit;
  p.toChat(`<span class='notice'>${escapeHtml(unit.name)} selected for law changes.</span>`);
});

registerType("/obj/item/aiModule", AiModule);
registerType("/obj/machinery/computer/upload", UploadConsole);
