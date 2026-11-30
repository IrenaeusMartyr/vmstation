// Original PopulateContents(), as data. tools/scripts/port-scripts/extract_populate.py turns the DM procs into tiny
// programs (server/data/vm/populate.json) and this runs them: lockers get their gear, boxes their stuff,
// emergency closets their coin flip of oxygen tanks. 1% of emergency closets still delete themselves. teehee
import fs from "node:fs";
import path from "node:path";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { DATA } from "../../config";
import { initial, parentOf, typeExists } from "../../engine/typetree";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { readJson } from "../../util/json";

type Op =
  | { op: "parent" }
  | { op: "return" }
  | { op: "delete" }
  | { op: "new"; path: string; amount?: number }
  | { op: "newpick"; paths: string[] }
  | { op: "items"; items: Record<string, number> }
  | { op: "repeat"; count: number | [number, number] | "slots"; minus?: number; body: Op[] }
  | { op: "prob"; p: number; then: Op[]; else: Op[] }
  | { op: "pick"; cases: { w: number; body: Op[] }[] }
  | { op: "ifvar"; var: string; not?: boolean; then: Op[] }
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
/** nearest type (this one or an ancestor) with a PopulateContents */
function ownerOf(type: string | null): string | null {
  const t = programs();
  for (let p = type; p; p = parentOf(p)) if (t[p]) return p;
  return null;
}

type Container = Atom & { storageSlots?: number; canInsert?(item: Atom, user: null, silent: boolean): boolean };

class Run {
  stopped = false;
  deleteMe = false;
  constructor(readonly into: Container) {}
  spawn(p: string, amount?: number) {
    if (!typeExists(p)) return null;
    const a = world.spawn(p, this.into);
    if (amount && "amount" in a) (a as Atom & { amount: number; updateIcon(): void }).amount = amount;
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
          this.spawn(o.path, o.amount);
          break;
        case "newpick":
          if (o.paths.length) this.spawn(pick(o.paths));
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

/** fill a closet/box the way the original PopulateContents would. returns false if the original said qdel(src) */
export function populate(into: Container): boolean {
  const owner = ownerOf(into.type);
  if (!owner) return true;
  const r = new Run(into);
  r.exec(programs()[owner], owner);
  if (r.deleteMe) {
    // emergency closets: 1% just aren't there. we wait a tick so the map loader is done with us
    into.addTimer(() => into.qdel(), 1);
    return false;
  }
  return true;
}
