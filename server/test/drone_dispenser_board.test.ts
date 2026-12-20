// vmstation: the drone shell dispenser's board. Drone Fabrication, a node beside Artificial Intelligence, unlocks its design, the circuit imprinter
// prints it, a machine frame builds the dispenser from it, and the dispenser comes apart into it again
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("the drone shell dispenser's board, from research to a working dispenser and back", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const C = await import("../src/game/machinery/construction");
  const { SSresearch, IMPRINTER } = await import("../src/game/research/techweb");
  await bootGame();

  // ---- the research tree ----
  const node = SSresearch.techwebNodeById("drone_fabrication");
  const ai = SSresearch.techwebNodeById("ai");
  assert.equal(node.displayName, "Drone Fabrication");
  assert.deepEqual(node.designIds, ["drone_dispenser"], "its own node has the design");
  assert.deepEqual(node.prereqIds, ai.prereqIds, "on the same level as AI unit research: Basic Robotics and the positronic brain");
  assert.deepEqual(node.researchCosts, ai.researchCosts, "for the same points");
  assert.equal(node.exportPrice, ai.exportPrice);
  assert.deepEqual(SSresearch.techwebNodeById("robotics").designIds, ["paicard"], "Basic Robotics Research keeps the pAI card alone");
  const D = SSresearch.techwebDesignById("drone_dispenser");
  assert.equal(D.buildPath, "/obj/item/circuitboard/machine/drone_dispenser");
  assert.ok(D.buildType & IMPRINTER, "printed on the circuit imprinter");
  assert.deepEqual(D.materials, { "/datum/material/glass": 1000 }, "a board's glass");
  const sci = SSresearch.scienceTech;
  assert.ok(!sci.isDesignResearchedId("drone_dispenser"), "not known at round start");
  sci.researchNodeId("robotics", true, false, false);
  assert.ok(!sci.isDesignResearchedId("drone_dispenser"), "Basic Robotics alone doesn't unlock it");
  assert.ok(!sci.availableNodes.has("drone_fabrication"), "nor opens the node: it needs the positronic brain too");
  sci.researchNodeId("posibrain", true, false, false);
  assert.ok(sci.availableNodes.has("drone_fabrication") && sci.availableNodes.has("ai"), "which opens it, with the AI node");
  sci.researchNodeId("drone_fabrication", true, false, false);
  assert.ok(sci.isDesignResearchedId("drone_dispenser"), "researching the node unlocks it");

  // ---- the circuit imprinter prints the board ----
  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.isBlocked() && !t.contents.length) as any[];
  const imprinterAt = floors[0];
  const imprinter = world.spawn<any>("/obj/machinery/rnd/production/circuit_imprinter", imprinterAt);
  imprinter.stat = 0;
  imprinter.linkedConsole = { storedResearch: sci };
  imprinter.say = () => {};
  imprinter.remoteMats.matContainer.insertAmountMat(10_000, "/datum/material/glass");
  assert.ok(imprinter.userTryPrintId("drone_dispenser", 1, null), "printing starts");
  const printed = () => imprinterAt.contents.find((c: any) => c.isType("/obj/item/circuitboard/machine/drone_dispenser"));
  for (let i = 0; i < 100 && !printed(); i++) await passTime(100);
  const board = printed();
  assert.ok(board, "the board comes out");
  assert.equal(board.name, "Drone Shell Dispenser (Machine Board)");

  // ---- a machine frame builds the dispenser ----
  const floor = floors.find((t) => t !== imprinterAt && !t.contents.length)!;
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const hold = (p: string | any, amount?: number) => {
    h.dropItem(h.getActiveHeld());
    const i = typeof p === "string" ? world.spawn<any>(p, floor) : p;
    if (amount) i.amount = amount;
    h.putInHand(i, h.activeHand);
    return i;
  };
  const tool = (p: string) => {
    const i = hold(p);
    i.useTool = async () => true;
    return i;
  };
  const frame = world.spawn<any>("/obj/structure/frame/machine", floor);
  await frame.attackBy(tool("/obj/item/wrench"), h);
  await frame.attackBy(hold("/obj/item/stack/cable_coil", 30), h);
  await frame.attackBy(hold(board), h);
  assert.equal(frame.frameState, 3, "the board is in");
  for (const p of ["/obj/item/stock_parts/matter_bin", "/obj/item/stock_parts/matter_bin", "/obj/item/stock_parts/manipulator"]) await frame.attackBy(hold(p), h);
  await frame.attackBy(hold("/obj/item/stack/sheet/glass", 10), h);
  assert.equal(frame.needed(), 0, "two matter bins, a manipulator and a sheet of glass");
  await frame.attackBy(tool("/obj/item/screwdriver"), h);
  const dispenser = floor.contents.find((c: any) => c.isType("/obj/machinery/droneDispenser")) as any;
  assert.ok(dispenser, "the dispenser is built");
  assert.equal(dispenser.type, "/obj/machinery/droneDispenser");
  assert.equal(dispenser.circuit, "/obj/item/circuitboard/machine/drone_dispenser");
  assert.equal(C.componentParts(dispenser).length, 4);

  // ---- it works like a mapped one: fed metal and glass, it makes a shell ----
  dispenser.stat = 0;
  // (feeding it sheets asks how many, which drone_dispenser.test.ts covers)
  dispenser.matContainer.insertAmountMat(10_000);
  const step = () => {
    dispenser.timer = 0;
    dispenser.process(2);
  };
  step();
  step();
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/drone_shell")), "a drone shell");

  // ---- a crowbar with the panel shut only empties it; with the panel open it takes it apart ----
  const sheets = () => floor.contents.filter((c: any) => c.isType("/obj/item/stack/sheet/metal")).reduce((n: number, s: any) => n + s.amount, 0);
  await dispenser.toolAct(h, tool("/obj/item/crowbar"), "crowbar");
  await dispenser.attackBy(h.getActiveHeld(), h);
  assert.ok(!dispenser.destroyed, "the panel was shut: still there");
  const metalOut = sheets();
  assert.ok(metalOut > 0, "the metal came out");
  dispenser.matContainer.insertAmountMat(3 * 2000, "/datum/material/iron");
  dispenser.screwdriverAct(h, tool("/obj/item/screwdriver"));
  assert.ok(dispenser.panelOpen, "the panel opens");
  assert.ok(await dispenser.crowbarAct(h, tool("/obj/item/crowbar")), "the crowbar takes it apart");
  assert.ok(dispenser.destroyed);
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/circuitboard/machine/drone_dispenser")), "the board drops");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/structure/frame/machine")), "on its frame");
  assert.equal(floor.contents.filter((c: any) => c.isType("/obj/item/stock_parts/matter_bin")).length, 2, "with its parts");
  assert.equal(sheets(), metalOut + 3, "and the metal it still held");

  // ---- the other fabricators have no board and come apart as before ----
  const other = floors.find((t) => t !== imprinterAt && t !== floor && !t.contents.length)!;
  for (const type of ["/obj/machinery/droneDispenser/syndrone", "/obj/machinery/droneDispenser/syndrone/badass", "/obj/machinery/droneDispenser/snowflake", "/obj/machinery/droneDispenser/hivebot", "/obj/machinery/droneDispenser/swarmer"]) {
    const M = world.spawn<any>(type, other);
    assert.equal(M.circuit, null, `${type} has no board`);
  }
  const syndrone = other.contents.find((c: any) => c.type === "/obj/machinery/droneDispenser/syndrone") as any;
  assert.equal(syndrone.screwdriverAct(h, tool("/obj/item/screwdriver")), false, "no panel to open");
  syndrone.deconstruct(true, h);
  assert.ok(other.contents.some((c: any) => c.isType("/obj/item/stack/sheet/metal") && c.amount >= 5), "five sheets of metal");
  assert.ok(!other.contents.some((c: any) => c.isType("/obj/structure/frame/machine")), "and no frame");
  // A mapped or spawned plain dispenser has the board, with its default parts
  const mapped = world.spawn<any>("/obj/machinery/droneDispenser/preloaded", other);
  assert.equal(mapped.circuit, "/obj/item/circuitboard/machine/drone_dispenser");
  assert.equal(C.componentParts(mapped).length, 4);
});
