// Containment fields hold a singularity, the PA charges a generator, the tesla powers coils
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("singularity + tesla engines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/power/singularity");
  await bootGame();
  const z = world.stationZ;
  // find a 12x12 patch of empty space to play in,
  let x0 = 0, y0 = 0;
  // clear of the transition edges, where loose things are carried to the next level
  outer: for (let x = 10; x < 230; x += 7) for (let y = 10; y < 230; y += 7) {
    let ok = true;
    for (let dx = 0; dx < 12 && ok; dx++) for (let dy = 0; dy < 12 && ok; dy++) {
      const t = world.turfAt(x + dx, y + dy, z) as any;
      if (!t || !t.isType("/turf/open/space") || t.contents.length) ok = false;
    }
    if (ok) { x0 = x; y0 = y; break outer; }
  }
  assert.ok(x0, "found empty space");
  const T = (dx: number, dy: number) => world.turfAt(x0 + dx, y0 + dy, z) as any;
  const now = (a: any) => { a.addTimer = (fn: () => void) => fn(); return a; };

  // ---- four field generators in a square, 6 apart ----
  const gens = [[0, 0], [6, 0], [0, 6], [6, 6]].map(([dx, dy]) => now(world.spawn<any>("/obj/machinery/field/generator", T(dx, dy))));
  for (const g of gens) { g.anchored = true; g.fgState = 2; g.power = 250; g.active = 1; }
  for (const g of gens) g.startFields();
  const fields = [...world.atoms.values()].filter((a) => a instanceof S.ContainmentField);
  assert.equal(fields.length, 20, "5 field tiles per side");
  assert.ok(gens.every((g: any) => g.active === 2), "generators online");
  // Walking into a field hurts
  const h = world.spawn<any>("/mob/living/carbon/human", T(3, 1));
  const f = T(3, 0).contents.find((c: any) => c instanceof S.ContainmentField);
  f.addTimer = () => 0;
  f.bumpedBy(h);
  assert.ok(h.getFireLoss() > 0, "shocked");
  h.qdel();

  // ---- a singularity in the middle stays put ----
  const sing = world.spawn<any>("/obj/singularity", T(3, 3), { startingEnergy: 300 });
  sing.event = () => {};
  sing.process();
  assert.equal(sing.currentSize, S.STAGE.TWO, "grew to stage two");
  for (let i = 0; i < 40; i++) sing.process();
  assert.ok(sing.x > x0 && sing.x < x0 + 6 && sing.y > y0 && sing.y < y0 + 6, `still inside the box (${sing.x - x0},${sing.y - y0})`);
  assert.equal([...world.atoms.values()].filter((a) => a instanceof S.ContainmentField && !a.destroyed).length, 20, "fields intact");
  // The gens run dry eventually without emitters... but beams top them up
  const beam = world.spawn<any>("/obj/item/projectile/beam/emitter", null);
  gens[0].power = 0;
  gens[0].bulletAct(beam);
  assert.ok(gens[0].power > 0, "emitter beam charges the generator");
  sing.qdel();

  // ---- particle accelerator, pointing south from (x0+3, y0+11) ----
  const dir = 2;
  const parts: [string, number, number][] = [
    ["/obj/structure/particle_accelerator/end_cap", 3, 11], ["/obj/structure/particle_accelerator/fuel_chamber", 3, 10], ["/obj/structure/particle_accelerator/power_box", 3, 9],
    ["/obj/structure/particle_accelerator/particle_emitter/center", 3, 8], ["/obj/structure/particle_accelerator/particle_emitter/left", 2, 8], ["/obj/structure/particle_accelerator/particle_emitter/right", 4, 8],
  ];
  for (const [p, dx, dy] of parts) { const a = world.spawn<any>(p, T(dx, dy)); a.dir = dir; a.anchored = true; a.construction = 3; a.updateIcon(); }
  const cb = world.spawn<any>("/obj/machinery/particle_accelerator/control_box", T(2, 10));
  cb.construction = 3; cb.anchored = true; cb.dir = dir;
  assert.ok(cb.partScan(), "PA assembled");
  cb.stat = 0;
  cb.togglePower(null);
  assert.ok(cb.active);
  cb.process(2);
  const parts2 = [...world.atoms.values()].filter((a) => a instanceof S.AcceleratedParticle) as any[];
  assert.equal(parts2.length, 3, "three particles fired");
  // a singularity generator in the line of fire soaks them up
  const gen = world.spawn<any>("/obj/machinery/the_singularitygen", T(3, 6));
  for (const p of parts2) { p.addTimer = () => 0; for (let i = 0; i < 10 && !p.destroyed; i++) p.tick(); }
  assert.ok(gen.energy > 0, `generator charged (${gen.energy})`);
  gen.energy = 200;
  gen.process();
  assert.ok(gen.destroyed, "generator used up");
  const made = T(3, 6).contents.find((c: any) => c instanceof S.Singularity) as any;
  assert.ok(made, "singularity born");
  assert.equal(made.energy, 50);
  made.qdel();
  cb.togglePower(null);

  // ---- tesla: the ball zaps a coil before it zaps you ----
  const tgen = world.spawn<any>("/obj/machinery/the_singularitygen/tesla", T(3, 3));
  tgen.energy = 250;
  tgen.process();
  const ball = T(3, 3).contents.find((c: any) => c instanceof S.EnergyBall) as any;
  assert.ok(ball, "energy ball born");
  const coil = world.spawn<any>("/obj/machinery/power/tesla_coil", T(5, 3));
  coil.anchored = true;
  // Bounces off the coil land in a grounding rod, like a proper tesla setup
  const rod = world.spawn<any>("/obj/machinery/power/grounding_rod", T(5, 4));
  rod.anchored = true;
  const victim = world.spawn<any>("/mob/living/carbon/human", T(2, 3));
  let powered = 0;
  world.events.on("teslaCoilPower", (_c: any, p: number) => (powered += p));
  S.teslaZap(ball, 7, 1738260, S.TESLA.MOB_DAMAGE);
  assert.ok(powered > 0, "coil made power");
  assert.equal(victim.getFireLoss(), 0, "victim spared, coil took the bolt");
  coil.qdel();
  rod.qdel();
  S.teslaZap(ball, 7, 1738260, S.TESLA.MOB_DAMAGE);
  assert.ok(victim.getFireLoss() > 0, "no coil, victim gets it");
  // ball can't leave the box either
  ball.moveBall(40);
  assert.ok(ball.x > x0 && ball.x < x0 + 6 && ball.y > y0 && ball.y < y0 + 6, "tesla contained");
});
