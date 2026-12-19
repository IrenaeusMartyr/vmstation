// JSON with comments: config files use // comments instead of "_comment" keys
import { test } from "node:test";
import assert from "node:assert";
import { parseJson } from "../src/util/json";

test("jsonc", () => {
  const v = parseJson(`{
    // a line comment
    "url": "http://example.com/a//b", /* block */
    "s": "quote \\" // not a comment",
    "list": [1, 2, 3,],
  }`);
  assert.deepEqual(v, { url: "http://example.com/a//b", s: 'quote " // not a comment', list: [1, 2, 3] });
});

test("human authority", async () => {
  process.env.VMSTATION_ENV = "testing";
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { equipRank } = await import("../src/game/jobs");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const lizard = world.spawn<any>("/mob/living/carbon/human", t);
  lizard.setSpecies("lizard");
  equipRank(lizard, "Captain", false, null);
  assert.equal(lizard.speciesId, "human", "lizard captain becomes human");
  const squid = world.spawn<any>("/mob/living/carbon/human", t);
  squid.setSpecies("squid");
  equipRank(squid, "Captain", false, null);
  assert.equal(squid.speciesId, "human", "heads of staff are human only");
  const lz2 = world.spawn<any>("/mob/living/carbon/human", t);
  lz2.setSpecies("lizard");
  equipRank(lz2, "Assistant", false, null);
  assert.equal(lz2.speciesId, "lizard");
  assert.equal(lz2.zoneSelected, "chest", "zone selector defaults to the chest");
});
