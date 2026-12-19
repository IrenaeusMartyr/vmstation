// The random little helpers every ss13 codebase has. prob(), pick(), rand()... the classics
import { escapeHtml } from "../engine/atom";
import type { Turf } from "../engine/turf";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { Movable } from "../engine/movable";
import type { Mob } from "../engine/mob";

/** get_area_name(): the name of the area something is in */
export function getAreaName(A: Atom): string {
  return A.getTurf()?.area?.name ?? "";
}
export function prob(pct: number) {
  return Math.random() * 100 < pct;
}
export function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}
/** pick_n_take(): removes and returns a random element, or undefined from an empty list */
export function pickNTake<T>(list: T[]): T | undefined {
  if (!list.length) return undefined;
  return list.splice(Math.floor(Math.random() * list.length), 1)[0];
}
/** english_list(): "a, b and c", or nothing when empty */
export function englishList(items: readonly string[], nothingText = "nothing", and = " and ", comma = ", "): string {
  if (!items.length) return nothingText;
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(comma)}${and}${items[items.length - 1]}`;
}
/** Inclusive on both ends like byond's rand(a, b) */
export function rand(a: number, b: number) {
  return Math.floor(Math.random() * (b - a + 1)) + a;
}
/**
 * pickweight(): a key picked with chance proportional to its weight. Without allowZero a missing or zero weight
 * counts as 1, as in the original; pickweightAllowZero() leaves zero-weight keys out.
 */
export function pickWeight<K extends string>(weights: Partial<Record<K, number>>, allowZero = false): K | null {
  const entries = (Object.entries(weights) as [K, number | undefined][]).map(([k, w]): [K, number] => [k, allowZero ? Math.max(0, Number(w) || 0) : Number(w) || 1]);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (total <= 0) return null;
  let r = rand(1, total);
  for (const [k, w] of entries) {
    r -= w;
    if (r <= 0 && w > 0) return k;
  }
  return null;
}
/** DM round(x, step): the nearest multiple of `step` */
export function roundTo(x: number, step: number) {
  return Math.round(x / step) * step;
}
export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
export function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
/** DisplayTimeText(): deciseconds as "right now", "5.5 seconds" or "1 hour and 2 minutes and 5 seconds" */
export function displayTimeText(timeValue: number, roundSecondsTo = 0.1): string {
  const floorTo = (x: number, to: number) => Math.round(Math.floor(x / to) * to * 1000) / 1000;
  const plural = (n: number, word: string) => `${n} ${word}${n !== 1 ? "s" : ""}`;
  let second = floorTo(timeValue * 0.1, roundSecondsTo);
  if (!second) return "right now";
  if (second < 60) return plural(second, "second");
  let minute = Math.floor(second / 60);
  second = floorTo(second % 60, roundSecondsTo);
  const secondT = second ? ` and ${plural(second, "second")}` : "";
  if (minute < 60) return `${plural(minute, "minute")}${secondT}`;
  let hour = Math.floor(minute / 60);
  minute %= 60;
  const minuteT = minute ? ` and ${plural(minute, "minute")}` : "";
  if (hour < 24) return `${plural(hour, "hour")}${minuteT}${secondT}`;
  const day = Math.floor(hour / 24);
  hour %= 24;
  const hourT = hour ? ` and ${plural(hour, "hour")}` : "";
  return `${plural(day, "day")}${hourT}${minuteT}${secondT}`;
}

/** Gibberish(): letters lost to static; above 70 they're replaced rather than added to. rand() is rolled afresh each loop */
export function gibberish(t: string, p: number): string {
  let returntext = "";
  for (const ch of t) {
    let letter = ch;
    if (prob(50)) {
      if (p >= 70) letter = "";
      for (let j = 1; j <= rand(0, 2); j++) letter += pick(["#", "@", "*", "&", "%", "$", "/", "<", ">", ";", "*", "*", "*", "*", "*", "*", "*"]);
    }
    returntext += letter;
  }
  return returntext;
}

/** reject_bad_text(): nothing too long, no <, >, \ or /, no control or high characters, and something besides spaces */
export function rejectBadText(text: string | null, maxLength = 512): string | null {
  if (text === null || text.length > maxLength) return null;
  let nonWhitespace = false;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c === 60 || c === 62 || c === 92 || c === 47 || c >= 127 || c < 32) return null;
    if (c !== 32) nonWhitespace = true;
  }
  return nonWhitespace ? text : null;
}

/** What a player typed for a name or a description, kept as text: no markup (< and >) and no control characters,
 *  trimmed and cut to fit. Every message escapes names as well; this is so a missed one shows nothing worse */
export function plainText(text: string, maxLength: number): string {
  return text.replace(/[<>\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength).trim();
}

/** stripped_input()'s cleaning: HTML-encoded, cut to fit max_length (1024 by default) and trimmed; null for a cancelled input */
export function strippedInput(text: string | null, maxLength = 1024): string | null {
  if (text === null) return null;
  return escapeHtml(text).slice(0, maxLength - 1).trim();
}

/** A record's own entry under a key the client named: never what every object inherits (constructor, toString, __proto__) */
export function own<T>(record: Readonly<Record<string, T>>, key: unknown): T | undefined {
  const k = String(key);
  return Object.hasOwn(record, k) ? record[k] : undefined;
}

export function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const DAY = 864000;
/** SSticker.gametime_offset and round_start_time: when the shift began, by the station's clock (noon, by default) and the game's */
export const stationClock = { offset: DAY / 2, roundStart: 0 };
/** station_time(): deciseconds since midnight, by the station's clock */
export const stationTimeDs = (wtime = world.time) => (((wtime - stationClock.roundStart + stationClock.offset) % DAY) + DAY) % DAY;

/** station_time_timestamp(): the station time as hh:mm:ss */
export function stationTimeTimestamp(wtime: number) {
  const total = Math.floor(stationTimeDs(wtime) / 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}
/** station_time_timestamp("hh:mm") */
export function stationTime(wtime: number) {
  const total = Math.floor(stationTimeDs(wtime) / 10);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** get_edge_target_turf(): the turf at the edge of the level in a direction */
export function getEdgeTargetTurf(A: { getTurf(): Turf | null }, direction: number): Turf | null {
  const T = A.getTurf();
  const L = T ? world.level(T.z) : null;
  if (!T || !L) return null;
  const x = direction & 4 ? L.width : direction & 8 ? 1 : T.x;
  const y = direction & 1 ? L.height : direction & 2 ? 1 : T.y;
  return world.turfAt(x, y, T.z);
}

/** Get_Angle(): degrees clockwise from north, from one atom to another, pixel offsets and all */
export function getAngle(start: { x: number; y: number; pixelX?: number; pixelY?: number } | null, end: { x: number; y: number; pixelX?: number; pixelY?: number } | null): number {
  if (!start || !end) return 0;
  const dy = 32 * end.y + (end.pixelY ?? 0) - (32 * start.y + (start.pixelY ?? 0));
  const dx = 32 * end.x + (end.pixelX ?? 0) - (32 * start.x + (start.pixelX ?? 0));
  if (!dy) return dx >= 0 ? 90 : 270;
  let angle = (Math.atan(dx / dy) * 180) / Math.PI;
  if (dy < 0) angle += 180;
  else if (dx < 0) angle += 360;
  return angle;
}

/** The pronoun helpers (p_their(), p_theyre(), p_them(), p_s(), p_they()) from an atom's gender */
type Gendered = object;
const pronoun = (a: Gendered, male: string, female: string, plural: string, neuter: string, capitalized: boolean) => {
  const g = (a as { gender?: string }).gender;
  const out = g === "male" ? male : g === "female" ? female : g === "plural" ? plural : neuter;
  return capitalized ? capitalize(out) : out;
};
/** A name with "a" or "an" in front, as \\a gives it (escaped for HTML); a capitalised name is proper and gets none */
export const aAn = (name: string) => (/^[A-Z]/.test(name) ? escapeHtml(name) : `${/^[aeiou]/i.test(name) ? "an" : "a"} ${escapeHtml(name)}`);
/** \\the [name]: a proper (capitalised) name stands alone */
export const theName = (name: string) => (/^[A-Z]/.test(name) ? name : `the ${name}`);
export const pTheir = (a: Gendered, capitalized = false) => pronoun(a, "his", "her", "their", "its", capitalized);
export const pTheyre = (a: Gendered, capitalized = false) => pronoun(a, "he's", "she's", "they're", "it's", capitalized);
export const pThem = (a: Gendered, capitalized = false) => pronoun(a, "him", "her", "them", "it", capitalized);
Movable.pronounThem = (m) => pThem(m);
/** p_s(): the verb ending, "s" except for plurals */
export const pS = (a: Gendered) => pronoun(a, "s", "s", "", "s", false);
export const pThey = (a: Gendered, capitalized = false) => pronoun(a, "he", "she", "they", "it", capitalized);
/** p_theyve(): p_they() and the end of p_have() */
export const pTheyve = (a: Gendered, capitalized = false) => pronoun(a, "he's", "she's", "they've", "it's", capitalized);
export const pWere = (a: Gendered) => pronoun(a, "was", "was", "were", "was", false);
export const pAre = (a: Gendered) => pronoun(a, "is", "is", "are", "is", false);
export const pDo = (a: Gendered, capitalized = false) => pronoun(a, "does", "does", "do", "does", capitalized);
export const pHave = (a: Gendered) => pronoun(a, "has", "has", "have", "has", false);

/** getline(): the turfs on a straight line between two turfs, both ends included */
export function getLine(a: Turf, b: Turf): Turf[] {
  const out: Turf[] = [];
  let x0 = a.x, y0 = a.y;
  const dx = Math.abs(b.x - x0), dy = Math.abs(b.y - y0);
  const sx = x0 < b.x ? 1 : -1, sy = y0 < b.y ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    const t = world.turfAt(x0, y0, a.z);
    if (t) out.push(t);
    if (x0 === b.x && y0 === b.y) break;
    const e2 = err * 2;
    if (e2 > -dy) (err -= dy), (x0 += sx);
    if (e2 < dx) (err += dx), (y0 += sy);
  }
  return out;
}

// ---- __HELPERS/mobs.dm ----

/** spawn_and_random_walk(): spawns `amount` of a type (or a random pick from a list), each maybe wandering a few steps */
export function spawnAndRandomWalk(spawnType: string | string[], target: Atom, amount: number, walkChance = 100, maxWalk = 3, alwaysMaxWalk = false): Movable[] {
  const T = target.getTurf();
  if (!T) return [];
  const spawned: Movable[] = [];
  for (let j = 1; j <= amount; j++) {
    const X = world.spawn<Movable>(Array.isArray(spawnType) ? pick(spawnType) : spawnType, T);
    spawned.push(X);
    if (alwaysMaxWalk || prob(walkChance)) {
      const stepCount = alwaysMaxWalk ? maxWalk : rand(1, maxWalk);
      for (let i = 1; i <= stepCount; i++) X.step(pick([1, 2, 4, 8]));
    }
  }
  return spawned;
}

/** get_mob_by_userkey() */
export function getMobByUserkey(userkey: string | null | undefined) {
  if (!userkey) return null;
  for (const M of world.mobs) if (M.userkey === userkey) return M;
  return null;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0" };
/** html_decode(): entities back into the characters they stand for */
export function htmlDecode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ent: string) => {
    if (ent[0] === "#") return String.fromCodePoint(ent[1].toLowerCase() === "x" ? parseInt(ent.slice(2), 16) : Number(ent.slice(1)));
    return NAMED_ENTITIES[ent.toLowerCase()] ?? whole;
  });
}

/** Plain text put on paper as it is: a literal asterisk, or a run of underscores, mustn't read as markdown */
export function paperPlain(text: string): string {
  return text.replace(/\*/g, "\u2217").replace(/_{2,}/g, (run) => "\uff3f".repeat(run.length));
}

/** sanitize(): newlines and tabs become #, and the rest is HTML-encoded */
export function sanitize(t: string): string {
  return escapeHtml(t.replace(/[\n\t]/g, "#"));
}

/** shake_camera(): the view jolts about, a tile times the strength each way, for as many ticks as the duration */
export function shakeCamera(M: Mob | null, duration: number, strength = 1) {
  if (!M || !M.client || duration < 1) return;
  M.client.sendFx({ kind: "shake", duration: duration * 100, strength });
}

/** color_hex2num(): the red, green and blue of a #rrggbb colour added up */
export function colorHex2num(A: string | null): number {
  if (!A) return 0;
  const n = (t: string) => parseInt(t, 16) || 0;
  return n(A.slice(1, 3)) + n(A.slice(3, 5)) + n(A.slice(5));
}

/** flash_color(): the mob's screen tinted by a #rrggbb colour, or a colour matrix given as its rows of colours (red,
 *  green, blue, then the constant), fading back over flashTime deciseconds */
export function flashColor(M: Mob | null, colour: string | string[], flashTime = 20) {
  if (!M?.client) return;
  const hex = /^#[0-9a-fA-F]{6}$/;
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  let matrix: number[];
  if (typeof colour === "string") {
    if (!hex.test(colour)) return;
    const [r, g, b] = rgb(colour);
    matrix = [r, 0, 0, 0, g, 0, 0, 0, b, 0, 0, 0];
  } else {
    if (colour.length !== 4 || !colour.every((c) => hex.test(c))) return;
    matrix = colour.flatMap(rgb);
  }
  M.client.sendFx({ kind: "color", colorSteps: [{ matrix, ms: 0 }, { matrix: null, ms: flashTime * 100 }] });
}

/** rgb(rand(0, 255), rand(0, 255), rand(0, 255)) */
export function randomRgb(): string {
  const hex = () => rand(0, 255).toString(16).toUpperCase().padStart(2, "0");
  return `#${hex()}${hex()}${hex()}`;
}

