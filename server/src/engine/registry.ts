// the type registry. maps og type paths -> typescript classes.
//
// when something spawns "/obj/machinery/door/airlock/engineering", we walk up the path
// (engineering -> airlock -> door -> machinery -> obj) until we find a class someone
// registered, make one of those, then slap on the typetree vars for the exact type.
// so u only write a class when the thing actually DOES something different. based
import type { Atom } from "./atom";
import type { Datum } from "./datum";
import { parentOf, resolvedVars, typeExists } from "./typetree";

type Ctor = new () => Datum;
const classes = new Map<string, Ctor>();
const lookupCache = new Map<string, Ctor>();

/** hook a class up to a type path. call this at the bottom of ur file */
export function registerType(path: string, cls: Ctor) {
  if (classes.has(path) && classes.get(path) !== cls) {
    console.warn(`[registry] ${path} registered twice?? last one wins, hope thats what u wanted`);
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

// vars the engine manages itself. the typetree is NOT allowed to stomp on these
const PROTECTED = new Set([
  "id", "type", "loc", "contents", "x", "y", "z", "destroyed", "appearanceVersion", "moveVersion",
  "overlays", "vars", "parentType", "area", "client", "held", "verbs", "tag", "gc_destroyed", "turfs",
  "reagents", "air", "contents", "underlays", "vis_contents", "visContents", "transform", "screen",
]);

/** turn typetree / map json values into normal js values */
function normalize(v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ("$type" in o) return o.$type;
    if ("$raw" in o) return undefined; // couldnt be parsed, keep the class default
  }
  return v;
}

/** apply a bunch of vars to an object, but only ones it actually has a field for */
export function applyVars(thing: Datum, vars: Record<string, unknown>) {
  const t = thing as unknown as Record<string, unknown>;
  for (const [k, raw] of Object.entries(vars)) {
    if (PROTECTED.has(k)) continue;
    if (!(k in t)) continue;
    const v = normalize(raw);
    if (v === undefined) continue;
    const cur = t[k];
    // dont stuff a string into a number field or whatever. dm is loosey goosey, ts is not
    if (typeof cur === "number" && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) {
      t[k] = Number(v);
    } else if (typeof cur === "number" && typeof v === "boolean") {
      t[k] = v ? 1 : 0;
    } else if (typeof cur === "boolean" && typeof v === "number") {
      t[k] = v !== 0;
    } else if (typeof cur === "function") {
      continue; // a var named the same as a method. nope
    } else {
      t[k] = v;
    }
  }
}

/** make a datum of a type without putting it anywhere. vars from typetree get applied */
export function create<T extends Datum = Datum>(path: string, extraVars?: Record<string, unknown>): T {
  const Cls = classFor(path);
  const thing = new Cls() as T;
  thing.type = path;
  if (typeExists(path)) applyVars(thing, resolvedVars(path));
  if (extraVars) applyVars(thing, extraVars);
  return thing;
}

export function isAtomType(path: string) {
  return path.startsWith("/obj") || path.startsWith("/mob") || path.startsWith("/turf") || path.startsWith("/area") || path.startsWith("/atom");
}

export type { Atom };
