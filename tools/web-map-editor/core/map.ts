/**
 * A map as the editor holds it, and every change to it as one step that can be undone.
 *
 * Tiles are never changed in place: a tile points at a cell, and an edit points it at another one. So tiles that are
 * the same share a cell (as they share a key in the json), undo only has to remember which cell a tile had, and
 * whatever is worked out from a cell can be kept for as long as the cell is.
 *
 * Saving writes the layout tools/scripts/port-scripts/dmm2json.py does. A cell that was in the file keeps its key and
 * its text, so a map that wasn't changed saves to the same bytes and a small change is a small diff.
 */
import { kindOf } from "./types";

export interface Atom {
  readonly type: string;
  readonly vars?: Readonly<Record<string, unknown>>;
}
export interface Cell {
  readonly atoms: readonly Atom[];
  /** Its key in the file; a new cell gets one the first time it is saved */
  key: string | null;
}
export interface MapJson {
  name: string;
  size: [number, number, number];
  keys: Record<string, Atom[]>;
  levels: string[][];
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const HISTORY_LIMIT = 1000;
export const MAX_SIDE = 512;
export const MAX_LEVELS = 16;

/** An atom's line in the file it came from, kept as it was (the converter wrote 1.0 where JSON.stringify writes 1) */
const lines = new WeakMap<Atom, string>();

/** A value as python's json.dumps writes it, which the maps are in: a space after each comma and colon */
export function formatValue(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(formatValue).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${formatValue(x)}`).join(", ")}}`;
  return JSON.stringify(v) ?? "null";
}

const formatAtom = (a: Atom) => lines.get(a) ?? formatValue(a.vars ? { type: a.type, vars: a.vars } : { type: a.type });

/** Two var values that are the same, whatever order their keys are in */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** An atom as a string, the same for two atoms that are the same */
const signatures = new WeakMap<Atom, string>();
export function atomSignature(a: Atom): string {
  let s = signatures.get(a);
  if (s === undefined) {
    const vars = a.vars ?? {};
    const names = Object.keys(vars).sort();
    s = names.length ? `${a.type}{${names.map((n) => `${n}=${JSON.stringify(vars[n])}`).join(";")}}` : a.type;
    signatures.set(a, s);
  }
  return s;
}
const signature = (atoms: readonly Atom[]) => atoms.map(atomSignature).join("\n");

export function makeAtom(type: string, vars?: Record<string, unknown>): Atom {
  return vars && Object.keys(vars).length ? { type, vars } : { type };
}

/** What a map is made of at one moment. Levels are flat, the top row first */
interface Shape {
  name: string;
  width: number;
  height: number;
  levels: Cell[][];
}
/** One step of the history */
export interface Step {
  label: string;
  /** Tile (see index()) -> its cell before and after */
  tiles: Map<number, { before: Cell; after: Cell }>;
  /** A change to the map as a whole instead: its size or its name */
  shape?: { before: Shape; after: Shape };
}

/** The tiles that changed, or null for all of them */
export type ChangeListener = (tiles: number[] | null) => void;

export class MapDoc {
  name = "";
  width = 0;
  height = 0;
  levels: Cell[][] = [];
  undoStack: Step[] = [];
  redoStack: Step[] = [];
  readonly listeners = new Set<ChangeListener>();

  private bySignature = new Map<string, Cell>();
  /** The cells the file had, in its order, the ones no tile used among them */
  private fileCells: Cell[] = [];
  private unused = new Set<Cell>();
  private open: Step | null = null;
  /** The top of the undo stack when the map was last saved; undefined for never, or a step that's gone for good */
  private savedStep: Step | null | undefined = null;
  private savedLevels: Cell[][] = [];