/** avoid_assoc_duplicate_keys(): a second "key" becomes "key (2)" */
export function avoidAssocDuplicateKeys(inputKey: string, usedKeys: Map<string, number>): string {
  const used = usedKeys.get(inputKey);
  if (used) {
    usedKeys.set(inputKey, used + 1);
    return `${inputKey} (${used + 1})`;
  }
  usedKeys.set(inputKey, 1);
  return inputKey;
}

/** userkey(): lower case, keeping only letters, digits and @ */
export function userkey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9@]/g, "");
}

/** dir2angle(): the BYOND angle a direction points at, north 0 and clockwise */
const ANGLE_OF_DIR: Readonly<Record<number, number>> = { 1: 0, 5: 45, 4: 90, 6: 135, 2: 180, 10: 225, 8: 270, 9: 315 };
export function dir2angle(dir: number): number {
  return ANGLE_OF_DIR[dir] ?? 0;
}

/** \Roman[n] */
export function roman(n: number): string {
  const map: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
}

const DIR_TEXT: Readonly<Record<number, string>> = { 1: "north", 2: "south", 4: "east", 8: "west", 5: "northeast", 9: "northwest", 6: "southeast", 10: "southwest", 16: "up", 32: "down" };
/** dir2text() */
export const dir2text = (dir: number) => DIR_TEXT[dir] ?? "";

/** circlerangeturfs(): the turfs within a radius, rounder than a square */
export function circleRangeTurfs(center: Turf, radius: number): Turf[] {
  const rsq = radius * (radius + 0.5);
  return [...world.turfsInRange(center, Math.floor(radius))].filter((T) => (T.x - center.x) ** 2 + (T.y - center.y) ** 2 <= rsq);
}
/** circleviewturfs(): those of them in view of the centre */
export function circleViewTurfs(center: Turf, radius: number): Turf[] {
  return circleRangeTurfs(center, radius).filter((T) => world.inView(center, T, Math.floor(radius)));
}
