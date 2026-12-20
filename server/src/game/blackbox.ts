// SSblackbox (controllers/subsystem/blackbox.dm): the round's feedback, recorded as it happens by record_feedback()
// and written to the feedback table when the world shuts down; the population polled every ten minutes, with the
// playtime that goes with it; every player death, and the first one kept for the round end report.
// Feedback is recorded from all over the game, so this module only imports the engine at load and reaches the
// game modules it reads when it runs.
import { world } from "../engine/world";
import { Atom } from "../engine/atom";
import type { Living } from "./mobs/living";
import { Master, Subsystem } from "../controllers/master";
import { db, sqlTime } from "../database/db";
import { settings } from "../config";
import { log, LogCategory } from "../log";

/** The five shapes feedback can take */
export enum FeedbackType {
  /** A list of strings, or one with overwrite */
  Text = "text",
  /** A running total */
  Amount = "amount",
  /** A running total per value */
  Tally = "tally",
  /** A running total per value, nested by the values before the last */
  NestedTally = "nested tally",
  /** A numbered list of records */
  Associative = "associative",
}

type FeedbackData = string | number | { [key: string]: FeedbackData } | FeedbackData[] | null;

/** /datum/feedback_variable */
class FeedbackVariable {
  json: { data?: FeedbackData } = {};
  constructor(
    readonly key: string,
    readonly keyType: FeedbackType,
  ) {}
}

/** first_death: the first non-suicide death of a player this round */
export interface FirstDeath {
  name: string;
  role: string | null;
  area: string;
  damage: string;
  lastWords: string | null;
}

/** BRAIN_DAMAGE_DEATH: the brain loss written for a body without a brain */
const BRAIN_DAMAGE_DEATH = 200;

/** The radio_usage entry each frequency counts under */
const RADIO_USAGE: Record<number, string> = {
  1459: "common", 1351: "science", 1353: "command", 1355: "medical", 1357: "engineering", 1359: "security",
  1213: "syndicate", 1349: "service", 1347: "supply", 1337: "centcom", 1447: "ai private", 1215: "CTF red team", 1217: "CTF blue team",
};

/** "[x]": how DM puts a value into text */
function dmText(x: unknown): string {
  if (x === null || x === undefined) return "";
  if (x instanceof Atom) return x.name;
  return String(x);
}

function isAssoc(x: unknown): x is Record<string, FeedbackData> {
  return typeof x === "object" && x !== null && !Array.isArray(x) && !(x instanceof Atom);
}

/** record_feedback_recurse_list(): the count at the end of the path, with the lists on the way made as needed */
function recurseList(L: Record<string, FeedbackData>, keyList: string[], increment: number, depth = 1): Record<string, FeedbackData> {
  const k = keyList[depth - 1];
  if (depth === keyList.length) {
    // A count can't merge with a nesting list (the original appends the number to the list's contents)
    if (!isAssoc(L[k]) && !Array.isArray(L[k])) L[k] = ((L[k] as number | undefined) ?? 0) + increment;
  } else {
    if (!(k in L)) L[k] = {};
    const next = L[k];
    if (isAssoc(next)) L[k] = recurseList(next, keyList, increment, depth + 1);
  }
  return L;
}

class BlackboxSubsystem extends Subsystem {
  override name = "blackbox";
  override wait = 600000;
  override priority = 80;
  private readonly feedback: FeedbackVariable[] = [];
  firstDeath: FirstDeath | null = null;
  private triggertime = 0;
  /** Time to stop tracking stats */
  sealed = false;
  /** The feedback variables whose format has changed since they were made, and their current version */
  private readonly versions: Record<string, number> = {
    antagonists: 3,
    admin_secrets_fun_used: 2,
    explosion: 2,
    time_dilation_current: 3,
    science_techweb_unlock: 2,
    round_end_stats: 2,
    testmerged_prs: 2,
  };

  override init() {
    this.triggertime = world.time;
  }

  /** Polls the population and banks playtime; runs at round start, then every ten minutes, through the round end */
  override fire() {
    void this.poll();
  }

  private async poll() {
    const { SSticker } = await import("./ticker");
    if (SSticker.phase !== "playing" && SSticker.phase !== "ending") return;
    void this.checkPlayerCount(SSticker.roundId);
    // The first fire is at round start: skip it
    if (settings.game.useExpTracking && (this.triggertime < 0 || world.time > this.triggertime + 300000)) {
      const { updateExp } = await import("./job_exp");
      updateExp(world.players, 10);
    }
    db.saveMemory();
  }

  /** CheckPlayerCount() */
  private async checkPlayerCount(roundId: number) {
    if (!db.enabled) return;
    const admincount = new Set(world.clients().filter((p) => p.isAdmin()).map((p) => p.userkey)).size;
    await db.exec(`INSERT INTO ${db.t("legacy_population")} (playercount, admincount, time, server_port, round_id) VALUES (?, ?, ?, ?, ?)`, [
      world.players.size, admincount, sqlTime(new Date()), String(settings.server.port), roundId,
    ]);
  }

  /** FinalFeedback(): recorded on shutdown */
  private async finalFeedback() {
    const { ahelpTickets } = await import("../admin/ahelp");
    const { MessageServer } = await import("./machinery/message_server");
    this.recordFeedback(FeedbackType.Tally, "ahelp_stats", ahelpTickets.active.length, "unresolved");
    for (const MS of world.instancesOf(MessageServer)) {
      if (MS.pdaMsgs.length) this.recordFeedback(FeedbackType.Tally, "radio_usage", MS.pdaMsgs.length, "PDA");
      if (MS.rcMsgs.length) this.recordFeedback(FeedbackType.Tally, "radio_usage", MS.rcMsgs.length, "request console");
    }
  }

