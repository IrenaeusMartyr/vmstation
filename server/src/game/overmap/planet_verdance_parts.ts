// What Verdance is made of (a departure, docs/2026-12-20-space.md): the ground of its village, fields, woods and
// river, and the things its colonists have built that the game had no sprite for. All of them are drawn by
// tools/scripts/art/make_space_verdance_icons.py. Then the tools the planet's own files lay land out with: a mask of
// where nothing may grow, a road that wanders, a run of fence that joins itself up.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { defineType } from "../../engine/typetree";
import { PlanetGrid, fbm } from "./planet_builder";
import { A, F, TERRAN_AIR, PLANET_SIZE, type Obj } from "./planet_parts";

export const ICON = "icons/vm/space/verdance";
export const OUT = A("terran");
export const HOUSE = `${OUT}/building`;
export const RUIN = `${OUT}/ruin`;
export const CAVE = `${OUT}/cave`;

// ---- ground ----
export const GRASS = F("grass");
export const DIRT = F("dirt");
export const BOARDS = F("terran_wood");
export const OLD_STONE = F("terran_stone");
export const WATER = "/turf/open/water/planetary";
const AIR = { initialGasMix: TERRAN_AIR, planetaryAtmos: true };
const GRASSY = { footstep: "grass", barefootstep: "grass", clawfootstep: "grass", heavyfootstep: "heavy" };
/** A floor of Verdance: it keeps the planet's air, and digging it up leaves dirt */
function ground(id: string, parent: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}) {
  const type = F(`verdance_${id}`);
  defineType(type, parent, { ...AIR, baseturfs: { $type: DIRT }, name, desc, icon: ICON, iconState: state, ...vars });
  return type;
}
export const COBBLE = ground("cobble", DIRT, "cobbles", "River stones set in sand, rounded on top by fifteen years of boots and one cart.", "cobble");
export const PATH = ground("path", DIRT, "footpath", "Earth trodden hard. Somebody walks this way often enough that nothing grows on it.", "path");
export const FIELD = ground("field", DIRT, "tilled earth", "Dark soil turned in furrows, straighter than they need to be.", "field");
export const MOWN = ground("mown", GRASS, "mown grass", "Grass cut short and rolled flat, in stripes, by somebody proud of it.", "mown_a", GRASSY);
export const FOREST = ground("forest", GRASS, "forest floor", "Leaf mould, moss and roots. It has been this way longer than the colony has been here.", "forest", GRASSY);
export const MEADOW = ground("meadow", GRASS, "meadow", "Long grass with flowers in it, bending whichever way the wind last went.", "meadow", GRASSY);
export const GRAVEL = ground("gravel", DIRT, "river gravel", "Pebbles washed round and left by the water.", "gravel");
export const FLAGS = ground("flags", DIRT, "flagstones", "Flat stones from the river, laid for a floor that can be swilled down.", "cobble2");
export const RINGSTONE = ground("ringstone", DIRT, "worn flagstone", "Stone laid by hands that weren't human, a very long time ago. Nothing has rooted in the joints.", "cobble2", { color: "#e6e2cf" });
export const OILED = ground("oiled", BOARDS, "oiled boards", "Floorboards rubbed dark with linseed.", "wood", { icon: "icons/turf/floors.dmi", color: "#b99676" });
export const RUG = ground("rug", "/turf/open/floor/carpet", "woven rug", "Wool from nobody's sheep: the first ship brought the yarn, and it has been patched since with whatever would take dye.", "carpet", { icon: "icons/turf/floors/carpet.dmi", canSmoothWith: [{ $type: F("verdance_rug") }] });
export const SHALLOWS = "/turf/open/water/planetary/verdance_shallows";
defineType(SHALLOWS, WATER, { name: "shallows", desc: "Ankle deep and clear to the stones.", icon: ICON, iconState: "shallows", slowdown: 0 });
export const DITCH = "/turf/open/water/planetary/verdance_ditch";
defineType(DITCH, SHALLOWS, { name: "irrigation ditch", desc: "A spade wide and a spade deep, and it runs where it is told." });

