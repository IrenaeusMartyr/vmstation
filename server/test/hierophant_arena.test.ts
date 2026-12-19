// The Hierophant's arena trap (megafauna/hierophant.dm arena_trap)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hierophant arena", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { HierophantWall } = await import("../src/game/mining/hierophant");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const boss = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/hierophant", world.turfAt(here.x + 3, here.y, here.z));
  // arena_cooldown starts at 200 deciseconds into the round
  boss.arenaCooldown = -1;
  boss.arenaTrap(h);
  const walls = [...world.atoms.values()].filter((a: any) => a instanceof HierophantWall) as any[];
  assert.ok(walls.length > 20, "a ring of walls: " + walls.length + " " + [...world.atoms.values()].filter((a: any) => a.type === "/obj/effect/temp_visual/hierophant/wall").length + " range " + [...world.turfsInRange(here, 11)].length);
  assert.ok(walls.every((w) => Math.max(Math.abs(w.x - here.x), Math.abs(w.y - here.y)) === 11), "eleven tiles out");
  const w = walls[0];
  assert.equal(w.canPass(h), false, "the target can't leave");
  assert.equal(w.canPass(boss), true, "the Hierophant can");
  // Cooldown
  const before = walls.length;
  boss.arenaTrap(h);
  assert.equal([...world.atoms.values()].filter((a: any) => a instanceof HierophantWall).length, before, "not again for 20 seconds");
});