  /** Shutdown(): the round's feedback goes into the feedback table */
  async shutdown() {
    this.sealed = false;
    await this.finalFeedback();
    if (!db.enabled || !this.feedback.length) return;
    const { SSticker } = await import("./ticker");
    const rows = this.feedback.map((FV) => [SSticker.roundId, FV.key, FV.keyType, this.versions[FV.key] || 1, JSON.stringify(FV.json)]);
    await db.exec(`INSERT IGNORE INTO ${db.t("feedback")} (datetime, round_id, key_name, key_type, version, json) VALUES ${rows.map(() => "(NOW(), ?, ?, ?, ?, ?)").join(", ")}`, rows.flat());
  }

  /** Seal(): stop collecting feedback */
  seal(): boolean {
    if (this.sealed) return false;
    log(LogCategory.Game, "Blackbox sealed.");
    this.sealed = true;
    return true;
  }

  /** LogBroadcast(): a radio message that somebody heard */
  logBroadcast(freq: number) {
    if (this.sealed) return;
    this.recordFeedback(FeedbackType.Tally, "radio_usage", 1, RADIO_USAGE[freq] ?? "other");
  }

  /** find_feedback_datum(): found by key alone, whatever type it was asked for as */
  private findFeedbackDatum(key: string, keyType: FeedbackType): FeedbackVariable {
    const found = this.feedback.find((FV) => FV.key === key);
    if (found) return found;
    const FV = new FeedbackVariable(key, keyType);
    this.feedback.push(FV);
    return FV;
  }

  /** The feedback recorded under a key, as it will be written */
  feedbackData(key: string): FeedbackData | undefined {
    return this.feedback.find((FV) => FV.key === key)?.json.data;
  }

  /**
   * record_feedback(). Text appends the string (or with overwrite replaces the list with it), amount adds the
   * increment, tally adds it to the value's count, nested tally to the count at the end of the data's path, and
   * associative adds the data as the next numbered record (its values made text unless they are lists).
   */
  recordFeedback(keyType: FeedbackType, key: string, increment: number, data?: unknown, overwrite = false) {
    // The original also checks isnum(increment || !data), which lets everything through
    if (this.sealed) return;
    const FV = this.findFeedbackDatum(key, keyType);
    switch (keyType) {
      case FeedbackType.Text: {
        if (typeof data !== "string") return;
        if (!Array.isArray(FV.json.data)) FV.json.data = [];
        if (overwrite) FV.json.data = data;
        else if (!FV.json.data.includes(data)) FV.json.data.push(data);
        break;
      }
      case FeedbackType.Amount:
        FV.json.data = (typeof FV.json.data === "number" ? FV.json.data : 0) + increment;
        break;
      case FeedbackType.Tally: {
        const L = isAssoc(FV.json.data) ? FV.json.data : (FV.json.data = {});
        const k = dmText(data);
        L[k] = ((L[k] as number | undefined) ?? 0) + increment;
        break;
      }
      case FeedbackType.NestedTally: {
        if (!Array.isArray(data)) return;
        const L = isAssoc(FV.json.data) ? FV.json.data : (FV.json.data = {});
        recurseList(L, data.map(dmText), increment);
        break;
      }
      case FeedbackType.Associative: {
        if (!isAssoc(data)) return;
        const L = isAssoc(FV.json.data) ? FV.json.data : (FV.json.data = {});
        const entry: Record<string, FeedbackData> = {};
        for (const [i, v] of Object.entries(data)) entry[i] = Array.isArray(v) || isAssoc(v) ? (v as FeedbackData) : dmText(v);
        L[String(Object.keys(L).length + 1)] = entry;
        break;
      }
    }
  }

  /** ReportDeath(): the round's first death for the report, and the death row */
  reportDeath(L: Living) {
    if (this.sealed) return;
    if (!L.userkey || !L.mind) return;
    const T = L.getTurf();
    if (!L.suiciding && !this.firstDeath) {
      this.firstDeath = {
        name: L.realName === L.name ? L.realName : `${L.realName} as ${L.name}`,
        role: L.mind.assignedRole ?? null,
        area: T ? `${T.area.name} (${T.x}, ${T.y}, ${T.z})` : "nullspace",
        damage: `<font color='#FF5555'>${L.getBruteLoss()}</font>/<font color='orange'>${L.getFireLoss()}</font>/<font color='lightgreen'>${L.toxLoss}</font>/<font color='lightblue'>${L.oxyLoss}</font>/<font color='pink'>${L.cloneLoss}</font>`,
        lastWords: L.lastWords || null,
      };
    }
    if (!db.enabled) return;
    const row = {
      pod: T?.area.name ?? "", x: L.x, y: L.y, z: L.z, name: L.realName, userkey: L.userkey, job: L.mind.assignedRole ?? null, special: L.mind.specialRole ?? null,
      lakey: L.lastAttacker ?? null, brute: L.getBruteLoss(), fire: L.getFireLoss(), brain: L.getOrganLoss("brain") || BRAIN_DAMAGE_DEATH, oxy: L.oxyLoss, tox: L.toxLoss,
      clone: L.cloneLoss, stamina: L.getStaminaLoss(), lastWords: L.lastWords || null,
    };
    void import("./ticker").then(({ SSticker }) => db.logDeath({ roundId: SSticker.roundId, ...row }));
  }
}

export const SSblackbox = Master.add(new BlackboxSubsystem());
world.events.on("shutdown", () => void SSblackbox.shutdown());
