// Original PopulateContents(), as data. tools/scripts/port-scripts/extract_populate.py turns the DM procs into tiny
// programs (server/data/vm/populate.json) and this runs them: lockers get their gear, boxes their stuff,
// emergency closets their coin flip of oxygen tanks. 1% of emergency closets still delete themselves. Teehee
import path from "node:path";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { DATA } from "../../config";
import { initial, isSubtype, parentOf, subtypesOf, typeExists } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { readJson } from "../../util/json";
import { newStack } from "../items/new_stack";

/** How a thing is made: its stack size, its colour (one of these, or a variable), whether it merges, the name later
 * steps know it by, and the named thing it's made in */
type Made = { amount?: number; color?: string[] | string; merge?: boolean; as?: string; in?: string };
type Op =
  | { op: "parent" }
  | { op: "return" }
  | { op: "delete" }
  | ({ op: "new"; path: string } & Made)
  | ({ op: "newpick"; paths?: string[]; subtypesOf?: string } & Made)
  | ({ op: "newvar"; var: string } & Made)
  | { op: "let"; var: string; pick?: string[]; rand?: [number, number] }
  | { op: "assign"; of: string; var: string; from: string }
  | { op: "items"; items: Record<string, number> }
  | { op: "repeat"; count: number | [number, number] | "slots"; minus?: number; body: Op[] }
  | { op: "prob"; p: number; then: Op[]; else: Op[] }
  | { op: "pick"; cases: { w: number; body: Op[] }[] }
  | { op: "ifvar"; var: string; not?: boolean; then: Op[] }
  | { op: "ifplasmaman"; then: Op[]; else: Op[] }
  | { op: "fill"; path: string };

let table: Record<string, Op[]> | null = null;
function programs() {
  if (table) return table;
  try {
    table = readJson(path.join(DATA, "vm/populate.json")) as Record<string, Op[]>;
  } catch (e) {
    log(LogCategory.Game, `no populate.json (${e}); lockers will be empty`);
    table = {};
  }
  return table;
}
/** Nearest type (this one or an ancestor) with a PopulateContents */
function ownerOf(type: string | null): string | null {
  const t = programs();
  for (let p = type; p; p = parentOf(p)) if (t[p]) return p;
  return null;
}

type Container = Atom & { storageSlots?: number; canInsert?(item: Atom, user: null, silent: boolean): boolean };

class Run {
  stopped = false;
  deleteMe = false;
  private readonly named = new Map<string, Atom>();
  private readonly vars = new Map<string, string | number>();
  constructor(readonly into: Container) {}
  spawn(p: string, how: Made = {}) {
    if (!typeExists(p)) return null;
    const into = (how.in && this.named.get(how.in)) || this.into;
    const a = isSubtype(p, "/obj/item/stack") ? newStack(p, into, how.amount, how.merge) : world.spawn(p, into);
    const colour = typeof how.color === "string" ? this.vars.get(how.color) : how.color && pick(how.color);
    if (colour) {
      (a as Atom & { itemColor?: string | number }).itemColor = colour;
      a.updateIcon();
    }
    if (how.as) this.named.set(how.as, a);
    return a;
  }
  exec(ops: Op[], owner: string) {
    for (const o of ops) {
      if (this.stopped) return;
      switch (o.op) {
        case "parent": {
          const up = ownerOf(parentOf(owner));
          if (up) this.exec(programs()[up], up);
          break;
        }
        case "return":
          this.stopped = true;
          return;
        case "delete":
          this.deleteMe = true;
          this.stopped = true;
          return;
        case "new":
          this.spawn(o.path, o);
          break;
        case "newpick": {
          const paths = o.subtypesOf ? subtypesOf(o.subtypesOf) : (o.paths ?? []);
          if (paths.length) this.spawn(pick(paths), o);
          break;
        }
        case "newvar":
          this.spawn(String(initial(this.into.type, o.var)), o);
          break;
        case "let":
          this.vars.set(o.var, o.rand ? rand(...o.rand) : pick(o.pick ?? []));
          break;
        case "assign":
          (this.named.get(o.of) as unknown as Record<string, unknown> | undefined)![o.var] = this.vars.get(o.from);
          break;
        case "items":
          for (const [p, n] of Object.entries(o.items)) for (let i = 0; i < n; i++) this.spawn(p);
          break;
        case "repeat": {
          const n = o.count === "slots" ? (this.into.storageSlots ?? 7) - (o.minus ?? 0) : Array.isArray(o.count) ? rand(o.count[0], o.count[1]) : o.count;
          for (let i = 0; i < n && !this.stopped; i++) this.exec(o.body, owner);
          break;
        }
        case "prob":
          this.exec(prob(o.p) ? o.then : o.else, owner);
          break;
        case "pick": {
          const total = o.cases.reduce((a, c) => a + c.w, 0);
          let r = Math.random() * total;
          for (const c of o.cases) {
            r -= c.w;
            if (r <= 0) {
              this.exec(c.body, owner);
              break;
            }
          }
          break;
        }
        case "ifvar": {
          const v = !!(this.into as unknown as Record<string, unknown>)[o.var] || !!initial(this.into.type, o.var);
          if (v !== !!o.not) this.exec(o.then, owner);
          break;
        }
        case "ifplasmaman":
          this.exec((this.into.loc as (Atom & { species?: { id: string } }) | null)?.species?.id === "plasmaman" ? o.then : o.else, owner);
          break;
        case "fill":
          // Original COMSIG_TRY_STORAGE_FILL_TYPE: as many as fit
          for (let i = 0; i < 50; i++) {
            const a = this.spawn(o.path);
            if (!a) break;
            if (this.into.canInsert && this.into.contents.length > (this.into.storageSlots ?? 7)) {
              a.qdel();
              break;
            }
          }
          break;
      }
    }
  }
}

/** Fill a closet/box the way the original PopulateContents would. Returns false if the original said qdel(src) */
export function populate(into: Container): boolean {
  const owner = ownerOf(into.type);
  if (!owner) return true;
  const r = new Run(into);
  r.exec(programs()[owner], owner);
  if (r.deleteMe) {
    // Emergency closets: 1% just aren't there. We wait a tick so the map loader is done with us
    into.addTimer(() => into.qdel(), 100);
    return false;
  }
  return true;
}
