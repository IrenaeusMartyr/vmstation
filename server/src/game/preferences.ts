// Character setup. The client sends a prefs object, we validate EVERYTHING because players
import { ETHEREAL_COLOR_LIST } from "./mobs/ethereal_charge";
import { settings } from "../config";
import type { Player, Preferences } from "../net/player";
import { Backbag, defaultPreferences, ParallaxPref, parallaxLayersMax, SecurityDepartment, UplinkSpawnLoc } from "../net/player";
import { CUSTOM_NAMES, CustomNameId, getDefaultName, MAX_NAME_LEN, rejectBadName } from "./mobs/naming";
import type { Human } from "./mobs/human";
import { randomName } from "./mobs/human";
import { SKIN_TONES, accessories } from "./mobs/appearance_data";
import { MUTANT_PARTS, DEFAULT_FEATURES, allSpecies, isRoundstartRace, partOptions, roundstartRaces } from "./mobs/species";
/** The headings preferences.dm gives each feature */
const PART_LABELS: Record<string, string> = { tail: "Tail", snout: "Snout", horns: "Horns", frills: "Frills", spines: "Spines", ears: "Ears", tail_human: "Tail", moth_wings: "Moth wings", moth_markings: "Moth markings" };
import { GHOST_FORMS, GHOST_ORBITS } from "./mobs/observer";

/** GLOB.pda_styles: the PDA fonts a player can pick */
const PDA_STYLES = ["Monospaced", "VT323", "Orbitron", "Share Tech Mono"];
import { jobList, JOBS, equipOutfit, isJobBanned, jobState, type Job, type EquipOptions } from "./jobs";
import { world } from "../engine/world";
import { db } from "../database/db";
import { JoblessRole, S2C } from "@vmstation/shared";
import { toggleQuirk, quirkMenuData } from "./quirks";
import { maplist, defaultMap } from "./map_config";
import { CHAT_MESSAGE_MAX_LENGTH } from "./runechat";

/** AGE_MIN and AGE_MAX: the youngest and oldest a character can be */
export const AGE_MIN = 17;
export const AGE_MAX = 85;

const HEX = /^#[0-9a-f]{6}$/i;

/** Cleans a name like the original reject_bad_name(). Letters, spaces, a few symbols, 2-42 chars */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const n = raw.replace(/[^A-Za-z \-'.]/g, "").replace(/\s+/g, " ").trim();
  if (n.length < 2 || n.length > 42) return null;
  return n
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// ---- character slots (preferences.dm max_save_slots = 3, default_slot) ----
export const MAX_SAVE_SLOTS = 3;
/** fields saved per character slot. everything else in Preferences is a game preference shared by all slots */
const CHARACTER_KEYS = ["realName", "gender", "age", "species", "skinTone", "hairStyle", "hairColor", "facialHairStyle", "facialHairColor", "eyeColor",
  "underwear", "undershirt", "socks", "backpack", "uplinkSpawnLoc", "jobPrefs", "joblessRole", "quirks", "randomName", "mutantColor", "features",
  "customNames", "preferedSecurityDepartment"] as const;
type Character = Partial<Pick<Preferences, (typeof CHARACTER_KEYS)[number]>>;

function characterOf(prefs: Preferences): Character {
  return Object.fromEntries(CHARACTER_KEYS.map((k) => [k, structuredClone(prefs[k])])) as Character;
}

/** preferences/random_character(): a random look and a random name from the species' naming scheme */
export function randomCharacter(base: Preferences): Character {
  const pickOne = <T,>(l: readonly T[]) => l[Math.floor(Math.random() * l.length)];
  const hex = () => "#" + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0");
  const gender: "male" | "female" = Math.random() < 0.5 ? "male" : "female";
  const sp = roundstartRaces().find((s) => s.id === base.species) ?? allSpecies().find((s) => s.id === "human")!;
  const hairColor = hex();
  return {
    ...characterOf(base),
    realName: sp.randomName?.(gender) ?? randomName(gender),
    gender,
    age: AGE_MIN + Math.floor(Math.random() * (AGE_MAX - AGE_MIN + 1)),
    skinTone: pickOne(Object.keys(SKIN_TONES)),
    hairStyle: pickOne(accessories("hair").map((a) => a.name)),
    hairColor,
    facialHairStyle: gender === "male" ? pickOne(["Shaved", ...accessories("facial_hair").map((a) => a.name)]) : "Shaved",
    facialHairColor: hairColor,
    eyeColor: hex(),
    underwear: pickOne(["Nude", ...accessories("underwear").map((a) => a.name)]),
    undershirt: pickOne(["Nude", ...accessories("undershirt").map((a) => a.name)]),
    socks: pickOne(["Nude", ...accessories("socks").map((a) => a.name)]),
  };
}

export function saveAll(p: Player) {
  const slots = (p.prefs.slots as (Character | null)[] | undefined) ?? [];
  const idx = Number(p.prefs.defaultSlot ?? 1) - 1;
  slots[idx] = characterOf(p.prefs);
  p.prefs.slots = slots;
  void db.savePrefs(p.ckey, p.prefs);
}

/** the "changeslot" link: load that slot, or roll a new random character into it */
export function changeSlot(p: Player, n: number) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SAVE_SLOTS) return;
  saveAll(p);
  const slots = p.prefs.slots as (Character | null)[];
  const ch = slots[n - 1] ?? randomCharacter(p.prefs);
  Object.assign(p.prefs, ch, { defaultSlot: n });
  saveAll(p);
  p.send(S2C.uiUpdate, { id: "prefs", data: prefsWindowData(p) });
}

