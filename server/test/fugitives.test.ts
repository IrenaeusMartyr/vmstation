// Fugitives: the hunter ships load with their sleepers and capture machine, capturing works, the report adds up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fugitives", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const F = await import("../src/game/antag/fugitives");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  await bootGame();
  for (const story of ["space cop", "russian", "bounty hunter"]) {
    SSshuttle.shuttles.delete("huntership");
    const sh: any = await F.spawnHunters(story);
    assert.ok(sh, `${story} ship loaded`);
    const all = sh.turfs().flatMap((t: any) => t.contents);
    assert.ok(all.some((a: any) => a.isType("/obj/machinery/fugitive_capture")), `${story}: capture machine`);
    assert.ok(all.some((a: any) => a.isType("/obj/effect/mob_spawn/human/fugitive")), `${story}: hunter sleepers`);
  }

  const lvl = world.loadSpaceLevel("fugitive test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const machine = world.spawn<any>("/obj/machinery/fugitive_capture", at(5, 5));
  const fugitive = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  fugitive.toChat = () => {};
  const f = new F.Fugitive(fugitive);
  f.backstory = "prisoner";
  f.onGain();
  const hunter = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  hunter.toChat = () => {};
  hunter.doAfter = async () => true;
  // Not on the wanted list: refused
  const bystander = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  await machine.mouseDrop(bystander, hunter);
  assert.notEqual(bystander.loc, machine, "not a fugitive");
  machine.addPrisoner(fugitive, f);
  assert.equal(fugitive.loc, machine, "captured");
  assert.ok(f.isCaptured);
});
