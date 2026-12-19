// Cryo (cryo.dm): the cell shares its cold gas's temperature with the patient, puts them to sleep below freezing,
// drips the beaker in so cryoxadone heals them, and shuts off without oxygen
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cryo cell heals with cryoxadone", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.type.includes("atmospherics"));
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (free(t) && free(t?.getStep(2))) { floor = t; break; }
  // The cell connects south, onto a pipe
  const cell = world.spawn<any>("/obj/machinery/atmospherics/components/unary/cryo_cell", floor, { dir: 2 });
  world.spawn("/obj/machinery/atmospherics/pipe/simple/general/visible", floor.getStep(2), { dir: 1 });
  await Promise.resolve();
  assert.ok(cell.nodes[0], "piped in");
  cell.stat = 0;
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.adjustBruteLoss(40);
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  beaker.reagents.add("/datum/reagent/medicine/cryoxadone", 50);
  cell.beaker = beaker;
  beaker.forceMove(cell);
  cell.stateOpen = true;
  cell.closeMachine(h);
  assert.equal(cell.occupant, h, "inside");
  cell.uiAct(h, "power");
  assert.ok(cell.on, "switched on");
  // The patient is drawn in the tube with their own body and clothes, under the cover
  h.updateIcon();
  cell.runningAnim = false;
  cell.updateIcon();
  const inTube = cell.overlays.filter((o: any) => h.overlays.some((own: any) => own.icon === o.icon && own.state === o.state));
  assert.ok(h.overlays.length > 2 && inTube.length === h.overlays.length, `drawn whole (${inTube.length} of ${h.overlays.length})`);
  assert.ok(inTube.every((o: any) => o.dir === 2 && o.layer < cell.overlays.find((c: any) => c.state === "cover-on").layer), "facing out, behind the glass");
  const chill = () => {
    const air = cell.airs[0];
    air.gases = { o2: 200 };
    air.temperature = 73;
  };
  for (let i = 0; i < 40; i++) {
    chill();
    cell.processAtmos();
    cell.process(2);
  }
  assert.ok(h.bodytemperature < 273.15, `chilled (${h.bodytemperature})`);
  assert.ok(h.isSleeping(), "asleep below freezing");
  assert.ok(h.reagents.amount("/datum/reagent/medicine/cryoxadone") > 0 || h.getBruteLoss() < 40, "dripped the cryoxadone in");
  for (let i = 0; i < 40; i++) {
    chill();
    cell.processAtmos();
    cell.process(2);
    h.life(2);
  }
  assert.ok(h.getBruteLoss() < 40, `healed (${h.getBruteLoss()})`);
  // No oxygen in its gas: it turns itself off
  cell.on = true;
  cell.airs[0].gases = { n2: 200 };
  cell.processAtmos();
  assert.equal(cell.on, false, "needs oxygen");
});
