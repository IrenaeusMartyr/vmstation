// Character setup: /datum/preferences (client/preferences.dm), its savefile (preferences_savefile.dm) and the
// character it builds (new_player/preferences_setup.dm). The Character Setup window with its three tabs, the
// occupation and quirk windows, every link they have, Save Setup and Undo, the character slots, and copy_to()
import { SpeciesTrait } from "./mobs/species_defines";
import { randomFeatures } from "./mobs/names";
import { S2C, JoblessRole } from "@vmstation/shared";
import type { ClientPrefsPacket } from "@vmstation/shared";
import { chatOutputOf } from "./chat_output";
import { clamp } from "./util";
import { settings } from "../config";
import {
  ALT_CLICK_KEYS, Backbag, defaultPreferences, GhostAccs, GhostOthers, ParallaxPref, parallaxLayersMax, SAVEFILE_VERSION_MAX, SecurityDepartment, UI_STYLES, UplinkSpawnLoc, uiStyle2Icon,
  type Player, type Preferences,
} from "../net/player";
import { escapeHtml as e } from "../engine/atom";
import { world } from "../engine/world";
import { db, PREFS_UNREADABLE } from "../database/db";
import { messageAdmins } from "./announce";
import { CUSTOM_NAMES, CustomNameId, getDefaultName, MAX_NAME_LEN, rejectBadName } from "./mobs/naming";
import type { Human } from "./mobs/human";
import { randomName } from "./mobs/human";
import { SKIN_TONES, accessoriesFor, randomEyeColor, randomShortColor, randomSkinTone, spriteAccessoryLists, expandShortHex } from "./mobs/appearance_data";
import { allSpecies, isRoundstartRace, roundstartRaces, type Species } from "./mobs/species";
import { ETHEREAL_COLOR_LIST } from "./mobs/ethereal_charge";
import { GHOST_FORMS, GHOST_ORBITS } from "./mobs/observer";
import { AI_CORE_DISPLAY_SCREENS, LLM_CORE_DISPLAYS, resolveAiIcon } from "./mobs/silicon";
import { jobList, JOBS, COMMAND_POSITIONS, equipOutfit, isJobBanned, jobState, type Job, type EquipOptions } from "./jobs";
import { playtimeLock } from "./job_exp";
import { QUIRKS, MAX_QUIRKS, MOOD_DISABLED, quirkBalance, positiveQuirkCount, toggleQuirk } from "./quirks";
import { maplist, defaultMap } from "./map_config";
import { CHAT_MESSAGE_MAX_LENGTH } from "./runechat";
import { ENEMY_MINIMUM_AGE, SPECIAL_ROLE_PREFERENCES, SpecialRole, parseSpecialRoles } from "./antag/roles";
import { prompts } from "./input";
import { registerUI } from "./ui";
import { pick, displayTimeText } from "./util";
import { playTitleMusic, stopTitleMusic } from "./ambience";
import { daysUntilOldEnough } from "./player_age";

/** AGE_MIN and AGE_MAX: the youngest and oldest a character can be */
export const AGE_MIN = 17;
export const AGE_MAX = 85;
/** max_save_slots: eight for BYOND members, which nobody is here */
export const MAX_SAVE_SLOTS = 3;
/**
 * unlock_content: BYOND membership, which the port has no way to know. The ghost forms and orbits it unlocked are
 * everyone's (issue #26); the membership publicity toggle and the member's OOC colour are not shown
 */
const UNLOCK_CONTENT = false;

/** GLOB.pda_styles */
const PDA_STYLES = ["Monospaced", "VT323", "Orbitron", "Share Tech Mono"];
/** GHOST_ACCS_*_NAME and GHOST_OTHERS_*_NAME */
const GHOST_ACCS_NAMES: Readonly<Record<GhostAccs, string>> = { [GhostAccs.Full]: "full accessories", [GhostAccs.Dir]: "only directional sprites", [GhostAccs.None]: "default sprites" };
const GHOST_OTHERS_NAMES: Readonly<Record<GhostOthers, string>> = { [GhostOthers.TheirSetting]: "their setting", [GhostOthers.DefaultSprite]: "default sprites", [GhostOthers.Simple]: "white ghost" };
/** The preferred AI core displays: GLOB.ai_core_display_screens, and the port's LLM cores */
const aiCoreDisplayChoices = () => [...AI_CORE_DISPLAY_SCREENS, ...Object.keys(LLM_CORE_DISPLAYS)];

/** current_tab */
enum PrefsTab {
  Character = 0,
  Game = 1,
  Ooc = 2,
}
const PREFS_WINDOW = "prefs:preferences_browser";
const OCCUPATION_WINDOW = "prefs:mob_occupation";
const currentTab = new WeakMap<Player, PrefsTab>();
/** current_tab = n */
export function setPrefsTab(p: Player, tab: number) {
  currentTab.set(p, tab as PrefsTab);
}

// ---- the savefile ----

/** The character slot's fields (/character[n]); everything else is a game preference in the savefile's root */
const CHARACTER_KEYS = [
  "realName", "randomName", "randomBody", "gender", "age", "hairColor", "facialHairColor", "eyeColor", "skinTone", "hairStyle", "facialHairStyle",
  "underwear", "undershirt", "socks", "backpack", "uplinkSpawnLoc", "species", "mutantColor", "features", "customNames",
  "preferredAiCoreDisplay", "preferedSecurityDepartment", "joblessRole", "jobPrefs", "quirks",
] as const;
type Character = Pick<Preferences, (typeof CHARACTER_KEYS)[number]>;
const isCharacterKey = (k: string) => (CHARACTER_KEYS as readonly string[]).includes(k);

/** The savefile as it is on disk: the game preferences at the root, and the character slots */
interface Savefile {
  [k: string]: unknown;
  defaultSlot?: number;
  slots?: (Partial<Character> | null)[];
}
const savefiles = new WeakMap<Player, Savefile>();

function characterOf(prefs: Preferences): Character {
  return Object.fromEntries(CHARACTER_KEYS.map((k) => [k, structuredClone(prefs[k])])) as Character;
}
function gameOf(prefs: Preferences): Record<string, unknown> {
  return Object.fromEntries(Object.entries(prefs).filter(([k]) => !isCharacterKey(k)).map(([k, v]) => [k, structuredClone(v)]));
}
/** The players whose saved preferences couldn't be read this time: what they change is kept for the round, and
 *  nothing is saved over the savefile that is still there */
const unreadable = new WeakSet<Player>();
/** Told so once a round */
const toldUnreadable = new WeakSet<Player>();
function write(p: Player, S: Savefile) {
  savefiles.set(p, S);
  if (unreadable.has(p)) {
    if (!p.connected || toldUnreadable.has(p)) return;
    toldUnreadable.add(p);
    p.toChat("<span class='warning'>Your saved preferences couldn't be read this time, so nothing is saved over them this round. Try Load later, or tell an admin.</span>");
    return;
  }
  void db.savePrefs(p.userkey, S);
}

/** sanitize_integer() */
const sanitizeInteger = (v: unknown, min: number, max: number, def: number): number => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : def);
const sanitizeBool = (v: unknown, def: boolean): boolean => (typeof v === "boolean" ? v : def);
/** sanitize_inlist() */
const sanitizeInlist = <T,>(v: unknown, list: readonly T[], def?: T): T => (list.includes(v as T) ? (v as T) : (def ?? list[Math.floor(Math.random() * list.length)]));
/** sanitize_hexcolor(color, 6, 1, default) */
const sanitizeHex6 = (v: unknown, def: string): string => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def);
/**
 * sanitize_hexcolor(color) with its default of three digits: a full colour keeps the first digit of each channel, so
 * colours are kept to twelve bits as in the original. Written out as a full colour
 */
