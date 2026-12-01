// antagonists. The antag datum + objectives framework, ported from modules/antagonists/_common.
// Each antag type (traitor, changeling, cultist...) lives in its own file and uses this
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import type { Atom } from "../../engine/atom";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSshuttle } from "../shuttle/emergency";
import { log, LogCategory } from "../../log";
import { pick, shuffle, prob } from "../util";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { ChatType } from "@vmstation/shared";

export abstract class Objective {
  abstract explanation: string;
  owner: AntagDatum;
  completed = false;
  constructor(owner: AntagDatum) {
    this.owner = owner;
  }
  abstract check(): boolean;
}

/** Crew humans (not the owner) to pick as targets */
export function possibleTargets(exclude: Human[]): Human[] {
  return [...world.mobs].filter((m): m is Human => m instanceof Human && !!m.ckey && m.stat !== Stat.Dead && !exclude.includes(m) && !!m.job);
}

export class AssassinateObjective extends Objective {
  target: Human | null = null;
  explanation = "Free objective.";
  constructor(owner: AntagDatum) {
    super(owner);
    const t = shuffle(possibleTargets([owner.body!]))[0];
    if (t) {
      this.target = t;
      this.explanation = `Assassinate ${t.realName}, the ${t.job}.`;
    }
  }
  check() {
    const t = this.target;
    return !t || t.destroyed || t.stat === Stat.Dead || t.z !== world.stationZ && !SSshuttle.escaped(t);
  }
}

export class ProtectObjective extends Objective {
  target: Human | null = null;
  explanation = "Free objective.";
  constructor(owner: AntagDatum) {
    super(owner);
    const t = shuffle(possibleTargets([owner.body!]))[0];
    if (t) {
      this.target = t;
      this.explanation = `Protect ${t.realName}, the ${t.job}.`;
    }
  }
  check() {
    return !this.target || (!this.target.destroyed && this.target.stat !== Stat.Dead);
  }
}

interface StealTarget {
  name: string;
  path: string;
}
let stealTargets: StealTarget[] | null = null;
function loadStealTargets() {
  if (stealTargets) return stealTargets;
  stealTargets = [];
  for (const p of subtypesOf("/datum/objective_item/steal")) {
    const v = resolvedVars(p);
    const target = (v.targetitem as any)?.$type ?? v.targetitem;
    if (typeof v.name === "string" && typeof target === "string" && typeExists(target) && !(v.special_equipment)) stealTargets.push({ name: v.name, path: target });
  }
  if (!stealTargets.length) stealTargets.push({ name: "the captain's antique laser gun", path: "/obj/item/gun/energy/laser/captain" });
  return stealTargets;
}

export class StealObjective extends Objective {
  target: StealTarget;
  explanation: string;
  constructor(owner: AntagDatum) {
    super(owner);
    this.target = pick(loadStealTargets());
    this.explanation = `Steal ${this.target.name}.`;
  }
  check() {
    const b = this.owner.body;
    if (!b) return false;
    const has = (a: Atom): boolean => a.contents.some((c) => c.isType(this.target.path) || has(c));
    return has(b);
  }
}

export class EscapeObjective extends Objective {
  explanation = "Escape on the shuttle or an escape pod alive and without being in custody.";
  check() {
    const b = this.owner.body;
    return !!b && SSshuttle.escaped(b) && !b.handcuffed;
  }
}
export class SurviveObjective extends Objective {
  explanation = "Stay alive until the end.";
  check() {
    return !!this.owner.body && this.owner.body.stat !== Stat.Dead;
  }
}
export class MartyrObjective extends Objective {
  explanation = "Die a glorious death.";
  check() {
    return !this.owner.body || this.owner.body.stat === Stat.Dead;
  }
}
export class HijackObjective extends Objective {
  explanation = "Hijack the emergency shuttle by hacking its navigational protocols through the control console (alt click emergency shuttle console).";
  check() {
    const em = SSshuttle.emergency;
    if (!em || SSshuttle.mode !== "endgame" || !this.owner.body || !SSshuttle.escaped(this.owner.body)) return false;
    // Nobody else alive on board who isn't also an antag
    return em.mobsOnBoard().every((m) => m === this.owner.body || m.stat === Stat.Dead || !(m instanceof Human) || m.antags.size > 0);
  }
}

