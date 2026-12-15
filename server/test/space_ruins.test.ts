// Space ruins: every ruin template whose map the original shipped resolves to a map here, whatever capitals it was spelled with
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("every space and lavaland ruin template finds its map", async () => {
  const { loadTypetree, subtypesOf, resolvedVars } = await import("../src/engine/typetree");
  const { ruinTemplates, pickSpaceRuins } = await import("../src/game/ruins");
  loadTypetree();
  const space = ruinTemplates("/datum/map_template/ruin/space", "RandomRuins/SpaceRuins");
  const derelict = space.find((r) => r.id === "thederelict");
  assert.ok(derelict, "Kosmicheskaya Stantsiya 13 has its map (thederelict.dmm is TheDerelict.json)");
  assert.equal(derelict.file, "RandomRuins/SpaceRuins/TheDerelict.json");
  assert.deepEqual([derelict.w, derelict.h], [83, 111]);
  // miracle.dmm was never in the original's _maps either; everything else with a suffix resolves
  const missing = (base: string, found: { path: string }[]) => subtypesOf(base).filter((p) => typeof resolvedVars(p).suffix === "string" && resolvedVars(p).suffix && !found.some((r) => r.path === p));
  assert.deepEqual(missing("/datum/map_template/ruin/space", space), ["/datum/map_template/ruin/space/miracle"]);
  assert.deepEqual(missing("/datum/map_template/ruin/lavaland", ruinTemplates("/datum/map_template/ruin/lavaland", "RandomRuins/LavaRuins")), []);

  // The DJ station is the fixed ruin: its template resolves now too, and is still placed exactly once
  const dj: [string, number, number] = ["RandomRuins/SpaceRuins/DJstation.json", 118, 116];
  let sawDerelict = false;
  for (let i = 0; i < 40; i++) {
    const picked = pickSpaceRuins(255, 255, [dj], 41);
    assert.equal(picked.filter(([f]) => f === dj[0]).length, 1, "one DJ station");
    assert.equal(new Set(picked.map(([f]) => f)).size, picked.length, "no ruin twice");
    if (picked.some(([f]) => f === derelict.file)) sawDerelict = true;
  }
  assert.ok(sawDerelict, "the derelict can be picked");
});