/** Ground that things grow on */
export const isWild = (t: string) => t === GRASS || t === MEADOW || t === FOREST;
/** Ground a body can stand on that isn't somebody's floor */
export const isLand = (t: string) => isWild(t) || t === DIRT || t === GRAVEL || t === PATH;
export const isWater = (t: string) => t.startsWith("/turf/open/water");

// ---- chalk ----
export const CHALK = "/obj/effect/turf_decal/verdance_chalk";
defineType(CHALK, "/obj/effect/turf_decal", { name: "chalk line", icon: ICON, iconState: "chalk_line" });
export const CHALK_CORNER = `${CHALK}/corner`;
defineType(CHALK_CORNER, CHALK, { iconState: "chalk_corner" });
export const CHALK_CROSS = `${CHALK}/cross`;
defineType(CHALK_CROSS, CHALK, { iconState: "chalk_cross" });

// ---- what the colony has built ----
const S = "/obj/structure/verdance";
function thing(id: string, name: string, desc: string, state: string, vars: Record<string, unknown> = {}, parent = "/obj/structure") {
  const type = parent === "/obj/structure" ? `${S}_${id}` : `${parent}/verdance_${id}`;
  defineType(type, parent, { name, desc, icon: ICON, iconState: state, anchored: true, ...vars });
  return type;
}
export const RAIL = thing("rail", "rail fence", "Split rails on posts, pegged, not nailed. It keeps a cow in and nothing else out.", "rail_post", { density: true, maxIntegrity: 80 });
export const GATE = "/obj/structure/fence/door/verdance_gate";
defineType(GATE, "/obj/structure/fence/door", { name: "field gate", desc: "Five bars and a loop of rope. Please shut it.", icon: ICON, cuttable: false });
export const LAMP = thing("lamp", "lamp post", "A lantern on a post, burning rendered tallow. It smells like breakfast.", "lamp", { density: true });
export const WELL = thing("well", "well", "Stone to the waist, a windlass, and a long way down to cold water.", "well", { density: true }, "/obj/structure/sink");
export const SCARECROW = thing("scarecrow", "scarecrow", "A survey jumpsuit stuffed with straw, on a cross of poles. The birds here have never seen a person they were afraid of, and it shows.", "scarecrow", { density: true });
export const HAY = thing("hay", "hay bale", "Meadow grass, cut, dried and tied. It prickles.", "hay", { density: true, anchored: false });
/** The tavern's board, painted, on the wall by its door: the station's bar sign is a screen, and would be blank here */
export const TAVERN_BOARD = thing("tavern_board", "painted board", "A board on an iron bracket.", "tavern_board", { buildableSign: 0 }, "/obj/structure/sign");
export const FINGERPOST = thing("fingerpost", "fingerpost", "A post with boards nailed to it, pointing.", "fingerpost", { density: true });
export const HEADSTONE = thing("headstone", "headstone", "A river stone, set on end and cut with a name.", "headstone", { density: true });
export const CROSS = thing("cross", "grave marker", "Two rails pegged in a cross.", "cross", { density: true });
export const BOAT = thing("boat", "rowing boat", "Clinker built from the first trees the colony felled. It leaks at a rate everyone has agreed to call acceptable.", "boat", { density: false, layer: 2.9 });
export const WINDSOCK = thing("windsock", "wind sock", "A sleeve of orange cloth on a pole. Pilots look at it. Nobody else has ever needed to know.", "windsock", { density: true });
export const BEACON = thing("beacon", "landing beacon", "A lamp on a stake, with a battery the size of a loaf. It blinks so a ship can find the field in the rain.", "beacon", { density: false });
export const WATERWHEEL = thing("waterwheel", "waterwheel", "An undershot wheel twice a man's height. It turns whether or not there is anything to grind.", "waterwheel", { density: true });
export const HEDGE = thing("hedge", "hedgerow", "Hawthorn and hazel, laid and woven. A hedge is a fence that mends itself.", "hedge", { density: true, maxIntegrity: 120 });
export const TROUGH = thing("trough", "water trough", "A log, hollowed and filled from the ditch.", "trough", { density: true });
export const CART = thing("cart", "handcart", "Two wheels and a bed of planks. It has carried every sack this colony ever sold.", "cart", { density: true });
export const WOODPILE = thing("woodpile", "woodpile", "Split logs, stacked bark side up to shed the rain.", "woodpile", { density: true });
export const BENCH = thing("bench", "bench", "A plank on two stumps.", "bench", { density: false, layer: 2.8 });
export const LILIES = thing("lilies", "water lilies", "Pads as wide as a plate, and one flower that opens at noon.", "lilies", { density: false, layer: 2.1 });
export const STEPPING = thing("stepping", "stepping stones", "Flat stones, a stride apart, set by somebody who wanted dry feet.", "stepping_stones", { density: false, layer: 2.1 });
export const MUSHROOMS = thing("mushrooms", "mushrooms", "Brown caps in the leaf mould. The colony eats some kinds. Not this kind.", "mushrooms", { density: false, layer: 2.6 });
export const BASKET = thing("basket", "wicker basket", "Split willow, woven on a winter evening.", "basket", { density: false });
export const SUNDIAL = thing("sundial", "sundial", "A bronze blade on a stone drum. Verdance's day is forty minutes long by it: the dial was cut for Earth.", "sundial", { density: true });

