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
  for (const [p, dx, dy] of parts) { const a = world.spawn<any>(p, T(dx, dy)); a.dir = dir; a.anchored = true; a.constructionState = 3; a.updateIcon(); }
  const cb = world.spawn<any>("/obj/machinery/particle_accelerator/control_box", T(2, 10));
  cb.constructionState = 3; cb.anchored = true; cb.dir = dir;
  assert.ok(cb.partScan(), "PA assembled");
  cb.stat = 0;
  cb.togglePower(null);
  assert.ok(cb.active);
  // (last_shot + fire_delay) <= world.time, and the test's clock is still near zero
  for (const p of cb.connectedParts) if (p instanceof S.PAEmitter) p.lastShot = -p.fireDelay;
  cb.process(2);
  const parts2 = [...world.atoms.values()].filter((a) => a instanceof S.AcceleratedParticle) as any[];
  assert.equal(parts2.length, 3, "three particles fired");
  // a singularity generator in the line of fire soaks them up
  const gen = world.spawn<any>("/obj/machinery/the_singularitygen", T(3, 7));
  for (const p of parts2) { p.addTimer = () => 0; for (let i = 0; i < 10 && !p.destroyed; i++) { p.move(); } }
  assert.ok(gen.energy > 0, `generator charged (${gen.energy})`);
  gen.energy = 200;
  gen.process();
  assert.ok(gen.destroyed, "generator used up");
  const made = T(3, 7).contents.find((c: any) => c instanceof S.Singularity) as any;
  assert.ok(made, "singularity born");
  assert.equal(made.energy, 50);
  made.qdel();
  cb.togglePower(null);
  cb.updateIcon();
  assert.equal(cb.iconState, "control_boxp", "off and idle, assembled");
  cb.togglePower(null);
  cb.updateIcon();
  assert.equal(cb.iconState, "control_boxp1");
  cb.togglePower(null);

  // ---- the console's window, its wires and construction (particle_control.dm, wires/particle_accelerator.dm) ----
  const W = await import("../src/game/wires");
  const eng = world.spawn<any>("/mob/living/carbon/human", T(1, 10));
  const said: string[] = [];
  eng.toChat = (m: string) => said.push(m);
  const page = () => cb.uiData(eng).html as string;
  assert.ok(page().includes("All parts in place.") && page().includes("Particle Strength: 0"), page());
  await cb.uiAct(eng, "topic", { strengthup: 1 });
  await cb.uiAct(eng, "topic", { strengthup: 1 });
  await cb.uiAct(eng, "topic", { strengthup: 1 });
  assert.equal(cb.strength, 2, "limited to 2");
  assert.ok(cb.connectedParts.every((p: any) => p.strength === 2), "parts told");
  await cb.uiAct(eng, "topic", { togglep: 1 });
  assert.ok(cb.active, "toggled on");
  assert.equal(cb.connectedParts[0].iconState.endsWith("p2"), true, cb.connectedParts[0].iconState);
  // A part moving shuts it down
  const cap = cb.connectedParts.find((p: any) => p.isType("/obj/structure/particle_accelerator/end_cap"));
  cap.afterMove(cap.loc, 1);
  assert.ok(!cb.active, "moved whilst active");
  // The wires: only with the panel open; the limiter cut allows 3; pulsing power toggles; cutting strength drops two
  const wires = cb.wires;
  assert.equal(wires.wires.length, 6, "four wires and two duds");
  assert.equal(wires.interactable(eng), false);
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", T(1, 10));
  eng.putInActiveHand(screwdriver);
  await cb.attackBy(screwdriver, eng);
  assert.equal(cb.constructionState, 2);
  assert.equal(cb.assembled, false, "update_state below complete forgets the parts");
  assert.equal(cb.iconState, "control_boxw");
  assert.ok(wires.interactable(eng));
  await cb.attackBy(screwdriver, eng);
  assert.ok(cb.assembled, "rescanned");
  wires.cut(W.WIRE_LIMIT, eng);
  assert.equal(cb.strengthUpperLimit, 3);
  await cb.uiAct(eng, "topic", { strengthup: 1 });
  assert.equal(cb.strength, 3);
  wires.cut(W.WIRE_LIMIT, eng);
  assert.equal(cb.strength, 2, "mended limiter drops one");
  wires.cut(W.WIRE_STRENGTH, eng);
  assert.equal(cb.strength, 0, "cut strength drops two");
  await cb.uiAct(eng, "topic", { strengthup: 1 });
  assert.equal(cb.strength, 0, "and the buttons don't work");
  wires.cut(W.WIRE_STRENGTH, eng);
  wires.pulse(W.WIRE_POWER, eng);
  assert.ok(cb.active, "pulsed on");
  wires.cut(W.WIRE_POWER, eng);
  assert.ok(!cb.active, "cut power turns it off");
  wires.cut(W.WIRE_POWER, eng);
  wires.cut(W.WIRE_INTERFACE, eng);
  said.length = 0;
  await cb.uiAct(eng, "topic", { scan: 1 });
  assert.ok(said.some((m) => m.includes("Request timed out")), said.join("|"));
  wires.cut(W.WIRE_INTERFACE, eng);
  assert.equal(cb.interfaceControl, false, "mending doesn't restore it");
  wires.pulse(W.WIRE_INTERFACE, eng);
  assert.equal(cb.interfaceControl, true);
  // EMPs don't pulse them
  wires.empPulse();
  // A part can't be bolted down in space, and turns only when loose
  const loose = world.spawn<any>("/obj/structure/particle_accelerator/end_cap", T(8, 8));
  const wrench = world.spawn<any>("/obj/item/wrench", T(1, 10));
  eng.putInActiveHand(wrench);
  await loose.attackBy(wrench, eng);
  assert.equal(loose.constructionState, 0, "not in space");
  assert.ok(loose.examine(eng).includes("Looks like it's not attached to the flooring."));
  loose.forceMove(eng.loc);
  loose.dir = 2;
  loose.altClick(eng);
  assert.equal(loose.dir, 8, "turned clockwise");
  loose.qdel();
  // A particle that hits a blob gets its range zeroed before the decrement, and keeps going
  const pt = world.spawn<any>("/obj/effect/accelerated_particle/weak", T(9, 1));
  pt.addTimer = () => 0;
  pt.dir = 1;
  const blob = world.spawn<any>("/obj/structure/blob", T(9, 2));
  const hp = blob.objIntegrity;
  pt.move();
  assert.equal(pt.movementRange, -1);
  assert.ok(!pt.destroyed && pt.loc === T(9, 2), "forced onto it");
  assert.ok(blob.objIntegrity < hp, "blob hit for energy * 0.6");
  pt.qdel(); blob.qdel(); eng.qdel();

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
  const { SSresearch } = await import("../src/game/research/techweb");
  const points = (SSresearch.scienceTech.researchPoints["General Research"] ?? 0);
  S.teslaZap(ball, 7, 1738260, S.TESLA.MOB_DAMAGE);
  assert.equal((SSresearch.scienceTech.researchPoints["General Research"] ?? 0), points + 1, "coil made a research point");
  assert.equal(victim.getFireLoss(), 0, "victim spared, coil took the bolt");
  coil.qdel();
  rod.qdel();
  S.teslaZap(ball, 7, 1738260, S.TESLA.MOB_DAMAGE);
  assert.ok(victim.getFireLoss() > 0, "no coil, victim gets it");
  // ball can't leave the box either
  ball.moveBall(40);
  assert.ok(ball.x > x0 && ball.x < x0 + 6 && ball.y > y0 && ball.y < y0 + 6, "tesla contained");
});
