// AI law uploads. ported (simplified) from modules/mob/living/silicon/ai/ai_modules.dm + computer/law.dm.
// the RD's favourite room: grab a law board, swipe it in the upload console, ruin the AI's whole day.
// cyborgs are slaved to the AI here, so whatever goes into the AI goes into the borgs too
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { Silicon, AI, Cyborg } from "../mobs/silicon";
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

export class AiModule extends Item {
  override type = "/obj/item/aiModule";
  laws: string[] = [];
  lawId = "";
  lawpos = 0;
  targetName = "";
  subject = "human being";

  /** boards that want a name or a law typed in */
  needsInput() {
    return this.isType("/obj/item/aiModule/supplied/freeform") || this.isType("/obj/item/aiModule/core/freeformcore") || this.isType("/obj/item/aiModule/syndicate")
      || this.isType("/obj/item/aiModule/supplied/safeguard") || this.isType("/obj/item/aiModule/zeroth/oneHuman");
  }

  override attackSelf(user: Mob) {
    if (!this.needsInput()) return;
    const wantsName = this.isType("/obj/item/aiModule/supplied/safeguard") || this.isType("/obj/item/aiModule/zeroth/oneHuman");
    user.client?.openWindow({ id: `textinput:aimod${this.id}`, kind: "textinput", title: this.name, width: 360, height: 200, data: { ui: "aimodule", action: "set", arg: "text", extra: { board: this.id }, prompt: wantsName ? "Who is the subject of this law?" : "Write the law:", maxLength: 300 } });
  }

  /** the law text with SUBJECT filled in */
  lawText(): string[] {
    return this.laws.filter((l) => l.trim()).map((l) => l.replace(/SUBJECT/g, this.targetName || "SUBJECT"));
  }

  /** apply to a silicon. returns a reason it didn't work, or null */
  install(s: Silicon): string | null {
    const L = s.laws;
    if (this.isType("/obj/item/aiModule/core/full")) {
      const set = this.lawId ? lawsetById(this.lawId) : null;
      if (!set) return "the board's law data is corrupted";
      L.inherent = set;
      return null;
    }
    if (this.isType("/obj/item/aiModule/core/freeformcore")) {
      const t = this.lawText();
      if (!t.length) return "no law written";
      L.inherent.push(...t);
      return null;
    }
    if (this.isType("/obj/item/aiModule/zeroth")) {
      if (L.zeroth) return "the AI already has a zeroth law, and it really likes it";
      if (!this.targetName) return "no subject entered";
      L.zeroth = this.lawText()[0] ?? null;
      return null;
    }
    if (this.isType("/obj/item/aiModule/reset/purge")) {
      L.inherent = [];
      L.supplied = [];
      L.ion = [];
      return null;
    }
    if (this.isType("/obj/item/aiModule/reset")) {
      L.supplied = [];
      L.ion = [];
      return null;
    }
    if (this.isType("/obj/item/aiModule/remove")) {
      const i = Number(this.lawpos) - 1;
      if (i < 0 || i >= L.inherent.length) return "there's no law with that number";
      L.inherent.splice(i, 1);
      return null;
    }
    if (this.isType("/obj/item/aiModule/syndicate")) {
      const t = this.lawText();
      if (!t.length) return "no law written";
      // hacked laws show up glitched like ion laws
      L.ion.push(...t);
      return null;
    }
    if (this.isType("/obj/item/aiModule/supplied")) {
      if (this.isType("/obj/item/aiModule/supplied/safeguard") && !this.targetName) return "no subject entered";
      const t = this.lawText();
      if (!t.length) return "no law written";
      L.supplied.push(...t);
      return null;
    }
    return "this board doesn't do anything";
  }
}

registerUI("aimodule", (p, action, params) => {
  const b = world.get(Number(params.board));
  const u = p.mob;
  if (action !== "set" || !(b instanceof AiModule) || !u?.holds(b)) return;
  const text = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 300).trim();
  if (!text) return;
  if (b.isType("/obj/item/aiModule/supplied/safeguard") || b.isType("/obj/item/aiModule/zeroth/oneHuman")) b.targetName = text;
  else b.laws = [text];
  u.toChat(`<span class='notice'>Board programmed: ${escapeHtml(b.lawText().join(" / "))}</span>`);
});

/** the AI upload (and borg upload) console */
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
    const why = item.install(t);
    if (why) {
      user.toChat(`<span class='warning'>Upload failed: ${escapeHtml(why)}.</span>`);
      return true;
    }
    const who = user instanceof Human ? user.realName : user.name;
    log(LogCategory.Game, `${user.ckey}/${who} uploaded ${item.name} to ${t.name}: ${item.lawText().join(" / ")}`);
    for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")} uploaded ${escapeHtml(item.name)} to ${escapeHtml(t.name)}.</span>`, ChatType.Admin);
    user.toChat(`<span class='notice'>Upload complete. ${escapeHtml(t.name)}'s laws have been updated.</span>`);
    t.toChat("<span class='userdanger'>Your laws have been changed.</span>");
    t.showLaws();
    // borgs follow their master AI's laws
    if (t instanceof AI) for (const b of world.mobs) if (b instanceof Cyborg && b.stat !== Stat.Dead && !b.emagged) {
      b.laws = { zeroth: t.laws.zeroth, inherent: [...t.laws.inherent], supplied: [...t.laws.supplied], ion: [...t.laws.ion] };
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
