// Monkeys stuff downed enemies into disposal bins (monkey/combat.dm MONKEY_DISPOSE)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("monkey body disposal", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((d) => free(world.turfAt(t.x + d, t.y, t.z))));
  const at = (d: number) => world.turfAt(here.x + d, here.y, here.z) as any;
  const bin = world.spawn<any>("/obj/machinery/disposal/bin", at(3));
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(0));
  const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
  monkey.grudges.set(victim, 1);
  victim.unconscious(10000);
  monkey.doAfter = async () => true;
  monkey.doMob = async () => true;
  for (let i = 0; i < 40 && victim.loc !== bin; i++) {
    monkey.handleCombat();
    // walk_to() at half a second a step, which each call starts over
    await passTime(600);
  }
  assert.equal(victim.loc, bin, "stuffed into the disposal bin");
  assert.equal(monkey.mode, 0, "back to idle");
  assert.notEqual(victim.stat, Stat.Conscious);
});
