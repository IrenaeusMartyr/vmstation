// character setup. the client sends a prefs object, we validate EVERYTHING because players
import type { Player, Preferences } from "../net/player";
import { defaultPreferences } from "../net/player";
import type { Human } from "./mobs/human";
import { randomName } from "./mobs/human";
import { SKIN_TONES, accessories } from "./mobs/appearance_data";
import { allSpecies, LIZARD_PARTS, lizardOptions } from "./mobs/species";
import { GHOST_FORMS } from "./mobs/observer";
import { jobList, JOBS, equipOutfit } from "./jobs";
import { world } from "../engine/world";
import { db } from "../database/db";
import { S2C } from "@vmstation/shared";

const HEX = /^#[0-9a-f]{6}$/i;
const BACKPACKS = ["Backpack", "Satchel", "Duffel Bag"];

/** cleans a name like the original reject_bad_name(). letters, spaces, a few symbols, 2-42 chars */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const n = raw.replace(/[^A-Za-z \-'.]/g, "").replace(/\s+/g, " ").trim();
  if (n.length < 2 || n.length > 42) return null;
  return n
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function updatePrefs(p: Player, raw: Record<string, unknown>) {
  const prefs = p.prefs;
  const str = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  const name = cleanName(raw.realName);
  if (name) prefs.realName = name;
  if (["male", "female", "plural"].includes(String(raw.gender))) prefs.gender = raw.gender as Preferences["gender"];
  if (typeof raw.age === "number") prefs.age = Math.max(17, Math.min(85, Math.round(raw.age)));
  const sp = allSpecies().find((s) => s.id === str("species") && s.roundstart);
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
  if (str("backpack") && BACKPACKS.includes(str("backpack")!)) prefs.backpack = str("backpack")!;
  if (raw.jobPrefs && typeof raw.jobPrefs === "object") {
    const titles = new Set(jobList().map((j) => j.title));
    const jp: Preferences["jobPrefs"] = {};
    let highs = 0;
    for (const [t, lvl] of Object.entries(raw.jobPrefs as Record<string, string>)) {
      if (!titles.has(t) || !["high", "medium", "low"].includes(lvl)) continue;
      // only one job can be on high, like the original
      if (lvl === "high" && highs++ > 0) continue;
      jp[t] = lvl as "high" | "medium" | "low";
    }
    prefs.jobPrefs = jp;
  }
  if (typeof raw.joinAsAssistant === "boolean") prefs.joinAsAssistant = raw.joinAsAssistant;
  if (typeof raw.randomName === "boolean") prefs.randomName = raw.randomName;
  if (raw.randomizeName === true) {
    // the "Random Name" link: a fresh name for the current species
    const cur = allSpecies().find((x) => x.id === prefs.species);
    prefs.realName = cur?.randomName?.(prefs.gender) ?? randomName(prefs.gender);
  }
  if (Array.isArray(raw.beSpecial)) prefs.beSpecial = (raw.beSpecial as unknown[]).filter((x) => typeof x === "string").slice(0, 30) as string[];
  if (typeof raw.chatFontSize === "number") prefs.chatFontSize = Math.max(8, Math.min(28, raw.chatFontSize));
  if (raw.theme === "dark" || raw.theme === "light") prefs.theme = raw.theme;
  if (Array.isArray(raw.quirks)) prefs.quirks = (raw.quirks as unknown[]).filter((x) => typeof x === "string").slice(0, 10) as string[];
  if (raw.keybinds && typeof raw.keybinds === "object") {
    const kb: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.keybinds as Record<string, unknown>)) if (typeof v === "string" && k.length < 40 && v.length < 30) kb[k] = v;
    prefs.keybinds = kb;
  }
  if (["ai", "claude", "chatgpt", "gemini", "grok"].includes(String(raw.aiCore))) prefs.aiCore = String(raw.aiCore);
  if (typeof raw.ghostForm === "string" && GHOST_FORMS.includes(raw.ghostForm)) prefs.ghostForm = raw.ghostForm;
  if (typeof raw.mutantColor === "string" && HEX.test(raw.mutantColor)) prefs.mutantColor = raw.mutantColor;
  if (raw.features && typeof raw.features === "object") {
    const f: Record<string, string> = { ...(prefs.features ?? {}) };
    for (const part of Object.keys(LIZARD_PARTS)) {
      const v = (raw.features as Record<string, unknown>)[part];
      if (typeof v === "string" && lizardOptions(part).some((o) => o.name === v)) f[part] = v;
    }
    prefs.features = f;
  }
  void db.savePrefs(p.ckey, prefs);
  p.send(S2C.uiUpdate, { id: "prefs", data: prefsWindowData(p) });
}

