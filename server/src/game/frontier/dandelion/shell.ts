// The Dandelion's hull (a departure, docs/2026-12-21-frontier.md): a round head with a street and a ring of rooms about
// a valley, a stem as wide as most ships are long, and two leaves at the foot of it with a hangar in each. The head is
// drawn by its radius and cut into rooms by straight bulkheads; everything else is square.
import { NORTH, SOUTH } from "@vmstation/shared";
import type { Mark } from "./kit";
import { Keel, DIRS, type Spot } from "./kit";
import { o } from "../../overmap/drafting";
import { HARBOUR_DOOR } from "../candlewick_parts";
import { BULKHEAD, FROST, GRASS, HANGARPLATE, HOLDPLATE, HULL, PAVING, PAVING_SEED, PLANTPLATE, SKY, type Room } from "./parts";

export const W = 112;
export const H = 171;
/** The middle of her head, between tiles */
export const MID: Spot = [55.5, 54.5];
const RIM = 55.6;
/** From the middle: the valley, the painted sky, the bulkhead behind it, the street, and then rooms to the hull */
export const RADII = { valley: 38.5, sky: 39.6, inner: 40.6, street: 43.7 };
export const far = (c: number, r: number) => Math.hypot(c - MID[0], r - MID[1]);

const PLATING = "/turf/open/floor/plating";
const DARK = "/turf/open/floor/plasteel/dark";
const PORTHOLE = "/obj/effect/spawner/structure/window/shuttle";

/** The rooms of the rim, clockwise from the bow: which side of her they are on, and where along it they stop */
const NORTHERN: [number, number, Room, string][] = [
  [0, 29, "gun_nw", DARK], [31, 42, "captain", "/turf/open/floor/wood"], [44, 67, "bridge", "/turf/open/floor/mineral/titanium/blue"], [69, 80, "charts", "/turf/open/floor/wood"], [82, 111, "gun_ne", DARK],
];
const EASTERN: [number, number, Room, string][] = [
  [21, 35, "science", "/turf/open/floor/plasteel/white"], [37, 43, "marshal", DARK], [45, 50, "armoury", "/turf/open/floor/vault"], [52, 61, "view", "/turf/open/floor/wood"], [63, 70, "pods", PLATING], [72, 81, "gun_e", DARK],
];
const WESTERN: [number, number, Room, string][] = [
  [21, 26, "surgery", "/turf/open/floor/plasteel/freezer"], [28, 39, "sickbay", "/turf/open/floor/plasteel/white"], [41, 50, "cabins", "/turf/open/floor/wood"], [52, 61, "wake", "/turf/open/floor/wood"], [63, 70, "sensors", PLANTPLATE], [72, 81, "gun_w", DARK],
];
const SOUTHERN: [number, number, Room, string][] = [
  [0, 27, "galley", "/turf/open/floor/plasteel/cafeteria"], [29, 41, "laundry", "/turf/open/floor/plasteel/freezer"], [43, 68, "muster", "/turf/open/floor/wood"], [70, 82, "bunks", "/turf/open/floor/wood"], [84, 111, "shields", PLANTPLATE],
];