export function updatePrefs(p: Player, raw: Record<string, unknown>) {
  const prefs = p.prefs;
  if (typeof raw.changeSlot === "number") return changeSlot(p, raw.changeSlot);
  const str = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  const name = cleanName(raw.realName);
  if (name) prefs.realName = name;
  if (["male", "female", "plural"].includes(String(raw.gender))) prefs.gender = raw.gender as Preferences["gender"];
  if (typeof raw.age === "number") prefs.age = Math.max(AGE_MIN, Math.min(AGE_MAX, Math.round(raw.age)));
  const sp = roundstartRaces().find((s) => s.id === str("species"));
  if (sp) prefs.species = sp.id;
  if (str("skinTone") && SKIN_TONES[str("skinTone")!]) prefs.skinTone = str("skinTone")!;
  for (const [k, kind] of [["hairStyle", "hair"], ["facialHairStyle", "facial_hair"], ["underwear", "underwear"], ["undershirt", "undershirt"], ["socks", "socks"]] as const) {
    const v = str(k);
    if (v && (v === "Nude" || v === "Bald" || v === "Shaved" || accessories(kind).some((a) => a.name === v))) (prefs as any)[k] = v;
  }
  for (const k of ["hairColor", "facialHairColor", "eyeColor", "ooccolor"] as const) {
    const v = str(k);
    if (v && HEX.test(v)) prefs[k] = v;
  }
  const backbag = Object.values(Backbag).find((b) => b === str("backpack"));
  if (backbag) prefs.backpack = backbag;
  const dept = Object.values(SecurityDepartment).find((d) => d === str("preferedSecurityDepartment"));
  if (dept) prefs.preferedSecurityDepartment = dept;
  if (raw.customName && typeof raw.customName === "object") {
    const warn = setCustomName(prefs, raw.customName as { id?: unknown; name?: unknown });
    if (warn) p.toChat(warn);
  }
  const uplinkLoc = Object.values(UplinkSpawnLoc).find((loc) => loc === str("uplinkSpawnLoc"));
  if (uplinkLoc) prefs.uplinkSpawnLoc = uplinkLoc;
  if (raw.jobPrefs && typeof raw.jobPrefs === "object") {
    const titles = new Set(jobList().map((j) => j.title));
    const jp: Preferences["jobPrefs"] = {};
    let highs = 0;
    for (const [t, lvl] of Object.entries(raw.jobPrefs as Record<string, string>)) {
      if (!titles.has(t) || !["high", "medium", "low"].includes(lvl)) continue;
      // Only one job can be on high, like the original
      if (lvl === "high" && highs++ > 0) continue;
      jp[t] = lvl as "high" | "medium" | "low";
    }
    prefs.jobPrefs = jp;
  }
  // sanitize_integer(joblessrole, 1, 3, initial(joblessrole))
  if (typeof raw.joblessRole === "number") prefs.joblessRole = Object.values(JoblessRole).includes(raw.joblessRole) ? raw.joblessRole : JoblessRole.BeRandomJob;
  // The occupation window's link cycles return to lobby, overflow, random job; the overflow role is skipped for those banned from it
  if (raw.cycleJoblessRole === true) {
    if (prefs.joblessRole === JoblessRole.ReturnToLobby) prefs.joblessRole = isJobBanned(p, jobState.overflowRole) ? JoblessRole.BeRandomJob : JoblessRole.BeOverflow;
    else if (prefs.joblessRole === JoblessRole.BeOverflow) prefs.joblessRole = JoblessRole.BeRandomJob;
    else if (prefs.joblessRole === JoblessRole.BeRandomJob) prefs.joblessRole = JoblessRole.ReturnToLobby;
  }
  if (typeof raw.randomName === "boolean") prefs.randomName = raw.randomName;
  if (raw.randomizeName === true) {
    // The "Random Name" link: a fresh name for the current species
    const cur = allSpecies().find((x) => x.id === prefs.species);
    prefs.realName = cur?.randomName?.(prefs.gender) ?? randomName(prefs.gender);
  }
  if (Array.isArray(raw.beSpecial)) prefs.beSpecial = (raw.beSpecial as unknown[]).filter((x) => typeof x === "string").slice(0, 30) as string[];
  if (typeof raw.chatFontSize === "number") prefs.chatFontSize = Math.max(8, Math.min(28, raw.chatFontSize));
  if (raw.theme === "dark" || raw.theme === "light") prefs.theme = raw.theme;
  // quirks change one at a time through the original's rules (balance, MAX_QUIRKS, conflicts)
  if (typeof raw.toggleQuirk === "string") {
    const warn = toggleQuirk(prefs.quirks, raw.toggleQuirk);
    if (warn) p.toChat(warn);
  }
  if (raw.resetQuirks === true) prefs.quirks = [];
  // parallaxup / parallaxdown: WRAP() through PARALLAX_INSANE to PARALLAX_DISABLE
  if (raw.parallax === "up" || raw.parallax === "down") {
    const span = ParallaxPref.Disable + 1 - ParallaxPref.Insane;
    const next = (prefs.parallax ?? ParallaxPref.High) + (raw.parallax === "up" ? 1 : -1);
    prefs.parallax = ((((next - ParallaxPref.Insane) % span) + span) % span) + ParallaxPref.Insane;
    p.send(S2C.parallaxPref, { layers: parallaxLayersMax(prefs.parallax) });
  }
  if (raw.toggleHotkeys === true) {
    prefs.hotkeys = !prefs.hotkeys;
    p.send(S2C.macro, { hotkeys: prefs.hotkeys });
  }
  if (["ai", "claude", "chatgpt", "gemini", "grok"].includes(String(raw.aiCore))) prefs.aiCore = String(raw.aiCore);
  if (raw.preferredMap === "") prefs.preferredMap = null;
  else if (typeof raw.preferredMap === "string" && maplist.get(raw.preferredMap)?.votable) prefs.preferredMap = raw.preferredMap;
  if (typeof raw.ghostForm === "string" && GHOST_FORMS.includes(raw.ghostForm)) prefs.ghostForm = raw.ghostForm;
  if (typeof raw.ghostOrbit === "string" && GHOST_ORBITS.includes(raw.ghostOrbit)) prefs.ghostOrbit = raw.ghostOrbit;
  if (typeof raw.pdaStyle === "string" && PDA_STYLES.includes(raw.pdaStyle)) prefs.pdaStyle = raw.pdaStyle;
  if (typeof raw.pdaColor === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.pdaColor)) prefs.pdaColor = raw.pdaColor;
  if (raw.ghostAccs === "full" || raw.ghostAccs === "dir" || raw.ghostAccs === "none") prefs.ghostAccs = raw.ghostAccs;
  if (raw.ghostOthers === "their" || raw.ghostOthers === "default" || raw.ghostOthers === "simple") prefs.ghostOthers = raw.ghostOthers;
  if (raw.chatOnMap === true || raw.chatOnMap === false) prefs.chatOnMap = raw.chatOnMap;
  if (raw.seeChatNonMob === true || raw.seeChatNonMob === false) prefs.seeChatNonMob = raw.seeChatNonMob;
  // clamp(desiredlength, 1, CHAT_MESSAGE_MAX_LENGTH)
  if (typeof raw.maxChatLength === "number" && Number.isFinite(raw.maxChatLength)) prefs.maxChatLength = Math.max(1, Math.min(CHAT_MESSAGE_MAX_LENGTH, raw.maxChatLength));
  for (const k of ["ghostHud", "inquisitiveGhost", "ghostEars", "ghostSight", "ghostWhispers", "ghostRadio", "ghostPda", "deathrattle", "arrivalrattle"] as const) {
    if (typeof raw[k] === "boolean") prefs[k] = raw[k] as boolean;
  }
  // The ghost picks up appearance changes right away (update_icon / update_sight)
  world.events.emit("ghostPrefsChanged", p);
  if (typeof raw.mutantColor === "string" && HEX.test(raw.mutantColor)) prefs.mutantColor = raw.mutantColor;
  if (raw.features && typeof raw.features === "object") {
    const f: Record<string, string> = { ...(prefs.features ?? {}) };
    for (const part of new Set(Object.values(MUTANT_PARTS).flatMap((x) => Object.keys(x)))) {
      const v = (raw.features as Record<string, unknown>)[part];
      if (typeof v === "string" && partOptions(part).some((o) => o.name === v)) f[part] = v;
    }
    prefs.features = f;
  }
  saveAll(p);
  p.send(S2C.uiUpdate, { id: "prefs", data: prefsWindowData(p) });
}

