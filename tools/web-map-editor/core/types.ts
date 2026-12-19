/**
 * The type tree, as the server resolves it (server/src/engine/typetree.ts): a type has its parents' vars with its own on
 * top. The server process sends the json's types and, once the game's code has loaded, the ones made in code.
 */

export interface TypeDef {
  parent: string | null;
  vars: Record<string, unknown>;
}

export type Kind = "turf" | "area" | "obj" | "mob";

/** What sort of thing a path is, or null for what can't be on a map */
export function kindOf(path: string): Kind | null {
  if (path.startsWith("/obj")) return "obj";
  if (path.startsWith("/turf")) return "turf";
  if (path.startsWith("/area")) return "area";
  if (path.startsWith("/mob")) return "mob";
  return null;
}

/** What a mapper sorts the atoms on a tile into, to show, hide and protect them */
export type Category = "turf" | "area" | "obj" | "mob" | "pipe" | "cable" | "disposal" | "decal" | "marker";
export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "turf", label: "Turfs" },
  { id: "decal", label: "Decals" },
  { id: "obj", label: "Objects" },
  { id: "mob", label: "Mobs" },
  { id: "pipe", label: "Pipes" },
  { id: "cable", label: "Cables" },
  { id: "disposal", label: "Disposals" },
  { id: "marker", label: "Markers" },
  { id: "area", label: "Areas" },
];

const within = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** Things that do something when the map loads and are gone, or never seen: drawn with their mapping icon */
const MARKERS = ["/obj/effect/landmark", "/obj/effect/spawner", "/obj/effect/mapping_helpers", "/obj/docking_port", "/obj/effect/mob_spawn", "/obj/effect/baseturf_helper", "/obj/effect/step_trigger"];
export const isMarker = (path: string) => MARKERS.some((m) => within(path, m));

const categories = new Map<string, Category>();
export function categoryOf(path: string): Category {
  let c = categories.get(path);
  if (c === undefined) {
    const kind = kindOf(path);
    if (kind === "turf" || kind === "area" || kind === "mob") c = kind;
    else if (within(path, "/obj/machinery/atmospherics/pipe")) c = "pipe";
    else if (within(path, "/obj/structure/cable")) c = "cable";
    else if (within(path, "/obj/structure/disposalpipe")) c = "disposal";
    else if (within(path, "/obj/effect/turf_decal") || within(path, "/obj/effect/decal")) c = "decal";
    else if (isMarker(path)) c = "marker";
    else c = "obj";
    categories.set(path, c);
  }
  return c;
}

/** A path in a var: a plain string, or the {$type} the extractor writes */
export function pathOf(v: unknown): string | null {
  return typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null);
}

// The pipe helpers server/src/game/atmos/pipes.ts makes up on the spot (addTypeFallback): a colour, then visible or
// hidden, then a layer, on any of the three shapes. Kept here too as they are made when asked for, so no list has them
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export const PIPE_COLOURS: Record<string, { color: string | null; name?: string }> = {
  supply: { color: hex(0, 0, 255), name: "air supply pipe" },
  scrubbers: { color: hex(255, 0, 0), name: "scrubbers pipe" },
  general: { color: null },
  supplymain: { color: hex(130, 43, 255), name: "main air supply pipe" },
  yellow: { color: hex(255, 198, 0) },
  cyan: { color: hex(0, 255, 249) },
  green: { color: hex(30, 255, 0) },
  orange: { color: hex(255, 129, 25) },
  purple: { color: hex(128, 0, 182) },
  dark: { color: hex(69, 69, 69) },
  brown: { color: hex(178, 100, 56) },
  violet: { color: hex(64, 0, 128) },
};
const PIPE_ICONS: Record<string, string> = { simple: "pipe11", manifold: "manifold", manifold4w: "manifold4w" };
const PIPE_HELPER = /^\/obj\/machinery\/atmospherics\/pipe\/(simple|manifold4w|manifold)\/(\w+?)(?:\/(visible|hidden))?(?:\/layer([13]))?$/;
const GAS_PIPE_VISIBLE_LAYER = 2.47;