/** An antagonist role attached to a player's body */
export class AntagDatum {
  id = "antag";
  name = "Antagonist";
  /** show_roundend_report: some roles (ash walkers) don't get a round end section */
  showRoundendReport = true;
  roleColor = "#ff0000";
  objectives: Objective[] = [];
  body: Human | null;
  ckey: string | null;
  greeted = false;

  constructor(body: Human | null, ckey: string | null = body?.ckey ?? null) {
    this.body = body;
    this.ckey = ckey;
  }

  onGain() {
    this.body?.antags.set(this.id, this);
    allAntags.push(this);
    log(LogCategory.Game, `${this.ckey}/${this.body?.realName} became ${this.name}`);
  }

  /** The alert each antagonist's greet() plays (traitors and brothers, changelings, cultists, nuke ops); most have none */
  greetSound: string | null = null;
  failSound: string | null = null;

  greet() {
    const lines = [`<span class='big bold' style='color:${this.roleColor}'>You are the ${escapeHtml(this.name)}!</span>`];
    this.objectives.forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)}`));
    this.body?.toChat(lines.join("<br>"), ChatType.Info);
    if (this.greetSound) this.body?.client?.sendSound({ file: this.greetSound, volume: 100 });
    this.body?.client?.notify("You are an antagonist!", this.name);
    this.greeted = true;
  }

  /** Shown in the round end report */
  report(): string {
    const who = `<b>${escapeHtml(this.body?.realName ?? "?")}</b> (${escapeHtml(this.ckey ?? "?")})`;
    const objs = this.objectives.map((o, i) => {
      const ok = o.check();
      return `<b>Objective #${i + 1}</b>: ${escapeHtml(o.explanation)} ${ok ? "<span class='good' style='color:#3a3'>Success!</span>" : "<span class='bad' style='color:#d33'>Fail.</span>"}`;
    });
    const won = this.objectives.every((o) => o.check());
    // A traitor who failed hears it (roundend_report: SEND_SOUND ambifailure)
    if (!won && this.failSound) this.body?.client?.sendSound({ file: this.failSound, volume: 100 });
    return `${who} was a ${escapeHtml(this.name)}.<br>${objs.join("<br>")}<br>${won ? `<span style='color:#3a3'><b>The ${escapeHtml(this.name)} was successful!</b></span>` : `<span style='color:#d33'><b>The ${escapeHtml(this.name)} has failed!</b></span>`}`;
  }

  /** Standard traitor-style objective roll: 2 targets + escape/hijack/martyr */
  rollObjectives(count = 2) {
    for (let i = 0; i < count; i++) {
      const roll = Math.random();
      if (roll < 0.5) this.objectives.push(new AssassinateObjective(this));
      else if (roll < 0.6) this.objectives.push(new ProtectObjective(this));
      else this.objectives.push(new StealObjective(this));
    }
    if (prob(5)) this.objectives.push(new HijackObjective(this));
    else if (prob(5)) this.objectives.push(new MartyrObjective(this));
    else this.objectives.push(new EscapeObjective(this));
  }
}

export const allAntags: AntagDatum[] = [];
world.events.on("roundStart", () => (allAntags.length = 0));

/** The round end antag section */
export function antagReport(): string {
  if (!allAntags.length) return "";
  const groups = new Map<string, AntagDatum[]>();
  for (const a of allAntags) if (a.showRoundendReport) groups.set(a.name, [...(groups.get(a.name) ?? []), a]);
  let html = "";
  for (const [name, list] of groups) html += `<h3>The ${escapeHtml(name)}s were:</h3>${list.map((a) => a.report()).join("<br><br>")}`;
  return html;
}

/** pick people for a role at roundstart, respecting prefs + role bans + protected jobs */
export function pickCandidates(players: Player[], role: string, count: number, protectedJobs = ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "AI", "Cyborg"]): Human[] {
  const out: Human[] = [];
  for (const p of shuffle(players.filter((p) => p.mob instanceof Human && p.prefs.beSpecial.includes(role) && !p.roleBans.has(role) && !p.roleBans.has("Syndicate")))) {
    const h = p.mob as Human;
    if (protectedJobs.includes(h.job ?? "") || h.antags.size) continue;
    out.push(h);
    if (out.length >= count) break;
  }
  return out;
}

void Living;
