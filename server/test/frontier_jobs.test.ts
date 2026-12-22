// What each job in the Lantern Reach does all round (docs/2026-12-21-frontier.md): the reactor and the faults an engineer
// sees to, and what a scientist does with a world
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the jobs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireTimers } = await import("../src/engine/datum");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const om = await import("../src/game/overmap/overmap");
  const F = await import("../src/game/frontier/factions");
  const Y = await import("../src/game/frontier/systems");
  const G = await import("../src/game/frontier/combat");
  const MU = await import("../src/game/frontier/muster");
  const PL = await import("../src/game/frontier/plant");
  const FA = await import("../src/game/frontier/faults");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();

  const signOn = (name: string, faction: string, post: string) => {
    const p: any = new Player(name, name, `id_${name}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    p.toChat = () => {};
    p.send = () => {};
    world.players.add(p);
    MU.musterAction(p, "muster", { faction, post });
    return p;
  };
  const bob = signOn("bob", "nanotrasen", "chief");
  await SSticker.setupRound();
  const nt = Y.states.get("perihelion")!;
  const lz = Y.states.get("ninth_noon")!;
  const me = bob.mob;
  assert.ok(me && Y.stateAboard(me) === nt, "bob wakes aboard");
  // Things done with the hands take no time here
  me.doAfter = async () => true;
  const chat: string[] = [];
  me.toChat = (s: string) => void chat.push(s);
  /** A thing used on another, with whatever that needed */
  const use = async (item: any, on: any) => {
    item.useTool = async () => true;
    await on.attackBy(item, me);
  };
  const give = (type: string, vars: object = {}) => Object.assign(world.spawn<any>(type, me.getTurf()), vars);

  // ---- the reactor ----
  const P = PL.plantOf(nt)!;
  const R = Y.machinesOf(nt, Y.Reactor)[0];
  assert.equal(PL.plantOf(Y.states.get("footnote")!), null, "a cutter's reactor is a sealed unit");
  for (const st of Y.states.values()) if (st.spec.flagship && st.faction !== "settlers") {
    assert.equal(Y.machinesOf(st, PL.CoolantTank).length, 1, `${st.spec.name} has a coolant tank`);
    assert.ok([...world.instancesOf(PL.RodRack)].some((x) => st.S.shuttle.turfs().includes(x.getTurf()!)), `${st.spec.name} has a rod rack`);
  }
  const run = (st: any, seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      world.time += 10;
      PL.tickPlant(st);
    }
  };
  P.driftAt = Infinity;
  assert.equal(Y.output(nt), nt.spec.power, "out of the box she makes what is on her plate");
  // A crew that never goes near it: an hour of power, safe all the way, and warning before it ends
  let minutes = 0;
  while (P.lit && minutes < 200) {
    P.heat < 80 || assert.fail(`left alone it runs hot (${P.heat})`);
    run(nt, 60);
    minutes++;
  }
  assert.ok(minutes >= 60 && minutes <= 85, `four rods last an hour and more, untended (${minutes} minutes)`);
  assert.ok(nt.log.some((l) => /Fuel rods at/.test(l.text)), "and it says so before they are gone");
  assert.equal(Y.output(nt), 2, "then she is on her cells");
  assert.ok(PL.kept(nt) && !PL.kept(lz), "a ship nobody plays is kept for them");
  run(lz, 600);
  assert.equal(PL.plantOf(lz)!.rods[0], 1, "and burns nothing");
  run(nt, 500);
  assert.equal(P.cells, 0, "the cells last eight minutes");
  assert.equal(Y.output(nt), 0);
  assert.ok(om.maxSpeed(nt.S) > 0, "and even so she can move");
  // Back from nothing: the crank, a rod from the rack, and a light
  assert.match(PL.relight(nt)!, /rod/);
  const act = (action: string, p: object = {}) => R.uiAct(me, action, p as never);
  await act("crank");
  assert.equal(P.cells, 100, "the crank fills the cells");
  const rack = [...world.instancesOf(PL.RodRack)].find((x) => nt.S.shuttle.turfs().includes(x.getTurf()!))!;
  assert.equal(rack.held.length, 4, "there are four spares in the rack");
  rack.attackHand(me);
  const rod = [...me.contents].find((x: any) => x instanceof PL.FuelRod) as any;
  assert.ok(rod instanceof PL.FuelRod, "one comes away in the hand");
  await use(rod, R);
  assert.equal(P.rods.filter((r) => r === 1).length, 1);
  assert.ok(rod.charge < 0.02, "and the dead one comes out");
  await act("light");
  assert.ok(P.lit, `it lights: ${chat.slice(-2)}`);
  assert.equal(Y.output(nt), 3, "one rod is a quarter of it");
  // Plasma makes a dead rod good
  rack.put(rod.charge);
  rod.qdel();
  await use(give("/obj/item/stack/sheet/mineral/plasma", { amount: 50 }), rack);
  assert.ok(rack.held.every((c) => c > 0.99), `twenty sheets a rod (${rack.held})`);
  P.rods = [1, 1, 1, 1];
  // Tuned, she gives one more for fewer rods
  run(nt, 5);
  const before = P.rods[0]!;
  run(nt, 100);
  const loose = before - P.rods[0]!;
  for (const [i, d] of PL.DIALS.entries()) await act("dial", { dial: d, to: P.wants[i] });
  assert.equal(PL.tune(P), 1);
  assert.equal(Y.output(nt), nt.spec.power + 1, "in tune there is a unit to the good");
  const mid = P.rods[0]!;
  run(nt, 100);
  assert.ok(mid - P.rods[0]! < loose * 0.95, "and it burns less");
  // Wide open: a third more, near the edge when tuned, over it when nobody is minding it
  P.coolant = 100;
  await act("throttle", { to: "over" });
  run(nt, 400);
  assert.ok(Y.output(nt) >= 13 && P.lit && P.heat > 70 && P.heat < 100, `tuned it can be held wide open (${P.heat})`);
  P.coolant = 55;
  for (let i = 0; i < 400 && P.lit; i++) run(nt, 1);
  assert.ok(!P.lit, "short of coolant it can't, and the interlock drops the rods");
  assert.match(PL.relight(nt) ?? "", /hot/, "it has to cool first");
  await act("throttle", { to: "full" });
  run(nt, 200);
  await act("light");
  assert.ok(P.lit);
  // Coolant: by the drum, and by the bucket
  const tank = Y.machinesOf(nt, PL.CoolantTank)[0];
  P.coolant = 20;
  await use(give("/obj/item/coolant_drum"), tank);
  assert.equal(Math.round(P.coolant), 70);
  const pail = give("/obj/item/reagent_containers/glass/bucket");
  pail.reagents.add("/datum/reagent/water", 50);
  await use(pail, tank);
  assert.ok(P.coolant > 72 && !pail.reagents.amount("/datum/reagent/water"), "water will do at a pinch");
  // The cells, all at once
  P.cells = 100;
  const plain = Y.output(nt);
  await act("boost");
  assert.equal(Y.output(nt), plain + 3, "three more for half a minute");
  world.time += 301;
  assert.equal(Y.output(nt), plain);
  // With the interlock out it doesn't stop
  await act("interlock");
  P.coolant = 5;
  P.lit = true;
  await act("throttle", { to: "over" });
  const whole = R.objIntegrity;
  run(nt, 60);
  assert.ok(P.lit && R.objIntegrity < whole, "it comes apart instead");
  await act("flush");
  await act("interlock");
  run(nt, 5);
  await act("throttle", { to: "full" });
  P.coolant = 100;
  P.lit = true;
  R.objIntegrity = R.maxIntegrity;
  R.stat &= ~2;

  // ---- faults ----
  const kit: Record<string, any> = {
    wrench: give("/obj/item/wrench"), screwdriver: give("/obj/item/screwdriver"), wirecutter: give("/obj/item/wirecutters"), crowbar: give("/obj/item/crowbar"),
    welder: give("/obj/item/weldingtool/largetank"), multitool: give("/obj/item/multitool"), cable: give("/obj/item/stack/cable_coil", { amount: 30 }),
  };
  for (const id of Y.SYSTEMS) Y.setPower(nt, id, 2);
  for (const K of FA.FAULTS) {
    const was = { units: Y.output(nt), sys: Object.fromEntries(Y.SYSTEMS.map((s) => [s, Y.effect(nt, s)])) };
    const it = FA.startFault(nt, K.id)!;
    assert.ok(it, `${K.name} finds a wall`);
    assert.ok(it.getTurf()!.isType("/turf/open/floor") && Y.stateAboard(it) === nt, "aboard");
    if ((Y.SYSTEMS as readonly string[]).includes(K.hits)) assert.ok(Y.effect(nt, K.hits as never) < was.sys[K.hits], `${K.name} tells on the ${K.hits}`);
    if (K.hits === "units") assert.equal(Y.output(nt), was.units - 1);
    if (K.hits === "coolant") {
      const c = P.coolant;
      FA.tickFaults(nt);
      assert.ok(P.coolant < c);
    }
    // The wrong tool only says what the right one is
    const wrong = K.steps[0].with === "wrench" ? "crowbar" : "wrench";
    await use(kit[wrong], it);
    assert.equal(it.stage, 0);
    for (let i = 0; i < 40 && !it.destroyed; i++) {
      const w = it.needs.with;
      if (w === "hand") {
        it.attackHand(me);
        for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r));
      } else await use(kit[w], it);
      // A shock drops things and knocks people down
      me.setStun?.(0);
      me.setParalyzed?.(0);
    }
    assert.ok(it.destroyed, `${K.name} can be mended with what it asks for (${it.needs.with})`);
    assert.equal(Y.output(nt), was.units, "and then nothing is wrong");
  }
  assert.ok(P.mended >= FA.FAULTS.length);
  // Left, it gets worse
  const bad = FA.startFault(nt, "relay")!;
  const once = Y.effect(nt, "sensors");
  world.time = bad.worseAt;
  FA.tickFaults(nt);
  assert.ok(bad.worse && Y.effect(nt, "sensors") < once);
  for (const x of FA.faultsOf(nt)) x.qdel();
  // They come by themselves, a few at a time
  let seen = 0;
  for (let i = 0; i < 60 * 60; i++) {
    world.time += 10;
    FA.tickFaults(nt);
    const n = FA.faultsOf(nt).length;
    assert.ok(n <= 5, `never a shipful (${n})`);
    if (n > 1) for (const x of FA.faultsOf(nt).slice(1)) x.qdel(), seen++;
  }
  assert.ok(seen + FA.faultsOf(nt).length >= 3, `an hour with one aboard brings some (${seen})`);
  assert.equal(FA.faultsOf(lz).length, 0, "and none to a ship nobody is on");
  fireTimers(world.time);
  void F, void G, void om;

  // ---- science ----
  const LB = await import("../src/game/frontier/lab");
  const KN = await import("../src/game/frontier/knowledge");
  const DS = await import("../src/game/frontier/discoveries");
  const { standings } = F;
  for (const [, st] of Y.states) if (st.spec.flagship && st.faction !== "settlers") assert.ok(Y.machinesOf(st, LB.AssayBench).length, `${st.spec.name} has an assay bench`);
  const world1 = om.sectors.get("verdance")!;
  const z = world1.levels[0];
  const D0 = DS.discoveriesOn([z])[0];
  const ground = D0.getTurf()!.z === z && [...world.turfsInRange(D0.getTurf()!, 30)].find((T: any) => T.isType("/turf/open") && !T.density && !/plasteel|carpet|wood/.test(T.type) && T.area.type.includes("planet")) as any;
  const home = me.getTurf()!;
  me.forceMove(ground);
  const kit2 = world.spawn<any>("/obj/item/sample_case", me);
  const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));
  kit2.attackSelf(me);
  await settle();
  assert.deepEqual(kit2.samples.map((x: any) => x.kind), ["air"], "used in the hand it takes the air");
  kit2.preAttack(ground, me);
  await settle();
  kit2.preAttack(ground, me);
  await settle();
  assert.deepEqual(kit2.samples.map((x: any) => x.kind), ["air", "mineral"], "the ground, and only once");
  const beast = world.spawn<any>("/mob/living/simple_animal/hostile/bear", ground);
  assert.equal(typeof LB.sampleable(beast), "string", "a live bear would rather not");
  beast.death();
  kit2.preAttack(beast, me);
  await settle();
  assert.equal(kit2.samples.length, 3);
  // A discovery logged brings a piece of itself away
  const D = DS.discoveriesOn([z])[0];
  me.forceMove(D.getTurf()!);
  const sc = world.spawn<any>("/obj/item/field_scanner", me);
  sc.attackSelf(me);
  await settle();
  assert.ok(D.loggedBy.includes("nanotrasen"));
  assert.ok(kit2.samples.some((x: any) => x.kind === "relic"), "and it goes in the case");
  me.forceMove(home);
  const bench = Y.machinesOf(nt, LB.AssayBench)[0];
  await bench.attackBy(kit2, me);
  assert.equal(bench.drawer.length, 4);
  assert.equal(kit2.samples.length, 0);
  // Judged as anybody would
  assert.deepEqual(LB.judge([0, 1, 2, 3], [0, 2, 1, 4]), { right: 1, near: 2 });
  assert.deepEqual(LB.judge([0, 0, 1], [0, 1, 1]), { right: 2, near: 0 });
  const S = LB.science.nanotrasen;
  const ripe = () => {
    world.time += 25;
    fireTimers(world.time);
  };
  const solve = async (x: any) => {
    await bench.uiAct(me, "load", { id: x.id });
    const A = bench.assay!;
    assert.ok(A, "it goes under the lens");
    // Two rows, the second of them right
    const wrong = A.answer.map((n) => (n + 1) % 5);
    await bench.uiAct(me, "run", { set: wrong });
    ripe();
    assert.equal(A.rows.length, 1);
    await bench.uiAct(me, "run", { set: A.answer });
    ripe();
    assert.equal(bench.assay, null);
  };
  let had = S.data;
  for (const x of [...bench.drawer]) {
    await solve(x);
    assert.ok(S.data > had, "every one teaches something");
    had = S.data;
  }
  assert.match((bench.uiData(me) as any).last, /nobody has done it before us/);
  // Everything from one world has something in common
  const V = world1.id;
  const make = (kind: any, subject: string) => {
    const x = world.spawn<any>("/obj/item/frontier_sample", bench).setUp(kind, world1, subject, subject, 5);
    bench.begin(x);
    return bench.assay!.answer;
  };
  const answers = ["a", "b", "c", "d", "e", "f"].map((n) => make("life", n));
  assert.ok([0, 1, 2].some((i) => answers.every((a) => a[i] === answers[0][i])), "one reagent, in one place");
  assert.ok((bench.uiData(me) as any).assay.hint, "and after four of them the bench says so");
  // Used up, and left to itself
  const before2 = S.data;
  for (let i = 0; i < 8; i++) {
    bench.run(bench.assay!.answer.map((n, k) => (k ? n : (n + 1) % 6)));
    ripe();
  }
  assert.equal(bench.assay, null, "eight rows and it is gone");
  const poor = S.data - before2;
  make("life", "g");
  bench.leave();
  world.time += 460;
  fireTimers(world.time);
  assert.ok(bench.assay === null && S.data - before2 - poor > poor, "the bench alone does better than guessing badly");
  // Papers
  const P0 = LB.projectById("rods")!;
  S.data = 0;
  assert.match(LB.wontStart("nanotrasen", P0)!, /assay|data/);
  S.data = 500;
  Object.assign(S.done, { life: 9, mineral: 9, relic: 9, air: 9 });
  const inf = standings.nanotrasen.influence;
  assert.equal(LB.startProject("nanotrasen", "rods", "bob"), null);
  assert.match(LB.startProject("nanotrasen", "moss", "bob")!, /One at a time/);
  for (let i = 0; i < 100 && S.project; i++) LB.tickLab();
  assert.ok(KN.knows("nanotrasen", "rods"), "written up in a few minutes");
  assert.ok(standings.nanotrasen.influence > inf);
  assert.equal(LB.filed.get("rods"), "nanotrasen");
  const range = Y.sensorRange(nt);
  const showed = Y.signature(nt);
  for (const Q of LB.PROJECTS) if (!Q.only || Q.only === "nanotrasen") LB.file("nanotrasen", Q, "bob");
  assert.ok(Y.sensorRange(nt) > range && Y.signature(nt) < showed);
  assert.ok(bench.getTurf()!.contents.some((x: any) => x.type === "/obj/item/stilling_horn") && bench.getTurf()!.contents.some((x: any) => x.name === "wound moss"));
  const purse = standings.lizard.credits;
  LB.file("lizard", P0, null);
  assert.equal(standings.lizard.credits, purse - 300, "the journal sends its bill");
  // The horn
  const wolf = world.spawn<any>("/mob/living/simple_animal/hostile/bear", home);
  const horn = bench.getTurf()!.contents.find((x: any) => x.type === "/obj/item/stilling_horn") as any;
  horn.attackSelf(me);
  const { AIStatus } = await import("../src/game/mobs/simple");
  assert.equal(wolf.aiStatus, AIStatus.Off, "a bear lies down");
  assert.notEqual(typeof LB.sampleable(wolf), "string", "and can be sampled as it is");
  world.time += 310;
  fireTimers(world.time);
  assert.notEqual(wolf.aiStatus, AIStatus.Off);
  wolf.qdel();
});