export class TypeTree {
  private types = new Map<string, TypeDef>();
  private resolved = new Map<string, Record<string, unknown>>();
  private kids: Map<string, string[]> | null = null;
  private sorted: string[] | null = null;

  constructor(...sources: Record<string, TypeDef>[]) {
    for (const s of sources) this.add(s);
  }

  add(source: Record<string, TypeDef>) {
    for (const path in source) this.types.set(path, source[path]);
    this.resolved.clear();
    this.kids = this.sorted = null;
  }

  exists(path: string): boolean {
    return this.types.has(path) || this.pipeHelper(path);
  }

  private pipeHelper(path: string): boolean {
    const m = PIPE_HELPER.exec(path);
    const helper = m && PIPE_COLOURS[m[2]];
    if (!m || !helper) return false;
    const [, shape, , vis, layer] = m;
    const up = path.slice(0, path.lastIndexOf("/"));
    const vars: Record<string, unknown> = {};
    if (layer) {
      vars.pipingLayer = Number(layer);
      vars.iconState = `${PIPE_ICONS[shape]}-${layer}`;
    } else if (vis === "visible") Object.assign(vars, { level: 2, layer: GAS_PIPE_VISIBLE_LAYER });
    else if (vis) vars.level = 1;
    else {
      vars.pipeColor = vars.color = helper.color;
      if (helper.name) vars.name = helper.name;
    }
    this.types.set(path, { parent: this.exists(up) ? up : `/obj/machinery/atmospherics/pipe/${shape}`, vars });
    return true;
  }

  def(path: string): TypeDef | undefined {
    return this.exists(path) ? this.types.get(path) : undefined;
  }

  parent(path: string): string | null {
    const def = this.def(path);
    if (def?.parent) return def.parent;
    const cut = path.lastIndexOf("/");
    return cut > 0 ? path.slice(0, cut) : null;
  }

  /** istype() */
  isType(path: string, base: string): boolean {
    for (let cur: string | null = path; cur; cur = this.parent(cur)) if (cur === base) return true;
    return false;
  }

  /** Every var of a type, its parents' defaults under its own */
  vars(path: string): Record<string, unknown> {
    let out = this.resolved.get(path);
    if (!out) {
      const up = this.parent(path);
      out = { ...(up ? this.vars(up) : {}), ...this.def(path)?.vars };
      this.resolved.set(path, out);
    }
    return out;
  }

  /** The type that gives a var its default, for the inspector */
  definedBy(path: string, name: string): string | null {
    for (let cur: string | null = path; cur; cur = this.parent(cur)) if (this.def(cur)?.vars && name in this.def(cur)!.vars) return cur;
    return null;
  }

  name(path: string): string {
    const n = this.vars(path).name;
    return typeof n === "string" && n ? n : path.slice(path.lastIndexOf("/") + 1);
  }

  /** Everything that can be put on a map, sorted */
  placeable(): string[] {
    if (!this.sorted) {
      const out = new Set<string>();
      for (const p of this.types.keys()) if (kindOf(p) !== null) out.add(p);
      for (const shape of Object.keys(PIPE_ICONS))
        for (const colour of Object.keys(PIPE_COLOURS))
          for (const vis of ["visible", "hidden"])
            for (const layer of ["", "/layer1", "/layer3"]) out.add(`/obj/machinery/atmospherics/pipe/${shape}/${colour}/${vis}${layer}`);
      this.sorted = [...out].sort();
    }
    return this.sorted;
  }

  /** The paths right under one, for the tree: by path, as a mapper reads them, with any missing folder made up */
  children(path: string): string[] {
    if (!this.kids) {
      this.kids = new Map();
      const seen = new Set<string>();
      const add = (p: string) => {
        if (!p || seen.has(p)) return;
        seen.add(p);
        const up = p.slice(0, p.lastIndexOf("/"));
        add(up);
        const list = this.kids!.get(up);
        if (list) list.push(p);
        else this.kids!.set(up, [p]);
      };
      for (const p of this.placeable()) add(p);
      for (const list of this.kids.values()) list.sort();
    }
    return this.kids.get(path) ?? [];
  }
}