export function sanitizeShortHex(v: unknown): string {
  const s = typeof v === "string" ? v.replace(/^#/, "") : "";
  const step = s.length === 3 ? 1 : 2;
  let out = "";
  for (let i = 0; i < s.length; i += step) {
    if (!/[0-9a-f]/i.test(s[i])) break;
    out += s[i].toLowerCase();
  }
  return expandShortHex(out.length === 3 ? out : "000");
}
/** sanitize_ooccolor(): the colour's lightness held to 40% at most */
export function sanitizeOoccolor(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  l = Math.min(l, 0.4);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** load_preferences(): the game preferences from the savefile, sanitised */
function loadPreferences(p: Player, S: Savefile): boolean {
  const d = defaultPreferences(p.key);
  const pr = p.prefs;
  for (const [k, v] of Object.entries(S)) if (!isCharacterKey(k) && k !== "slots" && k in d) (pr as unknown as Record<string, unknown>)[k] = structuredClone(v);
  pr.asaycolor = sanitizeOoccolor(sanitizeHex6(pr.asaycolor, d.asaycolor));
  pr.ooccolor = sanitizeOoccolor(sanitizeHex6(pr.ooccolor, d.ooccolor));
  pr.uiStyle = sanitizeInlist(pr.uiStyle, Object.keys(UI_STYLES), "Midnight");
  pr.maxChatLength = sanitizeInteger(pr.maxChatLength, 1, CHAT_MESSAGE_MAX_LENGTH, d.maxChatLength);
  pr.defaultSlot = sanitizeInteger(pr.defaultSlot, 1, MAX_SAVE_SLOTS, 1);
  pr.clientfps = sanitizeInteger(pr.clientfps, 0, 1000, 0);
  pr.adminMusicVolume = sanitizeInteger(pr.adminMusicVolume, 0, 100, d.adminMusicVolume);
  pr.parallax = typeof pr.parallax === "number" && pr.parallax >= ParallaxPref.Insane && pr.parallax <= ParallaxPref.Disable ? Math.round(pr.parallax) : null;
  pr.ghostForm = sanitizeInlist(pr.ghostForm, GHOST_FORMS, d.ghostForm);
  pr.ghostOrbit = sanitizeInlist(pr.ghostOrbit, GHOST_ORBITS, d.ghostOrbit);
  pr.ghostAccs = sanitizeInlist(pr.ghostAccs, Object.values(GhostAccs), GhostAccs.Full);
  pr.ghostOthers = sanitizeInlist(pr.ghostOthers, Object.values(GhostOthers), GhostOthers.TheirSetting);
  pr.beSpecial = parseSpecialRoles(Array.isArray(pr.beSpecial) ? pr.beSpecial : []);
  pr.pdaStyle = sanitizeInlist(pr.pdaStyle, PDA_STYLES, d.pdaStyle);
  pr.altClickKey = sanitizeInlist(pr.altClickKey, ALT_CLICK_KEYS, d.altClickKey);
  pr.pdaColor = sanitizeHex6(pr.pdaColor, d.pdaColor);
  for (const [k, v] of Object.entries(d)) if (typeof v === "boolean") (pr as unknown as Record<string, unknown>)[k] = sanitizeBool((pr as unknown as Record<string, unknown>)[k], v);
  if (!Array.isArray(pr.ignoring)) pr.ignoring = [];
  if (!pr.actionButtonsScreenLocs || typeof pr.actionButtonsScreenLocs !== "object") pr.actionButtonsScreenLocs = {};
  updatePreferences(pr, typeof S.savefileVersion === "number" ? S.savefileVersion : 0);
  return true;
}

/** update_preferences(): savefiles from before a change brought up to date, once */
function updatePreferences(pr: Preferences, currentVersion: number) {
  // 1: hotkeys became the default; savefiles from before it had the old default saved, not a choice
  if (currentVersion < 1) pr.hotkeys = true;
  pr.savefileVersion = SAVEFILE_VERSION_MAX;
}

/** save_preferences() */
export function savePreferences(p: Player): boolean {
  const S = savefiles.get(p) ?? {};
  write(p, { ...gameOf(p.prefs), slots: S.slots ?? [] });
  return true;
}

/** load_character(): a slot of the savefile, sanitised; false if it was never saved */
function loadCharacter(p: Player, slot = p.prefs.defaultSlot): boolean {
  const S = savefiles.get(p);
  if (!S) return false;
  slot = sanitizeInteger(slot, 1, MAX_SAVE_SLOTS, 1);
  if (slot !== p.prefs.defaultSlot) {
    p.prefs.defaultSlot = slot;
    write(p, { ...S, defaultSlot: slot });
  }
  const C = S.slots?.[slot - 1];
  if (!C) return false;
  const pr = p.prefs;
  const d = defaultPreferences(p.key);
  for (const k of CHARACTER_KEYS) (pr as unknown as Record<string, unknown>)[k] = structuredClone(C[k] ?? d[k]);
  const sp = allSpecies().find((s) => s.id === C.species);
  pr.species = sp ? sp.id : "human";
  pr.realName = rejectBadName(pr.realName) ?? "";
  pr.gender = pr.gender === "female" || pr.gender === "plural" ? pr.gender : "male";
  if (!pr.realName) pr.realName = randomUniqueName(pr.gender);
  const names = (pr.customNames ??= {});
  for (const id of Object.values(CustomNameId)) {
    names[id] = rejectBadName(names[id] ?? null, CUSTOM_NAMES[id].allowNumbers) ?? getDefaultName(id, pr.gender);
  }
  if (!pr.mutantColor || pr.mutantColor === "#000000") pr.mutantColor = `#${pick(["FFFFFF", "7F7F7F", "7FFF7F", "7F7FFF", "FF7F7F", "7FFFFF", "FF7FFF", "FFFF7F"])}`.toLowerCase();
  const f = (pr.features = { ...d.features, ...(pr.features ?? {}) });
  if (!f.ethcolor || f.ethcolor === "#000") f.ethcolor = ETHEREAL_COLOR_LIST[pick(Object.keys(ETHEREAL_COLOR_LIST))];
  pr.randomName = sanitizeBool(pr.randomName, false);
  pr.randomBody = sanitizeBool(pr.randomBody, false);
  pr.hairStyle = sanitizeInlist(pr.hairStyle, accessoriesFor("hair", pr.gender));
  pr.facialHairStyle = sanitizeInlist(pr.facialHairStyle, accessoriesFor("facial_hair", pr.gender));
  pr.underwear = sanitizeInlist(pr.underwear, accessoriesFor("underwear", pr.gender));
  pr.undershirt = sanitizeInlist(pr.undershirt, accessoriesFor("undershirt", pr.gender));
  pr.socks = sanitizeInlist(pr.socks, spriteAccessoryLists("socks").all);
  pr.age = sanitizeInteger(pr.age, AGE_MIN, AGE_MAX, 30);
  pr.hairColor = sanitizeShortHex(pr.hairColor);
  pr.facialHairColor = sanitizeShortHex(pr.facialHairColor);
  pr.eyeColor = sanitizeShortHex(pr.eyeColor);
  pr.skinTone = sanitizeInlist(pr.skinTone, Object.keys(SKIN_TONES));
  pr.backpack = sanitizeInlist(pr.backpack, Object.values(Backbag), Backbag.DepartmentBackpack);
  pr.uplinkSpawnLoc = sanitizeInlist(pr.uplinkSpawnLoc, Object.values(UplinkSpawnLoc), UplinkSpawnLoc.Pda);
  pr.mutantColor = sanitizeShortHex(pr.mutantColor);
  f.ethcolor = String(f.ethcolor).slice(0, 6);
  f.tail_lizard = sanitizeInlist(f.tail_lizard, spriteAccessoryLists("tails/lizard").all);
  f.snout = sanitizeInlist(f.snout, spriteAccessoryLists("snouts").all);
  f.horns = sanitizeInlist(f.horns, spriteAccessoryLists("horns").all);
  f.frills = sanitizeInlist(f.frills, spriteAccessoryLists("frills").all);
  f.spines = sanitizeInlist(f.spines, spriteAccessoryLists("spines").all);
  f.body_markings = sanitizeInlist(f.body_markings, spriteAccessoryLists("body_markings").all);
  // features["feature_lizard_legs"]: the original sanitises legs into a key nothing reads, leaving "legs" as it was
  // vmstation: no felinids or moths, so no cat ears, cat tails, moth wings or moth markings
  f.tail_human = "None";
  f.ears = "None";
  delete f.moth_wings;
  delete f.moth_markings;
  pr.joblessRole = sanitizeInteger(pr.joblessRole, 1, 3, JoblessRole.BeRandomJob);
  pr.jobPrefs = Object.fromEntries(Object.entries(pr.jobPrefs ?? {}).filter(([, v]) => v === "low" || v === "medium" || v === "high"));
  pr.quirks = Array.isArray(pr.quirks) ? pr.quirks.filter((q) => typeof q === "string") : [];
  pr.preferredAiCoreDisplay = typeof pr.preferredAiCoreDisplay === "string" ? pr.preferredAiCoreDisplay : d.preferredAiCoreDisplay;
  pr.preferedSecurityDepartment = sanitizeInlist(pr.preferedSecurityDepartment, Object.values(SecurityDepartment), SecurityDepartment.Random);
  return true;
}

/** save_character(): the character into its slot */
export function saveCharacter(p: Player): boolean {
  const S = savefiles.get(p) ?? {};
  const slots = [...(S.slots ?? [])];
  slots[p.prefs.defaultSlot - 1] = characterOf(p.prefs);
  write(p, { ...S, slots });
  return true;
}

/** The pAI personality saved from the recruitment window (the original's pai.sav) */
export function savePaiPersonality(p: Player, personality: NonNullable<Preferences["paiCandidate"]>) {
  p.prefs.paiCandidate = personality;
  write(p, { ...(savefiles.get(p) ?? {}), paiCandidate: personality });
}

/** /datum/preferences/New(): the savefile, or a random character saved as the first */
export async function loadPrefs(p: Player) {
  const read = await db.loadPrefs(p.userkey);
  if (read === PREFS_UNREADABLE) {
    unreadable.add(p);
    messageAdmins(`The saved preferences of ${p.userkey} couldn't be read; they play this round on a random character, and nothing is saved over the savefile.`);
  } else unreadable.delete(p);
  const saved = read === PREFS_UNREADABLE ? null : (read as Savefile | null);
  p.prefs = defaultPreferences(p.key);
  const names = (p.prefs.customNames = {} as Record<string, string>);
  for (const id of Object.values(CustomNameId)) names[id] = getDefaultName(id, p.prefs.gender);
  savefiles.set(p, saved ?? {});
  const loadedPreferences = !!saved && loadPreferences(p, saved);
  if (loadedPreferences && loadCharacter(p)) return;
  // we couldn't load character data so just randomize the character appearance + name
  randomCharacter(p.prefs);
  p.prefs.realName = speciesOf(p.prefs).randomName?.(p.prefs.gender) ?? randomUniqueName(p.prefs.gender);
  if (!loadedPreferences) savePreferences(p);
  saveCharacter(p);
}

// ---- the character ----

/** random_unique_name() */
function randomUniqueName(gender: string): string {
  return randomName(gender);
}

/** pref_species */
function speciesOf(prefs: Pick<Preferences, "species">): Species {
  return allSpecies().find((s) => s.id === prefs.species) ?? allSpecies().find((s) => s.id === "human")!;
}
/** The species' default_features: the mutant bodyparts it can have */
const defaultFeaturesOf = (sp: Species) => Object.keys(sp.defaultFeatures);
/** pref_species.default_color, as the colour picker's #rrggbb */
const defaultColorOf = (sp: Species) => sanitizeShortHex(`#${sp.defaultColor.replace(/^#/, "")}`);


/** random_character(): a random body, keeping the species; the gender given, else male or female */
export function randomCharacter(prefs: Preferences, genderOverride?: Preferences["gender"]) {
  prefs.gender = genderOverride ?? pick(["male", "female"] as const);
  prefs.underwear = pick(accessoriesFor("underwear", prefs.gender) as string[]);
  prefs.undershirt = pick(accessoriesFor("undershirt", prefs.gender) as string[]);
  prefs.socks = pick(spriteAccessoryLists("socks").all as string[]);
  prefs.skinTone = randomSkinTone();
  prefs.hairStyle = pick(accessoriesFor("hair", prefs.gender) as string[]);
  prefs.facialHairStyle = pick(accessoriesFor("facial_hair", prefs.gender) as string[]);
  prefs.hairColor = randomShortColor();
  prefs.facialHairColor = prefs.hairColor;
  prefs.eyeColor = randomEyeColor();
  if (!prefs.species) prefs.species = pick(roundstartRaces()).id;
  const f = randomFeatures();
  prefs.mutantColor = `#${f.mcolor}`.toLowerCase();
  prefs.features = f;
  prefs.age = AGE_MIN + Math.floor(Math.random() * (AGE_MAX - AGE_MIN + 1));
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
  p.prefs.realName = speciesOf(p.prefs).randomName?.(p.prefs.gender) ?? randomUniqueName(p.prefs.gender);
  if (frnap) randomCharacter(p.prefs);
}

/**
 * copy_to(): the character onto a body. A random name or body is rolled into the preferences themselves; a species
 * that's no longer selectable becomes human and the character is saved that way, unless it's on the no-hard-check list
 */
export function copyPrefsTo(character: Human, prefs: Preferences, iconUpdates = true, roundstartChecks = true, owner: Player | null = null) {
  if (prefs.randomName) prefs.realName = speciesOf(prefs).randomName?.(prefs.gender) ?? randomUniqueName(prefs.gender);
  if (prefs.randomBody) randomCharacter(prefs, prefs.gender);
  if (roundstartChecks && settings.game.humansNeedSurnames && prefs.species === "human") {
    const firstspace = prefs.realName.indexOf(" ");
    // we need a surname
    if (firstspace < 0) prefs.realName += ` ${randomName("male").split(" ").pop()}`;
    else if (firstspace === prefs.realName.length - 1) prefs.realName += randomName("male").split(" ").pop();
  }
  character.realName = prefs.realName;
  character.name = character.realName;
  character.gender = prefs.gender;
  character.age = prefs.age;
  character.eyeColor = prefs.eyeColor;
  character.hairColor = prefs.hairColor;
  character.facialHairColor = prefs.facialHairColor;
  character.skinTone = prefs.skinTone;
  character.hairStyle = prefs.hairStyle;
  character.facialHairStyle = prefs.facialHairStyle;
  character.underwear = prefs.underwear;
  character.undershirt = prefs.undershirt;
  character.socks = prefs.socks;
  character.backbag = prefs.backpack;
  let chosen = prefs.species;
  if (roundstartChecks && !isRoundstartRace(prefs.species) && !settings.game.roundstartNoHardCheck.includes(prefs.species)) {
    chosen = "human";
    prefs.species = "human";
    if (owner) saveCharacter(owner);
  }
  character.features = { ...prefs.features, mcolor: prefs.mutantColor.replace(/^#/, "") };
  character.setSpecies(chosen);
  if (iconUpdates) character.updateIcon();
}

/** client.prefs.copy_to(H) */
export function applyPrefsToHuman(h: Human, p: Player) {
  copyPrefsTo(h, p.prefs, true, true, p);
}

/** One layer of a flattened human */
export interface FlatLayer {
  icon: string;
  state: string;
  color?: string;
}

/** What a browse window draws in its data-preview element, facing every way */
export interface WindowPreview {
  icon: string;
  state: string;
  overlays: FlatLayer[];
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
    if (prefs) copyPrefsTo(h, structuredClone(prefs), true, false);
    if (job?.outfit) equipOutfit(h, job.outfit, { jobTitle: job.title, outfitVars });
  });
}

/** A nobody in an outfit, for a window's preview */
export function outfitPreview(outfit: string): WindowPreview {
  const [base, ...overlays] = flatten((h) => equipOutfit(h, outfit, { visualsOnly: true }));
  return { icon: base.icon, state: base.state, overlays };
}

const JP_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3 };

/** update_preview_icon(): the character in the outfit of the job they want most; the AI and cyborgs as themselves */
function previewIcon(p: Player): WindowPreview | null {
  let previewJob: Job | undefined;
  let highest = 0;
  for (const [title, level] of Object.entries(p.prefs.jobPrefs)) {
    if ((JP_RANK[level] ?? 0) > highest) {
      previewJob = JOBS.get(title);
      highest = JP_RANK[level];
    }
  }
  // Silicons only need a very basic preview since there is no customization for them
  if (previewJob?.title === "AI") {
    const llm = LLM_CORE_DISPLAYS[p.prefs.preferredAiCoreDisplay];
    return llm ? { icon: "icons/vm/ai_llm", state: llm, overlays: [] } : { icon: "icons/mob/ai", state: resolveAiIcon(p.prefs.preferredAiCoreDisplay), overlays: [] };
  }
  if (previewJob?.title === "Cyborg") return { icon: "icons/mob/robots", state: "robot", overlays: [] };
  const [base, ...overlays] = flatten((h) => {
    copyPrefsTo(h, structuredClone(p.prefs), true, true);
    if (previewJob?.outfit) equipOutfit(h, previewJob.outfit, { jobTitle: previewJob.title });
  });
  return { icon: base.icon, state: base.state, overlays };
}

// ---- the windows ----

const link = (label: string, params: Record<string, unknown>, on = false, right?: Record<string, unknown>, white = false) =>
  `<a href='#' data-act='link' data-p='${e(JSON.stringify(params))}'${right ? ` data-ract='link' data-rp='${e(JSON.stringify(right))}'` : ""}${on ? " class='linkOn'" : white ? " class='white'" : ""}>${label}</a>`;
const swatch = (colour: string) => `<span style='border: 1px solid #161616; background-color: ${e(colour)};'>&nbsp;&nbsp;&nbsp;</span>`;
const APPEARANCE_CATEGORY_COLUMN = "<td valign='top' width='14%'>";
const MAX_MUTANT_ROWS = 4;
/** The mutant bodypart rows, in the window's order, with their headings */
const MUTANT_ROWS: readonly [string, string][] = [
  ["tail_lizard", "Tail"], ["snout", "Snout"], ["horns", "Horns"], ["frills", "Frills"], ["spines", "Spines"], ["body_markings", "Body Markings"],
  ["legs", "Legs"],
];
/** The sprite accessory lists each feature is picked from */
const FEATURE_LISTS: Readonly<Record<string, [kind: string, prompt: string]>> = {
  tail_lizard: ["tails/lizard", "Choose your character's tail:"],
  snout: ["snouts", "Choose your character's snout:"], horns: ["horns", "Choose your character's horns:"],
  frills: ["frills", "Choose your character's frills:"], spines: ["spines", "Choose your character's spines:"],
  body_markings: ["body_markings", "Choose your character's body markings:"], legs: ["legs", "Choose your character's legs:"],
};

/** ShowChoices(): the Character Setup window */
export function showChoices(p: Player) {
  const pr = p.prefs;
  const tab = currentTab.get(p) ?? PrefsTab.Character;
  const isAdmin = !!p.rank;
  let dat = "<center>";
  dat += link("Character Settings", { preference: "tab", tab: 0 }, tab === PrefsTab.Character);
  dat += link("Game Preferences", { preference: "tab", tab: 1 }, tab === PrefsTab.Game);
  dat += link("OOC Preferences", { preference: "tab", tab: 2 }, tab === PrefsTab.Ooc);
  dat += "</center><HR>";
  switch (tab) {
    case PrefsTab.Character: {
      const slots = savefiles.get(p)?.slots ?? [];
      dat += "<center>";
      let unspaced = 0;
      for (let i = 1; i <= MAX_SAVE_SLOTS; i++) {
        unspaced++;
        if (unspaced > 4) {
          dat += "<br>";
          unspaced = 0;
        }
        const name = slots[i - 1]?.realName || `Character${i}`;
        dat += `<span style='white-space:nowrap;'>${link(e(name), { preference: "changeslot", num: i }, i === pr.defaultSlot)}</span> `;
      }
      dat += "</center>";
      dat += "<center><h2>Occupation Choices</h2>";
      dat += `${link("Set Occupation Preferences", { preference: "job", task: "menu" })}<br></center>`;
      if (settings.game.roundstartTraits) {
        dat += "<center><h2>Quirk Setup</h2>";
        dat += `${link("Configure Quirks", { preference: "trait", task: "menu" })}<br></center>`;
        dat += `<center><b>Current Quirks:</b> ${pr.quirks.length ? e(pr.quirks.join(", ")) : "None"}</center>`;
      }
      dat += "<h2>Identity</h2>";
      dat += "<table width='100%'><tr><td width='75%' valign='top'>";
      if (p.isRoleBanned("Appearance")) dat += "<b>You are banned from using custom names and appearances. You can continue to adjust your characters, but you will be randomised once you join the game.</b><br>";
      dat += `${link("Random Name", { preference: "name", task: "random" })} `;
      dat += `${link(`Always Random Name: ${pr.randomName ? "Yes" : "No"}`, { preference: "name" })}<BR>`;
      dat += `<b>Name:</b> ${link(e(pr.realName), { preference: "name", task: "input" })}<BR>`;
      dat += `<b>Gender:</b> ${link(pr.gender === "male" ? "Male" : "Female", { preference: "gender" })}<BR>`;
      dat += `<b>Age:</b> ${link(String(pr.age), { preference: "age", task: "input" })}<BR>`;
      dat += "<b>Special Names:</b><BR>";
      let oldGroup: string | null = null;
      for (const id of Object.values(CustomNameId)) {
        const namedata = CUSTOM_NAMES[id];
        if (!oldGroup) oldGroup = namedata.group;
        else if (oldGroup !== namedata.group) {
          oldGroup = namedata.group;
          dat += "<br>";
        }
        dat += `${link(`<b>${e(namedata.prefName)}:</b> ${e(pr.customNames?.[id] ?? "")}`, { preference: id, task: "input" })} `;
      }
      dat += "<br><br>";
      dat += "<b>Custom Job Preferences:</b><BR>";
      dat += `${link(`<b>Preferred AI Core Display:</b> ${e(pr.preferredAiCoreDisplay)}`, { preference: "ai_core_icon", task: "input" })}<br>`;
      dat += `${link(`<b>Preferred Security Department:</b> ${e(pr.preferedSecurityDepartment)}`, { preference: "sec_dept", task: "input" })}<BR></td>`;
      // update_preview_icon(): the character preview beside it
      dat += "<td valign='top'><div data-preview></div></td>";
      dat += "</tr></table>";

      const sp = speciesOf(pr);
      const features = defaultFeaturesOf(sp);
      dat += "<h2>Body</h2>";
      dat += `${link("Random Body", { preference: "all", task: "random" })} `;
      dat += `${link(`Always Random Body: ${pr.randomBody ? "Yes" : "No"}`, { preference: "all" })}<br>`;
      dat += "<table width='100%'><tr><td width='24%' valign='top'>";
      dat += `<b>Species:</b><BR>${link(e(sp.name), { preference: "species", task: "input" })}<BR>`;
      dat += `<b>Underwear:</b><BR>${link(e(pr.underwear), { preference: "underwear", task: "input" })}<BR>`;
      dat += `<b>Undershirt:</b><BR>${link(e(pr.undershirt), { preference: "undershirt", task: "input" })}<BR>`;
      dat += `<b>Socks:</b><BR>${link(e(pr.socks), { preference: "socks", task: "input" })}<BR>`;
      dat += `<b>Backpack:</b><BR>${link(e(pr.backpack), { preference: "bag", task: "input" })}<BR>`;
      dat += `<b>Uplink Spawn Location:</b><BR>${link(e(pr.uplinkSpawnLoc), { preference: "uplink_loc", task: "input" })}<BR></td>`;
      const useSkintones = sp.useSkintones;
      if (useSkintones) {
        dat += APPEARANCE_CATEGORY_COLUMN;
        dat += "<h3>Skin Tone</h3>";
        dat += `${link(e(pr.skinTone), { preference: "s_tone", task: "input" })}<BR>`;
      }
      let mutantColors = false;
      if (sp.has(SpeciesTrait.Mutcolors) || sp.has(SpeciesTrait.MutcolorsPartsonly)) {
        if (!useSkintones) dat += APPEARANCE_CATEGORY_COLUMN;
        dat += "<h3>Mutant Color</h3>";
        dat += `${swatch(pr.mutantColor)} ${link("Change", { preference: "mutant_color", task: "input" })}<BR>`;
        mutantColors = true;
      }
      if (sp.id === "ethereal") {
        if (!useSkintones) dat += APPEARANCE_CATEGORY_COLUMN;
        dat += "<h3>Ethereal Color</h3>";
        dat += `${swatch(`#${pr.features.ethcolor}`)} ${link("Change", { preference: "color_ethereal", task: "input" })}<BR>`;
      }
      if (sp.has(SpeciesTrait.Eyecolor) && !sp.has(SpeciesTrait.Noeyesprites)) {
        if (!useSkintones && !mutantColors) dat += APPEARANCE_CATEGORY_COLUMN;
        dat += "<h3>Eye Color</h3>";
        dat += `${swatch(pr.eyeColor)} ${link("Change", { preference: "eyes", task: "input" })}<BR>`;
        dat += "</td>";
      } else if (useSkintones || mutantColors) dat += "</td>";
      if (sp.has(SpeciesTrait.Hair)) {
        dat += APPEARANCE_CATEGORY_COLUMN;
        dat += "<h3>Hair Style</h3>";
        dat += `${link(e(pr.hairStyle), { preference: "hair_style", task: "input" })}<BR>`;
        dat += `${link("&lt;", { preference: "previous_hair_style", task: "input" })} ${link("&gt;", { preference: "next_hair_style", task: "input" })}<BR>`;
        dat += `${swatch(pr.hairColor)} ${link("Change", { preference: "hair", task: "input" })}<BR>`;
        dat += "<h3>Facial Hair Style</h3>";
        dat += `${link(e(pr.facialHairStyle), { preference: "facial_hair_style", task: "input" })}<BR>`;
        dat += `${link("&lt;", { preference: "previous_facehair_style", task: "input" })} ${link("&gt;", { preference: "next_facehair_style", task: "input" })}<BR>`;
        dat += `${swatch(pr.facialHairColor)} ${link("Change", { preference: "facial", task: "input" })}<BR>`;
        dat += "</td>";
      }
      // Mutant stuff
      let mutantCategory = 0;
      const row = (feature: string, heading: string) => {
        if (!mutantCategory) dat += APPEARANCE_CATEGORY_COLUMN;
        dat += `<h3>${heading}</h3>`;
        dat += `${link(e(pr.features[feature] ?? ""), { preference: feature, task: "input" })}<BR>`;
        mutantCategory++;
        if (mutantCategory >= MAX_MUTANT_ROWS) {
          dat += "</td>";
          mutantCategory = 0;
        }
      };
      for (const [feature, heading] of MUTANT_ROWS) if (features.includes(feature)) row(feature, heading);
      if (settings.game.joinWithMutantHumans && features.includes("wings") && spriteAccessoryLists("wings", true).all.length > 1) row("wings", "Wings");
      if (mutantCategory) dat += "</td>";
      dat += "</tr></table>";
      break;
    }
    case PrefsTab.Game: {
      dat += "<table><tr><td width='340px' height='300px' valign='top'>";
      dat += "<h2>General Settings</h2>";
      dat += `<b>UI Style:</b> ${link(e(pr.uiStyle), { task: "input", preference: "ui" })}<br>`;
      dat += `<b>tgui Monitors:</b> ${link(pr.tguiLock ? "Primary" : "All", { preference: "tgui_lock" })}<br>`;
      dat += `<b>tgui Style:</b> ${link(pr.tguiFancy ? "Fancy" : "No Frills", { preference: "tgui_fancy" })}<br>`;
      dat += `<b>Show Runechat Chat Bubbles:</b> ${link(pr.chatOnMap ? "Enabled" : "Disabled", { preference: "chat_on_map" })}<br>`;
      dat += `<b>Runechat message char limit:</b> ${link(String(pr.maxChatLength), { preference: "max_chat_length", task: "input" })}<br>`;
      dat += `<b>See Runechat for non-mobs:</b> ${link(pr.seeChatNonMob ? "Enabled" : "Disabled", { preference: "see_chat_non_mob" })}<br>`;
      dat += `<b>See Runechat emotes:</b> ${link(pr.seeRcEmotes !== false ? "Enabled" : "Disabled", { preference: "see_rc_emotes" })}<br>`;
      dat += `<b>See Runechat for ghosts:</b> ${link(pr.chatOnGhosts !== false ? "Enabled" : "Disabled", { preference: "chat_on_ghosts" })}<br>`;
      dat += "<br>";
      dat += `<b>Action Buttons:</b> ${link(pr.buttonsLocked ? "Locked In Place" : "Unlocked", { preference: "action_buttons" })}<br>`;
      dat += `<b>Keybindings:</b> ${link(pr.hotkeys ? "Hotkeys" : "Default", { preference: "hotkeys" })}<br>`;
      dat += `<b>Alt-click Key:</b> ${link(pr.altClickKey, { preference: "alt_click_key", task: "input" })}<br>`;
      dat += "<br>";
      dat += `<b>PDA Color:</b> ${swatch(pr.pdaColor)} ${link("Change", { preference: "pda_color", task: "input" })}<BR>`;
      dat += `<b>PDA Style:</b> ${link(e(pr.pdaStyle), { task: "input", preference: "pda_style" })}<br>`;
      dat += "<br>";
      dat += `<b>Ghost Ears:</b> ${link(pr.ghostEars ? "All Speech" : "Nearest Creatures", { preference: "ghost_ears" })}<br>`;
      dat += `<b>Ghost Radio:</b> ${link(pr.ghostRadio ? "All Messages" : "No Messages", { preference: "ghost_radio" })}<br>`;
      dat += `<b>Ghost Sight:</b> ${link(pr.ghostSight ? "All Emotes" : "Nearest Creatures", { preference: "ghost_sight" })}<br>`;
      dat += `<b>Ghost Whispers:</b> ${link(pr.ghostWhispers ? "All Speech" : "Nearest Creatures", { preference: "ghost_whispers" })}<br>`;
      dat += `<b>Ghost PDA:</b> ${link(pr.ghostPda ? "All Messages" : "Nearest Creatures", { preference: "ghost_pda" })}<br>`;
      // Members only in the original; everyone's here (issue #26)
      dat += `<b>Ghost Form:</b> ${link(e(pr.ghostForm), { task: "input", preference: "ghostform" })}<br>`;
      dat += `<B>Ghost Orbit: </B> ${link(e(pr.ghostOrbit), { task: "input", preference: "ghostorbit" })}<br>`;
      dat += `<b>Ghost Accessories:</b> ${link(GHOST_ACCS_NAMES[pr.ghostAccs] ?? "If you see this something went wrong.", { task: "input", preference: "ghostaccs" })}<br>`;
      dat += `<b>Ghosts of Others:</b> ${link(GHOST_OTHERS_NAMES[pr.ghostOthers] ?? "If you see this something went wrong.", { task: "input", preference: "ghostothers" })}<br>`;
      dat += "<br>";
      dat += `<b>Income Updates:</b> ${link(pr.listenBankCard ? "Allowed" : "Muted", { preference: "income_pings" })}<br>`;
      dat += "<br>";
      dat += `<b>FPS:</b> ${link(String(pr.clientfps), { preference: "clientfps", task: "input" })}<br>`;
      const parallaxName = ({ [ParallaxPref.Low]: "Low", [ParallaxPref.Med]: "Medium", [ParallaxPref.Insane]: "Insane", [ParallaxPref.Disable]: "Disabled" } as Record<number, string>)[pr.parallax ?? ParallaxPref.High] ?? "High";
      dat += `<b>Parallax (Fancy Space):</b> ${link(parallaxName, { preference: "parallaxdown" }, false, { preference: "parallaxup" })}<br>`;
      dat += `<b>Ambient Occlusion:</b> ${link(pr.ambientOcclusion ? "Enabled" : "Disabled", { preference: "ambientocclusion" })}<br>`;
      dat += `<b>Fit Viewport:</b> ${link(pr.autoFitViewport ? "Auto" : "Manual", { preference: "auto_fit_viewport" })}<br>`;
      // DEFAULT_VIEW is DEFAULT_VIEW_SQUARE (15x15), so there's no widescreen toggle
      if (settings.game.maprotation) {
        let pMap = pr.preferredMap;
        if (!pMap) {
          pMap = "Default";
          const def = defaultMap();
          if (def) pMap += ` (${def.mapName})`;
        } else {
          const VM = maplist.get(pMap);
          pMap = VM ? VM.mapName : `${pMap} (No longer exists)`;
        }
        if (settings.game.preferenceMapVoting) dat += `<b>Preferred Map:</b> ${link(e(pMap), { preference: "preferred_map", task: "input" })}<br>`;
      }
      dat += "</td><td width='300px' height='300px' valign='top'>";
      dat += "<h2>Special Role Settings</h2>";
      if (p.isRoleBanned(SpecialRole.Syndicate)) {
        dat += "<font color=red><b>You are banned from antagonist roles.</b></font><br>";
        pr.beSpecial = [];
      }
      for (const i of SPECIAL_ROLE_PREFERENCES) {
        const cap = i.charAt(0).toUpperCase() + i.slice(1);
        // A game mode's antagonists ask for a number of days since the first connection
        const daysRemaining = daysUntilOldEnough(p, ENEMY_MINIMUM_AGE[i] ?? 0);
        if (p.isRoleBanned(i)) dat += `<b>Be ${e(cap)}:</b> ${link("BANNED", { bancheck: i })}<br>`;
        else if (daysRemaining) dat += `<b>Be ${e(cap)}:</b> <font color=red> [IN ${daysRemaining} DAYS]</font><br>`;
        else dat += `<b>Be ${e(cap)}:</b> ${link(pr.beSpecial.includes(i) ? "Enabled" : "Disabled", { preference: "be_special", be_special_type: i })}<br>`;
      }
      dat += "<br>";
      dat += `<b>Midround Antagonist:</b> ${link(pr.allowMidroundAntag ? "Enabled" : "Disabled", { preference: "allow_midround_antag" })}<br>`;
      dat += "</td></tr></table>";
      break;
    }
    case PrefsTab.Ooc: {
      dat += "<table><tr><td width='340px' height='300px' valign='top'>";
      dat += "<h2>OOC Settings</h2>";
      dat += `<b>Window Flashing:</b> ${link(pr.windowFlashing ? "Enabled" : "Disabled", { preference: "winflash" })}<br>`;
      dat += "<br>";
      dat += `<b>Play Admin MIDIs:</b> ${link(pr.hearMidis ? "Enabled" : "Disabled", { preference: "hear_midis" })}<br>`;
      dat += `<b>Admin Music Volume:</b> ${link(`${pr.adminMusicVolume}%`, { preference: "admin_music_volume", task: "input" })}<br>`;
      dat += `<b>Play Lobby Music:</b> ${link(pr.lobbyMusic ? "Enabled" : "Disabled", { preference: "lobby_music" })}<br>`;
      dat += `<b>See Pull Requests:</b> ${link(pr.seePullRequests ? "Enabled" : "Disabled", { preference: "pull_requests" })}<br>`;
      dat += "<br>";
      if (UNLOCK_CONTENT) dat += `<b>BYOND Membership Publicity:</b> ${link(pr.memberPublic ? "Public" : "Hidden", { preference: "publicity" })}<br>`;
      if (UNLOCK_CONTENT || isAdmin) dat += `<b>OOC Color:</b> ${swatch(pr.ooccolor)} ${link("Change", { preference: "ooccolor", task: "input" })}<br>`;
      dat += "</td>";
      if (isAdmin) {
        dat += "<td width='300px' height='300px' valign='top'>";
        dat += "<h2>Admin Settings</h2>";
        dat += `<b>Adminhelp Sounds:</b> ${link(pr.soundAdminhelp ? "Enabled" : "Disabled", { preference: "hear_adminhelps" })}<br>`;
        dat += `<b>Prayer Sounds:</b> ${link(pr.soundPrayers ? "Enabled" : "Disabled", { preference: "hear_prayers" })}<br>`;
        dat += `<b>Announce Login:</b> ${link(pr.announceLogin ? "Enabled" : "Disabled", { preference: "announce_login" })}<br>`;
        dat += "<br>";
        dat += `<b>Combo HUD Lighting:</b> ${link(pr.comboHudLighting ? "Full-bright" : "No Change", { preference: "combohud_lighting" })}<br>`;
        dat += "<br>";
        dat += `<b>Hide Dead Chat:</b> ${link(pr.listenDeadchat ? "Shown" : "Hidden", { preference: "toggle_dead_chat" })}<br>`;
        dat += `<b>Hide Radio Messages:</b> ${link(pr.listenRadio ? "Shown" : "Hidden", { preference: "toggle_radio_chatter" })}<br>`;
        dat += `<b>Hide Prayers:</b> ${link(pr.listenPrayers ? "Shown" : "Hidden", { preference: "toggle_prayers" })}<br>`;
        if (settings.game.allowAdminAsaycolor) {
          dat += "<br>";
          dat += `<b>ASAY Color:</b> ${swatch(pr.asaycolor || "#FF4500")} ${link("Change", { preference: "asaycolor", task: "input" })}<br>`;
        }
        dat += "<h2>Deadmin While Playing</h2>";
        if (settings.game.autoDeadminPlayers) dat += "<b>Always Deadmin:</b> FORCED</a><br>";
        else {
          dat += `<b>Always Deadmin:</b> ${link(pr.deadminAlways ? "Enabled" : "Disabled", { preference: "toggle_deadmin_always" })}<br>`;
          if (!pr.deadminAlways) {
            dat += "<br>";
            const forced = (label: string, flag: boolean, on: boolean, pref: string) => (flag ? `<b>${label}:</b> FORCED<br>` : `<b>${label}:</b> ${link(on ? "Deadmin" : "Keep Admin", { preference: pref })}<br>`);
            dat += forced("As Antag", settings.game.autoDeadminAntagonists, pr.deadminAntagonist, "toggle_deadmin_antag");
            dat += forced("As Command", settings.game.autoDeadminHeads, pr.deadminHead, "toggle_deadmin_head");
            dat += forced("As Security", settings.game.autoDeadminSecurity, pr.deadminSecurity, "toggle_deadmin_security");
            dat += forced("As Silicon", settings.game.autoDeadminSilicons, pr.deadminSilicon, "toggle_deadmin_silicon");
          }
        }
        dat += "</td>";
      }
      dat += "</tr></table>";
      break;
    }
  }
  dat += "<hr><center>";
  dat += `${link("Undo", { preference: "load" })} `;
  dat += `${link("Save Setup", { preference: "save" })} `;
  dat += link("Reset Setup", { preference: "reset_all" });
  dat += "</center>";
  p.openWindow({ id: PREFS_WINDOW, kind: "browse", title: "Character Setup", width: 640, height: 770, data: { html: dat, preview: tab === PrefsTab.Character ? previewIcon(p) : null } });
}

/** The job levels the occupation window's links ask for: 1 high, 2 medium, 3 low, 4 never */
const JOB_LEVELS: Readonly<Record<number, "high" | "medium" | "low" | null>> = { 1: "high", 2: "medium", 3: "low", 4: null };

/** SetChoices(): the Occupation Preferences window */
function setChoices(p: Player, limit = 17, splitJobs = ["Chief Engineer"], widthPerColumn = 295, height = 620) {
  const pr = p.prefs;
  let width = widthPerColumn;
  let html = "<center>";
  const jobs = jobList();
  const overflow = jobState.overflowRole;
  if (!jobs.length) {
    html += "The job SSticker is not yet finished creating jobs, please try again later";
    html += `<center>${link("Done", { preference: "job", task: "close" })}</center><br>`;
  } else {
    html += "<b>Choose occupation chances</b><br>";
    html += "<div align='center'>Left-click to raise an occupation preference, right-click to lower it.<br></div>";
    html += `<center>${link("Done", { preference: "job", task: "close" })}</center><br>`;
    html += "<table width='100%' cellpadding='1' cellspacing='0'><tr><td width='20%'>";
    html += "<table width='100%' cellpadding='1' cellspacing='0'>";
    let index = -1;
    let lastJob: Job | null = null;
    for (const job of jobs) {
      index++;
      if (index >= limit || splitJobs.includes(job.title)) {
        width += widthPerColumn;
        if (index < limit && lastJob) {
          // Fill in the rest of the column with the last job's colour
          for (let i = 0; i < limit - index; i++) html += `<tr bgcolor='${lastJob.selectionColor}'><td width='60%' align='right'>&nbsp</td><td>&nbsp</td></tr>`;
        }
        html += "</table></td><td width='20%'><table width='100%' cellpadding='1' cellspacing='0'>";
        index = 0;
      }
      html += `<tr bgcolor='${job.selectionColor}'><td width='60%' align='right'>`;
      const rank = job.title;
      lastJob = job;
      if (isJobBanned(p, rank)) {
        html += `<font color=red>${e(rank)}</font></td><td>${link(" BANNED", { bancheck: rank })}</td></tr>`;
        continue;
      }
      const lock = playtimeLock(job, p);
      if (lock) {
        html += `<font color=red>${e(rank)}</font></td><td><font color=red> [ ${e(lock)} ] </font></td></tr>`;
        continue;
      }
      const availableInDays = daysUntilOldEnough(p, job.minimalPlayerAge);
      if (availableInDays) {
        html += `<font color=red>${e(rank)}</font></td><td><font color=red> [IN ${availableInDays} DAYS]</font></td></tr>`;
        continue;
      }
      if (pr.jobPrefs[overflow] === "low" && rank !== overflow && !isJobBanned(p, overflow)) {
        html += `<font color=orange>${e(rank)}</font></td><td></td></tr>`;
        continue;
      }
      html += COMMAND_POSITIONS.includes(rank) || rank === "AI" ? `<b><span class='dark'>${e(rank)}</span></b>` : `<span class='dark'>${e(rank)}</span>`;
      html += "</td><td width='40%'>";
      let label: string;
      let colour: string;
      let upper: number;
      let lower: number;
      switch (pr.jobPrefs[rank]) {
        case "high":
          [label, colour, upper, lower] = ["High", "slateblue", 4, 2];
          break;
        case "medium":
          [label, colour, upper, lower] = ["Medium", "green", 1, 3];
          break;
        case "low":
          [label, colour, upper, lower] = ["Low", "orange", 2, 4];
          break;
        default:
          [label, colour, upper, lower] = ["NEVER", "red", 3, 1];
      }
      // Overflow is special
      const shown = rank === overflow ? (pr.jobPrefs[overflow] === "low" ? "<font color=green>Yes</font>" : "<font color=red>No</font>") : `<font color=${colour}>${label}</font>`;
      html += `${link(shown, { preference: "job", task: "setJobLevel", level: upper, text: rank }, false, { preference: "job", task: "setJobLevel", level: lower, text: rank }, true)}</td></tr>`;
    }
    // Finish the column so it is even
    if (lastJob) for (let i = 1; i < limit - index; i++) html += `<tr bgcolor='${lastJob.selectionColor}'><td width='60%' align='right'>&nbsp</td><td>&nbsp</td></tr>`;
    html += "</td'></tr></table>";
    html += "</center></table>";
    let message = `Be an ${e(overflow)} if preferences unavailable`;
    if (pr.joblessRole === JoblessRole.BeRandomJob) message = "Get random job if preferences unavailable";
    else if (pr.joblessRole === JoblessRole.ReturnToLobby) message = "Return to lobby if preferences unavailable";
    html += `<center><br>${link(message, { preference: "job", task: "random" })}</center>`;
    html += `<center>${link("Reset Preferences", { preference: "job", task: "reset" })}</center>`;
  }
  p.openWindow({ id: OCCUPATION_WINDOW, kind: "browse", title: "Occupation Preferences", width, height, data: { html, noClose: true } });
}

/** SetJobPreferenceLevel(): only one job on high; the others there drop to medium */
function setJobPreferenceLevel(pr: Preferences, job: Job, level: "high" | "medium" | "low" | null) {
  if (level === "high") for (const j of Object.keys(pr.jobPrefs)) if (pr.jobPrefs[j] === "high") pr.jobPrefs[j] = "medium";
  if (level) pr.jobPrefs[job.title] = level;
  else delete pr.jobPrefs[job.title];
}

/** UpdateJobPreference() */
function updateJobPreference(p: Player, role: string, desiredLvl: number) {
  const job = JOBS.get(role);
  if (!job) {
    p.closeWindow(OCCUPATION_WINDOW);
    showChoices(p);
    return;
  }
  if (!Number.isFinite(desiredLvl)) {
    p.toChat("<span class='danger'>UpdateJobPreference - desired level was not a number. Please notify coders!</span>");
    showChoices(p);
    return;
  }
  let jpval = JOB_LEVELS[desiredLvl] ?? null;
  if (role === jobState.overflowRole) jpval = p.prefs.jobPrefs[job.title] === "low" ? null : "low";
  setJobPreferenceLevel(p.prefs, job, jpval);
  setChoices(p);
}

/** SetQuirks(): the Quirk Preferences window, in the occupation window's place */
function setQuirks(p: Player) {
  const pr = p.prefs;
  let dat = "";
  if (!QUIRKS.size) {
    dat += "The quirk subsystem hasn't finished initializing, please hold...";
    dat += `<center>${link("Done", { preference: "trait", task: "close" })}</center><br>`;
  } else {
    dat += "<center><b>Choose quirk setup</b></center><br>";
    dat += "<div align='center'>Left-click to add or remove quirks. You need negative quirks to have positive ones.<br>Quirks are applied at roundstart and cannot normally be removed.</div>";
    dat += `<center>${link("Done", { preference: "trait", task: "close" })}</center>`;
    dat += "<hr>";
    dat += `<center><b>Current quirks:</b> ${pr.quirks.length ? e(pr.quirks.join(", ")) : "None"}</center>`;
    dat += `<center>${positiveQuirkCount(pr.quirks)} / ${MAX_QUIRKS} max positive quirks<br><b>Quirk balance remaining:</b> ${quirkBalance(pr.quirks)}</center><br>`;
    for (const T of QUIRKS.values()) {
      let hasQuirk = pr.quirks.includes(T.name);
      let quirkCost: number | string = T.value * -1;
      let lockReason = "This trait is unavailable.";
      let conflict = false;
      if (T.moodQuirk && MOOD_DISABLED) {
        lockReason = "Mood is disabled.";
        conflict = true;
      }
      if (hasQuirk) {
        if (conflict) {
          pr.quirks.splice(pr.quirks.indexOf(T.name), 1);
          hasQuirk = false;
        } else quirkCost = -(quirkCost as number);
      }
      if ((quirkCost as number) > 0) quirkCost = `+${quirkCost}`;
      const fontColour = T.value !== 0 ? (T.value > 0 ? "#AAFFAA" : "#FFAAAA") : "#AAAAFF";
      if (conflict) dat += `<font color='${fontColour}'>${e(T.name)}</font> - ${e(T.desc)} <font color='red'><b>LOCKED: ${lockReason}</b></font><br>`;
      else {
        const take = link(`${hasQuirk ? "Remove" : "Take"} (${quirkCost} pts.)`, { preference: "trait", task: "update", trait: T.name });
        dat += hasQuirk ? `${take} <b><font color='${fontColour}'>${e(T.name)}</font></b> - ${e(T.desc)}<br>` : `${take} <font color='${fontColour}'>${e(T.name)}</font> - ${e(T.desc)}<br>`;
      }
    }
    dat += `<br><center>${link("Reset Quirks", { preference: "trait", task: "reset" })}</center>`;
  }
  p.openWindow({ id: OCCUPATION_WINDOW, kind: "browse", title: "Quirk Preferences", width: 900, height: 600, data: { html: dat, noClose: true } });
}

/** The bancheck link: the newest ban on that role, as the original tells it */
async function bancheck(p: Player, role: string) {
  const all = await db.activeBans(p.userkey, p.ip).catch(() => null);
  if (!all) return p.toChat("<span class='warning'>The ban list can't be read right now.</span>");
  const bans = all.filter((b) => b.kind === "role" && b.role === role).sort((a, b) => b.id - a.id);
  const ban = bans[0];
  if (!ban) return;
  const expires = ban.expires
    ? ` The ban is for ${displayTimeText((ban.expires - ban.bantime) / 100)} and expires on ${new Date(ban.expires).toISOString().replace("T", " ").slice(0, 19)} (server time).`
    : "This is a permanent ban.";
  p.toChat(`<span class='danger'>You, or another user of this computer or connection (${e(ban.userkey ?? p.userkey)}) is banned from playing ${e(role)}.<br>The ban reason is: ${e(ban.reason)}<br>This ban (BanID #${ban.id}) was applied by ${e(ban.aUserkey)} on ${new Date(ban.bantime).toISOString().replace("T", " ").slice(0, 19)} during round ID ${ban.roundId}.<br>${expires}</span>`);
}

/** next_list_item() / previous_list_item() */
function stepList(cur: string, list: readonly string[], by: number): string {
  const i = list.indexOf(cur);
  if (i < 0) return list[0];
  return list[(i + by + list.length) % list.length];
}

/** ask_for_custom_name() */
async function askForCustomName(p: Player, id: CustomNameId) {
  const namedata = CUSTOM_NAMES[id];
  const rawName = await prompts.text(p, "Character Preference", `Choose your character's ${namedata.qdesc}:`, MAX_NAME_LEN);
  const names = (p.prefs.customNames ??= {});
  if (!rawName) {
    if (namedata.allowNull) names[id] = getDefaultName(id, p.prefs.gender);
    return;
  }
  const sanitized = rejectBadName(rawName, namedata.allowNumbers);
  if (!sanitized) p.toChat(`<font color='red'>Invalid name. Your name should be at least 2 and at most ${MAX_NAME_LEN} characters long. It may only contain the characters A-Z, a-z,${namedata.allowNumbers ? ",0-9," : ""} -, ' and .</font>`);
  else names[id] = sanitized;
}

/** RGBtoHSV(...)[3]: the brightness of a colour, 0 to 255 */
const brightness = (c: string) => Math.max(...[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));

/** process_link(): every link in the setup windows */
export async function processLink(p: Player, href: Record<string, unknown>): Promise<void> {
  const pr = p.prefs;
  const pref = String(href.preference ?? "");
  const task = String(href.task ?? "");
  if (href.bancheck !== undefined) return bancheck(p, String(href.bancheck));
  if (pref === "job") {
    switch (task) {
      case "close":
        p.closeWindow(OCCUPATION_WINDOW);
        showChoices(p);
        break;
      case "reset":
        pr.jobPrefs = {};
        setChoices(p);
        break;
      case "random":
        if (pr.joblessRole === JoblessRole.ReturnToLobby) pr.joblessRole = isJobBanned(p, jobState.overflowRole) ? JoblessRole.BeRandomJob : JoblessRole.BeOverflow;
        else if (pr.joblessRole === JoblessRole.BeOverflow) pr.joblessRole = JoblessRole.BeRandomJob;
        else if (pr.joblessRole === JoblessRole.BeRandomJob) pr.joblessRole = JoblessRole.ReturnToLobby;
        setChoices(p);
        break;
      case "setJobLevel":
        updateJobPreference(p, String(href.text ?? ""), Number(href.level));
        break;
      default:
        setChoices(p);
    }
    return;
  }
  if (pref === "trait") {
    switch (task) {
      case "close":
        p.closeWindow(OCCUPATION_WINDOW);
        showChoices(p);
        break;
      case "update": {
        const warning = toggleQuirk(pr.quirks, String(href.trait ?? ""));
        if (warning === undefined) return;
        if (warning) return void p.toChat(warning);
        setQuirks(p);
        break;
      }
      case "reset":
        pr.quirks = [];
        setQuirks(p);
        break;
      default:
        setQuirks(p);
    }
    return;
  }
  const sp = speciesOf(pr);
  if (task === "random") {
    switch (pref) {
      case "name":
        pr.realName = sp.randomName?.(pr.gender) ?? randomUniqueName(pr.gender);
        break;
      case "age":
        pr.age = AGE_MIN + Math.floor(Math.random() * (AGE_MAX - AGE_MIN + 1));
        break;
      case "hair":
        pr.hairColor = randomShortColor();
        break;
      case "hair_style":
        pr.hairStyle = pick(accessoriesFor("hair", pr.gender) as string[]);
        break;
      case "facial":
        pr.facialHairColor = randomShortColor();
        break;
      case "facial_hair_style":
        pr.facialHairStyle = pick(accessoriesFor("facial_hair", pr.gender) as string[]);
        break;
      case "underwear":
        pr.underwear = pick(accessoriesFor("underwear", pr.gender) as string[]);
        break;
      case "undershirt":
        pr.undershirt = pick(accessoriesFor("undershirt", pr.gender) as string[]);
        break;
      case "socks":
        pr.socks = pick(spriteAccessoryLists("socks").all as string[]);
        break;
      case "eyes":
        pr.eyeColor = randomEyeColor();
        break;
      case "s_tone":
        pr.skinTone = randomSkinTone();
        break;
      case "bag":
        pr.backpack = pick(Object.values(Backbag));
        break;
      case "all":
        randomCharacter(pr);
        break;
    }
  } else if (task === "input") {
    if ((Object.values(CustomNameId) as string[]).includes(pref)) await askForCustomName(p, pref as CustomNameId);
    const choose = (title: string, list: readonly string[]) => prompts.choose(p, title, [...list]);
    switch (pref) {
      case "ghostform": {
        const newForm = await choose("Choose your ghostly form:", GHOST_FORMS);
        if (newForm) pr.ghostForm = newForm;
        break;
      }
      case "ghostorbit": {
        const newOrbit = await choose("Choose your ghostly orbit:", GHOST_ORBITS);
        if (newOrbit) pr.ghostOrbit = newOrbit;
        break;
      }
      case "ghostaccs": {
        const picked = await prompts.alert(p, "Do you want your ghost to show full accessories where possible, hide accessories but still use the directional sprites where possible, or also ignore the directions and stick to the default sprites?", "", Object.values(GHOST_ACCS_NAMES));
        const accs = (Object.entries(GHOST_ACCS_NAMES) as [GhostAccs, string][]).find(([, n]) => n === picked)?.[0];
        if (accs) pr.ghostAccs = accs;
        break;
      }
      case "ghostothers": {
        const picked = await prompts.alert(p, "Do you want the ghosts of others to show up as their own setting, as their default sprites or always as the default white ghost?", "", Object.values(GHOST_OTHERS_NAMES));
        const others = (Object.entries(GHOST_OTHERS_NAMES) as [GhostOthers, string][]).find(([, n]) => n === picked)?.[0];
        if (others) pr.ghostOthers = others;
        break;
      }
      case "name": {
        const newName = await prompts.text(p, "Character Preference", "Choose your character's name:", MAX_NAME_LEN);
        if (newName) {
          const clean = rejectBadName(newName);
          if (clean) pr.realName = clean;
          else p.toChat(`<font color='red'>Invalid name. Your name should be at least 2 and at most ${MAX_NAME_LEN} characters long. It may only contain the characters A-Z, a-z, -, ' and .</font>`);
        }
        break;
      }
      case "age": {
        const newAge = await prompts.num(p, "Character Preference", `Choose your character's age:\n(${AGE_MIN}-${AGE_MAX})`);
        if (newAge) pr.age = Math.max(Math.min(Math.floor(newAge), AGE_MAX), AGE_MIN);
        break;
      }
      case "hair": {
        const c = await prompts.colour(p, "Character Preference", "Choose your character's hair colour:", pr.hairColor);
        if (c) pr.hairColor = sanitizeShortHex(c);
        break;
      }
      case "hair_style": {
        const style = await choose("Choose your character's hair style:", accessoriesFor("hair", pr.gender === "male" ? "male" : "female"));
        if (style) pr.hairStyle = style;
        break;
      }
      case "next_hair_style":
        pr.hairStyle = stepList(pr.hairStyle, accessoriesFor("hair", pr.gender === "male" ? "male" : "female"), 1);
        break;
      case "previous_hair_style":
        pr.hairStyle = stepList(pr.hairStyle, accessoriesFor("hair", pr.gender === "male" ? "male" : "female"), -1);
        break;
      case "facial": {
        const c = await prompts.colour(p, "Character Preference", "Choose your character's facial-hair colour:", pr.facialHairColor);
        if (c) pr.facialHairColor = sanitizeShortHex(c);
        break;
      }
      case "facial_hair_style": {
        const style = await choose("Choose your character's facial-hair style:", accessoriesFor("facial_hair", pr.gender === "male" ? "male" : "female"));
        if (style) pr.facialHairStyle = style;
        break;
      }
      case "next_facehair_style":
        pr.facialHairStyle = stepList(pr.facialHairStyle, accessoriesFor("facial_hair", pr.gender === "male" ? "male" : "female"), 1);
        break;
      case "previous_facehair_style":
        pr.facialHairStyle = stepList(pr.facialHairStyle, accessoriesFor("facial_hair", pr.gender === "male" ? "male" : "female"), -1);
        break;
      case "underwear": {
        const u = await choose("Choose your character's underwear:", accessoriesFor("underwear", pr.gender === "male" ? "male" : "female"));
        if (u) pr.underwear = u;
        break;
      }
      case "undershirt": {
        const u = await choose("Choose your character's undershirt:", accessoriesFor("undershirt", pr.gender === "male" ? "male" : "female"));
        if (u) pr.undershirt = u;
        break;
      }
      case "socks": {
        const s = await choose("Choose your character's socks:", spriteAccessoryLists("socks").all);
        if (s) pr.socks = s;
        break;
      }
      case "eyes": {
        const c = await prompts.colour(p, "Character Preference", "Choose your character's eye colour:", pr.eyeColor);
        if (c) pr.eyeColor = sanitizeShortHex(c);
        break;
      }
      case "species": {
        const races = roundstartRaces();
        const result = await choose("Select a species", races.map((r) => r.id));
        const picked = races.find((r) => r.id === result);
        if (picked) {
          pr.species = picked.id;
          // Now that we changed our species, we must verify that the mutant colour is still allowed
          if (pr.mutantColor === "#000000" || (!picked.has(SpeciesTrait.MutcolorsPartsonly) && brightness(pr.mutantColor) < 0x7f)) pr.mutantColor = defaultColorOf(picked);
        }
        break;
      }
      case "mutant_color": {
        const c = await prompts.colour(p, "Character Preference", "Choose your character's alien/mutant color:", pr.mutantColor);
        if (c) {
          if (c === "#000000") pr.mutantColor = defaultColorOf(sp);
          // mutantcolors must be bright, but only if they affect the skin
          else if (sp.has(SpeciesTrait.MutcolorsPartsonly) || brightness(c) >= 0x7f) pr.mutantColor = sanitizeShortHex(c);
          else p.toChat("<span class='danger'>Invalid color. Your color is not bright enough.</span>");
        }
        break;
      }
      case "color_ethereal": {
        const c = await choose("Choose your ethereal color", Object.keys(ETHEREAL_COLOR_LIST));
        if (c) pr.features.ethcolor = ETHEREAL_COLOR_LIST[c];
        break;
      }
      case "wings": {
        const w = await choose("Choose your character's wings:", spriteAccessoryLists("wings", true).all);
        if (w) pr.features.wings = w;
        break;
      }
      case "s_tone": {
        const t = await choose("Choose your character's skin-tone:", Object.keys(SKIN_TONES));
        if (t) pr.skinTone = t;
        break;
      }
      case "ooccolor": {
        const c = await prompts.colour(p, "Game Preference", "Choose your OOC colour:", pr.ooccolor);
        if (c) pr.ooccolor = c;
        break;
      }
      case "asaycolor": {
        const c = await prompts.colour(p, "Game Preference", "Choose your ASAY color:", pr.asaycolor);
        if (c) pr.asaycolor = c;
        break;
      }
      case "bag": {
        const b = await choose("Choose your character's style of bag:", Object.values(Backbag));
        if (b) pr.backpack = b as Backbag;
        break;
      }
      case "uplink_loc": {
        const l = await choose("Choose your character's traitor uplink spawn location:", Object.values(UplinkSpawnLoc));
        if (l) pr.uplinkSpawnLoc = l as UplinkSpawnLoc;
        break;
      }
      case "ai_core_icon": {
        const icon = await choose("Choose your preferred AI core display screen:", aiCoreDisplayChoices());
        if (icon) pr.preferredAiCoreDisplay = icon;
        break;
      }
      case "sec_dept": {
        const dept = await choose("Choose your preferred security department:", Object.values(SecurityDepartment));
        if (dept) pr.preferedSecurityDepartment = dept as SecurityDepartment;
        break;
      }
      case "preferred_map": {
        const choices = new Map<string, string | null>();
        let def = "Default";
        const dm = defaultMap();
        if (dm) def += ` (${dm.mapName})`;
        for (const VM of maplist.values()) {
          if (!VM.votable) continue;
          let friendly = `${VM.mapName} `;
          if (VM.voteweight <= 0) friendly += " (disabled)";
          choices.set(friendly, VM.mapName);
        }
        choices.set(def, null);
        const picked = await choose("Choose your preferred map. This will be used to help weight random map selection.", [...choices.keys()]);
        if (picked) pr.preferredMap = choices.get(picked) ?? null;
        break;
      }
      case "admin_music_volume": {
        const volume = await prompts.num(p, "Admin Music Volume", "Set the admin music volume, in percent, from 0 to 100.", pr.adminMusicVolume);
        if (volume !== null) setAdminMusicVolume(p, volume);
        break;
      }
      case "clientfps": {
        const fps = await prompts.num(p, "Character Preference", "Choose your desired fps. (0 = synced with server tick rate (currently:20))", pr.clientfps);
        if (fps !== null) {
          pr.clientfps = fps;
          p.send(S2C.clientPrefs, clientPrefsOf(pr));
        }
        break;
      }
      case "ui": {
        const style = await choose("Choose your UI style.", Object.keys(UI_STYLES));
        if (style) {
          pr.uiStyle = style;
          p.queueHud();
          p.send(S2C.clientPrefs, clientPrefsOf(pr));
        }
        break;
      }
      case "alt_click_key": {
        const key = await choose("Clicking while this key is held alt-clicks, as Alt does. Which key?", ALT_CLICK_KEYS);
        if (!key) break;
        pr.altClickKey = key;
        p.send(S2C.macro, { hotkeys: pr.hotkeys, altClickKey: key });
        break;
      }
      case "pda_style": {
        const style = await choose("Choose your PDA style.", PDA_STYLES);
        if (style) pr.pdaStyle = style;
        break;
      }
      case "pda_color": {
        const c = await prompts.colour(p, "Character Preference", "Choose your PDA Interface color.", pr.pdaColor);
        if (c) pr.pdaColor = c;
        break;
      }
      case "max_chat_length": {
        const len = await prompts.num(p, "Character Preference", `Choose the max character length of shown Runechat messages. Valid range is 1 to ${CHAT_MESSAGE_MAX_LENGTH} (default: 110))`, pr.maxChatLength);
        if (len !== null) pr.maxChatLength = Math.max(1, Math.min(CHAT_MESSAGE_MAX_LENGTH, len));
        break;
      }
      default:
        if (FEATURE_LISTS[pref]) {
          const [kind, question] = FEATURE_LISTS[pref];
          const v = await choose(question, spriteAccessoryLists(kind).all);
          if (v) pr.features[pref] = v;
        }
    }
  } else {
    switch (pref) {
      case "publicity":
        if (UNLOCK_CONTENT) pr.memberPublic = !pr.memberPublic;
        break;
      case "gender":
        pr.gender = pr.gender === "male" ? "female" : "male";
        pr.underwear = pick(accessoriesFor("underwear", pr.gender) as string[]);
        pr.undershirt = pick(accessoriesFor("undershirt", pr.gender) as string[]);
        pr.socks = pick(spriteAccessoryLists("socks").all as string[]);
        pr.facialHairStyle = pick(accessoriesFor("facial_hair", pr.gender) as string[]);
        pr.hairStyle = pick(accessoriesFor("hair", pr.gender) as string[]);
        break;
      case "hotkeys":
        pr.hotkeys = !pr.hotkeys;
        p.send(S2C.macro, { hotkeys: pr.hotkeys, altClickKey: pr.altClickKey });
        break;
      case "chat_on_map":
        pr.chatOnMap = !pr.chatOnMap;
        break;
      case "see_chat_non_mob":
        pr.seeChatNonMob = !pr.seeChatNonMob;
        break;
      case "see_rc_emotes":
        pr.seeRcEmotes = pr.seeRcEmotes === false;
        break;
      case "chat_on_ghosts":
        pr.chatOnGhosts = pr.chatOnGhosts === false;
        break;
      case "action_buttons":
        pr.buttonsLocked = !pr.buttonsLocked;
        break;
      case "tgui_fancy":
        pr.tguiFancy = !pr.tguiFancy;
        break;
      case "tgui_lock":
        pr.tguiLock = !pr.tguiLock;
        break;
      case "winflash":
        pr.windowFlashing = !pr.windowFlashing;
        break;
      // here lies the badmins
      case "hear_adminhelps":
        await toggleVerb(p, "toggleadminhelpsound");
        break;
      case "hear_prayers":
        await toggleVerb(p, "toggle_prayer_sound");
        break;
      case "announce_login":
        await toggleVerb(p, "toggleannouncelogin");
        break;
      case "combohud_lighting":
        pr.comboHudLighting = !pr.comboHudLighting;
        break;
      case "toggle_dead_chat":
        await toggleVerb(p, "deadchat");
        break;
      case "toggle_radio_chatter":
        await toggleVerb(p, "toggle_hear_radio");
        break;
      case "toggle_prayers":
        await toggleVerb(p, "toggleprayers");
        break;
      case "toggle_deadmin_always":
        pr.deadminAlways = !pr.deadminAlways;
        break;
      case "toggle_deadmin_antag":
        pr.deadminAntagonist = !pr.deadminAntagonist;
        break;
      case "toggle_deadmin_head":
        pr.deadminHead = !pr.deadminHead;
        break;
      case "toggle_deadmin_security":
        pr.deadminSecurity = !pr.deadminSecurity;
        break;
      case "toggle_deadmin_silicon":
        pr.deadminSilicon = !pr.deadminSilicon;
        break;
      case "be_special": {
        const type = String(href.be_special_type ?? "");
        if (pr.beSpecial.includes(type)) pr.beSpecial = pr.beSpecial.filter((r) => r !== type);
        else pr.beSpecial.push(type);
        break;
      }
      case "name":
        pr.randomName = !pr.randomName;
        break;
      case "all":
        pr.randomBody = !pr.randomBody;
        break;
      case "hear_midis":
        pr.hearMidis = !pr.hearMidis;
        if (!pr.hearMidis) stopAdminMusic(p);
        break;
      case "lobby_music":
        pr.lobbyMusic = !pr.lobbyMusic;
        if (pr.lobbyMusic && p.inLobby) playTitleMusic(p);
        else stopTitleMusic(p);
        break;
      case "ghost_ears":
        pr.ghostEars = !pr.ghostEars;
        break;
      case "ghost_sight":
        pr.ghostSight = !pr.ghostSight;
        break;
      case "ghost_whispers":
        pr.ghostWhispers = !pr.ghostWhispers;
        break;
      case "ghost_radio":
        pr.ghostRadio = !pr.ghostRadio;
        break;
      case "ghost_pda":
        pr.ghostPda = !pr.ghostPda;
        break;
      case "income_pings":
        pr.listenBankCard = !pr.listenBankCard;
        break;
      case "pull_requests":
        pr.seePullRequests = !pr.seePullRequests;
        break;
      case "allow_midround_antag":
        pr.allowMidroundAntag = !pr.allowMidroundAntag;
        break;
      case "parallaxup":
      case "parallaxdown": {
        // WRAP(parallax ± 1, PARALLAX_INSANE, PARALLAX_DISABLE + 1)
        const span = ParallaxPref.Disable + 1 - ParallaxPref.Insane;
        const next = (pr.parallax ?? ParallaxPref.High) + (pref === "parallaxup" ? 1 : -1);
        pr.parallax = ((((next - ParallaxPref.Insane) % span) + span) % span) + ParallaxPref.Insane;
        p.send(S2C.parallaxPref, { layers: parallaxLayersMax(pr.parallax) });
        break;
      }
      case "ambientocclusion":
        pr.ambientOcclusion = !pr.ambientOcclusion;
        p.send(S2C.clientPrefs, clientPrefsOf(pr));
        break;
      case "auto_fit_viewport":
        pr.autoFitViewport = !pr.autoFitViewport;
        p.send(S2C.clientPrefs, clientPrefsOf(pr));
        if (pr.autoFitViewport) p.send(S2C.fitViewport, {});
        break;
      case "save":
        savePreferences(p);
        saveCharacter(p);
        // A departure: the original saves without a word
        p.toChat(`<span class='notice'>Character setup saved: ${e(p.prefs.realName)} in slot ${p.prefs.defaultSlot}.</span>`);
        break;
      case "load": {
        const read = await db.loadPrefs(p.userkey);
        if (read === PREFS_UNREADABLE) {
          p.toChat("<span class='warning'>Your saved preferences still can't be read.</span>");
          break;
        }
        const S = read as Savefile | null;
        if (S) {
          // read at last: saving works again
          unreadable.delete(p);
          savefiles.set(p, S);
          loadPreferences(p, S);
          loadCharacter(p);
        }
        break;
      }
      case "changeslot":
        if (!loadCharacter(p, Number(href.num))) {
          randomCharacter(pr);
          pr.realName = randomUniqueName(pr.gender);
          saveCharacter(p);
        }
        break;
      case "tab":
        if (href.tab !== undefined) currentTab.set(p, Number(href.tab) as PrefsTab);
        break;
    }
  }
  showChoices(p);
}

/** The client-side preferences: the frame rate, ambient occlusion and fitting the viewport */
export function clientPrefsOf(pr: Preferences): ClientPrefsPacket {
  return { fps: pr.clientfps, ambientOcclusion: pr.ambientOcclusion, autoFitViewport: pr.autoFitViewport, uiStyle: uiStyle2Icon(pr.uiStyle), adminMusicVolume: pr.adminMusicVolume };
}

/** The admin music volume, 0 to 100, from the preferences or the chat's slider: saved, and sent to the client */
export function setAdminMusicVolume(p: Player, volume: number) {
  p.prefs.adminMusicVolume = clamp(Math.round(volume), 0, 100);
  savePreferences(p);
  p.send(S2C.clientPrefs, clientPrefsOf(p.prefs));
}

/** Stops the admin sounds and music playing for this player */
export function stopAdminMusic(p: Player) {
  p.sendSound({ file: "", volume: 0, channel: "admin", stop: true });
  const C = chatOutputOf(p);
  if (C.loaded) C.stopMusic();
}

/** user.client.<verb>(): the admin toggles the window shares with the Preferences menu */
const toggleVerbs = new Map<string, (p: Player) => void | Promise<void>>();
export function registerToggleVerb(name: string, fn: (p: Player) => void | Promise<void>) {
  toggleVerbs.set(name, fn);
}
async function toggleVerb(p: Player, name: string) {
  await toggleVerbs.get(name)?.(p);
}

registerUI("prefs", (p, action, params) => {
  if (action === "link") return processLink(p, params);
});
