/** The editor's own code, without a browser. Run with build/map-editor.sh --test */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { runChecks } from "../core/checks";
import { changeHits, clear, copy, elbow, find, flood, line, paint, paste, place, rectOf, withVar } from "../core/edit";
import { lay } from "../core/lay";
import { Joins } from "../core/join";
import { lookFor, type Look } from "../core/looks";
import { atomSignature, MapDoc, makeAtom, type Atom } from "../core/map";
import { turnAtom, turnClip } from "../core/transform";
import { TypeTree } from "../core/types";
import { jsonTypes, MapFolder, MAPS, Refusal } from "../server/files";
import { ZipFile } from "../server/zip";

const folder = new MapFolder(MAPS);
const tree = new TypeTree(jsonTypes());
const DJ = "RandomRuins/SpaceRuins/DJstation.json";
const open = () => MapDoc.parse(folder.read(DJ).text);
const WOOD = "/turf/open/floor/wood";
const PEN: Atom = { type: "/obj/item/pen" };
const types = (a: readonly Atom[]) => a.map((x) => x.type);

test("every map saves back to the same bytes", () => {
  const maps = folder.list();
  assert.ok(maps.length > 150, `${maps.length} maps`);
  for (const m of maps) {
    const { text } = folder.read(m.path);
    const out = MapDoc.parse(text).serialize();
    // Two debug maps were written by something else, without an atom to a line
    if (/\n {6}\{"type"/.test(text)) assert.ok(out === text, `${m.path} changed`);
    else assert.deepEqual(JSON.parse(out), JSON.parse(text), m.path);
  }
});

test("a small change is a small diff, and the other tiles' keys stay", () => {
  const { text } = folder.read("map_files/BoxStation/BoxStation.json");
  const doc = MapDoc.parse(text);
  doc.step("pen", () => doc.set(120, 120, 0, place(doc.atoms(120, 120, 0), { type: "/obj/item/pen", vars: { name: "a very new pen" } })));
  const before = new Set(text.split("\n"));
  const added = doc.serialize().split("\n").filter((l) => !before.has(l));
  assert.ok(added.length <= 4, `${added.length} new lines`);
  assert.equal(doc.serialize(), doc.serialize(), "saving twice gives the same keys");
  doc.undo();
  assert.ok(doc.serialize() === text, "undone, it is the file again");
});

test("undo, redo, cancel and what counts as saved", () => {
  const doc = open();
  const text = doc.serialize();
  assert.ok(!doc.dirty);
  doc.step("one", () => doc.set(5, 5, 0, place(doc.atoms(5, 5, 0), PEN)));
  doc.step("two", () => doc.set(6, 5, 0, place(doc.atoms(6, 5, 0), PEN)));
  assert.ok(doc.dirty);
  assert.deepEqual(doc.changedTiles(0).length, 2);
  doc.undo();
  doc.markSaved();
  assert.ok(!doc.dirty);
  doc.redo();
  assert.ok(doc.dirty);
  doc.undo();
  assert.ok(!doc.dirty, "back at the saved step");
  doc.undo();
  assert.ok(doc.dirty, "before the saved step");
  doc.step("three", () => doc.set(7, 5, 0, [...doc.atoms(7, 5, 0), PEN]));
  doc.undo();
  assert.ok(doc.dirty, "the saved step is on a branch that's gone");
  doc.begin("cancelled");
  doc.set(1, 1, 0, [PEN]);
  doc.cancel();
  assert.equal(doc.serialize(), text);
  assert.ok(!doc.step("nothing", () => doc.set(1, 1, 0, doc.atoms(1, 1, 0).slice())), "no step for no change");
});

test("placing, painting and the order of a tile", () => {
  const tile: Atom[] = [{ type: "/obj/structure/table" }, { type: "/turf/open/space/basic" }, { type: "/area/space" }];
  assert.deepEqual(types(place(tile, PEN)), ["/obj/structure/table", "/obj/item/pen", "/turf/open/space/basic", "/area/space"]);
  assert.deepEqual(types(place(tile, { type: WOOD })), ["/obj/structure/table", WOOD, "/area/space"]);
  assert.deepEqual(types(place(tile, { type: "/area/bridge" })), ["/obj/structure/table", "/turf/open/space/basic", "/area/bridge"]);
  assert.equal(paint(tile, { type: "/obj/structure/table" }), tile, "not twice");
  assert.deepEqual(withVar(tree, withVar(tree, PEN, "pixelX", 4), "pixelX", 0), PEN, "a default isn't kept");
});

test("copy, paste, clear, fill, lines", () => {
  const doc = open();
  const r = rectOf(6, 4, 3, 2);
  const clip = copy(doc, r, 0);
  assert.equal(clip.cells.length, 12);
  doc.step("paste", () => paste(doc, clip, 10, 10, 0));
  assert.deepEqual(doc.atoms(10, 10, 0), doc.atoms(3, 2, 0));
  doc.step("paste off the edge", () => paste(doc, clip, doc.width - 1, doc.height - 1, 0));
  doc.step("clear", () => clear(doc, r, 0, true));
  assert.deepEqual(doc.atoms(4, 3, 0), doc.blank());
  // Hidden kinds are left alone
  doc.step("pen", () => doc.set(5, 5, 0, place(doc.atoms(5, 5, 0), PEN)));
  doc.step("clear", () => clear(doc, rectOf(5, 5, 5, 5), 0, true, (a) => a.type !== PEN.type));
  assert.ok(types(doc.atoms(5, 5, 0)).includes(PEN.type));

  const small = MapDoc.create("small", 6, 6, 1, [{ type: WOOD }, { type: "/area/space" }]);
  small.step("wall", () => line(0, 3, 5, 3).forEach(([x, y]) => small.set(x, y, 0, place(small.atoms(x, y, 0), { type: "/turf/closed/wall" }))));
  assert.equal(flood(small, 0, 0, 0, "turf", null).length, 18);
  assert.equal(flood(small, 0, 0, 0, "area", null).length, 36);
  assert.equal(flood(small, 0, 0, 0, "turf", rectOf(0, 0, 1, 1)).length, 4);
  const path = elbow(0, 0, 3, 2);
  assert.equal(path.length, 6);
  assert.ok(path.every(([x, y], i) => !i || Math.abs(x - path[i - 1][0]) + Math.abs(y - path[i - 1][1]) === 1));
});

test("resize and rename can be undone", () => {
  const doc = open();
  const text = doc.serialize();
  const corner = doc.atoms(0, 0, 0);
  doc.resize(doc.width + 4, doc.height + 2, 2, 2, 1);
  assert.deepEqual([doc.width, doc.height, doc.depth], [22, 25, 2]);
  assert.deepEqual(doc.atoms(2, 1, 0), corner);
  assert.deepEqual(doc.atoms(0, 0, 1), doc.blank());
  doc.rename("another");
  assert.deepEqual(MapDoc.parse(doc.serialize()).serialize(), doc.serialize());
  doc.undo();
  doc.undo();
  assert.equal(doc.serialize(), text);
});

test("turning and mirroring", () => {
  const faces = (a: Atom) => a.type.includes("apc");
  const apc = makeAtom("/obj/machinery/power/apc", { dir: 1, pixelY: 24 });
  assert.deepEqual(turnAtom(tree, apc, "right", faces).vars, { dir: 4, pixelX: 24 });
  assert.deepEqual(turnAtom(tree, apc, "down", faces).vars, { pixelY: -24 });
  let round = apc;
  for (let i = 0; i < 4; i++) round = turnAtom(tree, round, "left", faces);
  assert.deepEqual(round.vars, { dir: 1, pixelY: 24 });
  assert.deepEqual(turnAtom(tree, { type: "/obj/structure/table" }, "right", faces), { type: "/obj/structure/table" });
  const clip = { width: 2, height: 1, cells: [[apc], null] };
  const turned = turnClip(tree, clip, "right", faces);
  assert.deepEqual([turned.width, turned.height, turned.cells[0]?.length, turned.cells[1]], [1, 2, 1, null]);
  assert.deepEqual(turnClip(tree, turnClip(tree, clip, "across", faces), "across", faces), clip);
});

test("find, replace and delete", () => {
  const doc = MapDoc.create("pens", 4, 4, 1, [{ type: WOOD }, { type: "/area/space" }]);
  doc.step("pens", () => {
    doc.set(1, 1, 0, place(doc.atoms(1, 1, 0), { type: "/obj/item/pen", vars: { name: "fancy" } }));
    doc.set(2, 1, 0, place(doc.atoms(2, 1, 0), { type: "/obj/item/pen/blue" }));
  });
  assert.equal(find(doc, tree, { type: "/obj/item/pen", subtypes: true }, null).length, 2);
  assert.equal(find(doc, tree, { type: "/obj/item/pen", subtypes: false }, null).length, 1);
  const hits = find(doc, tree, { type: "/obj/item/pen", subtypes: true, varName: "name", varValue: "fancy" }, null);
  assert.deepEqual(hits.map((h) => [h.x, h.y]), [[1, 1]]);
  doc.step("replace", () => assert.equal(changeHits(doc, hits, (a) => makeAtom("/obj/item/paper", a.vars)), 1));
  assert.ok(doc.atoms(1, 1, 0).some((a) => a.type === "/obj/item/paper" && a.vars?.name === "fancy"));
  assert.equal(changeHits(doc, hits, () => null), 0, "what's gone isn't changed again");
});

test("pipes and cables join, and the checks see what doesn't", () => {
  const doc = MapDoc.create("pipes", 8, 8, 1, [{ type: "/turf/open/floor/plating" }, { type: "/area/bridge" }]);
  const joins = new Joins(tree, () => null);
  const pipe = (shape: string, dir: number): Atom => makeAtom(`/obj/machinery/atmospherics/pipe/${shape}/supply/hidden`, dir === 2 ? {} : { dir });
  const put = (x: number, y: number, a: Atom) => doc.step("put", () => doc.set(x, y, 0, place(doc.atoms(x, y, 0), a)));
  put(1, 1, pipe("simple", 4));
  put(2, 1, pipe("manifold", 1));
  put(3, 1, pipe("simple", 4));
  put(2, 2, pipe("simple", 2));
  put(5, 5, { type: "/obj/structure/cable" });
  const state = (x: number, y: number) => joins.join(doc, x, y, 0, doc.atoms(x, y, 0)[0], "icon");
  assert.equal(state(1, 1)?.state, "pipe10-2", "joined to the east only");
  assert.equal(state(2, 1)?.overlays.length, 4);
  assert.equal(state(5, 5)?.state, "noconnection");
  const checks = Object.fromEntries(runChecks(doc, tree, joins).map((c) => [c.id, c.problems.length]));
  assert.equal(checks.pipes, 3);
  assert.equal(checks.cables, 1);
  put(5, 6, { type: "/obj/structure/cable" });
  assert.equal(state(5, 5)?.state, "2");
  assert.ok(tree.exists("/obj/machinery/atmospherics/pipe/simple/supply/hidden/layer1"));
  assert.ok(!tree.exists("/obj/machinery/atmospherics/pipe/simple/plaid/hidden"));
});

test("nothing outside the maps folder is touched, and nothing newer is written over", () => {
  for (const bad of ["../../../package.json", "/etc/passwd.json", "a/../../x.json", "x.txt", ".hidden.json", "a\\b.json"]) assert.throws(() => folder.read(bad), Refusal, bad);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maps-"));
  try {
    const temp = new MapFolder(dir);
    const text = open().serialize();
    const made = temp.write("new/one.json", text, null);
    assert.throws(() => temp.write("new/one.json", text, null), /exists already/);
    assert.throws(() => temp.write("new/one.json", text, made - 5), /changed by something else/);
    assert.throws(() => temp.write("new/one.json", "{}", "any"), /Not saved/);
    temp.write("new/one.json", text, made);
    assert.deepEqual(temp.list().map((m) => m.path), ["new/one.json"]);
    assert.deepEqual(fs.readdirSync(path.join(dir, "new")), ["one.json"], "no temporary file left");
    fs.symlinkSync(os.tmpdir(), path.join(dir, "out"));
    assert.throws(() => temp.write("out/evil.json", text, null), /leads out/);
    assert.throws(() => temp.write("out/deeper/evil.json", text, null), /leads out/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test("laid pipes make their own bends and manifolds", () => {
  const doc = MapDoc.create("lay", 8, 8, 1, [{ type: "/turf/open/floor/plating" }, { type: "/area/bridge" }]);
  const joins = new Joins(tree, () => null);
  const how = { what: "pipe", colour: "supply", hidden: true, layer: 2 } as const;
  const run = (x0: number, y0: number, x1: number, y1: number) =>
    doc.step("lay", () => {
      const path = elbow(x0, y0, x1, y1);
      lay(doc, 0, path, how, joins).forEach((atoms, i) => atoms && doc.set(path[i][0], path[i][1], 0, atoms));
    });
  const at = (x: number, y: number) => doc.atoms(x, y, 0)[0];
  const P = "/obj/machinery/atmospherics/pipe";
  run(1, 1, 5, 3);
  assert.deepEqual(at(2, 1), { type: `${P}/simple/supply/hidden`, vars: { dir: 4 } });
  // Comes from the west and goes down the screen, which is south
  assert.deepEqual(at(5, 1), { type: `${P}/simple/supply/hidden`, vars: { dir: 10 } });
  run(3, 1, 3, 4);
  assert.deepEqual(at(3, 1), { type: `${P}/manifold/supply/hidden`, vars: { dir: 1 } });
  run(3, 1, 3, 0);
  assert.deepEqual(at(3, 1), { type: `${P}/manifold4w/supply/hidden` });
  const open = runChecks(doc, tree, joins).find((c) => c.id === "pipes")!.problems;
  assert.equal(open.length, 4, "only the loose ends are open");
});

test("a room is filled up to its walls and doors", () => {
  const doc = MapDoc.create("room", 9, 5, 1, [{ type: WOOD }, { type: "/area/space" }]);
  doc.step("walls", () => {
    for (let y = 0; y < 5; y++) doc.set(4, y, 0, place(doc.atoms(4, y, 0), y === 2 ? { type: "/obj/machinery/door/airlock" } : { type: "/turf/closed/wall" }));
  });
  assert.equal(flood(doc, 1, 1, 0, "room", null).length, 20);
});

test("a look that was made out ahead of time fits an atom that was changed since", () => {
  const look = (state: string, dir = 2): Look => ({ icon: "icons/obj/doors", state, dir, layer: 3, plane: -1 });
  const DOOR = "/obj/machinery/door/airlock";
  const VENT = "/obj/machinery/vent";
  const list = { looks: [look("closed"), look("vent"), look("vent", 4)], by: { [DOOR]: 0, [VENT]: 1, [`${VENT}{dir=4}`]: 2, "/obj/item/pen": null } };
  const of = (a: Atom) => lookFor(list, a, atomSignature(a));
  assert.equal(of({ type: DOOR })!.state, "closed");
  assert.deepEqual(of({ type: DOOR, vars: { name: "Bridge", pixelY: 4 } }), { ...look("closed"), py: 4 });
  assert.deepEqual(of({ type: VENT, vars: { dir: 4, name: "a vent" } }), look("vent", 4), "the one that was made out turned");
  assert.equal(of({ type: DOOR, vars: { iconState: "open" } }), null, "another icon is drawn as the atom says");
  assert.equal(of({ type: "/obj/item/pen", vars: { dir: 4 } }), null);
});

test("the download's zip is one that others can read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "map-editor-zip-"));
  try {
    const file = path.join(dir, "a.zip");
    const zip = new ZipFile(file);
    const long = "space station ".repeat(5000);
    zip.add("editor/README.txt", "read me");
    zip.add("editor/data/long.js", long);
    zip.close();
    const b = fs.readFileSync(file);
    const end = b.length - 22;
    assert.equal(b.readUInt32LE(end), 0x06054b50);
    assert.equal(b.readUInt16LE(end + 10), 2, "two files");
    // Through the list at the end, as an unpacker goes
    let at = b.readUInt32LE(end + 16);
    const found: Record<string, string> = {};
    for (let i = 0; i < 2; i++) {
      assert.equal(b.readUInt32LE(at), 0x02014b50);
      const [crc, packed, size, name] = [b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24), b.readUInt16LE(at + 28)];
      const local = b.readUInt32LE(at + 42);
      assert.equal(b.readUInt32LE(local), 0x04034b50);
      const start = local + 30 + b.readUInt16LE(local + 26);
      const data = inflateRawSync(b.subarray(start, start + packed));
      assert.equal(data.length, size);
      assert.equal(crc32(data), crc);
      found[b.toString("utf8", at + 46, at + 46 + name)] = data.toString();
      at += 46 + name;
    }
    assert.deepEqual(found, { "editor/README.txt": "read me", "editor/data/long.js": long });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
