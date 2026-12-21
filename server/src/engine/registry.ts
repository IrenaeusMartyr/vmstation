// The type registry. Maps original type paths -> typescript classes.
//
// when something spawns "/obj/machinery/door/airlock/engineering", we walk up the path
// (engineering -> airlock -> door -> machinery -> obj) until we find a class someone
// registered, make one of those, then slap on the typetree vars for the exact type.
// So you only write a class when the thing actually DOES something different.
import type { Atom } from "./atom";
import type { Datum } from "./datum";
import { modifiedType, parentOf, resolvedVars, typeExists } from "./typetree";

type Ctor = new () => Datum;
const classes = new Map<string, Ctor>();
const lookupCache = new Map<string, Ctor>();

/** Hook a class up to a type path. call this at the bottom of your file */
export function registerType(path: string, cls: Ctor) {
  if (classes.has(path) && classes.get(path) !== cls) {
    console.warn(`[registry] ${path} registered twice; the last registration is used`);
  }
  classes.set(path, cls);
  lookupCache.clear();
}

export function classFor(path: string): Ctor {
  const cached = lookupCache.get(path);
  if (cached) return cached;
  let cur: string | null = path;
  while (cur) {
    const c = classes.get(cur);
    if (c) {
      lookupCache.set(path, c);
      return c;
    }
    cur = parentOf(cur);
  }
  throw new Error(`no class for ${path}, not even /datum?? something is very wrong`);
}

export function hasOwnClass(path: string) {
  return classes.has(path);
}

// vars the engine manages itself. The typetree is NOT allowed to stomp on these
const PROTECTED = new Set([
  "id", "type", "loc", "contents", "x", "y", "z", "destroyed", "appearanceVersion", "moveVersion",
  "overlays", "vars", "parentType", "area", "client", "held", "verbs", "tag", "gc_destroyed", "turfs",
  "reagents", "air", "contents", "underlays", "vis_contents", "visContents", "transform", "screen",
]);

/** Turn typetree / map json values into normal js values */
function normalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalize).filter((x) => x !== undefined);
  if (v && typeof v === "object") {
    // Live objects handed over at spawn time (a seed for its produce) go in as they are
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v;
    const o = v as Record<string, unknown>;
    if ("$type" in o) return o.$type;
    if ("$new" in o) return o.$new; // "new /obj/foo" defaults: the class spawns one from the path
    if ("$raw" in o) return undefined; // Couldn't be parsed, keep the class default
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) out[k] = normalize(x);
    return out;
  }
  return v;
}

const writableCache = new Map<Function, Map<string, boolean>>();
/** Is this key something we can assign? (getter-only accessors like Item.holder are not) */
function isWritable(obj: object, key: string): boolean {
  const ctor = obj.constructor;
  let m = writableCache.get(ctor);
  if (!m) writableCache.set(ctor, (m = new Map()));
  const hit = m.get(key);
  if (hit !== undefined) return hit;
  let ok = true;
  let proto: object | null = Object.getPrototypeOf(obj);
  while (proto) {
    const d = Object.getOwnPropertyDescriptor(proto, key);
    if (d) {
      ok = !!d.set || d.writable === true;
      break;
    }
    proto = Object.getPrototypeOf(proto);
  }
  m.set(key, ok);
  return ok;
}

/** Original var names that clash with engine stuff get renamed. `id` on buttons/doors is the big one */
const RENAMED: Record<string, string> = { id: "mapId", tag: "mapTag", vars: "mapVars", allowed: "allowedItems", aIntent: "intent", AIStatus: "aiStatus" };

/** Fields a null given on top of the type (a map's vars) clears, though they hold a list. Not the type tree's own: /obj's
 *  req_access = null would wipe the access the port's classes give */
const NULLABLE = new Set(["reqAccess", "reqOneAccess"]);

