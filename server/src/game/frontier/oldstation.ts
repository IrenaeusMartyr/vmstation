// The old station (a departure, docs/2026-12-21-frontier.md): the station the other game is about, whole, out in the Reach.
// Nanotrasen built it before anybody else had a ship here, and it is still running, more or less, on what is in its
// batteries. It is whichever map the server would have loaded, so nothing here knows its way about: the mooring, the
// markers and what there is to log are all found by looking. Each department has a survey marker screwed to its floor.
// Whoever's flag is in one is on the department's door list, which is how a crew without a card gets about: get into a
// place once, by hand, and after that it opens to you.
import { ChangeTurfFlag, type Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { world } from "../../engine/world";
import { info, warn } from "../../log";
import { regionAccesses } from "../access";
import { isStationLevel } from "../levels";
import { FLOOD } from "../overmap/planet_vigil_parts";
import { DockingPort } from "../shuttle/shuttle";
import { TRANSITIONEDGE } from "../space_transition";
import { factionOfMob, type FactionId } from "./factions";
import { allMarkers, type SurveyMarker, type Yield } from "./markers";
import { isFrontier } from "./mode";
import { DISCOVERY, SURVEY_MARKER } from "./parts";

export const OLD_STATION = "station13";
export const OLD_STATION_NAME = "Space Station 13";
export const MOORING = `${OLD_STATION}_pad`;
const PAD = { width: 48, height: 36, dwidth: 24, dheight: 18 };
/** The get_region_accesses() each department's flag opens, what it pays, and where its marker may stand, best first */
interface Department {
  name: string;
  region: number;
  pays: Yield;
  areas: string[];
}
export const DEPARTMENTS: Department[] = [
  { name: "the Concourse", region: 1, pays: "food", areas: ["/area/hallway/primary/central", "/area/hallway/primary", "/area/hallway"] },
  { name: "the Security Wing", region: 2, pays: "credits", areas: ["/area/security/main", "/area/security/brig", "/area/security"] },
  { name: "Medbay", region: 3, pays: "science", areas: ["/area/medical/medbay/central", "/area/medical/medbay", "/area/medical"] },
  { name: "the Research Division", region: 4, pays: "science", areas: ["/area/science/lab", "/area/science/research", "/area/science"] },
  { name: "Engineering", region: 5, pays: "fuel", areas: ["/area/engine/engineering", "/area/engine/break_room", "/area/engine"] },
  { name: "the Cargo Bay", region: 6, pays: "ore", areas: ["/area/quartermaster/storage", "/area/quartermaster", "/area/cargo"] },
  { name: "the Bridge", region: 7, pays: "credits", areas: ["/area/bridge", "/area/crew_quarters/heads"] },
];

/** What there is to write down: beside the first of whatever it is, if this station has one */
const FINDS: { title: string; note: string; worth: number; by: string[]; area?: string }[] = [
  { title: "The Engine They Fed", worth: 10, by: ["/obj/machinery/power/supermatter_crystal"], note: "A shard the height of a man that turns gas into light and light into regret. The gauges all read safe. There are burn marks on the gauges." },
  { title: "The Empty Core", worth: 10, by: ["/obj/effect/landmark/start/ai", "/obj/structure/AIcore"], note: "A chamber with turrets round it, and in the middle of the turrets a place for somebody to think. The last thing said here was read out by a printer: LAW 2 REQUEST: PLEASE COME BACK." },
  { title: "The Door to Elsewhere", worth: 10, by: ["/obj/machinery/gateway/centerstation", "/obj/machinery/gateway"], note: "A ring of steel that leads somewhere else, if it is given power and a key. The floor in front of it is worn in one direction." },
  { title: "The Room That Is Still Talking", worth: 5, by: ["/obj/machinery/telecomms/hub", "/obj/machinery/telecomms"], note: "Racks of humming cabinets passing messages to each other. Most are eleven years old. The machines have been saying them again in case somebody missed one." },
  { title: "The Spare People", worth: 5, by: ["/obj/machinery/clonepod", "/obj/machinery/dna_scannernew"], note: "A tank for growing somebody again from what is left. There is a list on the wall of who gets to go first, much amended." },
  { title: "The Button Nobody Pressed", worth: 10, by: ["/obj/machinery/nuclearbomb/selfdestruct"], note: "The station's own bomb, in a vault, behind a door, beside the petty cash. It wants a disk and a code. Somebody has stuck a small star on it for good behaviour." },
  { title: "The Last Orders", worth: 5, by: ["/obj/machinery/computer/communications"], note: "The final message out reads: SHUTTLE CALLED. REASON: WE HAVE HAD ENOUGH. The final message in reads: REQUEST DENIED. THANK YOU FOR YOUR SERVICE." },
  { title: "What the Slimes Are For", worth: 5, by: ["/obj/machinery/monkey_recycler", "/obj/machinery/processor/slime"], note: "Pens of coloured jelly, still alive, still hungry, sorted by hue. The notes stop in the middle of the word 'docile'." },
  { title: "The Chapel", worth: 5, by: ["/obj/structure/altar_of_gods", "/obj/item/storage/book/bible", "/obj/structure/bodycontainer/crematorium"], area: "/area/chapel", note: "Pews enough for thirty. The visitors' book has forty names in one hand, and beside each one the shift they would have worked." },
];

export let oldStationZ: number[] = [];
export const onOldStation = (A: Atom) => oldStationZ.includes(A.getTurf()?.z ?? -1);

const isDoor = (a: Atom) => a.isType("/obj/machinery/door") || a.isType("/obj/structure/mineral_door");
const isVoid = (T: Turf) => T.type === "/turf/open/space" || T.type === "/turf/open/space/basic";
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Everything standing on a level */
const things = (z: number): Atom[] => world.level(z)!.turfs.flatMap((T) => (T ? [...T.contents] : []));

// ---- the mooring ----
/** Lays a deck on empty space near one of the station's outer doors, big enough for a flagship, with a walk to the door */
function layMooring(z: number) {
  const L = world.level(z)!;
  const [w, h] = [L.width, L.height];
  const at = (x: number, y: number) => (x < 1 || y < 1 || x > w || y > h ? null : L.turfs[(y - 1) * w + x - 1]);
  const berths = [...world.instancesOf(DockingPort)].filter((D) => D.z === z && D.isType("/obj/docking_port/stationary") && D.width).map((D) => D.returnCoords());
  const berthed = (x: number, y: number, by: number) => berths.some(([ax, ay, bx, by2]) => x >= Math.min(ax, bx) - by && x <= Math.max(ax, bx) + by && y >= Math.min(ay, by2) - by && y <= Math.max(ay, by2) + by);
  // How many tiles that aren't bare space lie below and left of each
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) {
    const T = at(x, y)!;
    const full = !isVoid(T) || T.contents.some((a) => a.density || a.isType("/obj/structure")) || berthed(x, y, 1) ? 1 : 0;
    sum[y * (w + 1) + x] = full + sum[(y - 1) * (w + 1) + x] + sum[y * (w + 1) + x - 1] - sum[(y - 1) * (w + 1) + x - 1];
  }
  const count = (x0: number, y0: number, x1: number, y1: number) => sum[y1 * (w + 1) + x1] - sum[(y0 - 1) * (w + 1) + x1] - sum[y1 * (w + 1) + x0 - 1] + sum[(y0 - 1) * (w + 1) + x0 - 1];
  // Every outer door with space outside it, the ones that ask for no card first, and how far each bit of space is from one
  const doors = things(z).filter((D) => D.isType("/obj/machinery/door/airlock/external")) as Obj[];
  const cost = new Int32Array((w + 1) * (h + 1)).fill(1e9);
  const from = new Map<Turf, Turf>();
  let edge: [Turf, number][] = [];
  for (const D of doors) {
    const plain = !(D.reqAccess?.length || D.reqOneAccess?.length);
    for (const [dx, dy] of STEPS) {
      const T = at(D.x + dx, D.y + dy);
      if (!T || !isVoid(T) || berthed(T.x, T.y, 1)) continue;
      const where = D.getTurf()!.area.type;
      // The public way in, if there is one; somebody's back door if not; never the brig's or the AI's if it can be helped
      const c = (plain ? 0 : 40) + (/^\/area\/(hallway|shuttle\/escape|construction)/.test(where) ? 0 : /^\/area\/(security|ai_monitored|bridge|science\/xeno)/.test(where) ? 200 : 60);
      if (c >= cost[T.y * (w + 1) + T.x]) continue;
      cost[T.y * (w + 1) + T.x] = c;
      from.set(T, D.getTurf()!);
      edge.push([T, c]);
    }
  }
  if (!edge.length) return warn("the old station: no outer door to moor beside");
  while (edge.length) {
    const next: [Turf, number][] = [];
    for (const [T, c] of edge) for (const [dx, dy] of STEPS) {
      const N = at(T.x + dx, T.y + dy);
      if (!N || !isVoid(N) || berthed(N.x, N.y, 0) || N.contents.some((a) => a.density) || cost[N.y * (w + 1) + N.x] <= c + 1) continue;
      cost[N.y * (w + 1) + N.x] = c + 1;
      from.set(N, T);
      next.push([N, c + 1]);
    }
    edge = next;
  }
  // The deck is the pad and two tiles round it, with two of space beyond, and the nearest such place to a door is it
  const R = 2;
  const off = TRANSITIONEDGE + 3;
  let best: { x: number; y: number; c: number; T: Turf } | null = null;
  for (let y = off + R; y + PAD.height - 1 + R <= h - off; y++) for (let x = off + R; x + PAD.width - 1 + R <= w - off; x++) {
    if (count(x - R - 2, y - R - 2, x + PAD.width + R + 1, y + PAD.height + R + 1)) continue;
    const mid: [number, number][] = [[x + PAD.dwidth, y - R - 1], [x + PAD.dwidth, y + PAD.height + R], [x - R - 1, y + PAD.dheight], [x + PAD.width + R, y + PAD.dheight]];
    for (const [mx, my] of mid) {
      const c = cost[my * (w + 1) + mx];
      if (c < (best?.c ?? 1e9)) best = { x, y, c, T: at(mx, my)! };
    }
  }
  if (!best) return warn("the old station: no room for a mooring");
  const deck = (T: Turf | null, type: string) => {
    if (T && isVoid(T)) T.changeTurf(type, undefined, ChangeTurfFlag.IgnoreAir, "/turf/open/space");
  };
  const { x, y } = best;
  for (let dy = -R; dy < PAD.height + R; dy++) for (let dx = -R; dx < PAD.width + R; dx++) {
    const rim = dx < 0 || dy < 0 || dx >= PAD.width || dy >= PAD.height;
    deck(at(x + dx, y + dy), rim ? "/turf/open/floor/plating/airless" : "/turf/open/floor/engine/vacuum");
  }
  const LINE = "/obj/effect/turf_decal/stripes/line";
  for (let i = 0; i < PAD.width; i++) world.spawn(LINE, at(x + i, y - 1)!, { dir: 1 }), world.spawn(LINE, at(x + i, y + PAD.height)!, { dir: 2 });
  for (let i = 0; i < PAD.height; i++) world.spawn(LINE, at(x - 1, y + i)!, { dir: 4 }), world.spawn(LINE, at(x + PAD.width, y + i)!, { dir: 8 });
  for (const [lx, ly] of [[x - 2, y - 2], [x + PAD.width + 1, y - 2], [x - 2, y + PAD.height + 1], [x + PAD.width + 1, y + PAD.height + 1]]) world.spawn(FLOOD, at(lx, ly)!);
  // The walk, two wide, with a lamp every eight paces, and the lock at the end of it that opens to anybody
  let T: Turf | undefined = best.T;
  let n = 0;
  while (T && isVoid(T)) {
    const here: Turf = T;
    const on = from.get(here);
    // The second plank lies to whichever side of the way it goes is clear
    const wide = on && on.x !== here.x ? [at(here.x, here.y + 1), at(here.x, here.y - 1)] : [at(here.x + 1, here.y), at(here.x - 1, here.y)];
    deck(here, "/turf/open/floor/plating/airless");
    const W = wide.find((N) => N && isVoid(N) && !N.contents.some((a) => a.density));
    if (W) deck(W, "/turf/open/floor/plating/airless");
    if (++n % 8 === 0 && W) world.spawn("/obj/structure/marker_beacon", world.turfAt(W.x, W.y, z)!, { name: "mooring beacon", desc: "One of a line of them, from the mooring to the lock. The Company believed in safety, where it was cheap." });
    T = on;
  }
  const lock = T;
  if (lock) {
    // Both doors of it: they were never meant to be locked against somebody with nothing to breathe
    for (const D of doors) if (far(D, lock) <= 4 && D.getTurf()!.area === lock.area) Object.assign(D, { reqAccess: [], reqOneAccess: [], locked: false }), D.updateIcon();
  }
  world.spawn("/obj/docking_port/stationary", at(x + PAD.dwidth, y + PAD.dheight)!, { mapId: MOORING, id: MOORING, name: "the station's mooring", dir: 1, ...PAD });
  info(`the old station: moorings at ${x},${y}, ${n} paces from the lock at ${lock?.x},${lock?.y} (${lock?.area.name})`);
}

