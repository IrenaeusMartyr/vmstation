// The FCV Dandelion (a departure, docs/2026-12-21-frontier.md): the Free Colonies' flagship, forty years out, and too
// big ever to land. She is drawn as what she is called after. The head is a street with a ring of rooms round a valley:
// a village, a river, fields, a wood and a hill with the first captain on it. The stem has two hundred people asleep in
// it, and a town in crates. The two leaves are hangars, and the thirty thrusters are the root.
//
// shell.ts draws the hull and its bulkheads, rim.ts, stem.ts and valley.ts fill it, kit.ts lights it, wires it and lets
// it breathe. Sprites: tools/scripts/art/make_frontier_dandelion_icons.py.
import type { MapJson } from "../../../engine/world";
import { SHIP_TEMPLATES } from "../../overmap/ships";
import "./common";
import { along, type Spot } from "./kit";
import { A, DECKLIGHT, NAME, type Room } from "./parts";
import { people } from "./post";
import { dress } from "./dress";
import { rim } from "./rim";
import { MID, portholes, RADII, shell } from "./shell";
import { stem } from "./stem";
import { valley } from "./valley";

export const DANDELION = "dandelion_ship";
/** The bottom left tile of each hangar's clear floor, seventeen wide and twenty-one tall */
export const HANGARS: { id: "dandelion_hangar_1" | "dandelion_hangar_2"; name: string; col: number; row: number }[] = [
  { id: "dandelion_hangar_1", name: "Hangar One", col: 13, row: 164 },
  { id: "dandelion_hangar_2", name: "Hangar Two", col: 82, row: 164 },
];
/** The tile outside each mooring lock's outer door */
export const MOORINGS: { id: "dandelion_mooring_1" | "dandelion_mooring_2"; name: string; col: number; row: number; side: "west" | "east" }[] = [
  { id: "dandelion_mooring_1", name: "Port Mooring", col: 26, row: 126, side: "west" },
  { id: "dandelion_mooring_2", name: "Starboard Mooring", col: 78, row: 126, side: "east" },
];
/** The clear floor of the sleepers' vault, from its top left */
export const VAULT = { col: 48, row: 111, w: 16, h: 12 };
/** The valley: everything nearer the middle than its radius. The middle is between tiles */
export const VALLEY = { col: MID[0], row: MID[1], radius: RADII.valley, cols: 77, rows: 77 };

export function dandelion(): MapJson {
  const D = shell();
  // Landing floors and the river: nothing is run under them
  for (const h of HANGARS) for (let r = h.row - 20; r <= h.row; r++) for (let c = h.col; c < h.col + 17; c++) D.keepOff.add(r * 1000 + c);
  rim(D);
  stem(D);
  valley(D);
  dress(D);
  people(D);
  portholes(D, { bridge: "wide", captain: "some", charts: "some", science: "some", sickbay: "some", cabins: "some", wake: "wide", view: "wide", galley: "some", bunks: "some", laundry: undefined, marshal: "some", hangar1: undefined }, () => false);
  D.seat();

  // ================= the mains =================
  /** Round Ring Street, this far from the middle, and closed */
  const ring = (radius: number): Spot[] => {
    const p: Spot[] = [];
    for (let i = 0; i <= 180; i++) p.push([Math.round(MID[0] + radius * Math.cos((i / 90) * Math.PI)), Math.round(MID[1] + radius * Math.sin((i / 90) * Math.PI))]);
    return along(...p);
  };
  // Two trunks: one up each passage. They meet round the street, and cross under the valley's roads
  const south = ring(42.1).filter(([c, r]) => r > 90 && (c === 44 || c === 67));
  const [w, e] = [south.find(([c]) => c === 44)!, south.find(([c]) => c === 67)!];
  const lane = (r: number, c: number) => along(...ring(r).filter(([x, y]) => y > 90 && x === c).slice(0, 1), [c, 153]);
  const supply = [...ring(41.3), ...lane(41.3, 43), ...lane(41.3, 66), ...along([43, 150], [66, 150]), ...along([43, 153], [43, 160])];
  const waste = [...ring(43), ...lane(43, 45), ...lane(43, 68), ...along([45, 151], [68, 151])];
  for (const [c, r] of [...supply, ...waste]) D.mains.add(r * 1000 + c);

  // ================= fitted out =================
  D.trim("science", "purple").trim("sickbay", "blue").trim("surgery", "blue").trim("marshal", "red").trim("shields", "yellow").trim("sensors", "yellow");
  const dim = { dim: true };
  const rooms: [Room, Parameters<typeof D.equip>[1]?][] = [
    ["street", { air: 130, lights: 6 }], ["bridge", { least: 0.5 }], ["charts"], ["captain"], ["gun_nw"], ["gun_ne"], ["gun_w"], ["gun_e"], ["science"], ["marshal"], ["armoury"], ["view", dim], ["pods"], ["shields"], ["sensors"], ["bunks", dim], ["galley"], ["laundry"], ["wake"], ["sickbay"], ["surgery"], ["cabins"], ["muster", { air: 120, least: 0.5 }],
    ["spine_w"], ["spine_e"], ["vault", { dim: true, air: 130, lamp: `${DECKLIGHT}/cold`, least: 0.3 }], ["crossing"], ["suits_w"], ["suits_e"], ["library", dim], ["registry"], ["brew"], ["classroom"], ["seeds", dim], ["hold", { air: 140, lights: 7, least: 0.6 }], ["hangar1", { air: 240, lights: 8 }], ["hangar2", { air: 240, lights: 8 }], ["air"], ["reactor"], ["workshop"], ["engines"],
    ["valley", { air: 460, lights: 0 }], ["hall"], ["school"], ["barn"], ["bakery"], ["shop"], ["tavern", dim], ["smithy"], ["meeting", dim], ["clinic"], ["mill"], ["cottages", { dim: true, air: 30 }],
  ];
  for (const [room, how] of rooms) D.equip(room, { access: A.engineering, ...how });

  // ================= joined up =================
  D.cable(
    [...ring(42.1), ...along(w, [44, 153]), ...along(e, [67, 153]), ...along([44, 152], [67, 152]), ...along([44, 126], [67, 126]), ...along([44, 153], [44, 158], [56, 158], [56, 159]), ...along([67, 153], [67, 158], [56, 158]), ...along([55, 12], [55, 97]), ...along([13, 54], [98, 54])],
    [[55, 159]],
  );
  const tank = { type: "/obj/machinery/atmospherics/components/unary/tank/air", vars: { pipingLayer: 1 } };
  D.pipe("supply", supply, [38, 40, 44, 46].map((c) => ({ c, r: 162, ...tank })));
  D.pipe("waste", waste, [{ c: 49, r: 170, type: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer3" }]);
  return D.toMap(NAME);
}
SHIP_TEMPLATES[DANDELION] = dandelion;