/** ask_for_custom_name(): a role name, checked like a character name; an empty one is the default where allowed */
function setCustomName(prefs: Preferences, raw: { id?: unknown; name?: unknown }): string | null {
  const id = Object.values(CustomNameId).find((x) => x === raw.id);
  if (!id) return null;
  const namedata = CUSTOM_NAMES[id];
  const names = (prefs.customNames ??= {});
  const rawName = typeof raw.name === "string" ? raw.name : "";
  if (!rawName) {
    if (namedata.allowNull) names[id] = getDefaultName(id, prefs.gender);
    return null;
  }
  const sanitized = rejectBadName(rawName, namedata.allowNumbers, MAX_NAME_LEN);
  if (!sanitized) return `<font color='red'>Invalid name. Your name should be at least 2 and at most ${MAX_NAME_LEN} characters long. It may only contain the characters A-Z, a-z,${namedata.allowNumbers ? ",0-9," : ""} -, ' and .</font>`;
  names[id] = sanitized;
  return null;
}

export async function loadPrefs(p: Player) {
  const saved = await db.loadPrefs(p.ckey);
  p.prefs = { ...defaultPreferences(""), ...(saved ?? {}) } as Preferences;
  // sanitize_integer(hotkeys, 0, 1, initial(hotkeys))
  if (typeof p.prefs.hotkeys !== "boolean") p.prefs.hotkeys = false;
  delete p.prefs.keybinds;
  const slots = p.prefs.slots as (Character | null)[] | undefined;
  if (!saved) {
    // a new player: "let's create a random character then - rather than a fat, bald and naked man"
    Object.assign(p.prefs, randomCharacter(p.prefs), { defaultSlot: 1 });
  } else if (!slots) {
    // saved before slots existed: that character becomes slot 1
    p.prefs.defaultSlot = 1;
    if (!p.prefs.realName || p.prefs.realName === p.key) p.prefs.realName = randomCharacter(p.prefs).realName!;
  } else {
    const n = Math.min(MAX_SAVE_SLOTS, Math.max(1, Number(p.prefs.defaultSlot) || 1));
    Object.assign(p.prefs, slots[n - 1] ?? randomCharacter(p.prefs), { defaultSlot: n });
  }
  saveAll(p);
}

