// emotes. *scream, *flip, *dab (no). The messages come straight from the original /datum/emote/* vars
import { logMessage, LogType } from "./individual_log";
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Trait } from "../engine/traits";
import { world } from "../engine/world";
import { log, LogCategory } from "../log";
import { pick, pS, pTheir, pThem } from "./util";
import { Living } from "./mobs/living";
import { canSpeakVocal } from "./speech";
import { deadWith, followLink } from "./mobs/observer";

interface EmoteDef {
  key: string;
  third: string;
  message: string;
  /** message_mime, message_alien, message_larva, message_robot, message_AI, message_monkey, message_simple */
  messageMime: string;
  messageAlien: string;
  messageLarva: string;
  messageRobot: string;
  messageAI: string;
  messageMonkey: string;
  messageSimple: string;
  messageParam: string;
  /** 1 = visible, 2 = audible */
  kind: number;
  sound: string | null;
  restraintCheck: boolean;
  muzzleIgnore: boolean;
  /** stat_allowed: the worst stat the emote still runs at */
  statAllowed: number;
  onlyForcedAudio: boolean;
  vary: boolean;
  allowed: string[];
  path: string;
}

const EMOTES = new Map<string, EmoteDef[]>();
/** run_emote() / can_run_emote() overrides by emote path. run returns false to skip the message (wag, stopping) */
export const EMOTE_HOOKS = new Map<string, { can?(mob: Mob): boolean; run?(mob: Mob): boolean | void }>();
const cooldowns = new WeakMap<Mob, number>();

export function loadEmotes() {
  for (const p of subtypesOf("/datum/emote")) {
    const v = resolvedVars(p);
    const key = String(v.key ?? "");
    // message-less emotes only exist for their run_emote() (the slime's moods)
    if (!key || (!v.message && !EMOTE_HOOKS.has(p))) continue;
    const allowedRaw = v.mobTypeAllowedTypecache;
    const allowed = (Array.isArray(allowedRaw) ? allowedRaw : [allowedRaw]).map((x: any) => (typeof x === "string" ? x : x?.$type)).filter(Boolean) as string[];
    const def: EmoteDef = {
      key,
      third: String(v.keyThirdPerson ?? key),
      message: String(v.message ?? ""),
      messageMime: String(v.messageMime ?? ""),
      messageAlien: String(v.messageAlien ?? ""),
      messageLarva: String(v.messageLarva ?? ""),
      messageRobot: String(v.messageRobot ?? ""),
      messageAI: String(v.messageAI ?? ""),
      messageMonkey: String(v.messageMonkey ?? ""),
      messageSimple: String(v.messageSimple ?? ""),
      messageParam: String(v.messageParam ?? ""),
      kind: Number(v.emoteType ?? 1),
      sound: typeof v.sound === "string" ? v.sound : null,
      restraintCheck: !!v.restraintCheck,
      muzzleIgnore: !!v.muzzleIgnore,
      statAllowed: Number(v.statAllowed ?? Stat.Conscious),
      onlyForcedAudio: !!v.onlyForcedAudio,
      vary: !!v.vary,
      allowed: allowed.length ? allowed : ["/mob"],
      path: p,
    };
    for (const k of [def.key, def.third]) {
      const list = EMOTES.get(k) ?? [];
      list.push(def);
      EMOTES.set(k, list);
    }
  }
  // Scream got special sounds per gender in the original. Hardcoded there too
  return EMOTES.size;
}

export function emoteList(mob: Mob): string[] {
  const out = new Set<string>();
  for (const [k, defs] of EMOTES) if (defs.some((d) => d.allowed.some((a) => mob.isType(a))) && defs[0].key === k) out.add(k);
  return [...out].sort();
}

/** emote/run_emote: ghosts with ghost sight see the emotes of players anywhere, with a follow link */
function ghostSight(mob: Mob, html: string) {
  if (!mob.client) return;
  for (const g of deadWith("ghostSight", world.mobsInView(mob, 7))) g.toChat(`${followLink(mob)} ${html}`);
}

