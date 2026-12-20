// corpse.dm: what a ghost role spawner does to the body it makes, and what it tells whoever takes it
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("ghost role spawners", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Stat } = await import("../src/engine/mob");
  const { SSticker } = await import("../src/game/ticker");
  const { diseasesOf } = await import("../src/game/disease/disease");
  await bootGame();
  const level = world.loadSpaceLevel("ghost spawners", "space", 20, 20, []);
  for (const turf of level.turfs) if (turf) world.changeTurf(turf, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, level.z) as any;
  SSticker.phase = "playing" as any;

  await t.test("hotel staff have their objective and their role", () => {
    const spawner = world.spawn<any>("/obj/effect/mob_spawn/human/hotel_staff", at(5, 5));
    const player: any = { mob: null, setMob(m: any) { this.mob = m; mindOf(m); }, toChat() {} };
    spawner.create(player);
    const mind = player.mob.mind;
    assert.equal(mind.assignedRole, "Hotel Staff");
    assert.equal(mind.name, player.mob.realName);
    assert.ok(mind.getAllObjectives().some((o: any) => o.explanationText.startsWith("Cater to visiting guests")), "told what to do");
    assert.ok(spawner.destroyed, "used up");
  });

  await t.test("a corpse with a disease has it", async () => {
    world.spawn<any>("/obj/effect/mob_spawn/human/corpse/assistant/beesease_infection", at(8, 8));
    await passTime(150);
    const corpse = at(8, 8).contents.find((o: any) => o.isType("/mob/living/carbon/human"));
    assert.equal(corpse.stat, Stat.Dead);
    assert.ok(diseasesOf(corpse).some((d: any) => d.name === "Beesease"), "infected");
  });
});