  static parse(text: string): MapDoc {
    const raw = JSON.parse(text) as MapJson;
    if (!raw || typeof raw.name !== "string" || !Array.isArray(raw.size) || !raw.keys || !Array.isArray(raw.levels)) throw new Error("This is not a map file: it needs a name, a size, keys and levels.");
    const doc = new MapDoc();
    doc.name = raw.name;
    [doc.width, doc.height] = raw.size;
    rememberLines(text, raw);
    const cells = new Map<string, Cell>();
    for (const [key, atoms] of Object.entries(raw.keys)) {
      const cell: Cell = { atoms, key };
      cells.set(key, cell);
      const sig = signature(atoms);
      if (!doc.bySignature.has(sig)) doc.bySignature.set(sig, cell);
    }
    doc.fileCells = [...cells.values()];
    const used = new Set<Cell>();
    for (const rows of raw.levels) {
      const level: Cell[] = [];
      if (rows.length !== doc.height) throw new Error(`A level has ${rows.length} rows where the size says ${doc.height}.`);
      for (const row of rows) {
        const keys = row.split(" ");
        if (keys.length !== doc.width) throw new Error(`A row has ${keys.length} tiles where the size says ${doc.width}.`);
        for (const k of keys) {
          const cell = cells.get(k) ?? doc.cellOf([]);
          used.add(cell);
          level.push(cell);
        }
      }
      doc.levels.push(level);
    }
    for (const c of doc.fileCells) if (!used.has(c)) doc.unused.add(c);
    doc.savedLevels = doc.levels.map((l) => l.slice());
    return doc;
  }

  static create(name: string, width: number, height: number, depth: number, atoms: Atom[]): MapDoc {
    const doc = new MapDoc();
    Object.assign(doc, { name, width, height });
    const cell = doc.cellOf(atoms);
    for (let z = 0; z < depth; z++) doc.levels.push(new Array<Cell>(width * height).fill(cell));
    doc.savedStep = undefined;
    return doc;
  }

  get depth() {
    return this.levels.length;
  }
  /** A tile's number: x from the left and y from the top, both from 0, on level z */
  index(x: number, y: number, z: number) {
    return (z * this.height + y) * this.width + x;
  }
  place(i: number) {
    const area = this.width * this.height;
    const z = Math.floor(i / area);
    const r = i - z * area;
    return { x: r % this.width, y: Math.floor(r / this.width), z };
  }
  inside(x: number, y: number, z = 0) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height && z >= 0 && z < this.levels.length;
  }
  cell(x: number, y: number, z: number): Cell | null {
    return this.inside(x, y, z) ? this.levels[z][y * this.width + x] : null;
  }
  atoms(x: number, y: number, z: number): readonly Atom[] {
    return this.cell(x, y, z)?.atoms ?? [];
  }

  /** The one cell with these atoms */
  cellOf(atoms: readonly Atom[]): Cell {
    const sig = signature(atoms);
    let cell = this.bySignature.get(sig);
    if (!cell) this.bySignature.set(sig, (cell = { atoms: atoms.slice(), key: null }));
    return cell;
  }

  /** What an emptied tile becomes: space, or nothing at all on the ruins and shuttles that leave tiles out */
  blank(): Atom[] {
    for (const level of this.levels) {
      const corners = [0, this.width - 1, level.length - this.width, level.length - 1];
      for (const i of corners) if (level[i].atoms.some((a) => a.type.startsWith("/turf/template_noop"))) return [{ type: "/turf/template_noop" }, { type: "/area/template_noop" }];
    }
    return [{ type: "/turf/open/space/basic" }, { type: "/area/space" }];
  }

