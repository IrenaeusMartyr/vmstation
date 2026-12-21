// What the frontier puts on Verdance (a departure, docs/2026-12-21-frontier.md): the survey markers the factions
// plant their flags in, and the things worth logging with a field scanner. The other worlds' marks files use the
// machinery here. A planet's builder calls its own last of all, once everything stands where it will: each mark names
// the thing it belongs beside, wherever this round's deal put that, and gets the nearest ground that can be walked to
// from the landing pad. In the station's game none of it happens, and nothing here ever rolls a die, so that game's
// planets come out as they always did.
import { resolvedVars } from "../../engine/typetree";
import { warn } from "../../log";
import { isFrontier } from "../frontier/mode";
import { DISCOVERY, SURVEY_MARKER } from "../frontier/parts";
import type { Placed, PlanetGrid } from "./planet_builder";
import { PAD, PAD_X, PAD_Y } from "./planet_parts";

type Pt = [number, number];
/** A place on the map, or whatever this says yes to: the first of them with somewhere to stand, from the south up */
export type Beside = Pt | ((a: Placed) => boolean);
export type Pays = "credits" | "ore" | "fuel" | "food" | "science";

export interface Mark {
  name: string;
  pays: Pays;
  by: Beside;
  /** So many tiles east and north of it */
  off?: Pt;
}
export interface Find {
  title: string;
  note: string;
  /** 5 a curiosity, 10 a find, 20 the heart of the world */
  worth: 5 | 10 | 20;
  by: Beside;
}

/** The thing a builder gave this name */
export const called = (name: string) => (a: Placed) => a.vars?.name === name;
/** The thing whose type ends so */
export const kind = (end: string) => (a: Placed) => a.type.endsWith(end);

const DOORS = ["/obj/machinery/door", "/obj/structure/mineral_door", "/obj/structure/plasticflaps", "/obj/structure/fence/door"];
const SHUT = ["/obj/machinery/door/poddoor", "/obj/machinery/door/airlock/vault", "/obj/machinery/door/airlock/highsecurity"];
const DEADLY = ["/turf/open/lava", "/turf/open/chasm", "/turf/open/space"];
const under = (t: string, roots: string[]) => roots.some((r) => t === r || t.startsWith(`${r}/`));

/** Where somebody can walk to from the landing pad */
export class Ground {
  private readonly reached: Uint8Array;
  private readonly dense = new Map<string, boolean>();
  private readonly taken: Pt[] = [];

  constructor(readonly g: PlanetGrid) {
    this.reached = new Uint8Array((g.w + 2) * (g.h + 2));
    const queue: Pt[] = [[PAD_X, PAD_Y + PAD.dheight]];
    this.reached[this.i(...queue[0])] = 1;
    for (let k = 0; k < queue.length; k++) {
      const [x, y] = queue[k];
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as Pt[]) {
        if (!g.inside(nx, ny) || this.reached[this.i(nx, ny)] || !this.passable(nx, ny)) continue;
        this.reached[this.i(nx, ny)] = 1;
        queue.push([nx, ny]);
      }
    }
  }
  private i(x: number, y: number) {
    return y * (this.g.w + 2) + x;
  }
  private solid(type: string) {
    let d = this.dense.get(type);
    if (d === undefined) this.dense.set(type, (d = !!resolvedVars(type).density));
    return d;
  }
  private passable(x: number, y: number) {
    const t = this.g.getTurf(x, y);
    if (!t || under(t, DEADLY) || this.solid(t)) return false;
    return !this.g.objsAt(x, y).some((a) => {
      if (a.type.startsWith("/mob")) return false;
      if (under(a.type, DOORS)) return under(a.type, SHUT);
      return !!(a.vars?.density ?? this.solid(a.type));
    });
  }
  walkable(x: number, y: number) {
    return this.g.inside(x, y) && !!this.reached[this.i(x, y)];
  }
  /** The landing pad, and a tile round it: a ship may come down on whatever is there */
  private pad(x: number, y: number) {
    const x0 = PAD_X - PAD.dwidth;
    return x >= x0 - 1 && x <= x0 + PAD.width && y >= PAD_Y - 1 && y <= PAD_Y + PAD.height;
  }
  private *places(by: Beside): Generator<Pt> {
    if (typeof by !== "function") return yield by;
    for (let y = 1; y <= this.g.h; y++) for (let x = 1; x <= this.g.w; x++) if (this.g.objsAt(x, y).some(by)) yield [x, y];
  }
  private beside(by: Beside, [dx, dy]: Pt, reach: number, against: (x: number, y: number) => number | null): Pt | null {
    for (const [x, y] of this.places(by)) {
      const spot = this.best([x + dx, y + dy], reach, against);
      if (spot) return spot;
    }
    return null;
  }
  /** The best tile near a place, by how far off it is and whatever else counts against it; null is no good at all */
  private best([cx, cy]: Pt, reach: number, against: (x: number, y: number) => number | null): Pt | null {
    let best: Pt | null = null;
    let least = Infinity;
    for (let y = cy - reach; y <= cy + reach; y++) {
      for (let x = cx - reach; x <= cx + reach; x++) {
        if (!this.walkable(x, y) || this.pad(x, y)) continue;
        const more = against(x, y);
        if (more === null) continue;
        const cost = Math.hypot(x - cx, y - cy) + more;
        if (cost < least) [least, best] = [cost, [x, y]];
      }
    }
    return best;
  }
  /** Open ground under the sky with nothing on it, and room to walk, and fight, all round */
  clear(by: Beside, off: Pt = [0, 0]): Pt | null {
    const { g } = this;
    return this.beside(by, off, 24, (x, y) => {
      if (g.getTurf(x, y)!.startsWith("/turf/open/water") || !resolvedVars(g.getArea(x, y)!).outdoors) return null;
      if (g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/effect/turf_decal") && !a.type.startsWith("/obj/effect/saffra_cap"))) return null;
      if (this.taken.some(([tx, ty]) => Math.hypot(tx - x, ty - y) < 9)) return null;
      let room = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (this.walkable(x + dx, y + dy)) room++;
      return room < 6 ? null : (9 - room) * 1.2;
    });
  }
  mark(m: Mark) {
    const spot = this.clear(m.by, m.off);
    if (!spot) return warn(`frontier: nowhere for the survey marker at ${m.name}`);
    this.taken.push(spot);
    this.g.add(...spot, SURVEY_MARKER, { markerName: m.name, pays: m.pays });
  }
  /** On the thing itself, or as near as anybody can stand to it */
  log(f: Find) {
    const spot = this.beside(f.by, [0, 0], 2, () => 0);
    if (!spot) return warn(`frontier: nowhere to stand and look at ${f.title}`);
    this.g.add(...spot, DISCOVERY, { title: f.title, note: f.note, worth: f.worth });
  }
}