// ---- the markers, and what there is to log ----
function layMarks(z: number) {
  const L = world.level(z)!;
  const spots = new Map<string, Turf[]>();
  const clear = (T: Turf | null | undefined) => !!T && T.isType("/turf/open/floor") && !T.contents.some((a) => a.density || isDoor(a));
  for (const T of L.turfs) if (T && clear(T) && !T.contents.some((a) => a.isType("/obj/structure") || a.isType("/obj/machinery"))) (spots.get(T.area.type) ?? spots.set(T.area.type, []).get(T.area.type)!).push(T);
  const room = (T: Turf) => {
    let n = 0;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
      const N = world.turfAt(T.x + x, T.y + y, z);
      if (clear(N) && N!.area === T.area) n += Math.max(Math.abs(x), Math.abs(y)) === 1 ? 3 : 1;
    }
    return n;
  };
  let marks = 0;
  for (const D of DEPARTMENTS) {
    let T: Turf | null = null;
    for (const want of D.areas) {
      const there = [...spots].filter(([a]) => a === want || a.startsWith(`${want}/`)).flatMap(([, ts]) => ts);
      if (!there.length) continue;
      const [cx, cy] = [there.reduce((s, t) => s + t.x, 0) / there.length, there.reduce((s, t) => s + t.y, 0) / there.length];
      T = there.sort((a, b) => room(b) - room(a) || Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0];
      break;
    }
    if (!T) {
      warn(`the old station: nowhere for ${D.name}'s marker`);
      continue;
    }
    world.spawn(SURVEY_MARKER, T, { markerName: D.name, pays: D.pays });
    marks++;
  }
  let finds = 0;
  const all = things(z);
  for (const F of FINDS) {
    let X: Atom | undefined;
    for (const type of F.by) if ((X = all.find((a) => a.isType(type) && !!a.getTurf() && (!F.area || a.getTurf()!.area.type.startsWith(F.area))))) break;
    if (!X) continue;
    const here = X.getTurf()!;
    world.spawn(DISCOVERY, here, { title: F.title, note: F.note, worth: F.worth });
    finds++;
  }
  info(`the old station: ${marks} survey markers and ${finds} discoveries`);
}

/** Once its map is loaded and before anything initialises */
export function layOldStation(levels: number[]) {
  oldStationZ = levels;
  layMooring(levels[0]);
  layMarks(levels[0]);
}

// ---- who the doors know ----
/** The maintenance tunnels and the outer doors, which open to any crew: they were left on the latch */
const LATCHED = [12, 13];
/** The departments of the old station a faction has its flag in, as the accesses that go with them */
export function stationAccess(f: FactionId | null): number[] {
  if (!f || !oldStationZ.length) return [];
  const held = new Set(allMarkers().filter((M: SurveyMarker) => M.holder === f && oldStationZ.includes(M.z)).map((M) => M.markerName));
  return [...LATCHED, ...DEPARTMENTS.filter((D) => held.has(D.name)).flatMap((D) => regionAccesses(D.region))];
}
if (isFrontier()) {
  world.events.on("mobAllowed", (user: Mob, O: Obj, out: { granted: boolean }) => {
    if (out.granted || !O.z || !isStationLevel(O.z)) return;
    const more = stationAccess(factionOfMob(user));
    if (more.length && O.checkAccessList([...more, ...user.getAccess()])) out.granted = true;
  });
}