// ---- the land's bookkeeping ----
const N = PLANET_SIZE + 2;
/** What the builder remembers of the land as it draws: where nothing may grow, and where trees stand back from */
export class Land {
  private readonly bare = new Uint8Array(N * N);
  constructor(readonly g: PlanetGrid, readonly seed: number) {}
  private i(x: number, y: number) {
    return y * N + x;
  }
  /** Nothing is scattered here: 1 keeps trees off, 2 keeps everything off */
  keep(x: number, y: number, how = 2, r = 0) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (!this.g.inside(x + dx, y + dy)) continue;
        const k = this.i(x + dx, y + dy);
        const want = dx === 0 && dy === 0 ? how : Math.min(how, 1);
        if (this.bare[k] < want) this.bare[k] = want;
      }
    }
  }
  /** A rectangle kept: all of it bare, and trees a margin further off (they are four tiles tall) */
  keepBox(x0: number, y0: number, w: number, h: number, margin = 2) {
    for (let y = y0 - margin - 2; y < y0 + h + margin; y++) {
      for (let x = x0 - margin; x < x0 + w + margin; x++) {
        if (!this.g.inside(x, y)) continue;
        const inside = x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
        const k = this.i(x, y);
        if (this.bare[k] < (inside ? 2 : 1)) this.bare[k] = inside ? 2 : 1;
      }
    }
  }
  kept(x: number, y: number) {
    return this.bare[this.i(x, y)];
  }
  put(x: number, y: number, ...objs: Obj[]) {
    for (const ob of objs) typeof ob === "string" ? this.g.add(x, y, ob) : this.g.add(x, y, ob.type, ob.vars);
    this.keep(x, y, 2, 1);
  }

  /** A patch of ground cleared for something built: wild ground in place of rock and water, nothing standing on it */
  clear(x0: number, y0: number, w: number, h: number, floor: string | ((x: number, y: number) => string), margin = 1) {
    for (let y = y0 - margin; y < y0 + h + margin; y++) {
      for (let x = x0 - margin; x < x0 + w + margin; x++) {
        if (!this.g.inside(x, y) || x < 4 || y < 4 || x > PLANET_SIZE - 3 || y > PLANET_SIZE - 3) continue;
        this.g.clearObjs(x, y);
        this.g.setTurf(x, y, typeof floor === "string" ? floor : floor(x, y));
        this.g.setArea(x, y, OUT);
      }
    }
    this.keepBox(x0, y0, w, h, margin + 1);
  }

  /** A way from point to point that wanders a little: over water it is whatever `over` makes of it, through rock it
   *  cuts a pass, and it leaves anything built alone. `width` 1 or 2 */
  road(points: [number, number][], floor: string, opts: { width?: number; wobble?: number; over?: (x: number, y: number) => void; alt?: string } = {}) {
    const width = opts.width ?? 1;
    const wob = opts.wobble ?? 0;
    const lay = (x: number, y: number) => {
      const t = this.g.getTurf(x, y);
      if (!t || x < 4 || y < 4 || x > PLANET_SIZE - 3 || y > PLANET_SIZE - 3) return;
      if (isWater(t)) return opts.over?.(x, y);
      const rock = t.startsWith("/turf/closed/mineral");
      if (!isLand(t) && !rock) return;
      if (t === COBBLE && floor !== COBBLE) return;
      if (this.g.objsAt(x, y).some((a) => !a.type.startsWith("/obj/structure/flora"))) return;
      this.g.clearObjs(x, y);
      this.g.setTurf(x, y, floor, opts.alt && fbm(x, y, 2, this.seed + 61) > 0.62 ? { iconState: opts.alt } : undefined);
      this.g.setArea(x, y, OUT);
      this.keep(x, y, 2, 1);
    };
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
      let px = ax;
      let py = ay;
      for (let s = 0; s <= n; s++) {
        const t = n ? s / n : 0;
        const ease = Math.sin(Math.PI * t);
        // The wobble is across the way it is going, and dies away at both ends so the ends meet what they join
        const across = (fbm(ax + s * 0.5, ay + i * 7, 6, this.seed + 33) - 0.5) * 2 * wob * ease;
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const x = Math.round(ax + (bx - ax) * t + (-(by - ay) / len) * across);
        const y = Math.round(ay + (by - ay) * t + ((bx - ax) / len) * across);
        // No diagonal steps: a body can't squeeze between two corners
        if (x !== px && y !== py) lay(x, py);
        lay(x, y);
        if (width > 1) {
          lay(x + 1, y);
          lay(x, y + 1);
          lay(x + 1, y + 1);
        }
        px = x;
        py = y;
      }
    }
  }

  /** A run of fence or hedge through these corners: each piece takes the shape its neighbours give it. Gates are
   *  left out of the run at the points given */
  fence(corners: [number, number][], opts: { gates?: [number, number][]; hedge?: boolean; skip?: (x: number, y: number) => boolean } = {}) {
    const at = new Set<string>();
    const gates = new Map<string, boolean>();
    for (const [x, y] of opts.gates ?? []) gates.set(`${x},${y}`, true);
    for (let i = 0; i + 1 < corners.length; i++) {
      const [ax, ay] = corners[i];
      const [bx, by] = corners[i + 1];
      const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
      for (let s = 0; s <= n; s++) at.add(`${ax + Math.sign(bx - ax) * s},${ay + Math.sign(by - ay) * s}`);
    }
    for (const k of at) {
      const [x, y] = k.split(",").map(Number);
      const t = this.g.getTurf(x, y) ?? "";
      if (opts.skip?.(x, y) || t.startsWith("/turf/closed")) continue;
      const has = (dx: number, dy: number) => at.has(`${x + dx},${y + dy}`);
      this.g.clearObjs(x, y);
      this.keep(x, y, 2, 1);
      if (gates.has(k)) {
        this.g.add(x, y, GATE, { dir: has(1, 0) || has(-1, 0) ? SOUTH : EAST });
        continue;
      }
      if (opts.hedge) {
        this.g.add(x, y, HEDGE);
        continue;
      }
      const dirs = (has(0, 1) ? "n" : "") + (has(0, -1) ? "s" : "") + (has(1, 0) ? "e" : "") + (has(-1, 0) ? "w" : "");
      this.g.add(x, y, RAIL, { iconState: dirs ? `rail_${dirs}` : "rail_post" });
    }
  }
}

/** The four ways, for whoever needs them */
export const WAYS: [number, number, number][] = [[NORTH, 0, 1], [SOUTH, 0, -1], [EAST, 1, 0], [WEST, -1, 0]];
