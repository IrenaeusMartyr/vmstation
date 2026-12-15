// The supermatter engine as BoxStation maps it: the emitters start welded down on the grid, their beams turn at the
// reflectors and charge the crystal, the collectors make power of its radiation, and the crystal's end is a singularity
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";
process.env.VMSTATION_NO_LAVALAND = "1";
process.env.VMSTATION_NO_RUINS = "1";
process.env.VMSTATION_NO_AWAY = "1";

test("BoxStation's supermatter engine runs from the emitters to the grid", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Emitter, RadCollector, Supermatter } = await import("../src/game/power/engine");
  const { Reflector } = await import("../src/game/objects/shields");
  await bootGame();
  const z = world.stationZ;
  const real = async (until: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end && !until(); ) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  const sm = [...world.instancesOf(Supermatter)].find((s) => s.z === z);
  assert.ok(sm, "the crystal");
  const near = (a: { x: number; y: number; z: number }) => a.z === z && Math.max(Math.abs(a.x - sm.x), Math.abs(a.y - sm.y)) <= 11;
  const emitters = [...world.instancesOf(Emitter)].filter((e) => near(e) && e.y < sm.y);
  assert.equal(emitters.length, 3);
  for (const e of emitters) {
    assert.equal(e.state, 2, "mapped welded down");
    assert.ok(e.powernet, "and wired in");
  }
  // Their mirrors keep the diagonals they were mapped with
  const angles = [...world.instancesOf(Reflector)].filter(near).map((r) => r.rotationAngle).sort((a, b) => a - b);
  assert.deepEqual(angles, [0, 0, 45, 135, 315]);

  // Each beam, whichever way it left, ends in the crystal
  for (const e of emitters) {
    const before = sm.power;
    const beam = e.fireBeam();
    assert.ok(beam);
    await real(() => beam.destroyed, 5000);
    assert.ok(sm.power > before, `the beam from ${e.x},${e.y} reaches the crystal`);
  }

  const h = world.spawn<any>("/mob/living/carbon/human", emitters[0].getTurf()!.getStep(8));
  const collectors = [...world.instancesOf(RadCollector)].filter(near);
  assert.ok(collectors.length >= 4);
  for (const c of collectors) {
    const tank = world.spawn<any>("/obj/item/tank/internals/plasma", h.getTurf());
    h.putInHands(tank);
    assert.equal(await c.attackBy(tank, h), true);
    assert.equal(c.loadedTank, tank);
    c.attackHand(h);
    assert.ok(c.active);
  }
  for (const e of emitters) e.attackHand(h);
  // Minutes of it, as fast as it will go. The station's drawing everything its SMES gives, and the emitters still run
  const grid = collectors[0].powernet!;
  for (let i = 0; i < 90 * 20; i++) {
    Master.tick();
    if (i % 10 === 0) await new Promise((r) => setImmediate(r));
  }
  assert.ok(emitters.every((e) => e.active && e.beamPowered), "the emitters get their power");
  assert.ok(sm.power > 500, `the crystal is charged (${sm.power})`);
  assert.ok(grid.avail > 100_000, `the grid gains from it (${grid.avail})`);

  // Nothing taken from the wrench or the telekinetic
  const wrench = world.spawn<any>("/obj/item/wrench", h.getTurf());
  h.putInHands(wrench);
  await sm.wrenchAct(h, wrench);
  assert.ok(sm.anchored && !wrench.destroyed, "a crystal doesn't come loose");
  sm.attackTk(h);
  assert.equal(h.getOrganSlot?.("brain") ?? null, null, "that was a really dense idea");

  // Past saving: half a minute of countdown, then the singularity
  for (const e of emitters) e.attackHand(world.spawn<any>("/mob/living/carbon/human", e.getTurf()));
  sm.damage = 5000;
  await real(() => sm.destroyed, 40_000);
  assert.ok(sm.destroyed, "the crystal has gone");
  assert.ok(world.instancesOf((await import("../src/game/power/singularity")).Singularity).size > 0, "and left a singularity");
  process.exit(0);
});
