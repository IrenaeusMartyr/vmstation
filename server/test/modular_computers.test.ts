// Modular computers, part one: hardware, NTOS, the default programs, consoles and NTNet relays
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("modular computers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const mc = await import("../src/game/computers/computer");
  const hw = await import("../src/game/computers/hardware");
  const { ntnet, NTNetRelay } = await import("../src/game/computers/ntnet");
  const { DataFile } = await import("../src/game/computers/programs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "user";

  // NTNet is up once there's a relay (MiniStation has none of its own)
  if (!ntnet.relays.length) world.spawn("/obj/machinery/ntnet_relay", at(4));
  for (const r of ntnet.relays) r.stat = 0;
  assert.ok(ntnet.relays.length >= 1 && ntnet.checkFunction(), "NTNet online");

  const { prompts } = await import("../src/game/input");
  const answers: (string | null)[] = [];
  prompts.text = async () => answers.shift() ?? null;

  // A preset tablet comes with its hardware and the three default programs
  const tab = world.spawn<any>("/obj/item/modular_computer/tablet/preset/advanced", at(0));
  assert.equal(tab instanceof mc.Tablet, true);
  assert.ok(tab.cpu() && tab.hardDrive() && tab.battery()?.battery && tab.networkCard() && tab.cardSlot() && tab.printer(), "hardware installed");
  assert.deepEqual(tab.hardDrive().storedFiles.map((f: any) => f.filename).sort(), ["compconfig", "filemanager", "ntndownloader"]);
  assert.match(tab.iconState, /^tablet-(red|blue|brown|green|black)$/, "a finish colour");
  assert.deepEqual(tab.contextVerbs().map((v: any) => v.label), ["Eject ID"], "the card slot adds its verb");
  u.putInHands(tab);
  tab.attackSelf(u);
  assert.ok(tab.enabled, "booted");
  assert.equal(tab.uiKind, "ntos_main");
  const menu = tab.uiData(u);
  assert.deepEqual(menu.programs.map((p: any) => p.name).sort(), ["compconfig", "filemanager", "ntndownloader"]);
  assert.equal(menu.PC_batteryicon, "batt_100.gif");
  assert.equal(menu.PC_ntneticon, "sig_low.gif");
  assert.equal(menu.PC_showexitprogram, 0);
  assert.equal(tab.getNtnetStatus(), 1, "low signal on station");

  // The configurator lists the hardware and toggles the printer
  await tab.uiAct(u, "PC_runprogram", { name: "compconfig" });
  assert.equal(tab.activeProgram?.filename, "compconfig");
  assert.equal(tab.uiKind, "ntos_configuration");
  assert.ok(tab.uiData(u).hardware.some((h: any) => h.name === tab.printer().name), "hardware listed");
  await tab.uiAct(u, "PC_toggle_component", { name: tab.printer().name });
  assert.equal(tab.printer().enabled, false, "printer off");
  await tab.uiAct(u, "PC_toggle_component", { name: tab.printer().name });
  // Minimize it, then open the file manager alongside
  await tab.uiAct(u, "PC_minimize", {});
  assert.ok(!tab.activeProgram && tab.idleThreads.length === 1, "in the background");
  assert.equal(tab.uiKind, "ntos_main");
  assert.equal(tab.uiData(u).programs.find((p: any) => p.name === "compconfig").running, 1);
  await tab.uiAct(u, "PC_runprogram", { name: "filemanager" });
  answers.push("memo");
  await tab.uiAct(u, "PRG_newtextfile", {});
  const memo = tab.hardDrive().findFileByName("memo");
  assert.ok(memo instanceof DataFile, "a new text file");
  await tab.uiAct(u, "PRG_openfile", { name: "memo" });
  answers.push("[b]Hello[/b] world");
  await tab.uiAct(u, "PRG_edit", {});
  assert.ok((tab.uiData(u).filedata as string).includes("<B>Hello</B> world"), "edited and rendered");
  const paperBefore = tab.printer().storedPaper;
  await tab.uiAct(u, "PRG_printfile", {});
  assert.equal(tab.printer().storedPaper, paperBefore - 1, "printed");
  assert.ok(u.getTurf().contents.some((c: any) => c.isType("/obj/item/paper") && c.name === "memo"), "the printout");

  // The downloader needs NTNet: take the relays down and it crashes
  await tab.uiAct(u, "PC_exit", {});
  await tab.uiAct(u, "PC_runprogram", { name: "ntndownloader" });
  assert.equal(tab.activeProgram?.filename, "ntndownloader");
  for (const r of ntnet.relays) r.enabled = false;
  assert.equal(tab.getNtnetStatus(), 0, "no signal");
  tab.process();
  assert.ok(!tab.activeProgram, "the downloader crashed");
  for (const r of ntnet.relays) r.enabled = true;

  // An ID card goes into the slot, alt-click takes it out
  const id = world.spawn<any>("/obj/item/card/id", at(0));
  u.putInHands(id);
  await tab.attackBy(id, u);
  assert.equal(tab.cardSlot().storedCard, id, "card in");
  tab.altClick(u);
  assert.ok(!tab.cardSlot().storedCard, "card out");

  // A screwdriver takes out the part picked from the list
  const sd = world.spawn<any>("/obj/item/screwdriver", at(0));
  prompts.choose = async () => tab.printer().name;
  const printer = tab.printer();
  await tab.attackBy(sd, u);
  assert.ok(!tab.printer() && printer.loc === u.getTurf(), "printer out");

  // A dead battery shuts it down
  tab.battery().battery.charge = 0;
  tab.process();
  assert.ok(!tab.enabled, "out of power");

  // Laptops open and close, bulky while open
  const lap = world.spawn<any>("/obj/item/modular_computer/laptop/preset/civillian", at(1));
  assert.ok(lap.screenOn && lap.wClass === 4, "starts open");
  assert.deepEqual(lap.hardDrive().storedFiles.map((f: any) => f.filename).sort(), ["compconfig", "filemanager", "ntndownloader", "ntnrc_client", "nttransfer"]);
  lap.toggleOpen(u);
  assert.ok(!lap.screenOn && lap.wClass === 3 && lap.iconState === "laptop-closed", "closed");

  // Command consoles: wired, APC powered, preset programs as they're ported
  const cons: any = world.spawn<any>("/obj/machinery/modular_computer/console/preset/command", at(2));
  assert.equal(cons instanceof mc.ModularConsole, true);
  assert.ok(cons.cpu.networkCard().ethernet && cons.cpu.cardSlot() && cons.cpu.printer(), "command hardware");
  assert.ok(cons.cpu.networkCard().identificationString.endsWith("Command_Console"));
  assert.equal(cons.cpu.getNtnetStatus(), 3, "wired");

  // Relays log, toggle and survive a restart
  const relay = ntnet.relays[0];
  assert.equal(relay instanceof NTNetRelay, true);
  relay.dosOverload = 600;
  relay.process();
  assert.ok(relay.dosFailure && ntnet.logs.some((l: string) => l.includes("overload recovery")), "overloaded");
  relay.uiAct(u, "restart");
  assert.ok(!relay.dosFailure && relay.isOperational() === !(relay.stat & 3));

  // Hardware: cable patches it up a little at a time
  const hdd = world.spawn<any>("/obj/item/computer_hardware/hard_drive", at(1));
  assert.equal(hdd instanceof hw.HardDrive, true);
  hdd.objIntegrity = hdd.maxIntegrity - 30;
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", at(1), { amount: 5 });
  hdd.attackBy(coil, u);
  assert.equal(hdd.objIntegrity, hdd.maxIntegrity - 20, "patched");

  // The relay's window
  assert.equal(relay.uiKind, "ntnet_relay");
  assert.deepEqual(Object.keys(relay.uiData()).sort(), ["dos_capacity", "dos_crashed", "dos_overload", "enabled"]);
});
