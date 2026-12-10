// RPD -> fitting -> wrench -> real pipe in the network, and back off again. Plus the hand teleporter
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rpd, pipe construction, hand tele", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Pipe } = await import("../src/game/atmos/atmosmachinery");
  const pipelineOf = (p: any) => p.parent;
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && !t.contents.some((c: any) => c.type.includes("atmospherics"))) {
    const e = t.getStep(4);
    if (e && !e.density && !e.contents.some((c: any) => c.type.includes("atmospherics"))) { floor = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const rpd = world.spawn<any>("/obj/item/pipe_dispenser", floor);
  h.putInHand(rpd, h.activeHand);
  h.dir = 4;
  // Build mode only: fittings, not wrenched down yet
  rpd.mode = 1;
  rpd.pDir = 4;
  rpd.preAttack(floor, h);
  rpd.preAttack(floor.getStep(4), h);
  await new Promise((r) => setTimeout(r, 50));
  const fits = [floor, floor.getStep(4)].map((t: any) => t.contents.find((c: any) => c.isType("/obj/item/pipe")));
  assert.ok(fits[0] && fits[1], "two fittings");
  const wrench = world.spawn<any>("/obj/item/wrench", floor);
  h.dropItem(rpd);
  h.putInHand(wrench, h.activeHand);
  for (const f of fits) await f.wrenchAct(h, wrench);
  const pipes = [floor, floor.getStep(4)].map((t: any) => t.contents.find((c: any) => c instanceof Pipe));
  assert.ok(pipes[0] && pipes[1], "installed");
  assert.equal(pipelineOf(pipes[0]), pipelineOf(pipes[1]), "connected into one line");
  pipelineOf(pipes[0])!.air.gases.o2 = 1;
  wrench.meleeAttackChain(h, pipes[1], {} as any);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(pipes[1].destroyed, "unwrenched");
  assert.ok(floor.getStep(4).contents.some((c: any) => c.isType("/obj/item/pipe")), "the fitting comes back");
  assert.ok((pipelineOf(pipes[0])!.air.gases.o2 ?? 0) > 0.4, "gas kept");
  // Hand tele
  const ht = world.spawn<any>("/obj/item/hand_tele", floor);
  const dest = world.turfAt(floor.x, floor.y + 3, floor.z)!;
  const inHand = h.getActiveHeld();
  if (inHand) h.dropItem(inHand);
  h.putInActiveHand(ht);
  ht.choices.set("there", dest);
  ht.lockIn(h, "there");
  assert.equal(ht.activePortalPairs.size, 1, "portal pair");
});
