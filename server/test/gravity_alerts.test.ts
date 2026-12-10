// handle_gravity() against life.dm and living.dm: once the round is under way, no gravity throws the weightless alert
// and sets the mob floating, normal gravity clears it, high gravity shows its alert, and from three up it crushes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gravity alerts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Living } = await import("../src/game/mobs/living");
  const { MovementType } = await import("../src/engine/movable");
  await bootGame();
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t.isType("/turf/open/floor") && !t.density);
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  // before the round starts, nothing
  Living.hasRoundStarted = () => false;
  H.updateGravity(0);
  assert.ok(!H.screenAlerts.has("gravity"), "not before the round");
  Living.hasRoundStarted = () => true;
  H.updateGravity(0);
  assert.equal(H.screenAlerts.get("gravity"), "/obj/screen/alert/weightless");
  assert.ok(H.movementType & MovementType.Floating, "floating");
  H.updateGravity(1);
  assert.ok(!H.screenAlerts.has("gravity") && !(H.movementType & MovementType.Floating), "back down");
  H.updateGravity(2);
  assert.equal(H.screenAlerts.get("gravity"), "/obj/screen/alert/highgravity");
  // crushing gravity
  const { Atom } = await import("../src/engine/atom");
  Atom.gravityLevelOf = () => 5;
  const before = H.getBruteLoss();
  H.handleGravity();
  assert.equal(H.screenAlerts.get("gravity"), "/obj/screen/alert/veryhighgravity");
  assert.equal(H.getBruteLoss() - before, 2, "two past the threshold");
});
