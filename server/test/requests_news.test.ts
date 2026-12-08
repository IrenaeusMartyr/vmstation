// Requests consoles (requests_console.dm) and newscasters: the screens, writing and authenticating a message, its
// delivery and alerts, silence and extreme priority, ore updates, emergencies and announcements; then the tabloid
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("requests consoles and the news", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { RequestsConsole, ReqPriority, ReqScreen, sendRcSignal } = await import("../src/game/machinery/requests");
  const { Newscaster, newsNetwork } = await import("../src/game/machinery/newscaster");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const id = world.spawn<any>("/obj/item/card/id", h.getTurf());
  id.registeredName = "Spess Man"; id.assignment = "Clown";
  const a = world.spawn<any>("/obj/machinery/requests_console", floor, { department: "Bridge", departmentType: 5, announcementConsole: true });
  const b = world.spawn<any>("/obj/machinery/requests_console", floor, { department: "Medbay", departmentType: 1 });
  a.stat = 0; b.stat = 0;
  assert.ok(a instanceof RequestsConsole);
  assert.equal(b.name, "Medbay requests console");
  const said: string[] = [];
  b.say = (m: string) => said.push(m);

  // The menu, then the assistance list: every department but its own, extreme only once rewired
  assert.ok(a.uiData(h).html.includes("Request Assistance"));
  await a.uiAct(h, "setScreen", { screen: ReqScreen.ReqAssistance });
  let html = a.uiData(h).html;
  assert.ok(html.includes("<td width='55%'>Medbay</td>") && !html.includes("<td width='55%'>Bridge</td>"));
  assert.ok(!html.includes("EXTREME"));
  a.attackBy(world.spawn<any>("/obj/item/screwdriver", floor), h);
  assert.ok(chat.at(-1)!.includes("You must open the maintenance panel first!"));
  a.attackBy(world.spawn<any>("/obj/item/crowbar", floor), h);
  a.attackBy(world.spawn<any>("/obj/item/screwdriver", floor), h);
  assert.equal(a.iconState, "req_comp_rewired");
  assert.ok(a.uiData(h).html.includes("EXTREME"));
  a.attackBy(world.spawn<any>("/obj/item/screwdriver", floor), h);
  a.attackBy(world.spawn<any>("/obj/item/crowbar", floor), h);

  // Writing to medbay: bad characters refused, then the message to authenticate, by ID and stamp
  prompts.text = async () => "<b>hi</b>";
  await a.uiAct(h, "write", { write: "medbay", priority: ReqPriority.High });
  assert.equal(a.screen, ReqScreen.ReqAssistance);
  prompts.text = async () => "the captain fell over";
  await a.uiAct(h, "write", { write: "medbay", priority: ReqPriority.High });
  assert.equal(a.screen, ReqScreen.Authenticate);
  assert.equal(a.toDepartment, "Medbay");
  a.attackBy(id, h);
  a.attackBy(world.spawn<any>("/obj/item/stamp", floor), h);
  html = a.uiData(h).html;
  assert.ok(html.includes("Verified by Spess Man (Clown)") && html.includes("Stamped with the"));

  // Sent: filed at medbay, a priority alert said aloud, its light up
  await a.uiAct(h, "send", {});
  assert.equal(a.screen, ReqScreen.Sent);
  assert.equal(b.messages.length, 1);
  assert.ok(b.messages[0].startsWith("<span class='bad'>High Priority</span><BR><b>From:</b> "));
  assert.ok(b.messages[0].includes("the captain fell over<br>") && b.messages[0].includes("data-act='write'"), "a reply link");
  assert.deepEqual(said, ["PRIORITY Alert from Bridge (Authenticated)"]);
  assert.equal(b.iconState, "req_comp2");
  // Read: the light goes out
  await b.uiAct(h, "setScreen", { screen: ReqScreen.ViewMsgs });
  b.uiData(h);
  assert.equal(b.iconState, "req_comp0");

  // Silenced, it says nothing; except extreme priority, which it blares
  await b.uiAct(h, "setSilent", { silent: 1 });
  said.length = 0;
  b.createMessage("Bridge", "Bridge", "hello", "", "", ReqPriority.Normal, 0);
  assert.deepEqual(said, []);
  b.createMessage("Bridge", "Bridge", "fire", "", "", ReqPriority.Extreme, 0);
  assert.deepEqual(said, ["EXTREME PRIORITY Alert from Bridge"]);
  assert.equal(b.sayVerb("help!!!"), "blares");

  // Ore updates reach the consoles that want them
  b.receiveOreUpdates = true;
  sendRcSignal(floor, { oreUpdate: true, sender: "Ore Redemption Machine", message: "Now available", priority: ReqPriority.Normal });
  assert.ok(b.messages.at(-1).includes("<b>From:</b> Ore Redemption Machine"));

  // An emergency: once until it clears
  await a.uiAct(h, "setScreen", { screen: ReqScreen.Main });
  await a.uiAct(h, "emergency", { emergency: 1 });
  assert.equal(a.emergency, "Security");
  assert.equal(a.iconState, "req_comp3");
  assert.ok(a.uiData(h).html.includes("Security has been dispatched to this location."));
  a.clearEmergency();

  // Announcements: not from medbay's console; the clown's card isn't enough; the main menu drops the authentication
  assert.equal(await b.uiAct(h, "setScreen", { screen: ReqScreen.Announce }), false);
  await a.uiAct(h, "setScreen", { screen: ReqScreen.Announce });
  a.attackBy(id, h);
  assert.ok(!a.announceAuth && chat.at(-1)!.includes("You are not authorized to send announcements!"));
  id.access = [59];
  a.attackBy(id, h);
  assert.ok(a.announceAuth);
  prompts.text = async () => "pizza in the bridge";
  await a.uiAct(h, "writeAnnouncement", {});
  assert.ok(a.uiData(h).html.includes("data-act='sendAnnouncement'"));
  await a.uiAct(h, "sendAnnouncement", {});
  assert.ok(newsNetwork.channels[0].messages.some((m: any) => m.body === "Pizza in the bridge"), "capitalised by treat_message");
  assert.equal(a.screen, ReqScreen.Main);
  a.announceAuth = true;
  a.uiData(h);
  assert.ok(!a.announceAuth);
  id.access = [];

  // Newscaster
  const n = world.spawn<any>("/obj/machinery/newscaster", floor);
  n.stat = 0;
  assert.ok(n instanceof Newscaster);
  h.equipToSlot(id, "wear_id", true);
  n.uiAct(h, "createChannel", { name: "Honk Times", locked: true });
  assert.ok(newsNetwork.channels.some((c: any) => c.name === "Honk Times" && c.author === "Spess Man (Clown)"));
  n.uiAct(h, "submit", { channel: "Honk Times", body: "clown elected captain" });
  const ch = newsNetwork.channels.find((c: any) => c.name === "Honk Times") as any;
  assert.equal(ch.messages.length, 1);
  assert.ok(n.alert, "breaking news light");
  n.uiAct(h, "comment", { channel: "Honk Times", id: ch.messages[0].id, body: "fake news" });
  assert.equal(ch.messages[0].comments.length, 1);
  // The clown can't put out a wanted issue
  assert.equal(n.uiAct(h, "wanted", { criminal: "the hos", body: "stole my horn" }), false);
  id.access = [1];
  n.uiAct(h, "wanted", { criminal: "the hos", body: "stole my horn" });
  assert.ok(newsNetwork.wanted.active);
  assert.equal(n.iconState, "newscaster_wanted");
  const paper = n.paperRemaining;
  n.uiAct(h, "print", {});
  assert.equal(n.paperRemaining, paper - 1);
  const np = n.getTurf()!.contents.find((c: any) => c.isType("/obj/item/newspaper")) as any;
  assert.ok(np && np.wanted?.criminal === "the hos");
});
