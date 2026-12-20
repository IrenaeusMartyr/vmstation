// The communications console (communications.dm): its original pages and menus, the shuttle forms, the per-board
// CentCom cooldown that every message to CentCom starts over, the Cancel links that go to viewmessage, the AI's menu
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("communications console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const comms = await import("../src/game/machinery/comms");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { security } = await import("../src/game/announce");
  const { SSticker } = await import("../src/game/ticker");
  const { settings } = await import("../src/config");
  const { statusDisplays } = await import("../src/game/machinery/status_display");
  const { keycardState } = await import("../src/game/machinery/keycard_auth");
  const { ACCESS } = await import("../src/game/access");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.area.type.includes("hallway") && free(t)) { here = t; break; }
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", here);
  u.client = stub();
  u.userkey = "captain";
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.access = [ACCESS.heads, ACCESS.captain];
  card.registeredName = "Cap";
  card.assignment = "Captain";
  u.putInHands(card);
  const { prompts } = await import("../src/game/input");
  let answer: string | null = null;
  prompts.text = async () => answer;
  const c = world.spawn<any>("/obj/machinery/computer/communications", here);
  c.stat = 0;
  const page = () => c.uiData(u).html as string;

  assert.ok(page().includes("Log In"), "logged out page");
  await c.uiAct(u, "login", {});
  assert.equal(c.authenticated, 2, "captain login");
  assert.ok(page().includes("Logged in as: Cap (Captain)") && page().includes("Captain Functions"), "the original main menu");

  // Past the refuelling, calling the shuttle above green alert needs a real reason
  SSticker.roundStartTime = world.time - settings.game.shuttleRefuelDelay;
  security.level = "blue";
  await c.uiAct(u, "callshuttle", {});
  assert.ok(page().includes("<input type='text' id='reasonfield' name='call'"), "the call form");
  await c.uiAct(u, "callshuttle2", { call: "short" });
  assert.notEqual(SSshuttle.mode, "called", "too short");
  await c.uiAct(u, "callshuttle", {});
  await c.uiAct(u, "callshuttle2", { call: "the station is on fire, everywhere" });
  assert.equal(SSshuttle.mode, "called", "called");
  assert.ok(page().includes("Cancel Shuttle Call"));
  assert.match(page(), /ETA: \d+:\d\d/);
  await c.uiAct(u, "cancelshuttle", {});
  await c.uiAct(u, "cancelshuttle2", {});
  assert.equal(SSshuttle.mode, "recalled", "recalled");
  assert.ok(page().includes("shuttle call/recall traced to") || page().includes("Unable to trace most recent shuttle call/recall signal."), "the trace");
  security.level = "green";

  // Status displays
  await c.uiAct(u, "status", {});
  answer = "HELLO";
  await c.uiAct(u, "setmsg1", {});
  await c.uiAct(u, "setstat", { statdisp: "message" });
  assert.ok(statusDisplays.mode === "message" && statusDisplays.message1 === "HELLO", "status message");
  // reject_bad_text(): over forty characters is nothing at all
  answer = "x".repeat(41);
  await c.uiAct(u, "setmsg1", {});
  assert.equal(c.statMsg1, null);

  // Alert level: pick blue, then swipe the captain's ID
  await c.uiAct(u, "changeseclevel", {});
  await c.uiAct(u, "securitylevel", { newalertlevel: 1 });
  assert.ok(page().includes("Confirm the change to: blue"));
  await c.uiAct(u, "swipeidseclevel", {});
  assert.equal(security.level, "blue", "blue alert");

  // Emergency maintenance access
  await c.uiAct(u, "emergencyaccess", {});
  assert.ok(page().includes(`data-act='viewmessage' data-p='{}'>Cancel</A>`), "Cancel goes to viewmessage");
  await c.uiAct(u, "enableemergency", {});
  assert.ok(keycardState.emergencyAccess);
  await c.uiAct(u, "emergencyaccess", {});
  await c.uiAct(u, "disableemergency", {});

  // Messages from Central Command, with answers
  let answered = 0;
  comms.sendCommMessage(comms.newCommMessage("Shuttle Loan", "Can we borrow your shuttle?", ["Yes", "No"], (a) => (answered = a)), false, true);
  await c.uiAct(u, "messagelist", {});
  assert.ok(page().includes("Shuttle Loan"));
  await c.uiAct(u, "viewmessage", { "message-num": 1 });
  await c.uiAct(u, "respond", { answer: 1 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(answered, 1, "answered");
  assert.ok(page().includes("Archived Answer : Yes"));

  // An emag makes it talk to the Syndicate
  c.emagAct(u);
  await c.uiAct(u, "main", {});
  assert.ok(page().includes("Send Message to [UNKNOWN]"));
  await c.uiAct(u, "RestoreBackup", {});

  // The board's lastTimeUsed starts at 0, so for the first minute of the world the arrays are still recycling
  const said: string[] = [];
  u.toChat = (m: string) => said.push(m);
  const now = world.time;
  world.time = 10000;
  await c.uiAct(u, "MessageCentCom", {});
  assert.equal(said.at(-1), "<span class='warning'>Arrays recycling.  Please stand by.</span>");
  world.time = Math.max(now, 100000);
  answer = "send help";
  await c.uiAct(u, "MessageCentCom", {});
  assert.equal(said.at(-1), "<span class='notice'>Message transmitted to Central Command.</span>");
  assert.equal(c.lastTimeUsed, world.time);
  await c.uiAct(u, "MessageCentCom", {});
  assert.equal(said.at(-1), "<span class='warning'>Arrays recycling.  Please stand by.</span>");
  // Another console's message starts every board over
  const other = world.spawn<any>("/obj/machinery/computer/communications", here);
  other.stat = 0;
  other.authenticated = 1;
  world.time += 70000;
  await other.uiAct(u, "MessageCentCom", {});
  assert.equal(c.lastTimeUsed, 0, "overridden");

  // The captain's announcement: SScommunications' half-minute cooldown
  answer = "hello crew";
  await c.uiAct(u, "announce", {});
  await c.uiAct(u, "announce", {});
  assert.equal(said.at(-1), "Intercomms recharging. Please stand by.");

  // The AI's menu, and its Close link
  const ai = world.spawn<any>("/mob/living/silicon/ai", here);
  const aiPage = c.uiData(ai).html as string;
  assert.ok(aiPage.includes("Special Functions") && aiPage.includes("mach_close"));
});
