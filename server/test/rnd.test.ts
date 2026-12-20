// Research and development against the original: the techweb and its points, the R&D console linking its devices
// and researching, the protolathe printing on the console's research, the destructive analyzer, the R&D wires, the
// servers and their controller, the department techfab, design disks, and the exosuit fabricator
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("R&D: techweb, console, lathes, analyzer, wires, servers, mech fabricator", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSresearch } = await import("../src/game/research/techweb");
  const { Master } = await import("../src/controllers/master");
  const { getMaterialRef } = await import("../src/game/materials");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!free(t)) continue;
    let ok = true;
    for (let dx = -3; dx <= 3 && ok; dx++) for (let dy = -2; dy <= 2 && ok; dy++) if (!free(world.turfAt(t!.x + dx, t!.y + dy, t!.z))) ok = false;
    if (ok) {
      here = t;
      break;
    }
  }
  assert.ok(here, "room to work");
  const at = (dx: number, dy = 0) => world.turfAt(here.x + dx, here.y + dy, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0, -1));
  u.client = stub();
  u.userkey = "scientist";
  const said: string[] = [];
  const sci = SSresearch.scienceTech;

  // The console links an analyzer, a protolathe and an imprinter within three tiles
  const da = world.spawn<any>("/obj/machinery/rnd/destructive_analyzer", at(-2));
  const lathe = world.spawn<any>("/obj/machinery/rnd/production/protolathe", at(-1));
  const imprinter = world.spawn<any>("/obj/machinery/rnd/production/circuit_imprinter", at(1));
  const rdc = world.spawn<any>("/obj/machinery/computer/rdconsole", at(0));
  rdc.say = (m: string) => said.push(m);
  assert.equal(rdc.linkedDestroy, da);
  assert.equal(rdc.linkedLathe, lathe);
  assert.equal(rdc.linkedImprinter, imprinter);
  assert.equal(lathe.linkedConsole, rdc);
  assert.ok(rdc.uiData().html.includes("Destructive Analyzer"), "the main menu lists them");
  // The techfab is consoleless: it has its own window and never links
  const fab = world.spawn<any>("/obj/machinery/rnd/production/techfab/department/engineering", at(2));
  assert.equal(fab.linkedConsole, null);
  assert.equal(fab.uiKind, "browse");
  assert.equal(lathe.uiKind, "", "a console lathe has no window of its own");
  assert.equal(fab.departmentTag, "Engineering");

  // Points: the servers pay the science techweb while any one works
  const points = () => sci.researchPoints["General Research"] ?? 0;
  const server = world.spawn<any>("/obj/machinery/rnd/server", at(3, 2));
  assert.match(server.name, /R&D Server [0-9A-F]+$/, "a hex suffix");
  assert.ok(SSresearch.servers.has(server));
  assert.equal(server.mine(), 2, "the turf's own temperature: no penalty");
  SSresearch.roundRunning = true;
  SSresearch.lastIncome = world.time - 1000;
  const p0 = points();
  SSresearch.fire();
  assert.ok(Math.abs(points() - p0 - 54.3) < 0.01, "a second's income");
  // The controller halts it (RD access), and an EMP knocks it out
  const ctl = world.spawn<any>("/obj/machinery/computer/rdservercontrol", at(3, -2));
  ctl.allowed = () => true;
  ctl.uiAct(u, "topic", { toggle: server.id });
  assert.ok(server.researchDisabled && !server.working && server.iconState === "RD-server-halt");
  ctl.uiAct(u, "topic", { toggle: server.id });
  assert.ok(server.working);
  server.empAct(1);
  assert.ok(!server.working && server.iconState === "RD-server-off");
  assert.ok(ctl.uiData().html.includes("Offline"));
  server.unemp();

  // Researching a node from the console: price paid, designs unlocked, the log written
  sci.researchPoints["General Research"] = 100000;
  assert.ok(sci.availableNodes.has("engineering") && !sci.researchedNodes.has("engineering"));
  const cost = SSresearch.techwebNodeById("engineering").getPrice(sci)["General Research"];
  await rdc.uiAct(u, "topic", { research_node: "engineering" });
  assert.ok(sci.researchedNodes.has("engineering"), "researched");
  assert.equal(points(), 100000 - cost, "paid for");
  assert.ok(sci.researchedDesigns.has("nano_mani"), "its designs unlocked");
  assert.ok(said.includes("Successfully researched Industrial Engineering."));
  assert.deepEqual(sci.researchLogs.at(-1)!.slice(0, 3), ["Industrial Engineering", String(cost), "Unknown"]);
  assert.ok(ctl.uiData().html.includes("Industrial Engineering"), "the controller's research log");
  // The production console can't research
  const prod = world.spawn<any>("/obj/machinery/computer/rdconsole/production", at(-3, 2));
  assert.equal(prod.researchControl, false);
  assert.ok(!prod.uiData().html.includes("Technology"));

  // Locking needs toxins access, and an emag stops it
  rdc.allowed = () => false;
  await rdc.uiAct(u, "topic", { lock_console: 1 });
  assert.ok(!rdc.locked, "unauthorized");
  rdc.allowed = () => true;
  await rdc.uiAct(u, "topic", { lock_console: 1 });
  assert.ok(rdc.locked && rdc.uiData().html.includes("SYSTEM LOCKED"));
  rdc.emagAct(u);
  assert.ok(!rdc.locked, "emagged unlocks it");
  await rdc.uiAct(u, "topic", { switch_screen: 0 });

  // The protolathe prints what the console has researched, from its own matter bins without a silo
  const mats = lathe.remoteMats.matContainer;
  assert.ok(mats && !lathe.remoteMats.silo);
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", at(0, -1));
  metal.amount = 10;
  u.putInHands(metal);
  await lathe.attackBy(metal, u);
  assert.equal(mats.materials.get(getMaterialRef("/datum/material/iron")), 10 * 2000, "sheets in");
  lathe.say = (m: string) => said.push(m);
  await rdc.uiAct(u, "topic", { build: "nano_mani", amount: 2 });
  assert.ok(lathe.busy, "printing");
  const effMats = SSresearch.techwebDesignById("nano_mani").materials["/datum/material/iron"] / lathe.efficiencyCoeff;
  assert.equal(mats.materials.get(getMaterialRef("/datum/material/iron")), 20000 - 2 * effMats, "paid with the manipulator discount");
  for (let i = 0; i < 100 && !at(-1).contents.some((c: any) => c.isType("/obj/item/stock_parts/manipulator/nano")); i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  const printed = at(-1).contents.filter((c: any) => c.isType("/obj/item/stock_parts/manipulator/nano"));
  assert.equal(printed.length, 2, "two printed");
  assert.equal(printed[0].materials["/datum/material/iron"], effMats, "made of what it cost");
  // Not researched: nothing
  await rdc.uiAct(u, "topic", { build: "quadratic_capacitor", amount: 1 });
  lathe.busy = false;
  // The console's eject passes a material id instead of the material: nothing comes out
  await rdc.uiAct(u, "topic", { ejectsheet: "iron", eject_amt: 1 });
  assert.ok(!at(-1).contents.some((c: any) => c.isType("/obj/item/stack/sheet/metal")), "the original runtime");
  // The search
  await rdc.uiAct(u, "topic", { search: 1, type: "proto", to_search: "manipulator" });
  assert.ok(rdc.matchingDesignIds.includes("nano_mani"));
  assert.ok(rdc.uiData().html.includes("Nano Manipulator"));

  // The destructive analyzer: loaded by hand once linked, destroyed from the console for its node
  const scanner = world.spawn<any>("/obj/item/assembly/signaler/anomaly", at(0, -1));
  u.putInHands(scanner);
  await da.attackBy(scanner, u);
  assert.equal(da.loadedItem, scanner);
  assert.ok(da.busy, "loading");
  da.busy = false;
  const { prompts } = await import("../src/game/input");
  const origChoose = prompts.choose;
  prompts.choose = (async () => "Proceed") as any;
  u.adjacent = () => true;
  const before = points();
  await rdc.uiAct(u, "topic", { deconstruct: "__materials" });
  assert.ok(scanner.destroyed, "destroyed");
  assert.equal(points(), before + 10000, "the anomaly core's points");
  assert.ok(sci.deconstructedItems.has("/obj/item/assembly/signaler/anomaly"), "only once per type");
  prompts.choose = origChoose;

  // The R&D wires: hack and disable toggle on a pulse; insertion stops while disabled
  lathe.panelOpen = true;
  lathe.wires.pulse("Disable");
  assert.ok(lathe.disabled);
  lathe.panelOpen = false;
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", at(0, -1));
  u.putInHands(glass);
  assert.ok(!lathe.isInsertionReady(u), "the belts won't engage");
  lathe.wires.pulse("Disable");
  assert.ok(!lathe.disabled, "pulsed back");
  lathe.wires.cut("Disable");
  assert.ok(lathe.disabled, "cut: disabled");
  lathe.wires.cut("Disable");
  assert.ok(!lathe.disabled, "mended");

  // Design disks: copying a design marks it imported (the shared design itself)
  const ddisk = world.spawn<any>("/obj/item/disk/design_disk", at(0, -1));
  u.putInHands(ddisk);
  await rdc.attackBy(ddisk, u);
  assert.equal(rdc.dDisk, ddisk);
  await rdc.uiAct(u, "topic", { copy_design: 1, copy_design_ID: "nano_mani" });
  assert.equal(ddisk.blueprints[0].id, "nano_mani");
  assert.ok(SSresearch.techwebDesignById("nano_mani").category!.includes("Imported"), "the original rewrites the design");
  await rdc.uiAct(u, "topic", { eject_design: 1 });
  assert.equal(rdc.dDisk, null);
  // Tech disks copy the whole web
  const tdisk = world.spawn<any>("/obj/item/disk/tech_disk", at(0, -1));
  u.putInHands(tdisk);
  await rdc.attackBy(tdisk, u);
  await rdc.uiAct(u, "topic", { copy_tech: 1 });
  assert.ok(tdisk.storedResearch.researchedNodes.has("engineering"));

  // The exosuit fabricator syncs from a console in view and builds from its queue
  const mf = world.spawn<any>("/obj/machinery/mecha_part_fabricator", at(-3, -2));
  mf.say = (m: string) => said.push(m);
  sci.researchNodeId("mecha", true, false, false);
  await mf.syncResearch();
  assert.ok(mf.storedResearch.researchedDesigns.has("ripley_chassis"), "synced");
  mf.matContainer.insertAmountMat(40000, "/datum/material/iron");
  mf.uiAct(u, "topic", { add_to_queue: "ripley_chassis" });
  assert.equal(mf.queue.length, 1);
  await mf.doProcessQueue();
  assert.equal(mf.queue.length, 0);
  const out = (world.turfAt(mf.x, mf.y - 1, mf.z) as any).contents.find((c: any) => c.isType("/obj/item/mecha_parts/chassis/ripley"));
  assert.ok(out, "built on the side it faces");
  assert.ok(said.includes("Queue processing finished successfully."));
});