/** The emotes whose get_sound() picks in code: screams and laughs by gender, claps with both arms */
function emoteSound(def: EmoteDef, mob: Mob): string | null {
  const h = mob as Mob & { gender?: string; species?: { id: string }; miming?: boolean; missingLimbs?: Set<string> };
  const human = mob.isType("/mob/living/carbon/human");
  switch (def.path) {
    case "/datum/emote/living/carbon/human/scream": {
      if (!human || h.miming) return null;
      if (h.species?.id !== "human" && h.species?.id !== "felinid") return null;
      if (h.gender === "female") return `sound/voice/human/femalescream_${pick(["1", "2", "3", "4", "5"])}.ogg`;
      if (Math.random() < 0.01) return "sound/voice/human/wilhelm_scream.ogg";
      return `sound/voice/human/malescream_${pick(["1", "2", "3", "4", "5", "6"])}.ogg`;
    }
    case "/datum/emote/living/carbon/clap":
      if (!human) return null;
      if (h.missingLimbs?.has("l_arm") || h.missingLimbs?.has("r_arm")) return null;
      return `sound/misc/clap${pick(["1", "2", "3", "4"])}.ogg`;
    case "/datum/emote/living/laugh":
      if (!human || h.species?.id !== "human" || h.miming) return null;
      return h.gender === "female" ? "sound/voice/human/womanlaugh.ogg" : pick(["sound/voice/human/manlaugh1.ogg", "sound/voice/human/manlaugh2.ogg"]);
  }
  return def.sound;
}

/** select_message_type(): what the emote looks like on this kind of mob */
function selectMessageType(def: EmoteDef, mob: Mob): string {
  const M = mob as Mob & { miming?: boolean; slots?: { wear_mask?: { isType(p: string): boolean } | null }; deathmessage?: string };
  const muzzled = !!M.slots?.wear_mask?.isType("/obj/item/clothing/mask/muzzle");
  if (!def.muzzleIgnore && muzzled && def.kind === 2) return `makes a ${pick(["strong ", "weak ", ""])}noise.`;
  let msg = def.message;
  if (M.miming && def.messageMime) msg = def.messageMime;
  // deathgasp's run_emote(): a simple animal dies with its own deathmessage
  const messageSimple = def.path === "/datum/emote/living/deathgasp" && M.deathmessage ? M.deathmessage : def.messageSimple;
  if (mob.isType("/mob/living/carbon/alien/humanoid") && def.messageAlien) msg = def.messageAlien;
  else if (mob.isType("/mob/living/carbon/alien/larva") && def.messageLarva) msg = def.messageLarva;
  else if (mob.isType("/mob/living/silicon/robot") && def.messageRobot) msg = def.messageRobot;
  else if (mob.isType("/mob/living/silicon/ai") && def.messageAI) msg = def.messageAI;
  else if (mob.isType("/mob/living/carbon/monkey") && def.messageMonkey) msg = def.messageMonkey;
  else if (mob.isType("/mob/living/simple_animal") && messageSimple) msg = messageSimple;
  return msg;
}

/** replace_pronoun() */
function replacePronoun(mob: Mob, message: string): string {
  return message.replaceAll("their", pTheir(mob)).replaceAll("them", pThem(mob)).replaceAll("%s", pS(mob));
}