/** One layer of a flattened human */
export interface FlatLayer {
  icon: string;
  state: string;
  color?: string;
}

/** The layers of a throwaway human, from the bottom up, after dress() has had its way with it. Never touches the map */
function flatten(dress: (h: Human) => void): FlatLayer[] {
  const h = world.spawn<Human>("/mob/living/carbon/human", null);
  try {
    dress(h);
    const layers = h.buildOverlays().sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
    return [{ icon: h.icon, state: h.iconState }, ...layers.map((o) => ({ icon: o.icon, state: o.state, color: o.color }))];
  } finally {
    for (const i of h.allItems()) i.qdel();
    h.qdel();
  }
}

/** get_flat_human_icon(): a character's looks in a job's outfit (or that outfit with the changes given), facing south */
export function flatHumanIcon(job: Job | null, prefs: Preferences | null, outfitVars?: EquipOptions["outfitVars"]): FlatLayer[] {
  return flatten((h) => {
    if (prefs) copyPrefsTo(h, prefs);
    if (job?.outfit) equipOutfit(h, job.outfit, { jobTitle: job.title, outfitVars });
  });
}

/** The preview doll: a throwaway human wearing your prefs and the outfit of your top job */
function previewDoll(p: Player) {
  const order = { high: 0, medium: 1, low: 2, never: 9 } as const;
  const top = Object.entries(p.prefs.jobPrefs ?? {}).sort((a, b) => order[a[1]] - order[b[1]])[0]?.[0];
  const job = JOBS.get(top ?? "Assistant") ?? JOBS.get("Assistant");
  try {
    const [base, ...overlays] = flatten((h) => {
      applyPrefsToHuman(h, p);
      if (job?.outfit) equipOutfit(h, job.outfit, { backpack: p.prefs.backpack, jobTitle: job.title });
    });
    return { job: job?.title ?? "Assistant", icon: base.icon, state: base.state, overlays };
  } catch {
    return null;
  }
}

