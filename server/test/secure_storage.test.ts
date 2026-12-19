// Locked storage: lockboxes, medal boxes, secure briefcases and safes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("locked storage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleUIAction } = await import("../src/game/ui");
  await bootGame();
  const lvl = world.loadSpaceLevel("lock test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // A mindshield lockbox: locked until an ID with security access swipes it
  const box = world.spawn<any>("/obj/item/storage/lockbox/loyalty", at(5, 5));
  assert.ok(box.locked, "starts locked");
  assert.ok(box.contents.length >= 4, "filled");
  const pen = world.spawn<any>("/obj/item/pen", at(5, 5));
  h.putInHands(pen);
  assert.ok(!box.canInsert(pen, h), "nothing goes into a locked box");
  h.openStorage = undefined;
  box.openStorage(h);
  assert.notEqual(h.viewingStorage, box, "can't look inside");
  const id = world.spawn<any>("/obj/item/card/id", at(5, 5));
  id.access = [];
  h.getAccess = () => id.access;
  box.attackBy(id, h);
  assert.ok(chat.some((m) => m.includes("Access Denied")), "no access, no entry");
  id.access = [1, 2, 3, 63];
  h.getAccess = () => [...Array(300).keys()];
  box.attackBy(id, h);
  assert.ok(!box.locked, "unlocked with access");
  assert.equal(box.iconState, "lockbox");
  // Emagging breaks it open for good
  const box2 = world.spawn<any>("/obj/item/storage/lockbox/clusterbang", at(5, 5));
  box2.emagAct(h);
  assert.ok(box2.broken && !box2.locked && box2.iconState === "lockbox+b", "emagged open");

  // Medal boxes show their medals with the lid up
  const medals = world.spawn<any>("/obj/item/storage/lockbox/medal", at(5, 5));
  medals.attackBy(id, h);
  medals.altClick(h);
  assert.ok(medals.open && medals.iconState === "medalboxopen", "lid open");
  assert.equal(medals.overlays.length, medals.contents.length, "one medal overlay each");

  // A secure briefcase: set a code, lock it, and only the code opens it
  const bc = world.spawn<any>("/obj/item/storage/secure/briefcase", at(5, 5));
  assert.ok(bc.locked);
  for (const k of "12345E") bc.press(h, k);
  assert.ok(bc.lSet && bc.lCode === "12345", "code set");
  for (const k of "11111E") bc.press(h, k);
  assert.ok(bc.locked && bc.code === "ERROR", "wrong code");
  for (const k of "12345E") bc.press(h, k);
  assert.ok(!bc.locked, "right code opens it");
  // The keypad window routes through the UI
  bc.press(h, "R");
  assert.ok(bc.locked, "R locks it");
  const p = { mob: h };
  for (const k of "12345E") await handleUIAction(p as any, `caselock:${bc.id}`, "type", { src: bc.id, key: k });
  assert.ok(!bc.locked, "opened from the keypad window");
  // Wiping the code: panel open, then a multitool
  bc.press(h, "R");
  const sd = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  const mt = world.spawn<any>("/obj/item/multitool", at(5, 5));
  await bc.tamper(sd, h);
  assert.ok(bc.open, "panel open");
  await bc.tamper(mt, h);
  assert.ok(!bc.lSet, "memory reset");

  // Safes are anchored and open their keypad on a click
  const safe = world.spawn<any>("/obj/item/storage/secure/safe", at(6, 5));
  chat.length = 0;
  let opened = "";
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => (opened = w.id) };
  safe.attackHand(h);
  assert.equal(opened, `caselock:${safe.id}`, "keypad shown");
  assert.equal(safe.loc, at(6, 5), "stays on the wall");
});
