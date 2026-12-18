// The supermatter engine as BoxStation maps it: the emitters start wrenched down and have to be welded to the floor,
// which puts them on the grid; their beams turn at the reflectors and charge the crystal, the collectors make power of its radiation, and the crystal's end is a singularity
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
  const { Emitter, RadCollector, Supermatter } = await import("../src/game/power/supermatter");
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
  const welder = world.spawn<any>("/obj/item/weldingtool/experimental", emitters[0].getTurf()!.getStep(8));
  const engineer = world.spawn<any>("/mob/living/carbon/human", welder.loc);
  engineer.putInHands(welder);
  welder.attackSelf(engineer);
  for (const e of emitters) {
    assert.ok(e.anchored && e.state === 1, "mapped wrenched down, not welded");
    e.attackHand(engineer);
    assert.ok(!e.active, "it won't start until it's welded");
    engineer.forceMove(e.getTurf()!.getStep(8) ?? e.getTurf()!);
    const welding = e.welderAct(engineer, welder);
    await real(() => e.state === 2, 15_000);
    await welding;
    assert.equal(e.state, 2, "welded");
    assert.ok(e.powernet, "and wired in");
  }
  // Their mirrors keep the diagonals they were mapped with
  const angles = [...world.instancesOf(Reflector)].filter(near).map((r) => r.rotationAngle).sort((a, b) => a - b);
  assert.deepEqual(angles, [0, 0, 45, 135, 315]);

  // Each beam, whichever way it left, ends in the crystal
  for (const e of emitters) {
    const before: number = sm.power;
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
  // What it leaves starts at stage two, the smallest that grows with nothing feeding it
  const { EnergyBall, STAGE, Singularity } = await import("../src/game/power/singularity");
  const balls = () => [...world.instancesOf(EnergyBall)].filter((b) => !b.miniball);
  const singulo = [...world.instancesOf(Singularity)].find((s) => !(s instanceof EnergyBall))!;
  assert.ok(singulo.currentSize >= STAGE.TWO, "and left a singularity already feeding itself");
  const energy = singulo.energy;
  await real(() => singulo.destroyed || singulo.energy > energy + 500, 30_000);
  assert.ok(!singulo.destroyed && singulo.energy > energy + 500 && singulo.currentSize > STAGE.TWO, "which grows on the station");
  // Charged past the power penalty threshold it leaves a tesla too, with its first mini-ball
  const far = world.level(z)!.turfs.find((t) => t?.isType("/turf/open/space") && Math.max(Math.abs(t.x - singulo.x), Math.abs(t.y - singulo.y)) > 60)!;
  const second = world.spawn<InstanceType<typeof Supermatter>>("/obj/machinery/power/supermatter_crystal", far);
  second.power = 6000;
  const had = new Set(balls());
  second.explode();
  const ball = balls().find((b) => !had.has(b))!;
  assert.equal(ball.orbiting.length, 1);
  process.exit(0);
});
