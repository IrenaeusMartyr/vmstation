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
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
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

  const { prompts } = await import("../src/game/input");
  const answers: (string | null)[] = [];
  prompts.text = async () => answers.shift() ?? null;
  prompts.choose = async (_u: any, _t: string, opts: string[]) => opts[0];

  // Presets carry their programs
  const eng = world.spawn<any>("/obj/machinery/modular_computer/console/preset/engineering", at(1));
  const names = eng.cpu.hardDrive().storedFiles.map((f: any) => f.filename);
  for (const n of ["powermonitor", "alarmmonitor", "smmonitor"]) assert.ok(names.includes(n), `engineering has ${n}`);

  const u = human(0, "engineer");
  const pc = boot(eng, u);
  assert.equal(eng.uiKind, "ntos_main", "the console's window is its processor's");
  await pc.uiAct(u, "PC_runprogram", { name: "alarmmonitor" });
  assert.equal(eng.uiKind, "ntos_station_alert");
  assert.deepEqual(Object.keys(pc.uiData(u).alarms), ["Fire", "Atmosphere", "Power"], "alarm monitor");
  await pc.uiAct(u, "PC_exit", {});
  await pc.uiAct(u, "PC_runprogram", { name: "powermonitor" });
  const pm = pc.uiData(u);
  assert.equal(pm.stored, 60, "power monitor");
  await pc.uiAct(u, "PC_exit", {});
  await pc.uiAct(u, "PC_runprogram", { name: "smmonitor" });
  assert.equal(pc.uiData(u).active, false, "supermatter monitor");
  assert.ok(Array.isArray(pc.uiData(u).supermatters));
  await pc.uiAct(u, "PC_exit", {});

  // NTNet monitor needs network access
  const rd = world.spawn<any>("/obj/machinery/modular_computer/console/preset/research", at(2));
  const rpc = boot(rd, u);
  u.getIdcard = () => null;
  await rpc.uiAct(u, "PC_runprogram", { name: "ntmonitor" });
  assert.ok(!rpc.activeProgram, "no ID, no network admin");
  u.getIdcard = () => ({ getAccess: () => [ACCESS.network] });
  await rpc.uiAct(u, "PC_runprogram", { name: "ntmonitor" });
  assert.equal(rpc.activeProgram?.filename, "ntmonitor");
  await rpc.uiAct(u, "toggle_function", { id: 2 });
  assert.equal(ntnet.settingPeertopeer, false, "P2P firewalled");
  assert.equal(rpc.uiData(u).config_peertopeer, false);
  await rpc.uiAct(u, "toggle_function", { id: 2 });
  await rpc.uiAct(u, "PC_exit", {});

  // Chat: two consoles in one channel
  const civ = world.spawn<any>("/obj/machinery/modular_computer/console/preset/civilian", at(3));
  const v = human(3, "visitor");
  const cpc = boot(civ, v);
  await rpc.uiAct(u, "PC_runprogram", { name: "ntnrc_client" });
  answers.push("Engi");
  await rpc.uiAct(u, "PRG_changename", {});
  answers.push("engineering");
  await rpc.uiAct(u, "PRG_newchannel", {});
  const chan = ntnet.chatChannels.find((c: any) => c.title === "engineering")!;
  assert.ok(chan && chan.operator === rpc.activeProgram, "a channel, operated by its creator");
  await cpc.uiAct(v, "PC_runprogram", { name: "ntnrc_client" });
  await cpc.uiAct(v, "PRG_joinchannel", { id: chan.id });
  answers.push("the SM is fine");
  await rpc.uiAct(u, "PRG_speak", {});
  assert.ok(cpc.uiData(v).messages.some((m: any) => m.msg.endsWith("Engi: the SM is fine")), "message seen by the other side");
  answers.push("hunter2");
  await rpc.uiAct(u, "PRG_setpassword", {});
  assert.equal(chan.password, "hunter2");
  answers.push("chatlog");
  await cpc.uiAct(v, "PRG_savelog", {});
  assert.ok(cpc.hardDrive().findFileByName("chatlog"), "log saved");
  assert.equal(cpc.activeProgram.uid, null, "the chat client never got a file uid");

  // P2P: the civilian shares its log, the research console downloads it
  await cpc.uiAct(v, "PC_exit", {});
  await cpc.uiAct(v, "PC_runprogram", { name: "nttransfer" });
  const logFile = cpc.hardDrive().findFileByName("chatlog");
  await cpc.uiAct(v, "PRG_uploadfile", { id: logFile.uid });
  assert.ok(ntnet.fileservers.includes(cpc.activeProgram), "sharing");
  await rpc.uiAct(u, "PC_exit", {});
  await rpc.uiAct(u, "PC_runprogram", { name: "nttransfer" });
  const server = cpc.activeProgram;
  assert.ok(rpc.uiData(u).servers.some((s: any) => s.uid === server.uniqueToken), "listed");
  await rpc.uiAct(u, "PRG_downloadfile", { id: String(server.uniqueToken) });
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
  await kpc.uiAct(hop, "PC_runprogram", { name: "cardmod" });
  assert.equal(kpc.activeProgram?.filename, "cardmod");
  assert.equal(cmd.uiKind, "ntos_card");
  assert.equal(kpc.uiData(hop).authenticated, 1);
  await kpc.uiAct(hop, "PRG_assign", { assign_target: "Station Engineer" });
  assert.equal(target.assignment, "Station Engineer", "assigned");
  assert.ok(target.access.includes(ACCESS.engine), "with engineering access");
  await kpc.uiAct(hop, "PRG_access", { access_target: ACCESS.engine, allowed: "1" });
  assert.ok(!target.access.includes(ACCESS.engine), "access removed");
  // "0" is still a truthy string: it takes the access away and gives it back
  await kpc.uiAct(hop, "PRG_access", { access_target: ACCESS.engine, allowed: "0" });
  assert.ok(target.access.includes(ACCESS.engine), "access given");
  await kpc.uiAct(hop, "PRG_terminate", {});
  assert.equal(target.assignment, "Station Engineer", "terminate only reaches subordinates");
  target.assignment = "Assistant";
  await kpc.uiAct(hop, "PRG_terminate", {});
  assert.equal(target.assignment, "Unassigned", "terminated");
  // Pulling the auth card logs out
  slot.tryEject(2, hop);
  assert.equal(kpc.activeProgram.authenticated, 0);

  // Revelation: armed, it wrecks the computer it runs on
  const rev = new (await import("../src/game/computers/antag_programs")).Revelation();
  kpc.hardDrive().storeFile(rev);
  await kpc.uiAct(hop, "PC_exit", {});
  await kpc.uiAct(hop, "PC_runprogram", { name: "revelation" });
  assert.equal(cmd.uiKind, "ntos_revelation");
  await kpc.uiAct(hop, "PRG_arm", {});
  assert.equal(kpc.uiData(hop).armed, 1);
  await kpc.uiAct(hop, "PRG_activate", {});
  assert.ok(!kpc.enabled && !kpc.hardDrive(), "the drive is gone");
});
