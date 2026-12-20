// The emote datum (datums/emotes.dm) and mob/emote() (modules/mob/emote.dm). Messages, sounds and who can do them are the
// /datum/emote/* vars; emotes with code of their own register a class (emotes.ts, and the brain's and slime's files).
import { logMessage, LogType } from "./individual_log";
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { escapeHtml } from "../engine/atom";
import { Stat, type Mob } from "../engine/mob";
import { Trait } from "../engine/traits";
import { world } from "../engine/world";
import { ChatType } from "@vmstation/shared";
import { log, LogCategory } from "../log";
import { pick, pS, pTheir, pThem } from "./util";
import { deadWith } from "./dead_chat";
import { createEmoteMessage } from "./runechat";
import type { Living } from "./mobs/living";
import { emoteShown } from "./emote_shown";

export const EMOTE_VISIBLE = 1;
export const EMOTE_AUDIBLE = 2;

const EMOTES = new Map<string, Emote[]>();

/** The vars' type lists hold references to types */
function typeList(raw: unknown): string[] {
  return (Array.isArray(raw) ? raw : [raw]).map((x) => (typeof x === "string" ? x : (x as { $type?: string } | null)?.$type)).filter((x): x is string => !!x);
}

export class Emote {
  readonly key: string;
  readonly keyThirdPerson: string;
  message: string;
  readonly messageParam: string;
  emoteType: number;
  protected readonly vars: Record<string, unknown>;
  private readonly allowed: string[];
  private readonly blacklist: string[];
  private readonly ignoreStat: string[];

  constructor(readonly path: string) {
    const v = (this.vars = resolvedVars(path) as Record<string, unknown>);
    this.key = String(v.key ?? "");
    this.keyThirdPerson = String(v.keyThirdPerson ?? "");
    this.message = String(v.message ?? "");
    this.messageParam = String(v.messageParam ?? "");
    this.emoteType = Number(v.emoteType ?? EMOTE_VISIBLE);
    this.allowed = typeList(v.mobTypeAllowedTypecache ?? "/mob");
    this.blacklist = typeList(v.mobTypeBlacklistTypecache);
    this.ignoreStat = typeList(v.mobTypeIgnoreStatTypecache);
  }

  /** Does the emote. False means that this mob can't, and another emote by the same name may be tried */
  runEmote(user: Mob, params: string, intentional: boolean): boolean {
    if (!this.canRunEmote(user, true, intentional)) return false;
    let msg = this.selectMessageType(user, intentional);
    if (params && this.messageParam) msg = this.selectParam(user, params);
    msg = this.replacePronoun(user, msg);
    const L = user as Living;
    if (user.isType("/mob/living")) for (const I of [...L.implants]) I.trigger(this.key, L);
    if (!msg) return true;
    log(LogCategory.Emote, `${user.userkey ?? "npc"}/${user.name}: ${msg}`);
    logMessage(user, msg, LogType.Emote);
    const raw = msg;
    msg = `<b>${escapeHtml(user.name)}</b> ${msg}`;
    const sound = this.getSound(user);
    if (sound && (!this.vars.onlyForcedAudio || !intentional)) user.playSound(sound, 50, !!this.vars.vary);
    // Ghosts see it with a link to follow the one doing it (mobs/observer.ts's showMessage())
    emoteShown.of = user;
    try {
      this.showEmote(user, msg, raw);
    } finally {
      emoteShown.of = null;
    }
    return true;
  }

  private showEmote(user: Mob, msg: string, raw: string) {
    // Ghosts with ghost sight see the emotes of players wherever they are
    for (const M of deadWith("ghostSight", world.mobsInView(user, 7))) M.showMessage(msg, 0, "", 0, ChatType.Emote);
    const audible = this.emoteType === EMOTE_AUDIBLE;
    // Runechat for whoever took it in: heard if audible, else seen, and awake
    const overHead = (M: Mob) => {
      const L = M as Living;
      if (M.isType("/mob/living") && (M.stat >= Stat.Unconscious || (audible ? !L.canHear() : L.eyeBlind > 0))) return;
      createEmoteMessage(M, user, raw);
    };
    if (audible) user.audibleMessage(msg, 7, undefined, overHead);
    else user.visibleMessage(msg, undefined, undefined, undefined, 7, overHead);
  }

  /** get_sound() */
  getSound(_user: Mob): string | null {
    return typeof this.vars.sound === "string" ? this.vars.sound : null;
  }