/** Everything the character setup window needs */
/** The Preferred Map choice (MAPROTATION with PREFERENCE_MAP_VOTING): "Default", then each votable map */
function preferredMapChoices(): { options: { id: string; name: string }[] } | null {
  if (!settings.game.maprotation || !settings.game.preferenceMapVoting) return null;
  const options = [{ id: "", name: `Default${defaultMap() ? ` (${defaultMap()!.mapName})` : ""}` }];
  for (const VM of maplist.values()) {
    if (!VM.votable) continue;
    options.push({ id: VM.mapName, name: `${VM.mapName} ${VM.voteweight <= 0 ? " (disabled)" : ""}` });
  }
  return { options };
}

export function prefsWindowData(p: Player) {
  const slots = (p.prefs.slots as (Character | null)[] | undefined) ?? [];
  return {
    prefs: p.prefs,
    slotNames: Array.from({ length: MAX_SAVE_SLOTS }, (_, i) => slots[i]?.realName || `Character${i + 1}`),
    defaultSlot: Number(p.prefs.defaultSlot) || 1,
    preview: previewDoll(p),
    species: roundstartRaces().map((s) => ({ id: s.id, name: s.name })),
    skinTones: Object.keys(SKIN_TONES),
    etherealColors: Object.entries(ETHEREAL_COLOR_LIST).map(([name, id]) => ({ id, name })),
    hair: ["Bald", ...accessories("hair").map((a) => a.name)],
    facialHair: ["Shaved", ...accessories("facial_hair").map((a) => a.name)],
    underwear: ["Nude", ...accessories("underwear").map((a) => a.name)],
    undershirt: ["Nude", ...accessories("undershirt").map((a) => a.name)],
    socks: ["Nude", ...accessories("socks").map((a) => a.name)],
    backpacks: Object.values(Backbag),
    securityDepartments: Object.values(SecurityDepartment),
    customNames: Object.entries(CUSTOM_NAMES).map(([id, n]) => ({ id, prefName: n.prefName, qdesc: n.qdesc, group: n.group, value: p.prefs.customNames?.[id] ?? "" })),
    uplinkSpawnLocs: Object.values(UplinkSpawnLoc),
    overflowRole: jobState.overflowRole,
    jobs: jobList().map((j) => ({ title: j.title, department: j.department, color: j.selectionColor, ban: banText(p, j.title, j.department) })),
    quirks: quirkMenuData(p.prefs.quirks),
    ghostForms: GHOST_FORMS,
    ghostOrbits: GHOST_ORBITS,
    pdaStyles: PDA_STYLES,
    preferredMaps: preferredMapChoices(),
    // mutant_bodyparts choices for each species that has them
    mutantParts: Object.fromEntries(Object.entries(MUTANT_PARTS).map(([sp, parts]) => [sp, Object.fromEntries(Object.keys(parts).map((k) => [k, {
      label: PART_LABELS[k] ?? k,
      options: partOptions(k).map((o) => o.name),
      value: p.prefs.features?.[k] ?? DEFAULT_FEATURES[k],
    }]))])),
    antagRoles: ["pAI", "traitor", "brother", "changeling", "wizard", "cultist", "servant of Ratvar", "revolutionary", "operative", "gangster", "blob", "abductor", "alien", "monkey"],
  };
}

