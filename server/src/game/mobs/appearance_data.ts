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
