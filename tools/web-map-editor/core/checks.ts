/** Looks a map over for what goes wrong on maps: what the server would drop, what isn't hooked up, what's there twice */
import { CARDINALS } from "@vmstation/shared";
import { varOf } from "./edit";
import type { Joins } from "./join";
import { atomSignature, type Atom, type MapDoc } from "./map";
import { categoryOf, kindOf, type TypeTree } from "./types";

export interface Problem {
  x: number;
  y: number;
  z: number;
  atom?: Atom;
  text: string;
}
export interface Check {
  id: string;
  title: string;
  /** Why it matters */
  why: string;
  level: "error" | "warning" | "note";
  problems: Problem[];
}

const DIR_NAMES: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west" };
const VENTS = ["/obj/machinery/atmospherics/components/unary/vent_pump", "/obj/machinery/atmospherics/components/unary/vent_scrubber"];

export function runChecks(doc: MapDoc, tree: TypeTree, joins: Joins): Check[] {
  const make = (id: string, level: Check["level"], title: string, why: string): Check => ({ id, level, title, why, problems: [] });
  const unknown = make("unknown", "error", "Unknown types", "The server doesn't have these, so it leaves them out or makes something like their parent.");
  const ground = make("ground", "error", "Turf or area missing, or more than one", "Every tile is one turf in one area. With two of either the game uses the last and drops the others.");
  const twice = make("twice", "warning", "The same thing twice on a tile", "Exact copies on top of each other are nearly always a slip.");
  const inWall = make("inWall", "warning", "Machines and doors inside walls", "Nothing can reach these.");
  const doors = make("doors", "warning", "Two airlocks on a tile", "Only one of them can be opened past the other.");
  const apcs = make("apcs", "warning", "Areas with no APC, or several", "An area that needs power gets it from its one APC.");
  const cables = make("cables", "warning", "Cables that join nothing", "A cable links to cables on the tiles beside it.");
  const pipes = make("pipes", "warning", "Open pipe ends", "Gas doesn't leak out of these, but nothing is joined there.");
  const vents = make("vents", "warning", "Vents and scrubbers with no pipe", "They do nothing until a pipe meets them.");
  const cameras = make("cameras", "note", "Cameras with the same name, or none", "The camera console lists one entry for each name.");

  const tags = new Map<string, Problem[]>();
  const areaTiles = new Map<string, Problem>();
  const areaApcs = new Map<string, Problem[]>();
  const known = new Map<string, boolean>();
  const exists = (t: string) => known.get(t) ?? known.set(t, tree.exists(t)).get(t)!;

  for (let z = 0; z < doc.depth; z++)
    for (let y = 0; y < doc.height; y++)
      for (let x = 0; x < doc.width; x++) {
        const atoms = doc.atoms(x, y, z);
        const at = (text: string, atom?: Atom): Problem => ({ x, y, z, text, atom });
        const turfs = atoms.filter((a) => kindOf(a.type) === "turf");
        const areas = atoms.filter((a) => kindOf(a.type) === "area");
        if (turfs.length !== 1 || areas.length !== 1) ground.problems.push(at(`${turfs.length} turfs, ${areas.length} areas`));
        const area = areas[areas.length - 1];
        const walled = turfs.length > 0 && exists(turfs[0].type) && tree.isType(turfs[0].type, "/turf/closed/wall");
        const seen = new Set<string>();
        let airlocks = 0;
        for (const a of atoms) {
          if (!exists(a.type)) {
            unknown.problems.push(at(a.type, a));
            continue;
          }
          if (kindOf(a.type) !== "obj" && kindOf(a.type) !== "mob") continue;
          const sig = atomSignature(a);
          if (seen.has(sig) && !a.type.startsWith("/obj/item") && !a.type.startsWith("/obj/effect/spawner")) twice.problems.push(at(tree.name(a.type), a));
          seen.add(sig);
          if (a.type.startsWith("/obj/machinery/door/airlock") && ++airlocks === 2) doors.problems.push(at(tree.name(a.type), a));
          if (walled && (a.type.startsWith("/obj/machinery/door/airlock") || a.type.startsWith("/obj/machinery/computer") || a.type.startsWith("/obj/machinery/vending"))) inWall.problems.push(at(tree.name(a.type), a));
          if (a.type.startsWith("/obj/machinery/power/apc")) {
            const elsewhere = varOf(tree, a, "areastring");
            const name = typeof elsewhere === "string" && elsewhere ? elsewhere : area && atomSignature(area);
            if (name) (areaApcs.get(name) ?? areaApcs.set(name, []).get(name)!).push(at(name, a));
          }
          if (a.type.startsWith("/obj/machinery/camera") && exists(a.type) && !a.type.includes("/autoname")) {
            const tag = varOf(tree, a, "cTag");
            if (typeof tag === "string" && tag) (tags.get(tag) ?? tags.set(tag, []).get(tag)!).push(at(tag, a));
            else cameras.problems.push(at("no cTag", a));
          }
          if (a.type.startsWith("/obj/structure/cable") && !joins.cableDirs(doc, x, y, z).length) cables.problems.push(at(tree.name(a.type), a));
          if (categoryOf(a.type) === "pipe" && !a.type.includes("/heat_exchanging") && !a.type.includes("/layer_manifold")) {
            const ends = joins.ends(a);
            const open = ends ? CARDINALS.filter((d) => ends.dirs & d && !joins.meets(doc, x, y, z, ends, d)) : [];
            if (open.length) pipes.problems.push(at(`${tree.name(a.type)}, open to the ${open.map((d) => DIR_NAMES[d]).join(" and ")}`, a));
          } else if (VENTS.some((v) => a.type.startsWith(v))) {
            const ends = joins.ends(a);
            if (ends && !CARDINALS.some((d) => ends.dirs & d && joins.meets(doc, x, y, z, ends, d))) vents.problems.push(at(tree.name(a.type), a));
          }
        }
        if (area && !areaTiles.has(atomSignature(area))) areaTiles.set(atomSignature(area), at(area.type, area));
      }

  // Only where there are APCs at all: a ruin or a shuttle without any isn't missing them
  if (areaApcs.size) {
    for (const [sig, tile] of areaTiles) {
      const type = tile.atom!.type;
      if (!exists(type) || tree.isType(type, "/area/space") || type.startsWith("/area/template_noop")) continue;
      const vars = tree.vars(type);
      const count = (areaApcs.get(sig) ?? (sig === type ? undefined : areaApcs.get(type)))?.length ?? 0;
      if (!count && vars.requiresPower && !vars.alwaysUnpowered) apcs.problems.push({ ...tile, text: `${tree.name(type)} has none` });
    }
    for (const list of areaApcs.values()) if (list.length > 1) for (const p of list) apcs.problems.push({ ...p, text: `${list.length} in ${p.text}` });
  }
  for (const [tag, list] of tags) if (list.length > 1) for (const p of list) cameras.problems.push({ ...p, text: `“${tag}”, ${list.length} times` });
  return [unknown, ground, twice, inWall, doors, apcs, cables, vents, pipes, cameras];
}
