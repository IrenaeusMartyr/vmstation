// SDQL_2_wrappers.dm: wrappers for BYOND default procs which can't directly be called by call(), so SDQL2 and the
// Advanced ProcCall can call them as global procs. Where a usr is the default, it is the admin whose procs are running.
// _animate, _image, _matrix, _link and _output wrap BYOND's appearance and client output builtins, which have nothing
// to stand for here, and are not ported
import crypto from "node:crypto";
import { dirTo } from "@vmstation/shared";
import type { Trait } from "../../engine/traits";
import { Atom } from "../../engine/atom";
import { Turf } from "../../engine/turf";
import { Movable, distance } from "../../engine/movable";
import { world } from "../../engine/world";
import { TICK_LAG } from "../../engine/datum";
import { isSubtype, typeExists } from "../../engine/typetree";
import { block } from "../../game/procedural_mapping";
import { userkey, pick, prob, rand } from "../../game/util";
import { adminProcUsr } from "../callproc";
import { locate } from "../view_variables";

const DEGREES = 180 / Math.PI;
/** world.view */
const WORLD_VIEW = 7;
type DMList = unknown[] | Map<unknown, unknown>;
const items = (L: DMList): unknown[] => (L instanceof Map ? [...L.keys()] : L);
/** A DM list index: 0 or less counts from the end */
const listIndex = (i: number, len: number) => (i <= 0 ? i + len + 1 : i);
const turfOf = (A: unknown): Turf | null => (A instanceof Atom ? A.getTurf() : null);
/** The args of a variadic proc, or the items of the one list given */
const argList = (args: unknown[]) => (args.length === 1 && (Array.isArray(args[0]) || args[0] instanceof Map) ? items(args[0] as DMList) : args);

export function _abs(A: number) {
  return Math.abs(A);
}

export function _acrccos(A: number) {
  return Math.acos(A) * DEGREES;
}

export function _arcsin(A: number) {
  return Math.asin(A) * DEGREES;
}

export function _ascii2text(A: number) {
  return String.fromCharCode(A);
}

export function _block(Start: Turf, End: Turf) {
  return block(Start, End);
}

export function _userkey(Key: string) {
  return userkey(String(Key));
}

/** userkeyEx(): the case kept, and "_" and "-" too */
export function _userkeyEx(Key: string) {
  return String(Key).replace(/[^A-Za-z0-9_\-@]/g, "");
}

export function _copytext(T: string, Start = 1, End = 0) {
  const len = String(T).length;
  return String(T).slice(listIndex(Start, len) - 1, listIndex(End, len) - 1);
}

export function _cos(X: number) {
  return Math.cos(X / DEGREES);
}

export function _get_dir(Loc1: Atom, Loc2: Atom) {
  const A = turfOf(Loc1);
  const B = turfOf(Loc2);
  return A && B ? dirTo(A.x, A.y, B.x, B.y) : 0;
}

export function _get_dist(Loc1: Atom, Loc2: Atom) {
  return distance(Loc1, Loc2);
}

export function _get_step(Ref: Atom, Dir: number) {
  return turfOf(Ref)?.getStep(Dir) ?? null;
}

/** hearers(): the mobs that can hear the center */
export function _hearers(Depth = WORLD_VIEW, Center: Atom | null = adminProcUsr()) {
  return Center ? world.mobsInView(Center, Depth) : [];
}

export function _istype(object: unknown, type: string) {
  if (!(object instanceof Atom) && !(object && typeof object === "object" && "type" in object)) return false;
  const t = String((object as { type: unknown }).type);
  return t === String(type) || isSubtype(t, String(type));
}

export function _ispath(path: unknown, type?: string) {
  if (typeof path !== "string" || !typeExists(path)) return false;
  return type === undefined || path === type || isSubtype(path, type);
}

export function _length(E: unknown) {
  if (typeof E === "string") return E.length;
  if (Array.isArray(E)) return E.length;
  if (E instanceof Map || E instanceof Set) return E.size;
  return 0;
}

/** locate(): a ref or the first thing of a type with one argument, else the turf at the coordinates */
export function _locate(X: unknown, Y?: number | null, Z?: number) {
  // Assuming that it's only a single-argument call.
  if (Y === undefined || Y === null) {
    if (typeof X === "string" && X.startsWith("/")) {
      for (const a of world.atoms.values()) if (a.isType(X)) return a;
      return null;
    }
    return locate(X);
  }
  return world.turfAt(Number(X), Y, Number(Z));
}

/** log(): log(X, Y) is the log base X of Y; one argument is the natural log */
export function _log(X: number, Y?: number) {
  return Y === undefined ? Math.log(X) : Math.log(Y) / Math.log(X);
}

