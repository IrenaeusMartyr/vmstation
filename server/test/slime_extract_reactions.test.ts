// Slime extract reactions: uses are spent by handle_reactions, instant reactions delete a spent extract, delayed ones
// (gold summoning, oil, sepia) keep it until their effect happens, and extracts that make chemicals stay.
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("slime extract reactions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SimpleAnimal } = await import("../src/game/mobs/simple");
  await bootGame();
  let t: any = null;
  for (const x of world.level(world.stationZ)!.turfs) if (x && x.isType("/turf/open/floor") && !x.contents.length) { t = x; break; }
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  // Grey and plasma: a baby slime, and the spent extract is gone
  const grey = world.spawn<any>("/obj/item/slime_extract/grey", t);
  grey.reagents.add("/datum/reagent/toxin/plasma", 1);
  assert.ok(grey.destroyed, "the spent extract is deleted");
  assert.ok(t.contents.some((c: any) => c.isType("/mob/living/simple_animal/slime")), "a slime emerged");

  // Purple and blood make regenerative jelly, so the spent extract stays to hold it
  const purple = world.spawn<any>("/obj/item/slime_extract/purple", t);
  purple.reagents.add("/datum/reagent/blood", 1);
  assert.ok(!purple.destroyed, "an extract holding chemicals stays");
  assert.equal(purple.uses, 0);
  assert.ok(purple.reagents.has("/datum/reagent/medicine/regen_jelly"));
  assert.equal(purple.name, "used slime extract");

  // Gold and water: a friendly creature five seconds later, then the extract goes
  const before = new Set([...world.mobs].filter((m) => m instanceof SimpleAnimal));
  const gold = world.spawn<any>("/obj/item/slime_extract/gold", t);
  gold.reagents.add("/datum/reagent/water", 1);
  assert.ok(!gold.destroyed, "the gold extract waits");
  await wait(5300);
  const fresh = [...world.mobs].filter((m) => m instanceof SimpleAnimal && !before.has(m)) as any[];
  assert.equal(fresh.length, 1, "one creature arrived");
  assert.ok(fresh[0].faction.includes("neutral"), "and it's neutral");
  await wait(500);
  assert.ok(gold.destroyed, "the extract is gone after the summoning");

  // Yellow and blood: an EMP that drains a cell lying next to it
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", t);
  const charge = cell.charge;
  const yellow = world.spawn<any>("/obj/item/slime_extract/yellow", t);
  yellow.reagents.add("/datum/reagent/blood", 1);
  assert.ok(cell.charge < charge, "the cell was pulsed");
});