/** Apply a bunch of vars to an object, but only ones it actually has a field for */
export function applyVars(thing: Datum, vars: Record<string, unknown>, given = false) {
  const t = thing as unknown as Record<string, unknown>;
  for (const rawKey of Object.keys(vars)) {
    const k = RENAMED[rawKey] ?? rawKey;
    if (PROTECTED.has(k) || !takes(t, k)) continue;
    applyVar(t, k, normalize(vars[rawKey]), given);
  }
}
/** Whether it has a field of that name that can be set */
const takes = (t: Record<string, unknown>, k: string) => k in t && (Object.prototype.hasOwnProperty.call(t, k) || isWritable(t, k));

function applyVar(t: Record<string, unknown>, k: string, v: unknown, given: boolean) {
  if (v === undefined) return;
  const cur = t[k];
  // The original loves "var/list/foo = null" (lazy lists, datums made in New()). Our lists and objects always exist, so keep them.
  // Not the access lists: a map's req_access = null is how it says its own req_access_txt applies (gen_access())
  if (v === null && cur !== null && typeof cur === "object" && !(given && NULLABLE.has(k))) return;
  // A dm list going into a Map field: keep it a Map (an associative list fills it)
  if (cur instanceof Map) {
    if (v && typeof v === "object" && !Array.isArray(v)) t[k] = new Map(Object.entries(v as Record<string, unknown>));
    return;
  }
  // A dm list going into a Set field: keep it a Set
  if (cur instanceof Set && Array.isArray(v)) {
    t[k] = new Set(v);
    return;
  }
  // Don't stuff a string into a number field or whatever. DM is loosely typed; TypeScript is not
  if (typeof cur === "number" && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) t[k] = Number(v);
  else if (typeof cur === "number" && typeof v === "boolean") t[k] = v ? 1 : 0;
  else if (typeof cur === "boolean" && typeof v === "number") t[k] = v !== 0;
  // A var named the same as a method. No
  else if (typeof cur === "function") return;
  else t[k] = v;
}

/** A type's own vars, sorted out once: which of them its class has a field for, and what each comes to. Everything made
 *  of a type is given these, and most of a server's start used to go on working them out again for every atom. Keyed by
 *  the vars themselves, so a type defined again is looked at again */
interface Plan {
  cls: Ctor;
  /** `raw` is kept for a list or an object, which each thing needs a copy of its own of */
  steps: { k: string; v: unknown; raw?: unknown }[];
}
const plans = new WeakMap<Record<string, unknown>, Plan>();
function applyTypeVars(thing: Datum, vars: Record<string, unknown>, cls: Ctor) {
  const t = thing as unknown as Record<string, unknown>;
  let P = plans.get(vars);
  if (!P || P.cls !== cls) {
    P = { cls, steps: [] };
    for (const [rawKey, raw] of Object.entries(vars)) {
      const k = RENAMED[rawKey] ?? rawKey;
      if (PROTECTED.has(k) || !takes(t, k) || typeof t[k] === "function") continue;
      const v = normalize(raw);
      if (v === undefined) continue;
      P.steps.push(v && typeof v === "object" ? { k, v: null, raw } : { k, v });
    }
    plans.set(vars, P);
  }
  for (const S of P.steps) applyVar(t, S.k, S.raw === undefined ? S.v : normalize(S.raw), false);
}

/** Make a datum of a type without putting it anywhere. vars from typetree get applied */
export function create<T extends Datum = Datum>(path: string, extraVars?: Record<string, unknown>): T {
  const modified = modifiedType(path);
  if (modified) {
    path = modified.path;
    extraVars = { ...modified.vars, ...extraVars };
  }
  const Cls = classFor(path);
  const thing = new Cls() as T;
  thing.type = path;
  if (typeExists(path)) applyTypeVars(thing, resolvedVars(path), Cls);
  if (extraVars) applyVars(thing, extraVars, true);
  return thing;
}

export function isAtomType(path: string) {
  return path.startsWith("/obj") || path.startsWith("/mob") || path.startsWith("/turf") || path.startsWith("/area") || path.startsWith("/atom");
}

export type { Atom };