  /** replace_pronoun() */
  replacePronoun(user: Mob, message: string): string {
    return message.replaceAll("their", pTheir(user)).replaceAll("them", pThem(user)).replaceAll("%s", pS(user));
  }

  /** select_message_type(): what it looks like on this kind of mob */
  selectMessageType(user: Mob, _intentional: boolean): string {
    const v = this.vars;
    if (!v.muzzleIgnore && this.emoteType === EMOTE_AUDIBLE && user.isType("/mob/living") && (user as Living).isMuzzled()) return `makes a ${pick(["strong ", "weak ", ""])}noise.`;
    const forType = (name: string) => String(v[name] ?? "");
    for (const [type, name] of [
      ["/mob/living/carbon/alien/humanoid", "messageAlien"],
      ["/mob/living/carbon/alien/larva", "messageLarva"],
      ["/mob/living/silicon/robot", "messageRobot"],
      ["/mob/living/silicon/ai", "messageAI"],
      ["/mob/living/carbon/monkey", "messageMonkey"],
    ] as const) if (forType(name) && user.isType(type)) return forType(name);
    if (user.isType("/mob/living/simple_animal") && this.messageSimple(user)) return this.messageSimple(user);
    if ((user as Mob & { miming?: boolean }).miming && forType("messageMime")) return forType("messageMime");
    return this.message;
  }
  protected messageSimple(_user: Mob): string {
    return String(this.vars.messageSimple ?? "");
  }

  /** select_param() */
  selectParam(_user: Mob, params: string): string {
    return this.messageParam.replaceAll("%t", params);
  }

  /** can_run_emote() */
  canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean): boolean {
    if (!this.allowed.some((t) => user.isType(t)) || this.blacklist.some((t) => user.isType(t))) return false;
    const refuse = (why: string) => {
      if (intentional) user.toChat(`<span class='warning'>You cannot ${this.key} while ${why}!</span>`);
      return false;
    };
    if (statusCheck && !this.ignoreStat.some((t) => user.isType(t))) {
      if (user.stat > Number(this.vars.statAllowed ?? Stat.Conscious)) {
        if (user.stat === Stat.SoftCrit) return refuse("in a critical condition");
        return refuse(user.stat === Stat.Dead ? "dead" : "unconscious");
      }
      if (this.vars.restraintCheck) {
        const now = world.time;
        const L = user as Living;
        if (user.isType("/mob/living") && (L.isParalyzed() || L.stunnedUntil > now)) return refuse("stunned");
        if (user.restrained()) return refuse("restrained");
      }
    }
    return !(user.isType("/mob/living") && (user as Living).hasTrait(Trait.EmoteMute));
  }
}

const CLASSES = new Map<string, typeof Emote>();
/** The class that runs a type of emote and those beneath it */
export function registerEmote(path: string, cls: typeof Emote): void {
  CLASSES.set(path, cls);
}
function classFor(path: string): typeof Emote {
  for (let p = path; p.length > "/datum".length; p = p.slice(0, p.lastIndexOf("/"))) {
    const cls = CLASSES.get(p);
    if (cls) return cls;
  }
  return Emote;
}

/** init_emote_list() */
export function loadEmotes(): number {
  for (const path of subtypesOf("/datum/emote")) {
    const emote = new (classFor(path))(path);
    for (const k of new Set([emote.key, emote.keyThirdPerson])) {
      if (!k) continue;
      const list = EMOTES.get(k);
      if (list) list.push(emote);
      else EMOTES.set(k, [emote]);
    }
  }
  return EMOTES.size;
}

/** What a mob can do, by name */
export function emoteList(user: Mob): string[] {
  const keys = new Set<string>();
  for (const list of EMOTES.values()) for (const P of list) if (P.canRunEmote(user, false, true)) keys.add(P.key);
  return [...keys].sort();
}

/** mob/emote(): act is the emote's name, and what follows it if there's no message */
export function runEmote(user: Mob, act: string, intentional = false, message = ""): void {
  act = act.toLowerCase();
  const space = act.indexOf(" ");
  if (space >= 0) {
    message = escapeHtml(act.slice(space + 1));
    act = act.slice(0, space);
  }
  const named = EMOTES.get(act);
  if (!named) {
    if (intentional) user.toChat(`<span class='notice'>'${escapeHtml(act)}' emote does not exist. Say *help for a list.</span>`);
    return;
  }
  if (named.some((P) => P.runEmote(user, message, intentional))) return;
  if (intentional) user.toChat(`<span class='notice'>Unusable emote '${escapeHtml(act)}'. Say *help for a list.</span>`);
}
