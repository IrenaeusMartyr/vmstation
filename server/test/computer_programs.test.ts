// Modular computers, part two: the station programs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("modular computer programs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { ntnet } = await import("../src/game/computers/ntnet");
  const sp = await import("../src/game/computers/station_programs");
  const { ACCESS } = await import("../src/game/access");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, ckey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.ckey = ckey;
    return h;
  };
  if (!ntnet.relays.length) world.spawn("/obj/machinery/ntnet_relay", at(4));
  for (const r of ntnet.relays) r.stat = 0;
  const boot = (c: any, u: any) => {
    c.cpu.screenOn = true;
    c.cpu.usePower = () => true;
    c.cpu.turnOn(u);
    assert.ok(c.cpu.enabled, "booted");
    return c.cpu;
  };

  // Presets now carry their programs
  const eng = world.spawn<any>("/obj/machinery/modular_computer/console/preset/engineering", at(1));
  const names = eng.cpu.hardDrive().storedFiles.map((f: any) => f.filename);
  for (const n of ["powermonitor", "alarmmonitor", "smmonitor"]) assert.ok(names.includes(n), `engineering has ${n}`);

  const u = human(0, "engineer");
  const pc = boot(eng, u);
  pc.uiAct(u, "PC_runprogram", { name: "alarmmonitor" });
  assert.ok((pc.uiData(u).html as string).includes("Fire Alarms"), "alarm monitor");
  pc.uiAct(u, "PC_exit", {});
  pc.uiAct(u, "PC_runprogram", { name: "smmonitor" });
  assert.ok((pc.uiData(u).html as string).includes("Detected supermatter crystals"), "supermatter monitor");
  pc.uiAct(u, "PC_exit", {});

  // NTNet monitor needs network access
  const rd = world.spawn<any>("/obj/machinery/modular_computer/console/preset/research", at(2));
  const rpc = boot(rd, u);
  u.getIdCard = () => null;
  rpc.uiAct(u, "PC_runprogram", { name: "ntmonitor" });
  assert.ok(!rpc.activeProgram, "no ID, no network admin");
  u.getIdCard = () => ({ access: [ACCESS.network] });
  rpc.uiAct(u, "PC_runprogram", { name: "ntmonitor" });
  assert.equal(rpc.activeProgram?.filename, "ntmonitor");
  rpc.uiAct(u, "toggle_function", { id: 2 });
  assert.equal(ntnet.peerToPeer, false, "P2P firewalled");
  rpc.uiAct(u, "toggle_function", { id: 2 });
  rpc.uiAct(u, "PC_exit", {});

  // Chat: two consoles in one channel
  const civ = world.spawn<any>("/obj/machinery/modular_computer/console/preset/civilian", at(3));
  const v = human(3, "visitor");
  const cpc = boot(civ, v);
  rpc.uiAct(u, "PC_runprogram", { name: "ntnrc_client" });
  rpc.uiAct(u, "PRG_changename", { value: "Engi" });
  rpc.uiAct(u, "PRG_newchannel", { value: "engineering" });
  const chan = [...sp.chatChannels].find((c) => c.title === "engineering")!;
  assert.ok(chan && chan.operator === rpc.activeProgram, "a channel, operated by its creator");
  cpc.uiAct(v, "PC_runprogram", { name: "ntnrc_client" });
  cpc.uiAct(v, "PRG_joinchannel", { id: chan.id });
  rpc.uiAct(u, "PRG_speak", { value: "the SM is fine" });
  assert.ok((cpc.uiData(v).html as string).includes("Engi: the SM is fine"), "message seen by the other side");
  rpc.uiAct(u, "PRG_setpassword", { value: "hunter2" });
  assert.equal(chan.password, "hunter2");
  cpc.uiAct(v, "PRG_savelog", { value: "chatlog" });
  assert.ok(cpc.hardDrive().findFileByName("chatlog"), "log saved");

  // P2P: the civilian shares its log, the research console downloads it
  cpc.uiAct(v, "PC_exit", {});
  cpc.uiAct(v, "PC_runprogram", { name: "nttransfer" });
  const logFile = cpc.hardDrive().findFileByName("chatlog");
  cpc.uiAct(v, "PRG_uploadfile", { id: logFile.uid });
  assert.ok(sp.fileservers.has(cpc.activeProgram), "sharing");
  rpc.uiAct(u, "PC_exit", {});
  rpc.uiAct(u, "PC_runprogram", { name: "nttransfer" });
  const server = cpc.activeProgram;
  rpc.uiAct(u, "PRG_downloadfile", { id: server.token });
  const client = rpc.activeProgram;
  assert.ok(client.downloadedFile, "downloading");
  for (let i = 0; i < 20 && client.downloadedFile; i++) {
    client.ntnetStatus = 3;
    client.processTick();
    server.ntnetStatus = 3;
    server.processTick();
  }
  assert.ok(rpc.hardDrive().findFileByName("chatlog"), "transferred");

  // ID card modification on a command console
  const cmd = world.spawn<any>("/obj/machinery/modular_computer/console/preset/command", at(4));
  const hop = human(4, "hop");
  const kpc = boot(cmd, hop);
  const authCard = world.spawn<any>("/obj/item/card/id", at(4));
  authCard.access = [ACCESS.change_ids];
  const target = world.spawn<any>("/obj/item/card/id", at(4));
  target.registeredName = "Joe";
  const slot = kpc.cardSlot();
  slot.storedCard = target;
  target.forceMove(slot);
  slot.storedCard2 = authCard;
  authCard.forceMove(slot);
  kpc.uiAct(hop, "PC_runprogram", { name: "cardmod" });
  assert.equal(kpc.activeProgram?.filename, "cardmod");
  kpc.uiAct(hop, "PRG_assign", { assign_target: "Station Engineer" });
  assert.equal(target.assignment, "Station Engineer", "assigned");
  assert.ok(target.access.includes(ACCESS.engine), "with engineering access");
  kpc.uiAct(hop, "PRG_access", { access_target: ACCESS.engine, allowed: 1 });
  assert.ok(!target.access.includes(ACCESS.engine), "access removed");
  kpc.uiAct(hop, "PRG_terminate", {});
  assert.equal(target.assignment, "Unassigned", "terminated");
  // Pulling the auth card logs out
  slot.tryEject(2, hop);
  assert.equal(kpc.activeProgram.authenticated, false);
});
