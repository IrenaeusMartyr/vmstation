// zero-g: no handholds = no walking, pushing off = drifting, jetpack = freedom
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("space movement and jetpacks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sm = await import("../src/game/mobs/spacemove");
  await bootGame();
  const deep = world.levelsWithTrait("space")[0]!;
  // a patch of pure void, far from anything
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

  // a lattice to kick off from: push east and keep going
  const lat = world.spawn<any>("/obj/structure/lattice", world.turfAt(t.x - 1, t.y, t.z));
  h.nextStep = 0;
  h.relayMove(4);
  assert.equal(h.x, t.x + 1, "pushed off");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(sm.drifting.get(h), 4, "drifting east");
  sm.SSdrift.fire();
  assert.equal(h.x, t.x + 2, "newton says keep going");
  sm.drifting.delete(h);
  lat.qdel();

  // jetpack: turn it on and fly wherever
  const jet = world.spawn<any>("/obj/item/tank/jetpack/oxygen", h.getTurf());
  assert.ok(jet instanceof sm.Jetpack);
  assert.ok(h.equipToSlot(jet, "back", true));
  jet.attackSelf(h);
  assert.ok(jet.on);
  const before = jet.air.totalMoles();
  h.nextStep = 0;
  h.relayMove(1);
  assert.equal(h.y, t.y + 1, "jetpack thrust");
  assert.ok(jet.air.totalMoles() < before, "used some gas");
});