export function _lowertext(T: string) {
  return String(T).toLowerCase();
}

export function _max(...args: unknown[]) {
  const L = argList(args) as number[];
  return L.length ? L.reduce((a, b) => (b > a ? b : a)) : null;
}

export function _md5(T: string) {
  return crypto.createHash("md5").update(String(T)).digest("hex");
}

export function _min(...args: unknown[]) {
  const L = argList(args) as number[];
  return L.length ? L.reduce((a, b) => (b < a ? b : a)) : null;
}

/** new type(arglist(arguments)): the first argument its loc; a turf type replaces the turf there */
export function _new(type: string, args: unknown[] = []) {
  const loc = (args[0] instanceof Atom ? args[0] : null) as Atom | null;
  if (isSubtype(type, "/turf") || type === "/turf") return loc instanceof Turf ? loc.changeTurf(type) : null;
  return world.spawn(type, loc);
}

/** num2text(): N to SigFig significant figures */
export function _num2text(N: number, SigFig = 6) {
  return String(Number(Number(N).toPrecision(SigFig)));
}

export function _ohearers(Dist: number, Center: Atom | null = adminProcUsr()) {
  return Center ? world.mobsInView(Center, Dist).filter((M) => M !== Center) : [];
}

export function _orange(Dist: number, Center: Atom | null = adminProcUsr()) {
  return Center ? [...world.inRange(Center, Dist)].filter((A) => A !== Center && A !== Center.getTurf()) : [];
}

export function _oview(Dist: number, Center: Atom | null = adminProcUsr()) {
  return Center ? world.oview(Center, Dist) : [];
}

export function _oviewers(Dist: number, Center: Atom | null = adminProcUsr()) {
  return Center ? world.mobsInView(Center, Dist).filter((M) => M !== Center) : [];
}

export function _params2list(Params: string) {
  const out = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(String(Params))) out.set(k, v);
  return out;
}

export function _pick(...args: unknown[]) {
  const L = argList(args);
  return L.length ? pick(L) : null;
}

export function _prob(P: number) {
  return prob(P) ? 1 : 0;
}

export function _rand(L = 0, H = 1) {
  return rand(L, H);
}

export function _range(Dist: number, Center: Atom | null = adminProcUsr()) {
  return Center ? [...world.inRange(Center, Dist)] : [];
}

export function _regex(pattern: string, flags = "") {
  return new RegExp(String(pattern), String(flags));
}