export function runEmote(mob: Mob, act: string, intentional = true) {
  const [rawKey, ...rest] = act.trim().split(/\s+/);
  const key = rawKey.toLowerCase();
  const param = rest.join(" ");
  if (key === "help") {
    mob.toChat(`<span class='notice'>Available emotes: ${emoteList(mob).join(", ")}</span>`);
    return;
  }
  if (key === "me" || key === "custom") {
    // can_run_emote(): ..() && intentional, so the emotes code runs for a mob show nothing
    if (!intentional) return;
    if (!param) return;
    const html = `<span class='emote'><b>${escapeHtml(mob.name)}</b> ${escapeHtml(param)}</span>`;
    mob.visibleMessage(html);
    ghostSight(mob, html);
    return;
  }
  const defs = EMOTES.get(key);
  // Most specific emote that applies to this mob wins (carbon/human/scream beats living/scream)
  const def = defs?.filter((d) => d.allowed.some((a) => mob.isType(a))).sort((a, b) => b.path.length - a.path.length)[0];
  if (!def) {
    if (intentional) mob.toChat(`<span class='notice'>'${escapeHtml(key)}' emote does not exist. Say *help for a list.</span>`);
    return;
  }
  // can_run_emote()
  if (mob.stat > def.statAllowed && !mob.isType("/mob/dead")) {
    if (!intentional) return;
    if (mob.stat === Stat.SoftCrit) mob.toChat(`<span class='warning'>You cannot ${escapeHtml(def.key)} while in a critical condition!</span>`);
    else if (mob.stat === Stat.Unconscious) mob.toChat(`<span class='warning'>You cannot ${escapeHtml(def.key)} while unconscious!</span>`);
    else if (mob.stat === Stat.Dead) mob.toChat(`<span class='warning'>You cannot ${escapeHtml(def.key)} while dead!</span>`);
    return;
  }
  const L = mob as Mob & { paralyzedUntil?: number; stunnedUntil?: number };
  if (def.restraintCheck && ((L.paralyzedUntil ?? 0) > Date.now() || (L.stunnedUntil ?? 0) > Date.now())) {
    if (intentional) mob.toChat(`<span class='warning'>You cannot ${escapeHtml(def.key)} while stunned!</span>`);
    return;
  }
  if (def.restraintCheck && mob.restrained()) {
    if (intentional) mob.toChat(`<span class='warning'>You cannot ${escapeHtml(def.key)} while restrained!</span>`);
    return;
  }
  if (mob instanceof Living && mob.hasTrait(Trait.EmoteMute)) return;
  const hook = EMOTE_HOOKS.get(def.path);
  if (hook?.can && !hook.can(mob)) return;
  const now = Date.now();
  if (intentional && (cooldowns.get(mob) ?? 0) > now) return;
  cooldowns.set(mob, now + 800);
  if (hook?.run?.(mob) === false) return;
  let msg = selectMessageType(def, mob);
  if (param && def.messageParam) {
    const target = [...world.inRange(mob, 7)].find((a) => a.name.toLowerCase().includes(param.toLowerCase()) && a !== mob);
    if (target) msg = def.messageParam.replace("%t", escapeHtml(target.name));
  }
  msg = replacePronoun(mob, msg);
  if (mob instanceof Living) for (const I of [...mob.implants]) I.trigger(def.key, mob);
  if (!msg) return;
  const html = `<span class='emote'><b>${escapeHtml(mob.name)}</b> ${msg}</span>`;
  log(LogCategory.Emote, `${mob.ckey ?? "npc"}/${mob.name}: ${msg}`);
  logMessage(mob, msg, LogType.Emote);
  if (def.kind === 2) mob.audibleMessage(html);
  else mob.visibleMessage(html);
  ghostSight(mob, html);
  const sound = emoteSound(def, mob);
  // The client does a lil spin animation for flips
  if (key === "flip") world.fx({ kind: "flick", id: mob.id, state: "flip", duration: 400 }, mob);
  // Ghosts make no sound
  if (sound && (!def.onlyForcedAudio || !intentional) && !mob.isType("/mob/dead")) mob.playSound(sound, 50, def.vary);
  // deathgasp's run_emote(): the death sound, unless the voice is gone
  const deathsound = (mob as Mob & { deathsound?: string | null }).deathsound;
  if (def.path === "/datum/emote/living/deathgasp" && deathsound) {
    if (!(mob instanceof Living) || (canSpeakVocal(mob) && mob.oxyLoss < 50)) mob.playSound(deathsound, 200, true, 1);
  }
}
