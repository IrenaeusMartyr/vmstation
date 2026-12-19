// Material datums and custom materials: the toolbox's iron (with amounts lost to the path/datum keying), colours,
// integrity and force scaling, removal, and the uranium, plasma and bananium specials
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("materials", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/materials");
  const { getExplodable } = await import("../src/game/components/explodable");
  const { hasFirestacker } = await import("../src/game/components/firestacker");
  const { getSqueak } = await import("../src/game/components/squeak");
  await bootGame();
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density);
  const a = spots[0];

  // Every material, its categories
  const iron = M.getMaterialRef("/datum/material/iron")!;
  assert.equal(iron.name, "iron");
  assert.equal(iron.sheetType, "/obj/item/stack/sheet/metal");
  assert.ok(M.materialsByCategory(M.MAT_CATEGORY_RIGID).includes(iron));
  assert.ok(!M.materialsByCategory(M.MAT_CATEGORY_ORE).includes(M.getMaterialRef("/datum/material/glass")!));

  // The plain toolbox is iron-coloured; its integrity comes out at 0, applied before /obj/Initialize sets it
  const box = world.spawn<any>("/obj/item/storage/toolbox", a);
  assert.equal(box.color, "#878687");
  assert.equal(box.objIntegrity, 0, "null integrity scaled");
  assert.deepEqual([...M.customMaterialsOf(box)!.entries()], [[iron, 0]]);
  const lines: string[] = [];
  world.events.emit("examineExtra", box, null, lines);
  assert.ok(lines.includes("<u>It is made out of iron</u>."));
  // A coloured toolbox keeps its colour
  const red = world.spawn<any>("/obj/item/storage/toolbox/emergency", a);
  assert.notEqual(red.color, "#878687");

  // Gold hits harder; glass breaks easily; taking them off puts it back
  const gold = M.getMaterialRef("/datum/material/gold")!;
  const glass = M.getMaterialRef("/datum/material/glass")!;
  const w = world.spawn<any>("/obj/item/toy/crayon/red", a);
  w.force = 10;
  w.maxIntegrity = 100;
  w.objIntegrity = 50;
  M.setCustomMaterials(w, new Map([[gold, 2000]]));
  assert.equal(w.force, 12);
  assert.equal(w.color, gold.color);
  M.setCustomMaterials(w, new Map([[glass, 1000]]), 2);
  assert.equal(M.customMaterialsOf(w)!.get(glass), 2000);
  assert.equal(w.alpha, 210);
  assert.equal(w.color, glass.color);

  // Plasma: firestacks and an explosion scaled by the amount; uranium is radioactive; bananium honks and slips
  const p = world.spawn<any>("/obj/item/toy/crayon/red", a);
  M.setCustomMaterials(p, new Map([[M.getMaterialRef("/datum/material/plasma")!, 2000]]));
  assert.ok(hasFirestacker(p));
  const E = getExplodable(p)!;
  assert.deepEqual([E.devastationRange, E.heavyImpactRange, E.lightImpactRange, E.flashRange], [0, 0, 2, 4]);
  M.setCustomMaterials(p, new Map());
  assert.ok(!hasFirestacker(p) && !getExplodable(p));
  const u = world.spawn<any>("/obj/item/toy/crayon/red", a);
  M.setCustomMaterials(u, new Map([[M.getMaterialRef("/datum/material/uranium")!, 1000]]));
  assert.ok(u.radioactive, "contaminated");
  const b = world.spawn<any>("/obj/item/toy/crayon/red", a);
  M.setCustomMaterials(b, new Map([[M.getMaterialRef("/datum/material/bananium")!, 1000]]));
  assert.equal(getSqueak(b)!.volume, 50);
});