  // ---- history ----
  /** Everything changed until commit() is one step */
  begin(label: string) {
    this.commit();
    this.open = { label, tiles: new Map() };
  }
  commit(): boolean {
    const step = this.open;
    this.open = null;
    if (!step) return false;
    for (const [i, t] of step.tiles) if (t.before === t.after) step.tiles.delete(i);
    if (!step.tiles.size && !step.shape) return false;
    this.undoStack.push(step);
    // The saved step is on the branch that's dropped: nothing undoes back to it any more
    if (this.savedStep && this.redoStack.includes(this.savedStep)) this.savedStep = undefined;
    this.redoStack = [];
    if (this.undoStack.length > HISTORY_LIMIT) {
      const gone = this.undoStack.shift();
      if (this.savedStep === null || this.savedStep === gone) this.savedStep = this.savedStep === gone ? null : undefined;
    }
    this.changed([]);
    return true;
  }
  /** Takes back what was changed since begin() */
  cancel() {
    const step = this.open;
    this.open = null;
    if (step) this.apply(step, "before");
  }
  get editing() {
    return !!this.open;
  }
  /** Runs a change as one step */
  step(label: string, change: () => void): boolean {
    if (this.open) {
      change();
      return false;
    }
    this.begin(label);
    try {
      change();
    } catch (e) {
      this.cancel();
      throw e;
    }
    return this.commit();
  }

  set(x: number, y: number, z: number, atoms: readonly Atom[]) {
    const old = this.cell(x, y, z);
    if (!old) return;
    const cell = this.cellOf(atoms);
    if (cell === old || signature(old.atoms) === signature(atoms)) return;
    if (!this.open) throw new Error("A change outside a step");
    const i = this.index(x, y, z);
    const t = this.open.tiles.get(i);
    if (t) t.after = cell;
    else this.open.tiles.set(i, { before: old, after: cell });
    this.levels[z][y * this.width + x] = cell;
    this.changed([i]);
  }

  undo(): Step | null {
    this.commit();
    const step = this.undoStack.pop();
    if (!step) return null;
    this.redoStack.push(step);
    this.apply(step, "before");
    return step;
  }
  redo(): Step | null {
    this.commit();
    const step = this.redoStack.pop();
    if (!step) return null;
    this.undoStack.push(step);
    this.apply(step, "after");
    return step;
  }
  private apply(step: Step, side: "before" | "after") {
    if (step.shape) {
      const s = step.shape[side];
      Object.assign(this, { name: s.name, width: s.width, height: s.height, levels: s.levels.map((l) => l.slice()) });
      return this.changed(null);
    }
    const area = this.width * this.height;
    for (const [i, t] of step.tiles) this.levels[Math.floor(i / area)][i % area] = t[side];
    this.changed([...step.tiles.keys()]);
  }
  private changed(tiles: number[] | null) {
    for (const fn of this.listeners) fn(tiles);
  }

  private shape(): Shape {
    return { name: this.name, width: this.width, height: this.height, levels: this.levels.map((l) => l.slice()) };
  }
  private reshape(label: string, change: () => void) {
    this.begin(label);
    const before = this.shape();
    change();
    this.open!.shape = { before, after: this.shape() };
    this.commit();
    this.changed(null);
  }
  rename(name: string) {
    if (name !== this.name) this.reshape("Rename map", () => (this.name = name));
  }
  /** A new size. (ox, oy) is where the old map's top left corner lands */
  resize(width: number, height: number, depth: number, ox: number, oy: number) {
    const blank = this.cellOf(this.blank());
    this.reshape("Resize map", () => {
      const old = this.shape();
      this.levels = [];
      for (let z = 0; z < depth; z++) {
        const level = new Array<Cell>(width * height).fill(blank);
        if (z < old.levels.length)
          for (let y = Math.max(0, oy); y < Math.min(height, oy + old.height); y++)
            for (let x = Math.max(0, ox); x < Math.min(width, ox + old.width); x++) level[y * width + x] = old.levels[z][(y - oy) * old.width + (x - ox)];
        this.levels.push(level);
      }
      Object.assign(this, { width, height });
    });
  }