export function shell(): Keel {
  const D = new Keel(W, H);
  const inHead = (c: number, r: number) => c >= 0 && r >= 0 && c < W && far(c, r) <= RIM;
  // ---- the head ----
  for (let r = 0; r < 111; r++)
    for (let c = 0; c < W; c++) {
      const d = far(c, r);
      if (d > RIM) continue;
      let hull = false;
      let kerb = false;
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          if (!inHead(c + x, r + y)) hull = true;
          if (far(c + x, r + y) < RADII.street) kerb = true;
        }
      if (d < RADII.valley) D.set(c, r, GRASS, "valley");
      else if (d < RADII.sky) D.set(c, r, SKY, "valley");
      else if (d < RADII.inner) D.set(c, r, BULKHEAD, "street");
      else if (d < RADII.street) D.set(c, r, PAVING, "street", { iconState: `paving_${(c * 7 + r * 13 + ((c * r) % 5)) % 4}` });
      else if (kerb || hull) D.set(c, r, hull ? HULL : BULKHEAD, "street");
      else {
        // Which side of her: the corners belong to the bow and the stern
        const [dc, dr] = [c - MID[0], r - MID[1]];
        const side = r <= 19 || (r <= 20 && Math.abs(dr) > Math.abs(dc)) ? NORTHERN : r >= 83 ? SOUTHERN : r === 20 || r === 82 ? null : dc > 0 ? EASTERN : WESTERN;
        const along = side === NORTHERN || side === SOUTHERN ? c : r;
        const room = side?.find(([a, b]) => along >= a && along <= b);
        if (room) D.set(c, r, room[3], room[2]);
        else D.set(c, r, BULKHEAD, "street");
      }
    }
  // The sky: sixteen tiles of it, over and over, with the hills where somebody standing below would see them
  for (let r = 0; r < 111; r++)
    for (let c = 0; c < W; c++) {
      if (!D.sky(c, r)) continue;
      const low = D.turf(c, r + 1) === GRASS;
      const n = Math.round(((Math.atan2(r - MID[1], c - MID[0]) + Math.PI) / (2 * Math.PI)) * 246);
      D.set(c, r, SKY, undefined, { iconState: `sky_${low ? "lo" : "hi"}_${(low ? c : n) % 16}` });
    }
  // A seed let into the street for each year out
  for (let i = 0; i < 40; i++) {
    const a = ((i + 0.5) / 40) * 2 * Math.PI;
    const [c, r] = [Math.round(MID[0] + 42.1 * Math.cos(a)), Math.round(MID[1] + 42.1 * Math.sin(a))];
    if (D.turf(c, r) === PAVING) D.set(c, r, PAVING_SEED);
  }

  // ---- the stem ----
  const box = (c0: number, r0: number, c1: number, r1: number, floor: string, room: Room, wall = BULKHEAD) => {
    for (let r = r0 - 1; r <= r1 + 1; r++)
      for (let c = c0 - 1; c <= c1 + 1; c++) {
        const inside = c >= c0 && c <= c1 && r >= r0 && r <= r1;
        if (inside) D.set(c, r, floor, room);
        else if (D.space(c, r)) D.set(c, r, wall, room);
      }
  };
  D.fill(37, 107, 74, 169, HULL, "street");
  D.fill(44, 100, 67, 108, "/turf/open/floor/wood", "muster");
  for (let r = 105; r <= 109; r++) for (const c of [43, 68]) D.set(c, r, "/turf/open/floor/wood", "muster");
  box(43, 110, 45, 137, PAVING, "spine_w");
  box(66, 110, 68, 137, PAVING, "spine_e");
  box(47, 110, 64, 124, FROST, "vault");
  box(46, 126, 65, 127, "/turf/open/floor/wood", "crossing");
  box(47, 129, 64, 136, FROST, "seeds");
  box(38, 110, 41, 121, "/turf/open/floor/wood", "library");
  box(38, 123, 41, 129, "/turf/open/floor/mineral/titanium/white", "suits_w");
  box(38, 131, 41, 136, DARK, "brew");
  box(70, 110, 73, 121, "/turf/open/floor/wood", "registry");
  box(70, 123, 73, 129, "/turf/open/floor/mineral/titanium/white", "suits_e");
  box(70, 131, 73, 136, "/turf/open/floor/wood", "classroom");
  box(38, 138, 73, 153, HOLDPLATE, "hold");
  box(38, 155, 46, 162, PLANTPLATE, "air");
  box(48, 155, 63, 162, PLANTPLATE, "reactor");
  box(65, 155, 73, 162, PLANTPLATE, "workshop");
  // Three engine rooms, and ten thrusters across the end of each
  for (const [a, b] of [[38, 48], [50, 61], [63, 73]]) box(a, 164, b, 168, PLATING, "engines");
  // Where bulkhead meets hull on the outside it is hull
  for (let r = 107; r <= 169; r++) for (const c of [37, 74]) if (D.wall(c, r)) D.set(c, r, HULL);
  for (let c = 37; c <= 74; c++) D.set(c, 169, HULL, "engines").set(c, 170, "/turf/template_noop");

  // ---- the leaves: a hangar in each ----
  for (const [a, b, room, door] of [[8, 37, "hangar1", 8], [74, 103, "hangar2", 103]] as [number, number, Room, number][]) {
    for (let r = 140; r <= 168; r++)
      for (let c = a; c <= b; c++) {
        // The outer corners are cut off
        const out = room === "hangar1" ? c - a : b - c;
        const cut = 5 - Math.min(r - 140, 168 - r);
        if (out < cut) continue;
        const edge = r === 140 || r === 168 || out === 0 || out === cut;
        const inner = room === "hangar1" ? c === b : c === a;
        if (inner) D.set(c, r, HULL, "hold");
        else D.set(c, r, edge ? HULL : HANGARPLATE, room, edge ? undefined : { iconState: `hangar_${(c * 3 + r * 5) % 2}` });
      }
    for (let r = 146; r <= 162; r++) D.set(door, r, HARBOUR_DOOR, room);
  }

  // ---- the mooring arms: a wall, a passage, a wall ----
  for (let c = 27; c <= 36; c++) D.set(c, 125, HULL, "suits_w").set(c, 127, HULL, "suits_w").set(c, 126, PLATING, "suits_w");
  for (let c = 75; c <= 77; c++) D.set(c, 125, HULL, "suits_e").set(c, 127, HULL, "suits_e").set(c, 126, PLATING, "suits_e");
  return D;
}

/** Portholes along a hull: where it runs straight, with a floor inside it and nothing outside */
export function portholes(D: Keel, rooms: Partial<Record<Room, "wide" | "some">>, solid: (c: number, r: number) => boolean) {
  const cut: Spot[] = [];
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      if (D.turf(c, r) !== HULL || solid(c, r)) continue;
      for (const [, dc, dr] of DIRS) {
        if (!D.space(c - dc, r - dr) || D.wall(c + dc, r + dr) || D.space(c + dc, r + dr)) continue;
        // Straight: hull to either side
        if (D.turf(c + dr, r + dc) !== HULL || D.turf(c - dr, r - dc) !== HULL) continue;
        const room = (Object.keys(rooms) as Room[]).find((k) => D.area(c + dc, r + dr)?.endsWith(`/${k}`));
        if (!room) continue;
        const n = dc ? r : c;
        if (rooms[room] === "wide" || n % 4 < 2) cut.push([c, r]);
      }
    }
  for (const [c, r] of cut) {
    const t = DIRS.map(([, dc, dr]) => D.area(c + dc, r + dr)).find((a) => a && a !== "/area/template_noop" && !a.endsWith("/dandelion"))!;
    D.set(c, r, PLATING).put(c, r, PORTHOLE);
    D.g.setArea(c + 1, H - r, t);
  }
}
export const PORT_LEGEND: Record<string, Mark> = { n: o("/obj/effect/turf_decal/arrows", { dir: NORTH }), s: o("/obj/effect/turf_decal/arrows", { dir: SOUTH }) };
