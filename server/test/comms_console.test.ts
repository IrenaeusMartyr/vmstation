// The communications console's original pages and menus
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
  u.ckey = "captain";
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.access = [ACCESS.heads, ACCESS.captain];
  card.registeredName = "Cap";
  card.assignment = "Captain";
  u.getIdCard = () => card;
  const c = world.spawn<any>("/obj/machinery/computer/communications", here);
  c.stat = 0;
  const page = () => c.uiData(u).html as string;

  assert.ok(page().includes("Log In"), "logged out page");
  c.uiAct(u, "login", {});
  assert.equal(c.authenticated, 2, "captain login");
  assert.ok(page().includes("Logged in as: Cap (Captain)") && page().includes("Captain Functions"), "the original main menu");

  // Past the refuelling, calling the shuttle above green alert needs a real reason
  SSticker.roundStartTime = world.time - settings.game.shuttleRefuelDelay;
  security.level = "blue";
  c.uiAct(u, "callshuttle", {});
  c.uiAct(u, "callshuttle2", { value: "short" });
  assert.notEqual(SSshuttle.mode, "called", "too short");
  c.uiAct(u, "callshuttle", {});
  c.uiAct(u, "callshuttle2", { value: "the station is on fire, everywhere" });
  assert.equal(SSshuttle.mode, "called", "called");
  assert.ok(page().includes("Cancel Shuttle Call"));
  c.uiAct(u, "cancelshuttle", {});
  c.uiAct(u, "cancelshuttle2", {});
  assert.equal(SSshuttle.mode, "recalled", "recalled");
  assert.ok(page().includes("shuttle call/recall traced to") || page().includes("Unable to trace most recent shuttle call/recall signal."), "the trace");
  security.level = "green";

  // Status displays
  c.uiAct(u, "status", {});
  c.uiAct(u, "setmsg1", { value: "HELLO" });
  c.uiAct(u, "setstat", { statdisp: "message" });
  assert.ok(statusDisplays.mode === "message" && statusDisplays.message1 === "HELLO", "status message");

  // Alert level: pick blue, then swipe the captain's ID
  c.uiAct(u, "changeseclevel", {});
  c.uiAct(u, "securitylevel", { level: 2 });
  u.getActiveHeld = () => card;
  c.uiAct(u, "swipeidseclevel", {});
  assert.equal(security.level, "blue", "blue alert");

  // Emergency maintenance access
  c.uiAct(u, "emergencyaccess", {});
  c.uiAct(u, "enableemergency", {});
  assert.ok(keycardState.emergencyAccess);
  c.uiAct(u, "emergencyaccess", {});
  c.uiAct(u, "disableemergency", {});

  // Messages from Central Command, with answers
  let answered = 0;
  comms.sendCommMessage(comms.newCommMessage("Shuttle Loan", "Can we borrow your shuttle?", ["Yes", "No"], (a) => (answered = a)), false, true);
  c.uiAct(u, "messagelist", {});
  assert.ok(page().includes("Shuttle Loan"));
  c.uiAct(u, "viewmessage", { n: 0 });
  c.uiAct(u, "respond", { answer: 1 });
  assert.equal(answered, 1, "answered");
  assert.ok(page().includes("Archived Answer : Yes"));

  // An emag makes it talk to the Syndicate
  c.emagAct(u);
  c.uiAct(u, "main", {});
  assert.ok(page().includes("Send Message to [UNKNOWN]"));
});
