// Hair, beards, undies and skin colours. The names come from the original sprite_accessory datums
// (via the typetree), so prefs can just store "Bedhead" like before
import { subtypesOf, resolvedVars } from "../../engine/typetree";

export const SKIN_TONES: Record<string, string> = {
  caucasian1: "#ffe0d1", caucasian2: "#fcccb3", caucasian3: "#e8b59b", latino: "#d9ae96", mediterranean: "#c79b8b",
  asian1: "#ffdeb3", asian2: "#e3ba84", arab: "#c4915e", indian: "#b87840", african1: "#754523", african2: "#471c18",
  albino: "#fff4e6", orange: "#ffc905",
  // "simpson" was here. Its still in skintone2hex in the original but not selectable so whatever
};

export function skinToneHex(tone: string) {
  return SKIN_TONES[tone] ?? "#ffe0d1";
}

interface Accessory {
  name: string;
  state: string;
  gender?: string;
}

const lists = new Map<string, Accessory[]>();

/** "hair", "facial_hair", "underwear", "undershirt", "socks" */
export function accessories(kind: string): Accessory[] {
  const hit = lists.get(kind);
  if (hit) return hit;
  const out: Accessory[] = [];
  for (const p of subtypesOf(`/datum/sprite_accessory/${kind}`)) {
    const v = resolvedVars(p);
    if (typeof v.name !== "string" || typeof v.iconState !== "string") continue;
    if (v.locked === true || v.locked === 1) continue;
    const g = (v.gender as any)?.$raw;
    out.push({ name: v.name, state: v.iconState, gender: typeof g === "string" ? g.toLowerCase() : undefined });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  lists.set(kind, out);
  return out;
}

/** The icon state for an accessory by name, locked ones (angel wings, burnt moth wings) included */
const lockedStates = new Map<string, string | null>();
export function accessoryState(kind: string, name: string): string | null {
  const key = `${kind}|${name}`;
  if (!lockedStates.has(key)) {
    let found: string | null = null;
    for (const p of subtypesOf(`/datum/sprite_accessory/${kind}`)) {
      const v = resolvedVars(p);
      if (v.name === name && typeof v.iconState === "string") {
        found = v.iconState;
        break;
      }
    }
    lockedStates.set(key, found);
  }
  return lockedStates.get(key)!;
}

/** A /datum/sprite_accessory as the GLOB lists hold it */
export interface SpriteAccessory {
  name: string;
  /** The icon file, without .dmi */
  icon: string;
  iconState: string;
  gender: string | null;
  genderSpecific: boolean;
  /** color_src: MUTCOLORS (1), HAIR (2), FACEHAIR (3) or none (0) */
  colorSrc: number;
  hasinner: boolean;
  locked: boolean;
  center: boolean;
  dimensionX: number;
  dimensionY: number;
}

/** sprite_accessory color_src values: the species_traits defines they borrow */
export enum ColorSrc {
  None = 0,
  Mutcolors = 1,
  Hair = 2,
  Facehair = 3,
}

const byName = new Map<string, Map<string, SpriteAccessory>>();
/**
 * GLOB.<kind>_list[name], from init_sprite_accessory_subtypes(): every subtype with an icon state, locked or not, by
 * name; a later type of the same name replaces an earlier one, and one without an icon state isn't in it at all
 */
export function spriteAccessory(kind: string, name: string | null | undefined): SpriteAccessory | null {
  let list = byName.get(kind);
  if (!list) {
    list = new Map();
    for (const p of subtypesOf(`/datum/sprite_accessory/${kind}`)) {
      const v = resolvedVars(p);
      if (typeof v.name !== "string") continue;
      if (typeof v.iconState !== "string" || !v.iconState) {
        list.delete(v.name);
        continue;
      }
      const g = (v.gender as { $raw?: string } | null)?.$raw;
      const icon = (v.icon as { $file?: string } | string | null) ?? "";
      list.set(v.name, {
        name: v.name,
        icon: String(typeof icon === "string" ? icon : (icon.$file ?? "")).replace(/\.dmi$/, ""),
        iconState: v.iconState,
        gender: typeof g === "string" ? g.toLowerCase() : null,
        genderSpecific: !!v.genderSpecific,
        colorSrc: typeof v.colorSrc === "number" ? v.colorSrc : ColorSrc.Mutcolors,
        hasinner: !!v.hasinner,
        locked: !!v.locked,
        center: !!v.center,
        dimensionX: typeof v.dimensionX === "number" ? v.dimensionX : 32,
        dimensionY: typeof v.dimensionY === "number" ? v.dimensionY : 32,
      });
    }
    byName.set(kind, list);
  }
  return name ? (list.get(name) ?? null) : null;
}

function stateFor(kind: string, name: string) {
  if (!name || name === "Nude" || name === "Bald" || name === "Shaved") return null;
  return accessories(kind).find((a) => a.name === name)?.state ?? null;
}

export const hairState = (n: string) => stateFor("hair", n);
export const facialHairState = (n: string) => stateFor("facial_hair", n);
export function underwearState(n: string) {
  return stateFor("underwear", n) ?? stateFor("undershirt", n) ?? stateFor("socks", n);
}

const pickOne = <T,>(l: readonly T[]): T => l[Math.floor(Math.random() * l.length)];
/** random_hair_style(gender): any style for that gender (or for everyone) */
export function randomHairStyle(gender: string) {
  const list = accessories("hair").filter((a) => !a.gender || a.gender === gender || a.gender === "neuter" || gender === "plural");
  return list.length ? pickOne(list).name : "Bald";
}
/** random_facial_hair_style(gender): men get a random one, women are shaved */
export function randomFacialHairStyle(gender: string) {
  if (gender === "female") return "Shaved";
  const list = accessories("facial_hair").filter((a) => !a.gender || a.gender === gender || a.gender === "neuter");
  return list.length ? pickOne(list).name : "Shaved";
}
/** random_skin_tone() */
export function randomSkinTone() {
  return pickOne(Object.keys(SKIN_TONES));
}

/** The lists init_sprite_accessory_subtypes() builds: every accessory's name, and those for each sex */
export interface AccessoryLists {
  all: readonly string[];
  male: readonly string[];
  female: readonly string[];
}
const accessoryLists = new Map<string, AccessoryLists>();
/**
 * init_sprite_accessory_subtypes(): the names of every subtype of /datum/sprite_accessory/<kind>, those without an
 * icon_state (Bald, Shaved, Nude) included; locked ones left out only for the roundstart lists. An accessory for
 * neither sex goes on both
 */
export function spriteAccessoryLists(kind: string, roundstart = false): AccessoryLists {
  const key = `${kind}|${roundstart}`;
  const hit = accessoryLists.get(key);
  if (hit) return hit;
  const all: string[] = [];
  const male: string[] = [];
  const female: string[] = [];
  for (const p of subtypesOf(`/datum/sprite_accessory/${kind}`)) {
    const v = resolvedVars(p);
    if (roundstart && (v.locked === true || v.locked === 1)) continue;
    if (typeof v.name !== "string") continue;
    if (!all.includes(v.name)) all.push(v.name);
    const g = (v.gender as { $raw?: string } | undefined)?.$raw;
    if (g !== "FEMALE") male.push(v.name);
    if (g !== "MALE") female.push(v.name);
  }
  const lists = { all, male, female };
  accessoryLists.set(key, lists);
  return lists;
}

/** The list for a character's sex: hair_styles_male_list, underwear_f and so on, or the whole list for neither */
export function accessoriesFor(kind: string, gender: string): readonly string[] {
  const l = spriteAccessoryLists(kind);
  return gender === "male" ? l.male : gender === "female" ? l.female : l.all;
}

/** random_short_color(): three random hex digits, written out as a full colour */
export function randomShortColor(): string {
  return expandShortHex(Array.from({ length: 3 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join(""));
}
/** "a1c" as "#aa11cc" */
export function expandShortHex(short: string): string {
  return `#${[...short].map((c) => c + c).join("")}`;
}
/** random_eye_color() */
export function randomEyeColor(): string {
  const roll = Math.random() * 92;
  const d = (l: string) => l[Math.floor(Math.random() * l.length)];
  let short: string;
  if (roll < 20) short = "630";
  else if (roll < 40) short = "542";
  else if (roll < 60) short = d("6789abc").repeat(3);
  else if (roll < 75) short = "36c";
  else if (roll < 90) short = "060";
  else if (roll < 91) short = "fc0";
  else short = d("cdef") + d("0123456789") + d("0123456789");
  return expandShortHex(short);
}
