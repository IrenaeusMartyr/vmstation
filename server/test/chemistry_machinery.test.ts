// Chemistry machinery: the dispenser and its recipes, the ChemMaster's buffer and pills, the synthesizer, the smoke machine
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("chemistry machinery", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const lvl = world.loadSpaceLevel("chem test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  h.doAfter = async () => true;

  // Dispenser: a beaker, the amounts it allows, water from the cell, recipes recorded and replayed
  const disp = world.spawn<any>("/obj/machinery/chem_dispenser", at(6, 5));
  disp.stat = 0;
  disp.isOperational = () => true;
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", at(5, 5));
  h.putInHand(beaker, h.activeHand);
  await disp.attackBy(beaker, h);
  assert.equal(disp.beaker, beaker, "loaded");
  const data = disp.uiData(h);
  assert.ok(data.isBeakerLoaded && data.chemicals.some((c: any) => c.id === "water"), "water on offer");
  assert.ok(!(await disp.uiAct(h, "amount", { target: 7 })), "not a transfer amount of the beaker");
  await disp.uiAct(h, "amount", { target: 10 });
  assert.equal(disp.amount, 10);
  const charge = disp.cell.charge;
  await disp.uiAct(h, "dispense", { reagent: "water" });
  assert.equal(beaker.reagents.amount("/datum/reagent/water"), 10, "dispensed");
  assert.ok(disp.cell.charge < charge, "used power");
  await disp.uiAct(h, "remove", { amount: 5 });
  assert.equal(beaker.reagents.total, 5, "removed");
  await disp.uiAct(h, "record_recipe", {});
  await disp.uiAct(h, "dispense", { reagent: "water" });
  await disp.uiAct(h, "dispense", { reagent: "sugar" });
  assert.equal(beaker.reagents.total, 5, "recording doesn't dispense");
  prompts.text = async () => "Sugar water";
  h.forceMove(at(5, 5));
  await disp.uiAct(h, "save_recording", {});
  assert.deepEqual(disp.savedRecipes["Sugar water"], { water: 10, sugar: 10 });
  await disp.uiAct(h, "dispense_recipe", { recipe: "Sugar water" });
  assert.equal(beaker.reagents.amount("/datum/reagent/consumable/sugar"), 10, "recipe replayed");

  // ChemMaster: into the buffer, pills into a loaded bottle, the rest destroyed
  const cm = world.spawn<any>("/obj/machinery/chem_master", at(4, 5));
  cm.stat = 0;
  cm.isOperational = () => true;
  disp.replaceBeaker(h);
  await cm.attackBy(beaker, h);
  assert.equal(cm.beaker, beaker, "master loaded");
  const pb = world.spawn<any>("/obj/item/storage/pill_bottle", at(5, 5));
  h.putInHand(pb, h.activeHand);
  await cm.attackBy(pb, h);
  assert.equal(cm.bottle, pb, "pill bottle loaded");
  await cm.uiAct(h, "transferToBuffer", { id: "water", amount: 1000 });
  assert.equal(cm.reagents.amount("/datum/reagent/water"), 15, "all the water in the buffer");
  assert.equal(beaker.reagents.amount("/datum/reagent/water"), 0);
  prompts.text = async () => "Wet";
  prompts.num = async () => 3;
  await cm.uiAct(h, "createPill", { many: 1 });
  // target_loc is drop_location() either way, so they land beside the bottle rather than in it
  const pills = at(4, 5).contents.filter((o: any) => o.isType("/obj/item/reagent_containers/pill"));
  assert.equal(pills.length, 3, "three pills");
  assert.equal(pb.contents.length, 0, "none in the bottle");
  assert.equal(pills[0].name, "Wet pill");
  assert.equal(pills[0].reagents.total, 5, "split evenly");
  await cm.uiAct(h, "transferToBuffer", { id: "sugar", amount: 5 });
  await cm.uiAct(h, "transferFromBuffer", { id: "sugar", amount: 2 });
  assert.equal(beaker.reagents.amount("/datum/reagent/consumable/sugar"), 7, "back to the beaker by default");
  await cm.uiAct(h, "toggleMode", {});
  await cm.uiAct(h, "transferFromBuffer", { id: "sugar", amount: 5 });
  assert.equal(cm.reagents.total, 0, "destroy mode");
  assert.equal(beaker.reagents.amount("/datum/reagent/consumable/sugar"), 7, "the beaker kept the rest");
  await cm.uiAct(h, "analyze", { id: "sugar" });
  assert.equal(cm.screen, "analyze");
  assert.equal(cm.analyzeVars.name, "Sugar");

  // The synthesizer makes its own bluespace beaker
  const syn = world.spawn<any>("/obj/machinery/chem_dispenser/chem_synthesizer", at(8, 5));
  syn.stat = 0;
  syn.isOperational = () => true;
  await syn.uiAct(h, "makecup", {});
  assert.ok(syn.beaker?.isType("/obj/item/reagent_containers/glass/beaker/bluespace"), "a bluespace beaker");

  // The heater's examine and the grinder's radial need a beaker or something inside
  const gr = world.spawn<any>("/obj/machinery/reagentgrinder", at(9, 5));
  gr.stat = 0;
  h.forceMove(at(9, 6));
  const seen = gr.examine(h).join("\n");
  assert.ok(seen.includes("Grinding reagents at <b>100%</b>"), seen);
  let offered: string[] = [];
  prompts.radial = async (_u: any, _a: any, choices: any[]) => ((offered = choices.map((c) => c.key)), null);
  h.forceMove(at(9, 6));
  h.dropItem(h.getActiveHeld());
  const large = gr.beaker;
  // With just an empty beaker the only choice is taken without a menu
  await gr.uiInteract(h);
  assert.deepEqual(offered, []);
  assert.equal(gr.beaker, null, "ejected");
  assert.equal(large.loc, h, "into the hands");
  await gr.attackBy(large, h);
  assert.equal(gr.beaker, large, "back in");
  large.reagents.add("/datum/reagent/consumable/milk", 15);
  await gr.uiInteract(h);
  assert.deepEqual(offered, ["eject", "mix"]);
});
