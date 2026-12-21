// What the frontier puts on Lavaland (a departure, docs/2026-12-21-frontier.md): five survey markers and up to eight
// things to log. Its level is the original's map with ruins, rivers and caves nobody knows beforehand, so everything
// here is looked for once those are done: ground is what can be walked to from the docks, each marker goes to a place
// that means something (the outpost's road, a bank of the lava, a ruin's door, a tendril, and as far out as anybody
// can get), and gets a small plaza cut out of the rock round it with beacons at the corners. The one thing added is a
// pillar of the Builders, because the story the other four worlds tell started here.
import { world } from "../../engine/world";
import { ChangeTurfFlag, type Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { info, warn } from "../../log";
import { ruinLandmarks } from "../ruins";
import { DockingPort } from "../shuttle/shuttle";
import { Mineral } from "../turfs/turfs";
import { isFrontier } from "./mode";
import { DISCOVERY, SURVEY_MARKER } from "./parts";

const WILDS = "/area/lavaland/surface/outdoors";
const DEADLY = ["/turf/open/lava", "/turf/open/chasm", "/turf/open/space"];
const PILLAR = "/obj/structure/builders_pillar/verdance";

/** What each ruin is called on a survey, and what a naturalist makes of it: best first, since only three are logged.
 *  `road` names the marker on the way to one */
const RUINS: Record<string, { road: string; title: string; note: string; worth: 5 | 10 }> = {
  hierophant: { road: "Hierophant's Door", title: "The Hierophant's Floor", worth: 10, note: "The metal tiles are pale stone underneath, cut to the same measure as the ring on Verdance. Whatever keeps this floor was set to keep it clear, and it has not been told that the work is over." },
  ratvar: { road: "Dead God's Rest", title: "The Dead God", worth: 10, note: "Brass, and older than the ash it lies in. It fell from a long way up, and the crater points back towards the star, not away from it." },
  "seed-vault": { road: "Seed Vault", title: "The Seed Vault", worth: 10, note: "The seeds are from no world anybody has charted, except one wheat, which grows wild on Verdance and nowhere else. This is where the green world was packed." },
  "ash-walker": { road: "Walkers' Nest", title: "The Ash Walkers' Nest", worth: 10, note: "They breathe this air because something changed their grandparents to do it, and they know it. They call the ones who did it the Quiet Masons, and do not say whether it was a kindness." },
  puzzle: { road: "Puzzle Stone", title: "The Sliding Stone", worth: 10, note: "Tiles in a frame, meant to be put in order by somebody with patient hands. The finished picture is four circles round a fifth, and a sixth that does not fit." },
  gaia: { road: "Little Eden", title: "The Patch of Eden", worth: 10, note: "Eleven paces of Verdance, soil and all, alive in the middle of a furnace. It was a trial bed: there are others round it, and they are glass." },
  fountain: { road: "Fountain Hall", title: "The Fountain Hall", worth: 5, note: "Water, on a world with none, rising by itself out of dressed stone. The basin is worn on one side only, as if a very long queue had once stood there." },
  "ufo-crash": { road: "Saucer Field", title: "The Saucer in the Ash", worth: 5, note: "Its crew are the same tall, narrow folk as the sleeper on Isenmark, though these are smaller and in a hurry. They were carrying rubbings of pillars, and one of a pillar nobody has found." },
  "golem-ship": { road: "Golem Yard", title: "The Free Golems' Ship", worth: 5, note: "People of stone, who say they were hands before they were people. They will not go near a Builders' pillar, and ask you politely not to either." },
  greed: { road: "Greed's Door", title: "The Ruin of Greed", worth: 5, note: "A gaming hall for one, still paying out. The chairs were made for hands that could not have held the cards." },
  pride: { road: "Pride's Door", title: "The Ruin of Pride", worth: 5, note: "Mirrors, in a house with no other furniture. The oldest scratches on the glass are on the inside." },
  envy: { road: "Envy's Door", title: "The Ruin of Envy", worth: 5, note: "Somebody lined a room with other people's faces and sat down to choose. The knife is clean, which is the worst thing about it." },
  gluttony: { road: "Gluttony's Door", title: "The Ruin of Gluttony", worth: 5, note: "The walls have grown in to fit whoever lived here. A larder on Isenmark could have fed a people for an age, and this one was emptied by a single guest." },
  sloth: { road: "Sloth's Door", title: "The Ruin of Sloth", worth: 5, note: "A long hall, and no footprints past the middle. There is a bed at the end of it, still made." },
  cultaltar: { road: "Red Altar", title: "The Summoning Ground", worth: 5, note: "Fresh blood on an old floor. The people who drew this copied the circles from a pillar and got the middle one wrong." },
  "wishgranter-cube": { road: "Wishing Cube", title: "The Wishing Cube", worth: 5, note: "It offers, and it does not say what it is owed. The bones round it all face away." },
  "dorf-man": { road: "Blocky Gate", title: "The Blocky Portal", worth: 5, note: "A door frame of square stones, with pictures moving in it a few colours at a time. Small bearded people are digging on the other side, and they look busy." },
  blooddrunk: { road: "Huntsman's Stones", title: "The Hunter's Stones", worth: 5, note: "Paving laid in a pattern that is nearly a circle, and one man who has walked it until he forgot why. He was a miner here, by his badge, and it was not long ago." },
  "biodome-winter": { road: "Winter Dome", title: "The Winter Dome", worth: 5, note: "Snow kept under glass on a world of fire, for the pleasure of officers. The pines are Isenmark pines, and somebody must have gone there for them before there were charts." },
  "biodome-beach": { road: "Beach Dome", title: "The Beach Dome", worth: 5, note: "A tide, a bar, and a painted horizon, in a bubble of good air. The sand has orange grains in it." },
  "biodome-clown": { road: "Clown Dome", title: "The Clown Dome", worth: 5, note: "A whole habitat dressed in banana yellow, and wired to honk. Its builders meant it with all their hearts." },
  "lava-base": { road: "Quiet Base", title: "A Base Nobody Admits To", worth: 5, note: "Unmarked, manned, and drawing more power than any outpost needs. They are breeding something in there, in the same shape as Vesper's crystal sickness." },
  "xeno-nest": { road: "Resin Hollow", title: "The Hive in the Rock", worth: 5, note: "Resin over stone, warm and faintly moving. The queen chose the one cavern where no lava has ever run." },
  swarmerboss: { road: "Shuttle Wreck", title: "The Eaten Shuttle", worth: 5, note: "It did not crash so much as get taken apart on the way down. Every bolt has been sorted by size." },
  hermitcave: { road: "Hermit's Cave", title: "The Shelter in the Ash", worth: 5, note: "A bed, a lamp, a garden in a tray, and one careful person's tally of the storms. The gaps between them were getting shorter." },
  survivalcapsule: { road: "Capsule Row", title: "The Failed Capsules", worth: 5, note: "Shelters that opened as they should and shut as they should not. The ash inside is as deep as the ash outside." },
  ripley: { road: "Broken Loader", title: "The Abandoned Ripley", worth: 5, note: "The hatch was opened from inside, and the tracks of its pilot go twenty paces, unhurried, and stop. Nothing has disturbed the ash since." },
  pizza: { road: "Party Ground", title: "The Birthday Party", worth: 5, note: "Paper hats, a cake, and a floor from somebody's house with the edges cut like cheese. Bluespace set it down here entire, and nobody has the heart to clear the table." },
};

const isWild = (T: Turf) => T.area.type === WILDS || T.area.type.startsWith(`${WILDS}/`);
const deadly = (T: Turf) => DEADLY.some((d) => T.isType(d));
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const isDoor = (a: Atom) => a.isType("/obj/machinery/door") || a.isType("/obj/structure/mineral_door");
const open = (T: Turf) => !T.density && !deadly(T) && !T.contents.some((a) => a.density && !a.isType("/mob") && !isDoor(a));

class Wastes {
  /** Everything that can be walked to from a dock */
  readonly reached = new Set<Turf>();
  /** Of that, bare ground in the wilds with bare ground all round it, where no shuttle lands */
  readonly ground: Turf[] = [];
  readonly docks: DockingPort[];
  readonly marks: Turf[] = [];
  readonly finds: Turf[] = [];
  private readonly beasts: Atom[] = [];

  constructor(readonly z: number) {
    this.docks = [...world.instancesOf(DockingPort)].filter((D) => D.z === z && D.isType("/obj/docking_port/stationary"));
    const queue: Turf[] = [];
    const reach = (T: Turf | null) => {
      if (!T || this.reached.has(T) || !open(T)) return;
      this.reached.add(T);
      queue.push(T);
    };
    for (const D of this.docks) for (const T of this.around(D, 1)) reach(T);
    for (let i = 0; i < queue.length; i++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) reach(world.turfAt(queue[i].x + dx, queue[i].y + dy, z));
    const berths = this.docks.map((D) => D.returnCoords());
    const berth = (T: Turf) => berths.some(([ax, ay, bx, by]) => T.x >= Math.min(ax, bx) - 2 && T.x <= Math.max(ax, bx) + 2 && T.y >= Math.min(ay, by) - 2 && T.y <= Math.max(ay, by) + 2);
    for (const T of this.reached) {
      for (const a of T.contents) if (a.isType("/mob/living/simple_animal/hostile/megafauna") || a.isType("/obj/structure/spawner")) this.beasts.push(a);
      if (isWild(T) && !T.contents.some((a) => a.isType("/obj")) && !berth(T) && this.around(T, 1).every((N) => this.reached.has(N) && isWild(N))) this.ground.push(T);
    }
  }
  around(at: { x: number; y: number }, r: number): Turf[] {
    const out: Turf[] = [];
    for (let y = at.y - r; y <= at.y + r; y++) {
      for (let x = at.x - r; x <= at.x + r; x++) {
        const T = world.turfAt(x, y, this.z);
        if (T) out.push(T);
      }
    }
    return out;
  }
  /** The ground this likes most, and as far from what has been chosen already as it can be: `like` is null for ground
   *  that won't do. What it asks for comes first, and the distance gives way if it must */
  choose(like: (T: Turf) => number | null, from: Turf[], apart: number, quiet = 8): Turf | null {
    for (let d = apart; d >= 6; d *= 0.7) {
      let best: Turf | null = null;
      let most = -Infinity;
      for (const T of this.ground) {
        const near = from.reduce((n, F) => Math.min(n, far(T, F)), Infinity);
        if (near < d || this.beasts.some((b) => far(b, T) < quiet)) continue;
        const v = like(T);
        if (v !== null && v > most) [most, best] = [v, T];
      }
      if (best) return best;
    }
    return null;
  }
  /** The nearest place to stand to something, no further off than this */
  beside(at: { x: number; y: number }, reach: number): Turf | null {
    return this.around(at, reach).filter((T) => this.reached.has(T)).sort((a, b) => far(a, at) - far(b, at))[0] ?? null;
  }
  lava(T: Turf, r: number) {
    return this.around(T, r).filter((N) => N.isType("/turf/open/lava")).length;
  }

  mark(name: string, pays: string, T: Turf) {
    this.marks.push(T);
    // The plaza: the rock taken off a round of ground, what grows on it cleared, and a beacon at each corner
    for (const N of this.around(T, 3)) {
      if (far(N, T) > 3.2 || !isWild(N)) continue;
      if (N instanceof Mineral) N.changeTurf(N.turfType, undefined, ChangeTurfFlag.IgnoreAir, Array.isArray(N.baseturfs) ? [...N.baseturfs] : N.baseturfs);
      else for (const a of [...N.contents]) if (a.isType("/obj/structure/flora")) a.qdel();
    }
    const at = world.turfAt(T.x, T.y, this.z)!;
    world.spawn(SURVEY_MARKER, at, { markerName: name, pays });
    for (const [dx, dy] of [[2, 2], [-2, 2], [2, -2], [-2, -2]]) {
      const C = world.turfAt(T.x + dx, T.y + dy, this.z);
      if (C && isWild(C) && open(C) && !C.contents.some((a) => a.isType("/obj"))) world.spawn("/obj/structure/marker_beacon", C, { name: "survey beacon", desc: "One of four, set square round a survey marker so that it can be found in an ash storm." });
    }
  }
  log(title: string, note: string, worth: number, T: Turf | null) {
    if (!T) return;
    this.finds.push(T);
    world.spawn(DISCOVERY, T, { title, note, worth });
  }
}

/** The markers and discoveries of Lavaland's level, once its ruins, rivers and caves are there */
export function placeLavalandMarks(z: number) {
  if (!isFrontier()) return;
  const W = new Wastes(z);
  const base = W.docks.find((D) => D.isType("/obj/docking_port/stationary") && D.mapId === "lavaland_common_away") ?? W.docks[0];
  if (!base || !W.ground.length) return warn("frontier: no ground on Lavaland to put a marker on");
  const ruins = ruinLandmarks.filter((L) => !L.destroyed && L.z === z && L.ruinTemplate && RUINS[L.ruinTemplate.id]).map((L) => {
    const t = L.ruinTemplate!;
    return { L, half: Math.ceil(Math.max(t.w, t.h) / 2), says: RUINS[t.id] };
  });
  const order = Object.values(RUINS);
  ruins.sort((a, b) => order.indexOf(a.says) - order.indexOf(b.says));
  const tendrils = [...W.reached].flatMap((T) => W.around(T, 1).flatMap((N) => N.contents.filter((a) => a.isType("/obj/structure/spawner/lavaland"))));

  // ---- the markers ----
  const { marks } = W;
  /** A place for a marker, or the emptiest ground left if there is nothing of the kind this round */
  const place = (name: string, pays: string, like: (T: Turf) => number | null, plain: string, apart = 45, quiet = 8) => {
    const T = W.choose(like, marks, apart, quiet);
    if (T) return W.mark(name, pays, T);
    const other = W.choose((O) => marks.reduce((n, M) => Math.min(n, far(O, M)), 999), marks, apart, quiet);
    if (other) W.mark(plain, pays, other);
    else warn(`frontier: nowhere on Lavaland for ${name}`);
  };
  place("Outpost Road", "ore", (T) => (far(T, base) > 60 ? null : -Math.abs(far(T, base) - 24)), "Outpost Road");
  const furthest = (T: Turf) => far(T, base);
  place("Far Ash", "ore", furthest, "Far Ash", 60);
  const heart = marks[1] ?? marks[0];
  let wanted: (typeof ruins)[number] | undefined;
  const byRuin = (r: (typeof ruins)[number]) => (T: Turf) => {
    const d = Math.max(Math.abs(T.x - r.L.x), Math.abs(T.y - r.L.y)) - r.half;
    return d < 2 || d > 9 ? null : -d;
  };
  for (const r of ruins) if (!wanted && W.ground.some((T) => byRuin(r)(T) !== null && marks.every((M) => far(M, T) > 30))) wanted = r;
  place(wanted?.says.road ?? "", "science", wanted ? byRuin(wanted) : () => null, "Cinder Flat", 30);
  place("Tendril Verge", "credits", (T) => {
    const d = tendrils.reduce((n, S) => Math.min(n, far(S, T)), 999);
    return d < 9 || d > 18 ? null : -d;
  }, "Bone Shelf", 30);
  place("Slag Bank", "fuel", (T) => {
    const n = W.lava(T, 4);
    return n < 4 || W.lava(T, 1) ? null : Math.min(n, 20) + Math.min(60, marks.reduce((m, M) => Math.min(m, far(M, T)), 999)) / 4;
  }, "Black Sill", 30);

  // ---- the discoveries ----
  // The pillar: near the furthest marker, on ground with room to walk round it
  const P = heart && W.ground.filter((T) => far(T, heart) >= 4 && open(T)).sort((a, b) => far(a, heart) - far(b, heart))[0];
  if (P) {
    world.spawn(PILLAR, P, { name: "black pillar", desc: "A pillar of black glass, or of something that was stone before it was hot. Four circles are cut into it round a fifth. There was a sixth, outside the others, and it has been hacked away.", color: "#7d5a58" });
    W.log("The Pillar That Was Struck Out", "Here are the four worlds and the lamp among them, and a sixth circle, chiselled off by whoever cut the rest. This is the quarry: they burned one world to its bones to make bread, rest, breath and sight for the others, and could not bear to leave it on the drawing.", 20, world.turfAt(P.x, P.y - 1, z));
  }
  const S = tendrils.sort((a, b) => far(a, base) - far(b, base)).find((a) => W.beside(a, 2));
  if (S) W.log("A Necropolis Tendril", "It is a root, and it grows downward from the surface, not up to it. Cut one and the ground closes as if relieved, and somewhere far off another one stirs.", 10, W.beside(S, 2));
  let ruined = 0;
  for (const r of ruins) {
    if (ruined === 3) break;
    const T = W.beside(r.L, r.half + 2);
    if (!T) continue;
    ruined++;
    W.log(r.says.title, r.says.note, r.says.worth, T);
  }
  const apart = () => [...W.finds, ...marks];
  W.log("A River of Rock", "The lava runs in beds too straight and too evenly deep to have cut them itself. They are races, as at a mill, and there were wheels in them once.", 5, W.choose((T) => (W.lava(T, 2) ? W.lava(T, 4) : null), apart(), 40));
  W.log("What Grows in Ash", "Leaf, cap and stem, five kinds of plant that live on nothing but heat and fallout. Four are a gardener's failures, and the fifth has forgiven everybody and is good to eat.", 5, W.choose((T) => W.around(T, 2).filter((N) => N.contents.some((a) => a.isType("/obj/structure/flora/ash"))).length || null, apart(), 40));
  const quarters = [...W.reached].filter((T) => T.area.type.startsWith("/area/mine/") && !T.contents.some((a) => a.isType("/obj")));
  W.log("The Last Outpost", "Three companies have run this mine and every one of them left it with the lights on. The bunks are numbered in chalk under the paint, in a count that starts long before the first company did.", 5, quarters.sort((a, b) => far(a, base) - far(b, base))[0] ?? null);
  info(`lavaland: ${marks.length} survey markers and ${W.finds.length} discoveries`);
}
