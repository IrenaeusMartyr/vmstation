// emotes. *scream, *flip, *dab (no). The messages come straight from the original /datum/emote/* vars
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { world } from "../engine/world";
import { log, LogCategory } from "../log";
import { pick } from "./util";
import { deadWith, followLink } from "./mobs/observer";

interface EmoteDef {
  key: string;
  third: string;
  message: string;
  messageParam: string;
  /** 1 = visible, 2 = audible */
  kind: number;
  sound: string | null;
  restraintCheck: boolean;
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
    if (!key || !v.message) continue;
    const allowedRaw = v.mobTypeAllowedTypecache;
    const allowed = (Array.isArray(allowedRaw) ? allowedRaw : [allowedRaw]).map((x: any) => (typeof x === "string" ? x : x?.$type)).filter(Boolean) as string[];
    const def: EmoteDef = {
      key,
      third: String(v.keyThirdPerson ?? key),
      message: String(v.message),
      messageParam: String(v.messageParam ?? ""),
      kind: Number(v.emoteType ?? 1),
      sound: typeof v.sound === "string" ? v.sound : null,
      restraintCheck: !!v.restraintCheck,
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

export function runEmote(mob: Mob, act: string, intentional = true) {
  const [rawKey, ...rest] = act.trim().split(/\s+/);
  const key = rawKey.toLowerCase();
  const param = rest.join(" ");
  if (key === "help") {
    mob.toChat(`<span class='notice'>Available emotes: ${emoteList(mob).join(", ")}</span>`);
    return;
  }
  if (key === "me" || key === "custom") {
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
  if (mob.stat === Stat.Dead && !mob.isType("/mob/dead")) return;
  if (def.restraintCheck && mob.restrained()) {
    if (intentional) mob.toChat("<span class='warning'>You can't do that while restrained!</span>");
    return;
  }
  const hook = EMOTE_HOOKS.get(def.path);
  if (hook?.can && !hook.can(mob)) return;
  const now = Date.now();
  if (intentional && (cooldowns.get(mob) ?? 0) > now) return;
  cooldowns.set(mob, now + 800);
  if (hook?.run?.(mob) === false) return;
  let msg = def.message;
  if (param && def.messageParam) {
    const target = [...world.inRange(mob, 7)].find((a) => a.name.toLowerCase().includes(param.toLowerCase()) && a !== mob);
    if (target) msg = def.messageParam.replace("%t", escapeHtml(target.name));
  }
  msg = msg.replace(/their/g, (mob as any).gender === "female" ? "her" : (mob as any).gender === "male" ? "his" : "their");
  const html = `<span class='emote'><b>${escapeHtml(mob.name)}</b> ${msg}</span>`;
  log(LogCategory.Emote, `${mob.ckey ?? "npc"}/${mob.name}: ${msg}`);
  if (def.kind === 2) mob.audibleMessage(html);
  else mob.visibleMessage(html);
  ghostSight(mob, html);
  const sound = emoteSound(def, mob);
  // The client does a lil spin animation for flips
  if (key === "flip") world.fx({ kind: "flick", id: mob.id, state: "flip", duration: 400 }, mob);
  // Ghosts make no sound
  if (sound && !mob.isType("/mob/dead")) mob.playSound(sound, 50, true);
}
