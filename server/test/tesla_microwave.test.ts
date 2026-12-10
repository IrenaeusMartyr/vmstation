// tesla.dm's zap order and flags, the coils and rod against coil.dm with the coil's wire, the emitter's wires, the
// microwave against microwave.dm and wires/microwave.dm, microwave_act, and dice rigging against dice.dm
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("tesla, emitter wires, microwave, dice", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const S = await import("../src/game/power/singularity");
  const O = await import("../src/engine/obj");
  const W = await import("../src/game/wires");
  const { SSresearch } = await import("../src/game/research/techweb");
  const { departmentBudgets } = await import("../src/game/economy");
  const { Dice, DiceRig } = await import("../src/game/mining/lavaland_ruins");
  await bootGame();
  const z = world.stationZ;
  // A clear patch of empty space, away from the transition edges
  let x0 = 0, y0 = 0;
  outer: for (let x = 15; x < 230; x += 7) for (let y = 15; y < 230; y += 7) {
    let ok = true;
    for (let dx = -10; dx <= 10 && ok; dx++) for (let dy = -10; dy <= 10 && ok; dy++) {
      const t = world.turfAt(x + dx, y + dy, z) as any;
      if (!t || !t.isType("/turf/open/space") || t.contents.length) ok = false;
    }
    if (ok) { x0 = x; y0 = y; break outer; }
  }
  assert.ok(x0, "found empty space");
  const T = (dx: number, dy: number) => world.turfAt(x0 + dx, y0 + dy, z)!;
  // The flags are the original bits; TRUE (the energy ball's) is TESLA_MACHINE_EXPLOSIVE
  assert.deepEqual([O.TESLA_MACHINE_EXPLOSIVE, O.TESLA_ALLOW_DUPLICATES, O.TESLA_OBJ_DAMAGE, O.TESLA_MOB_DAMAGE, O.TESLA_MOB_STUN], [1, 2, 4, 8, 16]);

  // A coil takes the bolt before a person; it pays a point to research and engineering and passes the bolt on
  const src = world.spawn<any>("/obj/item/toy/crayon/red", T(0, 0));
  const coil = world.spawn<any>("/obj/machinery/power/tesla_coil", T(2, 0));
  coil.anchored = true;
  const victim = world.spawn<any>("/mob/living/carbon/human", T(-1, 0));
  const pts = (SSresearch.scienceTech.researchPoints["General Research"] ?? 0);
  const eng = departmentBudgets.ENG;
  const dir = S.teslaZap(src, 3, 100000, O.TESLA_MOB_DAMAGE);
  assert.equal(dir, 4, "zapped east, at the coil");
  assert.ok(coil.objFlags & O.BEING_SHOCKED, "coil being shocked");
  assert.equal((SSresearch.scienceTech.researchPoints["General Research"] ?? 0), pts + 1);
  if (eng !== undefined) assert.equal(departmentBudgets.ENG, eng + 1);
  // The coil bounced it on to the victim
  assert.ok(victim.getFireLoss() > 0, "the bounce hit the victim");
  // A shocked coil is skipped; with the person ignoring tesla (TESLA_IGNORE_1) nothing is hit
  const { TESLA_IGNORE_1 } = await import("../src/engine/atom");
  victim.flags1 |= TESLA_IGNORE_1;
  const before = victim.getFireLoss();
  S.teslaZap(src, 3, 100000, O.TESLA_MOB_DAMAGE);
  assert.equal(victim.getFireLoss(), before, "ignored");
  victim.flags1 &= ~TESLA_IGNORE_1;
  // Under a thousand does nothing
  assert.equal(S.teslaZap(src, 3, 999), src.dir);
  coil.resetShocked();

  // An open coil is just a pole: it bounces at half power
  coil.panelOpen = true;
  coil.teslaAct(100000, O.TESLA_MOB_DAMAGE, new Set());
  assert.ok(coil.objFlags & O.BEING_SHOCKED);
  coil.panelOpen = false;
  coil.resetShocked();

  // The coil's wire zaps when pulsed, on its cooldown and only on a grid
  assert.ok(coil.wires.randomize, "one randomized wire");
  assert.deepEqual(coil.wires.wires, [W.WIRE_ZAP]);
  assert.equal(coil.zap(), false, "no powernet");
  // RefreshParts: one capacitor
  assert.equal(coil.inputPowerMultiplier, 1);
  assert.equal(coil.zapCooldown, 80);
  coil.qdel();

  // A grounding rod soaks the bolt
  const rod = world.spawn<any>("/obj/machinery/power/grounding_rod", T(2, 0));
  rod.anchored = true;
  const before2 = victim.getFireLoss();
  S.teslaZap(src, 3, 100000, O.TESLA_MOB_DAMAGE);
  assert.equal(victim.getFireLoss(), before2, "the rod took it");
  rod.qdel();

  // The energy ball generator charges on explosive bolts and doesn't pass them on
  const gen = world.spawn<any>("/obj/machinery/the_singularitygen/tesla", T(3, 3));
  gen.teslaAct(5000, O.TESLA_MACHINE_EXPLOSIVE, new Set());
  assert.equal(gen.energy, 5000);
  gen.teslaAct(5000, O.TESLA_MOB_DAMAGE, new Set());
  assert.equal(gen.energy, 5000);
  gen.qdel();
  victim.qdel();

  // ---- the emitter's wires ----
  const em = world.spawn<any>("/obj/machinery/power/emitter", T(-3, -3));
  assert.deepEqual([...em.wires.wires].sort(), [W.WIRE_HACK, W.WIRE_ZAP].sort());
  em.wires.pulse(W.WIRE_HACK);
  assert.equal(em.mode, 1);
  assert.equal(em.fireBeamPulse(), false, "not welded");
  em.qdel();

  // ---- the microwave ----
  const h = world.spawn<any>("/mob/living/carbon/human", T(0, -2));
  h.toChat = () => {};
  const mw = world.spawn<any>("/obj/machinery/microwave", T(0, -3));
  mw.stat &= ~2;
  // Each tick sleeps max(12 - 2 * efficiency, 2) deciseconds; run them at once
  const waits: number[] = [];
  mw.addTimer = (fn: () => void, wait: number) => (waits.push(wait), fn());
  assert.equal(mw.maxNOfItems, 10);
  assert.equal(mw.efficiency, 1);
  h.intent = Intent.Help;
  const hold = (p: string) => {
    const I = world.spawn<any>(p, T(0, -2));
    h.putInActiveHand(I);
    return I;
  };
  const egg = hold("/obj/item/reagent_containers/food/snacks/egg");
  await mw.attackBy(egg, h);
  assert.deepEqual(mw.ingredients, [egg]);
  // The wire: cut, it buzzes and won't start; pulsed, it starts
  mw.wires.cut(W.WIRE_ACTIVATE);
  assert.ok(mw.wireDisabled);
  mw.cook();
  assert.ok(!mw.operating);
  mw.wires.cut(W.WIRE_ACTIVATE);
  const lit: boolean[] = [];
  const turnOn = mw.turnOn.bind(mw);
  mw.turnOn = () => (turnOn(), lit.push(mw.operating && mw.iconState === "mw1"));
  mw.wires.pulse(W.WIRE_ACTIVATE);
  assert.deepEqual(lit, [true], "pulsed on");
  assert.deepEqual(waits, Array(10).fill(10), "ten ticks of a second");
  assert.ok(!mw.operating, "done");
  const boiled = T(0, -3).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/boiledegg"));
  assert.ok(boiled, "cooked");
  assert.equal(mw.ingredients.length, 0);
  // Something with no cooked form burns and dirties it; a stack dirties it by its amount
  const metal = hold("/obj/item/stack/sheet/metal");
  metal.amount = 5;
  await mw.attackBy(metal, h);
  const cookie = hold("/obj/item/reagent_containers/food/snacks/badrecipe");
  await mw.attackBy(cookie, h);
  mw.loopFinish();
  assert.equal(mw.dirty, 6, "five sheets and a burnt mess");
  assert.ok(T(0, -3).contents.includes(metal), "metal never sparks it");
  // At 100 it's filthy: no more cooking until it's cleaned
  mw.dirty = 100;
  mw.updateIcon();
  assert.equal(mw.iconState, "mwbloody");
  const egg2 = hold("/obj/item/reagent_containers/food/snacks/egg");
  await mw.attackBy(egg2, h);
  assert.ok(!mw.ingredients.includes(egg2), "dirty");
  const soap = hold("/obj/item/soap");
  h.doAfter = async () => true;
  h.doMob = async () => true;
  await mw.attackBy(soap, h);
  assert.equal(mw.dirty, 0);
  // Losing power mid-cook breaks it, whatever it was doing
  await mw.attackBy(egg2, h);
  mw.stat |= 2;
  mw.start();
  assert.equal(mw.broken, 2);
  assert.equal(mw.iconState, "mwb");

  // ---- dice ----
  const d = world.spawn<any>("/obj/item/dice/d20", T(0, -2));
  assert.ok(d instanceof Dice);
  assert.equal(d.rigged, DiceRig.NotRigged);
  d.result = 17;
  d.microwaveAct(mw);
  assert.equal(d.rigged, DiceRig.BasicallyRigged);
  assert.equal(d.riggedValue, 17);
  const cursed = world.spawn<any>("/obj/item/dice/d20/fate/cursed", T(0, -2));
  assert.equal(cursed.rigged, DiceRig.TotallyRigged);
  assert.equal(cursed.riggedValue, 1);
  assert.ok(!cursed.microwaveRiggable);
  const fudge = world.spawn<any>("/obj/item/dice/fudge", T(0, -2));
  fudge.diceroll(null);
  assert.ok(["minus", "blank", "plus"].includes(fudge.result));
  const d00 = world.spawn<any>("/obj/item/dice/d00", T(0, -2));
  d00.diceroll(null);
  assert.equal(d00.result % 10, 0);
  const bag = world.spawn<any>("/obj/item/storage/pill_bottle/dice", T(0, -2));
  assert.ok(bag.contents.length >= 6, "a bag of dice");
});