export function _REGEX_QUOTE(text: string) {
  return String(text).replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

export function _REGEX_QUOTE_REPLACEMENT(text: string) {
  return String(text).replace(/\$/g, "$$$$");
}

function replaceIn(Haystack: string, Needle: string | RegExp, Replacement: string, Start: number, End: number, caseSensitive: boolean) {
  const H = String(Haystack);
  const from = listIndex(Start, H.length) - 1;
  const to = listIndex(End, H.length) - 1;
  const re = Needle instanceof RegExp ? new RegExp(Needle.source, Needle.flags.includes("g") ? Needle.flags : `${Needle.flags}g`) : new RegExp(_REGEX_QUOTE(String(Needle)), caseSensitive ? "g" : "gi");
  return H.slice(0, from) + H.slice(from, to).replace(re, () => String(Replacement)) + H.slice(to);
}

export function _replacetext(Haystack: string, Needle: string | RegExp, Replacement: string, Start = 1, End = 0) {
  return replaceIn(Haystack, Needle, Replacement, Start, End, false);
}

export function _replacetextEx(Haystack: string, Needle: string | RegExp, Replacement: string, Start = 1, End = 0) {
  return replaceIn(Haystack, Needle, Replacement, Start, End, true);
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

export function _rgb(R: number, G: number, B: number) {
  return `#${hex2(R)}${hex2(G)}${hex2(B)}`;
}

export function _rgba(R: number, G: number, B: number, A: number) {
  return `#${hex2(R)}${hex2(G)}${hex2(B)}${hex2(A)}`;
}

/** roll(): "3d6+2" style dice, or a number of sides for one die */
export function _roll(dice: string | number) {
  if (typeof dice === "number") return rand(1, dice);
  const m = /^\s*(\d*)d(\d+)\s*([+-]\s*\d+)?\s*$/i.exec(String(dice));
  if (!m) return 0;
  let total = m[3] ? Number(m[3].replace(/\s/g, "")) : 0;
  for (let i = 0; i < (m[1] ? Number(m[1]) : 1); i++) total += rand(1, Number(m[2]));
  return total;
}

/** round(A, B): to the nearest multiple of B */
export function _round(A: number, B = 1) {
  return Math.floor(A / B + 0.5) * B;
}

export function _sin(X: number) {
  return Math.sin(X / DEGREES);
}

export function _list_add(L: DMList, ...args: unknown[]) {
  if (args.length < 1) return;
  for (const x of args) {
    if (Array.isArray(L)) L.push(x);
    else L.set(x, null);
  }
}

export function _list_copy(L: DMList, Start = 1, End = 0) {
  const I = items(L);
  return I.slice(listIndex(Start, I.length) - 1, listIndex(End, I.length) - 1);
}

export function _list_cut(L: DMList, Start = 1, End = 0) {
  const I = items(L);
  const from = listIndex(Start, I.length) - 1;
  const to = listIndex(End, I.length) - 1;
  if (Array.isArray(L)) L.splice(from, to - from);
  else for (const k of I.slice(from, to)) L.delete(k);
}

export function _list_find(L: DMList, Elem: unknown, Start = 1, End = 0) {
  const I = items(L);
  const to = listIndex(End, I.length) - 1;
  for (let i = listIndex(Start, I.length) - 1; i < to; i++) if (I[i] === Elem) return i + 1;
  return 0;
}

export function _list_insert(L: unknown[], Index: number, Item: unknown) {
  const i = listIndex(Index, L.length) - 1;
  L.splice(i, 0, Item);
  return i + 1;
}

/** As written, Start 0 and End 1 by default, which join nothing */
export function _list_join(L: DMList, Glue: string, Start = 0, End = 1) {
  return _list_copy(L, Start, End)
    .map((x) => (x === null || x === undefined ? "" : String(x)))
    .join(String(Glue ?? ""));
}

export function _list_remove(L: DMList, ...args: unknown[]) {
  if (args.length < 1) return;
  for (const x of args) {
    if (Array.isArray(L)) {
      const i = L.lastIndexOf(x);
      if (i >= 0) L.splice(i, 1);
    } else L.delete(x);
  }
}

export function _list_set(L: DMList, key: unknown, value: unknown) {
  if (Array.isArray(L)) {
    if (typeof key === "number") L[key - 1] = value;
  } else L.set(key, value);
}

export function _list_numerical_add(L: DMList, key: unknown, num: number) {
  if (Array.isArray(L)) {
    if (typeof key === "number") L[key - 1] = Number(L[key - 1] ?? 0) + num;
  } else L.set(key, Number(L.get(key) ?? 0) + num);
}

export function _list_swap(L: unknown[], Index1: number, Index2: number) {
  [L[Index1 - 1], L[Index2 - 1]] = [L[Index2 - 1], L[Index1 - 1]];
}

export function _walk(ref: Movable, dir: number, lag = 0) {
  ref.walk(dir, lag * TICK_LAG);
}

export function _walk_towards(ref: Movable, trg: Atom | null, lag = 0) {
  ref.walkTowards(trg, lag * TICK_LAG);
}

export function _walk_to(ref: Movable, trg: Atom | null, min = 0, lag = 0) {
  ref.walkTo(trg, min, lag * TICK_LAG);
}

export function _walk_away(ref: Movable, trg: Atom | null, max = 5, lag = 0) {
  ref.walkAway(trg, max, lag * TICK_LAG);
}

export function _walk_rand(ref: Movable, lag = 0) {
  ref.walkRand(lag * TICK_LAG);
}

export function _step(ref: Movable, dir: number) {
  ref.step(dir, true);
}

export function _step_rand(ref: Movable) {
  ref.stepRand();
}

export function _step_to(ref: Movable, trg: Atom, min = 0) {
  ref.stepTo(trg, min);
}

export function _step_towards(ref: Movable, trg: Atom) {
  ref.stepTowards(trg);
}

export function _step_away(ref: Movable, trg: Atom, max = 5) {
  ref.stepAway(trg, max);
}

type Traited = { hasTrait?(t: Trait): boolean; addTrait?(t: Trait, s: string): void; removeTrait?(t: Trait, s: string): void; traits?: { add(t: Trait, s: string): void; delete(t: Trait, s: string): void } };

export function _has_trait(thing: Traited, trait: Trait) {
  return thing.hasTrait?.(trait) ? 1 : 0;
}

export function _add_trait(thing: Traited, trait: Trait, source: string) {
  if (thing.addTrait) thing.addTrait(trait, source);
  else thing.traits?.add(trait, source);
}

export function _remove_trait(thing: Traited, trait: Trait, source: string) {
  if (thing.removeTrait) thing.removeTrait(trait, source);
  else thing.traits?.delete(trait, source);
}