function banText(p: Player, job: string, dept: string): string | null {
  const b = p.roleBans.get(job) ?? p.roleBans.get(dept);
  if (!b) return null;
  if (b.until && b.until < Date.now()) return null;
  if (!b.until) return "BANNED (permanent)";
  const ms = b.until - Date.now();
  const hours = ms / 3600000;
  return hours >= 48 ? `BANNED (${Math.ceil(hours / 24)} days left)` : `BANNED (${Math.ceil(hours)} hours left)`;
}

/**
 * The start of new_player/create_character(): a random name under FORCE_RANDOM_NAMES, and a random character under
 * FORCE_RANDOM_NAMES_AND_APPEARANCES or an appearance ban. As in the original, the appearance setting only counts
 * while random names are forced too: otherwise the ban check replaces it.
 */
export function forceRandomCharacter(p: Player): void {
  const frn = settings.game.forceRandomNames;
  let frnap = settings.game.forceRandomNamesAndAppearances;
  if (!frn || !frnap) frnap = p.isRoleBanned("Appearance");
  if (!frn && !frnap) return;
  const sp = allSpecies().find((x) => x.id === p.prefs.species);
  p.prefs.realName = sp?.randomName?.(p.prefs.gender) ?? randomName(p.prefs.gender);
  if (frnap) Object.assign(p.prefs, randomCharacter(p.prefs));
}

/** Make a fresh human look like the player's character */
export function applyPrefsToHuman(h: Human, p: Player) {
  const pr = p.prefs;
  h.gender = pr.gender;
  h.age = pr.age;
  const sp = allSpecies().find((x) => x.id === pr.species);
  const rnd = () => sp?.randomName?.(pr.gender) ?? randomName(pr.gender);
  // be_random_name: a fresh random name every time this character spawns
  h.realName = pr.randomName ? rnd() : pr.realName || rnd();
  h.name = h.realName;
  // A character whose species isn't a roundstart race any more is reset to human, and saved that way,
  // unless the species is on the no-hard-check list
  if (!isRoundstartRace(pr.species) && !settings.game.roundstartNoHardCheck.includes(pr.species)) {
    pr.species = "human";
    saveAll(p);
  }
  copyPrefsTo(h, pr);
}

/** preferences/copy_to(): the character's species and looks onto a human */
export function copyPrefsTo(h: Human, pr: Preferences) {
  h.setSpecies(pr.species);
  h.skinTone = pr.skinTone;
  h.hairStyle = pr.hairStyle;
  h.hairColor = pr.hairColor;
  h.facialHairStyle = pr.facialHairStyle;
  h.facialHairColor = pr.facialHairColor;
  h.eyeColor = pr.eyeColor;
  h.underwear = pr.underwear;
  h.undershirt = pr.undershirt;
  h.socks = pr.socks;
  h.mutantColor = pr.mutantColor ?? null;
  h.features = { ...(pr.features ?? {}) };
  (h as any).applyQuirks?.();
  h.updateIcon();
}