  // ---- saving ----
  get dirty() {
    return this.savedStep === undefined || this.savedStep !== (this.undoStack[this.undoStack.length - 1] ?? null);
  }
  /** The step the text in hand was made at, for markSaved() once it's on the disk */
  get head(): Step | null {
    return this.undoStack[this.undoStack.length - 1] ?? null;
  }
  markSaved(at: Step | null = this.head, levels = this.levels) {
    this.savedStep = at;
    this.savedLevels = levels.map((l) => l.slice());
    this.changed([]);
  }
  /** Work that was brought back after a crash: it isn't what's in the file */
  markUnsaved() {
    this.savedStep = undefined;
  }
  /** The map this one is measured against for changedTiles(), when it wasn't the one that was opened */
  compareWith(saved: MapDoc) {
    this.savedLevels = saved.width === this.width && saved.height === this.height ? saved.levels.map((l) => l.map((c) => this.cellOf(c.atoms))) : [];
  }
  /** The tiles that aren't as they were last saved */
  changedTiles(z: number): number[] {
    const now = this.levels[z];
    const was = this.savedLevels[z];
    if (!was || was.length !== now.length) return [];
    const out: number[] = [];
    for (let i = 0; i < now.length; i++) if (now[i] !== was[i] && signature(now[i].atoms) !== signature(was[i].atoms)) out.push(i);
    return out;
  }

  /** The map as a file */
  serialize(): string {
    const used = new Set<Cell>();
    for (const level of this.levels) for (const c of level) used.add(c);
    const cells = this.fileCells.filter((c) => used.has(c) || this.unused.has(c));
    const listed = new Set(cells);
    const taken = new Set([...this.fileCells, ...used].map((c) => c.key));
    let length = 1;
    for (const c of this.fileCells) length = Math.max(length, c.key!.length);
    while (ALPHABET.length ** length < taken.size + used.size) length++;
    let next = 0;
    for (const c of used) {
      if (listed.has(c)) continue;
      if (c.key === null) {
        do c.key = keyNumber(next++, length);
        while (taken.has(c.key));
        taken.add(c.key);
      }
      cells.push(c);
    }
    // The cells added here are the file's now, and stay where they are in it
    const known = new Set(this.fileCells);
    for (const c of used) if (!known.has(c)) this.fileCells.push(c);

    const list = (items: string[], indent: string) => items.map((s) => indent + s).join(",\n");
    const keys = cells.map((c) => `${JSON.stringify(c.key)}: [\n${list(c.atoms.map(formatAtom), "      ")}\n    ]`);
    const levels = this.levels.map((level) => {
      const rows: string[] = [];
      for (let y = 0; y < this.height; y++) rows.push(JSON.stringify(level.slice(y * this.width, (y + 1) * this.width).map((c) => c.key).join(" ")));
      return `[\n${list(rows, "      ")}\n    ]`;
    });
    return `{\n  "name": ${JSON.stringify(this.name)},\n  "size": [${this.width}, ${this.height}, ${this.depth}],\n  "keys": {\n${list(keys, "    ")}\n  },\n  "levels": [\n${list(levels, "    ")}\n  ]\n}\n`;
  }
}

function keyNumber(n: number, length: number): string {
  let s = "";
  for (let i = 0; i < length; i++) {
    s = ALPHABET[n % ALPHABET.length] + s;
    n = Math.floor(n / ALPHABET.length);
  }
  return s;
}

/** Keeps each atom's own line of the file, where the file has the converter's layout of an atom to a line */
function rememberLines(text: string, raw: MapJson) {
  let atoms: Atom[] | undefined;
  let n = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith('  "levels"')) return;
    const key = /^ {4}"([^"]+)": \[\s*$/.exec(line);
    if (key) {
      atoms = raw.keys[key[1]];
      n = 0;
    } else if (atoms && line.startsWith("      {")) {
      const atom = atoms[n++];
      if (atom) lines.set(atom, line.trim().replace(/,$/, ""));
    }
  }
}

/** The order the json keeps a tile in: what stands on it from the bottom up, then the turf, then the area */
export function tidy(atoms: readonly Atom[]): Atom[] {
  const rank = (a: Atom) => (kindOf(a.type) === "turf" ? 1 : kindOf(a.type) === "area" ? 2 : 0);
  return atoms.map((a, i) => [a, i] as const).sort((p, q) => rank(p[0]) - rank(q[0]) || p[1] - q[1]).map((p) => p[0]);
}