/** A world's markers and discoveries, in the frontier's game and no other */
export function markWorld(g: PlanetGrid, marks: Mark[], finds: Find[]) {
  if (!isFrontier()) return;
  const ground = new Ground(g);
  for (const m of marks) ground.mark(m);
  for (const f of finds) ground.log(f);
}

// ---- Verdance ----
/** A world to eat from: the green and the mill are the harvest, and the pass is the one way north */
const MARKS: Mark[] = [
  { name: "Tillerman's Green", pays: "food", by: kind("/verdance_sundial"), off: [2, 2] },
  { name: "Old Mill", pays: "food", by: called("mill door"), off: [4, -2] },
  { name: "Long Pass", pays: "ore", by: called("pass cairn"), off: [-3, -2] },
  { name: "Lake Landing", pays: "credits", by: kind("/verdance_boat"), off: [4, 2] },
  { name: "Ring of Stones", pays: "science", by: called("altar stone"), off: [0, -8] },
];

const FINDS: Find[] = [
  { worth: 20, by: called("altar stone"), title: "The Circle of Bread", note: "Eleven uprights and one fallen, set to the season when a wild wheat ripens here that has no wild ancestor anywhere on this world. Of the four circles on the altar the one with a leaf in it is worn smooth by hands: whoever built this did not worship Verdance, they planted it." },
  { worth: 10, by: called("fallen stone"), title: "The Twelfth Stone", note: "The underside, which no weather has reached, is as sharp as the day it was cut: a leaf, a flake of snow, a flame and an open eye, each on a line of its own to a circle with nothing in it. The flake is the next one round, and it points at the white world." },
  { worth: 10, by: called("dead helm"), title: "The Lander Acorn", note: "The first survey came down here with dry heaters and lived on what grew beside the wreck, all of it safe to eat on the first try. Their botanist's last entry says that a planet has no business being this kind." },
  { worth: 5, by: called("pass cairn"), title: "The Cairn on the Pass", note: "The top four feet are colonists' stones, no two alike. Below them the courses are dressed and level, in the same pale rock as the ring in the woods, so the custom is a good deal older than the people who keep it." },
  { worth: 5, by: called("bee tree"), title: "Bees Nobody Brought", note: "A wild swarm of honeybees in a hollow trunk, on a world where every other insect has eight legs. The comb is built in rows of perfect length, as if to a drawing." },
  { worth: 5, by: called("clawed stump"), title: "The Bears Under the Ridge", note: "They den together, share a kill and never cross the river in planting season. Something bred the temper out of the ancestors of these bears, and then left them for long enough that most of it came back." },
  { worth: 5, by: called("the Tillerman oak"), title: "The Tillerman Oak", note: "By its girth the oak is nine hundred years old, and it stands at the exact middle of the only hill for a mile with deep soil. A tree does not choose a spot like that, but a gardener would." },
];

/** Where the road comes down off the pass on its far side */
const BEYOND_PASS: Pt = [78, 117];

export function verdanceMarks(g: PlanetGrid) {
  if (!isFrontier()) return;
  // Some rounds the clearing before the bears' cave takes the cairn with it, and the pass wants its cairn
  if (![...g.objs.values()].some((here) => here.some(called("pass cairn")))) {
    const spot = new Ground(g).clear(BEYOND_PASS);
    if (spot) g.add(...spot, "/obj/structure/flora/rock/pile/largejungle", { name: "pass cairn", desc: "Everyone who comes over the pass puts a stone on it. Nobody remembers who said to." });
  }
  markWorld(g, MARKS, FINDS);
}
