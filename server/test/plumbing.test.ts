// Plumbing: ducts joining an input gate to an output gate, ductnets breaking when a duct is unwrenched, layers and
// colours, the synthesizer, the acclimator's temperature window, a pump on a geyser and the storage tank
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("plumbing", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NORTH, SOUTH, EAST, WEST } = await import("@vmstation/shared");
  const { SSfluids, plumbingOf } = await import("../src/game/plumbing/plumbing");
  await bootGame();
  const lvl = world.loadSpaceLevel("plumbing test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(2, 2));
  h.toChat = () => {};
  h.doAfter = async () => true;

  // An input gate supplying north, an output gate turned to demand south, two ducts between
  const input = world.spawn<any>("/obj/machinery/plumbing/input", at(5, 5));
  const output = world.spawn<any>("/obj/machinery/plumbing/output", at(5, 8), { dir: NORTH });
  assert.equal(plumbingOf(input)!.supplyConnects, NORTH);
  assert.equal(plumbingOf(output)!.demandConnects, SOUTH, "turned with its dir");
  assert.ok(SSfluids.processing.has(plumbingOf(output)!), "demanders process");
  assert.ok(input.overlays.some((o: any) => o.state === "north-blue"), "supply outlet drawn");
  const d1 = world.spawn<any>("/obj/machinery/duct", at(5, 6));
  const d2 = world.spawn<any>("/obj/machinery/duct", at(5, 7));
  assert.ok(d1.duct && d1.duct === d2.duct, "one ductnet");
  assert.equal(d1.connects, NORTH | SOUTH);
  assert.equal(d1.iconState, "nduct_n_s");
  assert.ok(d1.duct.suppliers.includes(plumbingOf(input)) && d1.duct.demanders.includes(plumbingOf(output)), "both plumbers on the net");
  input.reagents.add("/datum/reagent/water", 50);
  SSfluids.fire();
  assert.equal(output.reagents.amount("/datum/reagent/water"), 10, "ten a second");
  SSfluids.fire();
  assert.equal(output.reagents.total, 20);

  // Unwrenching a duct breaks the net
  const wrench = world.spawn<any>("/obj/item/wrench", at(2, 2));
  d2.wrenchAct(h, wrench);
  assert.ok(!d2.anchored && !d2.active, "unfastened");
  assert.equal(d2.duct, null);
  SSfluids.fire();
  assert.equal(output.reagents.total, 20, "nothing flows");
  d2.wrenchAct(h, wrench);
  assert.ok(d2.anchored && d2.duct === d1.duct, "fastened back into one net");
  SSfluids.fire();
  assert.equal(output.reagents.total, 30, "flows again");

  // A duct on another layer or of another colour doesn't join; the same colour does
  const odd = world.spawn<any>("/obj/machinery/duct", at(6, 6), { layerOfDuct: 2 });
  assert.equal(odd.pixelX, -5);
  assert.ok(!(d1.connects & EAST), "different layer");
  const red = world.spawn<any>("/obj/machinery/duct", at(9, 9), { colorOfDuct: "#FF0000" });
  const blue = world.spawn<any>("/obj/machinery/duct", at(10, 9), { colorOfDuct: "#0000FF" });
  assert.ok(!red.duct || red.duct !== blue.duct, "different colours");
  const red2 = world.spawn<any>("/obj/machinery/duct", at(9, 10), { colorOfDuct: "#FF0000" });
  assert.ok(red2.duct && red2.duct === red.duct, "same colour joins");
  // Dragged together with a wrench in hand the connect is added, but connect_duct() never reads its ignore_color,
  // so differently coloured ducts still don't share a net
  h.forceMove(at(10, 10));
  h.putInHand(wrench, h.activeHand);
  red.mouseDrop(blue, h);
  assert.ok(red.connects & EAST, "connect added");
  assert.ok(!red.duct || red.duct !== blue.duct, "still separate nets");

  // Moving a plumber takes it out of the net
  output.forceMove(at(12, 12));
  assert.ok(!plumbingOf(output)!.active, "moved off");
  assert.ok(!d1.duct.demanders.includes(plumbingOf(output)));

  // The synthesizer makes its amount of one dispensable chemical
  const syn = world.spawn<any>("/obj/machinery/plumbing/synthesizer", at(15, 5));
  syn.stat = 0;
  syn.uiAct(h, "select", { reagent: "water" });
  syn.uiAct(h, "amount", { target: 3 });
  assert.equal(syn.uiData(h).current_reagent, "water");
  syn.process(2);
  assert.equal(syn.reagents.amount("/datum/reagent/water"), 3);
  syn.process(2);
  assert.equal(syn.reagents.total, 3, "no more until it's taken");
  syn.uiAct(h, "select", { reagent: "plasma" });
  assert.equal(syn.reagentId, "/datum/reagent/water", "not dispensable");
  assert.equal(syn.reagents.total, 0, "the buffer is cleared on any change");

  // The acclimator gives only within its window
  const acc = world.spawn<any>("/obj/machinery/plumbing/acclimator", at(15, 10));
  acc.stat = 0;
  const accP = plumbingOf(acc)!;
  assert.equal(accP.demandConnects, WEST);
  acc.reagents.add("/datum/reagent/water", 50);
  acc.reagents.chemTemp = 350;
  acc.targetTemperature = 300;
  assert.ok(!accP.canGive(10, null), "too hot");
  acc.allowedTemperatureDifference = 60;
  assert.ok(accP.canGive(10, null), "within the difference");
  acc.allowedTemperatureDifference = 0;
  acc.process(2);
  assert.equal(acc.acclimateState, "Cooling");
  assert.equal(acc.iconState, "acclimator_cold");
  assert.ok(acc.reagents.chemTemp < 350, "cooled");

  // A pump over an active geyser pumps two a process; without one it beeps and lets go
  const geyser = world.spawn<any>("/obj/structure/geyser", at(3, 15));
  geyser.startChemming();
  assert.equal(geyser.reagents.amount("/datum/reagent/oil"), 50);
  geyser.process();
  assert.equal(geyser.reagents.amount("/datum/reagent/oil"), 52);
  const pump = world.spawn<any>("/obj/machinery/power/liquid_pump", at(3, 15));
  pump.anchored = true;
  pump.avail = () => 5000;
  pump.process(2);
  assert.equal(pump.geyser, geyser);
  assert.equal(pump.reagents.amount("/datum/reagent/oil"), 2);
  assert.equal(pump.iconState, "pump-on");
  const lonely = world.spawn<any>("/obj/machinery/power/liquid_pump", at(4, 15));
  lonely.anchored = true;
  lonely.process(2);
  assert.ok(!lonely.anchored && lonely.geyserless, "no geyser");

  // The stationary storage tank starts empty and plumbs both ways
  const tank = world.spawn<any>("/obj/structure/reagent_dispensers/plumbed/storage", at(15, 15));
  assert.equal(tank.reagents.total, 0);
  assert.equal(plumbingOf(tank)!.demandConnects, WEST);
  assert.equal(plumbingOf(tank)!.supplyConnects, EAST);
  const water = world.spawn<any>("/obj/structure/reagent_dispensers/plumbed", at(17, 15));
  assert.equal(water.reagents.total, 1000);
  assert.equal(plumbingOf(water)!.supplyConnects, NORTH);
});