export async function loadPrefs(p: Player) {
  const saved = await db.loadPrefs(p.ckey);
  p.prefs = { ...defaultPreferences(p.key), ...(saved ?? {}) } as Preferences;
}

/** the preview doll: a throwaway human wearing your prefs and the outfit of your top job. never touches the map */
function previewDoll(p: Player) {
  const h = world.spawn<Human>("/mob/living/carbon/human", null);
  try {
    applyPrefsToHuman(h, p);
    const order = { high: 0, medium: 1, low: 2, never: 9 } as const;
    const top = Object.entries(p.prefs.jobPrefs ?? {}).sort((a, b) => order[a[1]] - order[b[1]])[0]?.[0];
    const job = JOBS.get(top ?? "Assistant") ?? JOBS.get("Assistant");
    if (job?.outfit) equipOutfit(h, job.outfit, { backpack: p.prefs.backpack, jobTitle: job.title });
    const layers = h.buildOverlays().sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
    return { job: job?.title ?? "Assistant", icon: h.icon, state: h.iconState, overlays: layers.map((o) => ({ icon: o.icon, state: o.state, color: o.color })) };
  } catch {
    return null;
  } finally {
    for (const i of h.allItems()) i.qdel();
    h.qdel();
  }
}

/** everything the character setup window needs */
export function prefsWindowData(p: Player) {
  return {
    prefs: p.prefs,
    preview: previewDoll(p),
    species: allSpecies().filter((s) => s.roundstart).map((s) => ({ id: s.id, name: s.name })),
    skinTones: Object.keys(SKIN_TONES),
    hair: ["Bald", ...accessories("hair").map((a) => a.name)],
    facialHair: ["Shaved", ...accessories("facial_hair").map((a) => a.name)],
    underwear: ["Nude", ...accessories("underwear").map((a) => a.name)],
    undershirt: ["Nude", ...accessories("undershirt").map((a) => a.name)],
    socks: ["Nude", ...accessories("socks").map((a) => a.name)],
    backpacks: BACKPACKS,
    jobs: jobList().map((j) => ({ title: j.title, department: j.department, color: j.selectionColor, ban: banText(p, j.title, j.department) })),
    quirks: ["Light Drinker", "Nearsighted", "Night Vision", "Prosthetic Limb", "Social Anxiety", "Alcohol Tolerance", "Freerunning", "Skittish", "Voracious", "Nyctophobia", "Heavy Sleeper", "Pacifist", "Blind", "Deaf", "Mute"],
    ghostForms: GHOST_FORMS,
    lizard: Object.fromEntries(Object.keys(LIZARD_PARTS).map((k) => [k, lizardOptions(k).map((o) => o.name)])),
    antagRoles: ["traitor", "brother", "changeling", "wizard", "cultist", "revolutionary", "operative", "gangster", "blob", "abductor", "alien", "monkey"],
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

/** make a fresh human look like the player's character */
export function applyPrefsToHuman(h: Human, p: Player) {
  const pr = p.prefs;
  h.gender = pr.gender;
  h.age = pr.age;
  const sp = allSpecies().find((x) => x.id === pr.species);
  const rnd = () => sp?.randomName?.(pr.gender) ?? randomName(pr.gender);
  h.realName = pr.randomName && !pr.realName ? rnd() : pr.realName || rnd();
  h.name = h.realName;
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
  h.quirks = [...pr.quirks];
  h.mutantColor = pr.mutantColor ?? null;
  h.features = { ...(pr.features ?? {}) };
  (h as any).applyQuirks?.();
  h.updateIcon();
}
