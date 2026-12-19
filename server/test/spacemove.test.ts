// Zero gravity (Process_Spacemove, newtonian_move, SSspacedrift, jetpack.dm): no handholds means no moving, pushing
// off means drifting until something stops you, and a switched-on jetpack moves you and uses gas
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("space movement and jetpacks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sm = await import("../src/game/mobs/spacemove");
  await bootGame();
  const deep = world.levelsWithTrait("space")[0]!;
  // A patch of pure void, far from anything
  let t = null as any;
  for (const c of world.level(deep.z)!.turfs) {
    if (!c || c.x < 20 || c.y < 20 || c.x > deep.width - 20 || c.y > deep.height - 20) continue;
    if ([...world.turfsInRange(c, 4)].every((n: any) => n.isType("/turf/open/space") && !n.contents.length)) { t = c; break; }
  }
  assert.ok(t, "found the void");
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.nextStep = 0;
  h.relayMove(4);
  assert.equal(h.x, t.x, "can't swim through space");

  // A lattice to kick off from: push east and keep going
  const lat = world.spawn<any>("/obj/structure/lattice", world.turfAt(t.x - 1, t.y, t.z));
  h.nextStep = 0;
  h.relayMove(4);
  assert.equal(h.x, t.x + 1, "pushed off");
  lat.qdel();
  assert.equal(h.inertiaDir, 4, "drifting east");
  assert.ok(sm.SSspacedrift.processing.has(h));
  h.inertiaNextMove = 0;
  sm.SSspacedrift.fire();
  assert.equal(h.x, t.x + 2, "newton says keep going");
  h.inertiaDir = 0;
  sm.SSspacedrift.processing.delete(h);

  // Jetpack: turn it on and fly wherever
  const jet = world.spawn<any>("/obj/item/tank/jetpack/oxygen", h.getTurf());
  assert.ok(jet instanceof (await import("../src/game/items/tanks")).Jetpack);
  assert.ok(h.equipToSlot(jet, "back", true));
  jet.actions.find((a: any) => a.name === "Toggle Jetpack")!.trigger();
  assert.ok(jet.on);
  const before = jet.air.totalMoles();
  h.nextStep = 0;
  h.relayMove(1);
  assert.equal(h.y, t.y + 1, "jetpack thrust");
  assert.ok(jet.air.totalMoles() < before, "used some gas");
});
