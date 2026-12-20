// The messaging server and monitor (message_server.dm, computers/message.dm): PDA and requests console messages
// go through telecomms to the server, which logs them; no server, no delivery. The monitor reads the logs with the
// key from the paper next to it, forges messages, and an emag prints the key
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("message server and monitor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const MS = (await import("../src/game/machinery/message_server")) as any;
  const all = [...world.atoms.values()] as any[];
  const T = await import("../src/game/machinery/telecomms");
  for (const m of all) if (m instanceof T.Telecomms) ((m as any).stat = 0), (m as any).updatePower();
  const server = all.find((a) => a instanceof MS.MessageServer && a.z === world.stationZ);
  assert.ok(server, "the map has a messaging server");
  assert.ok(server.decryptkey, "it has a key");
  assert.equal(server.calibrating, 0, "the mapped preset doesn't calibrate");
  assert.ok(server.links.length > 0, "the preset autolinked");
  const paper = all.find((a) => a instanceof MS.MonitorKey && a.z === world.stationZ); // random ruins can carry their own
  if (paper) assert.ok(paper.info.includes(server.decryptkey), "the key paper has the key");
  const monitor = all.find((a) => a instanceof MS.MessageMonitor && a.z === world.stationZ);
  assert.equal(monitor.linkedServer, server, "the monitor links to it");

  // PDA to PDA through telecomms
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const a = world.spawn<any>("/obj/item/pda", floor);
  const b = world.spawn<any>("/obj/item/pda", floor);
  const own = (P: any, owner: string, job: string) => ((P.owner = owner), (P.ownjob = job), P.updateLabel());
  own(a, "Alice Able", "Botanist");
  own(b, "Bob Baker", "Chef");
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const told: string[] = [];
  user.toChat = (s: string) => void told.push(s);
  const { prompts } = await import("../src/game/input");
  const answers: (string | null)[] = [];
  prompts.text = async () => answers.shift() ?? null;
  answers.push("hello there");
  await a.createMessage(user, b);
  assert.ok(b.tnote.includes("hello there"), "delivered");
  assert.ok(server.pdaMsgs.some((m: any) => m.message === "hello there" && m.sender === "Alice Able (Botanist)"), "logged");

  // Server off: it goes out, but nobody logs it, so it never arrives
  server.toggled = false;
  server.updatePower();
  answers.push("anyone?");
  // a PDA sends one message a second
  await passTime(1000);
  await a.createMessage(user, b);
  assert.ok(!b.tnote.includes("anyone?"), "not delivered without the server");
  assert.ok(told.some((m) => m.includes("ERROR: Server isn't responding.")));
  server.toggled = true;
  server.updatePower();

  // A plain messaging server calibrates for fifteen minutes, and logs nothing until it's done
  const fresh = world.spawn<any>("/obj/machinery/telecomms/message_server", floor);
  assert.equal(fresh.calibrating, world.time + 900000);
  assert.match(fresh.pdaMsgs[0].message, /System calibration started/);
  world.time += 900000;
  fresh.process(2);
  assert.equal(fresh.calibrating, 0);
  assert.equal(fresh.pdaMsgs[1].message, "This is an automated message. The messaging system is functioning correctly.");
  fresh.qdel();

  // The monitor: wrong key, right key, logs, forging
  const act = (action: string, params: any = {}) => monitor.uiAct(user, action, params);
  answers.push("wrong");
  await act("auth");
  assert.equal(monitor.auth, false);
  assert.ok(monitor.uiData(user).html.includes("Incorrect decryption key!"));
  answers.push(server.decryptkey);
  await act("auth");
  assert.equal(monitor.auth, true);
  await act("view_logs");
  assert.ok(monitor.uiData(user).html.includes("hello there"), "logs on screen");
  await act("msg");
  answers.push("Captain Fake", "Captain", "you are <b>fired</b>");
  await act("select", { what: "Sender" });
  await act("select", { what: "RecJob" });
  await act("select", { what: "Message" });
  assert.equal(monitor.customMessage, "you are &lt;b&gt;fired&lt;/b&gt;", "stripped_input encodes it");
  await act("select", { what: "Send" });
  assert.ok(monitor.uiData(user).html.includes("No recepient selected!"));
  prompts.choose = async (_u: any, _t: string, o: string[]) => o.find((n) => n.includes("Bob Baker")) ?? null;
  await act("select", { what: "Recepient" });
  assert.equal(monitor.customRecipient, b);
  await act("select", { what: "Send" });
  assert.ok(b.tnote.includes("you are &lt;b&gt;fired&lt;/b&gt;"));
  assert.match(b.tnote, /From .*Captain Fake/);
  await act("back");
  // Too short: not changed, yet it says it was set
  const key = server.decryptkey;
  answers.push(key, "abc");
  await act("pass");
  assert.equal(server.decryptkey, key);
  assert.ok(monitor.uiData(user).html.includes("Decryption key set."));
  answers.push(key, "newkey123");
  await act("pass");
  assert.equal(server.decryptkey, "newkey123");

  // Linking: cancelling the choice between servers unlinks it
  const extra = world.spawn<any>("/obj/machinery/telecomms/message_server", floor);
  prompts.choose = async () => null;
  await act("find");
  assert.equal(monitor.linkedServer, null);
  extra.qdel();
  await act("find");
  assert.equal(monitor.linkedServer, server);
  monitor.auth = false;

  // Emag: a scrambled printout with the key
  const papersBefore = monitor.getTurf().contents.filter((c: any) => c instanceof MS.MonitorKey).length;
  monitor.emagAct(user);
  const printed = monitor.getTurf().contents.filter((c: any) => c instanceof MS.MonitorKey);
  assert.equal(printed.length, papersBefore + 1);
  assert.ok(printed.some((p: any) => p.info.includes("newkey123")));
});
