// modules/keybindings: keys by their BYOND names run the client, admin and mob key_down() chain
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("keybindings", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { keyDown, keyUp, aIntentChange, IntentHotkey } = await import("../src/game/keybindings");
  const { handleInput } = await import("../src/net/input");
  const { Intent, HudStyle } = await import("../src/engine/mob");
  const { C2S, NORTH, WEST } = await import("@vmstation/shared");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  let next = 0;
  const chat = new Map<any, string[]>();
  const spawn = (type: string) => {
    const m = world.spawn<any>(type, floors[next++ * 7]);
    const log: string[] = [];
    chat.set(m, log);
    m.toChat = (s: string) => log.push(s);
    return m;
  };
  const heard = (m: any, text: string) => chat.get(m)!.some((s) => s.includes(text));
  const client = (m: any) => {
    const base: any = { userkey: "keys", mob: m, rank: null, inPanel: false, keysHeld: new Map(), lastTurn: 0, adminhelpBlocked: false, sent: [] as string[], toChat: (s: string) => m.toChat(s) };
    base.send = (type: string, d: any) => base.sent.push(`${type}:${JSON.stringify(d)}`);
    const p: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    m.client = p;
    return p;
  };
  const press = (p: any, ...keys: string[]) => {
    for (const k of keys) keyDown(p, k);
    for (const k of [...keys].reverse()) keyUp(p, k);
  };

  // possible_a_intents from the typetree, and a_intent_change()
  const H = spawn("/mob/living/carbon/human");
  const p = client(H);
  assert.deepEqual(H.possibleAIntents, ["help", "disarm", "grab", "harm"]);
  press(p, "4");
  assert.equal(H.intent, Intent.Harm);
  press(p, "G");
  assert.equal(H.intent, Intent.Help, "right from harm loops to help");
  press(p, "F");
  assert.equal(H.intent, Intent.Harm, "left from help loops to harm");
  press(p, "Insert");
  assert.equal(H.intent, Intent.Help);
  const monkey = spawn("/mob/living/carbon/monkey");
  assert.deepEqual(monkey.possibleAIntents, ["help", "harm"]);
  aIntentChange(monkey, Intent.Disarm);
  assert.equal(monkey.intent, Intent.Help, "an intent it lacks changes nothing");
  aIntentChange(monkey, IntentHotkey.Right);
  assert.equal(monkey.intent, Intent.Harm);

  // Stop pulling, drop, swap hands
  press(p, "H");
  assert.ok(heard(H, "You are not pulling anything!"));
  press(p, "Q");
  assert.ok(heard(H, "You have nothing to drop in your hand!"));
  const tool = world.spawn<any>("/obj/item/screwdriver", H.loc);
  H.putInActiveHand(tool);
  press(p, "Northwest");
  assert.equal(tool.loc, H.loc, "Home drops it");
  const hand = H.activeHand;
  press(p, "X");
  assert.notEqual(H.activeHand, hand);
  press(p, "Northeast");
  assert.equal(H.activeHand, hand);

  // Throw mode, resist, walk while Alt is held
  press(p, "R");
  assert.ok(H.throwMode);
  press(p, "Southwest");
  assert.ok(!H.throwMode);
  keyDown(p, "Alt");
  assert.equal(H.moveIntent, "walk");
  keyUp(p, "Alt");
  assert.equal(H.moveIntent, "run");

  // The numpad body zones; 8 goes head, eyes, mouth, head
  const zones: string[] = [];
  for (const k of ["Numpad8", "Numpad8", "Numpad8", "Numpad8", "Numpad4", "Numpad5", "Numpad6", "Numpad1", "Numpad2", "Numpad3"]) {
    press(p, k);
    zones.push(H.zoneSelected);
  }
  assert.deepEqual(zones, ["head", "eyes", "mouth", "head", "r_arm", "chest", "l_arm", "r_leg", "groin", "l_leg"]);

  // Ctrl and a movement key turns on the spot, once per tick
  H.dir = NORTH;
  press(p, "Ctrl", "A");
  assert.equal(H.dir, WEST);
  press(p, "Ctrl", "W");
  assert.equal(H.dir, WEST, "MOB_FACE_DIRECTION_DELAY");
  p.lastTurn = 0;
  press(p, "Ctrl", "North");
  assert.equal(H.dir, NORTH);

  // Shift+E: wear the held belt, put things in it, take the last one out
  const belt = world.spawn<any>("/obj/item/storage/belt/utility", H.loc);
  for (const c of [...belt.contents]) c.qdel();
  press(p, "Shift", "E");
  assert.ok(heard(H, "You have no belt to take something out of!"));
  if (!H.getSlot("w_uniform")) H.equipToSlot(world.spawn<any>("/obj/item/clothing/under/color/grey", H.loc), "w_uniform", true);
  H.putInActiveHand(belt);
  press(p, "Shift", "E");
  assert.equal(H.getSlot("belt"), belt);
  press(p, "Shift", "E");
  assert.ok(heard(H, "There's nothing in your belt to take out!"));
  const wrench = world.spawn<any>("/obj/item/wrench", H.loc);
  H.putInActiveHand(wrench);
  press(p, "Shift", "E");
  assert.ok(wrench.loc === belt, `wrench in the belt: ${chat.get(H)!.slice(-3).join(" | ")} / ${belt.contents.map((c: any) => c.type).join(",")}`);
  press(p, "Shift", "E");
  assert.equal(H.getActiveHeld(), wrench, "the last thing put in comes out");
  // Shift+B with no backpack and nothing in hand
  H.dropItem(wrench);
  const back = H.getSlot("back");
  if (back) H.unequip(back);
  press(p, "Shift", "B");
  assert.ok(heard(H, "You have no backpack to take something out of!"));

  // E: quick equip, into the worn belt once nothing can be worn (the pockets are taken)
  for (const s of ["l_store", "r_store"]) if (!H.getSlot(s)) H.equipToSlot(world.spawn<any>("/obj/item/pen", H.loc), s, true);
  const wire = world.spawn<any>("/obj/item/wirecutters", H.loc);
  H.putInActiveHand(wire);
  press(p, "E");
  await new Promise((done) => setImmediate(done));
  assert.ok(wire.loc === belt, `wirecutters in the belt: ${chat.get(H)!.slice(-3).join(" | ")}`);

  // F12 cycles the HUD style
  press(p, "F12");
  assert.equal(H.hudVersion, HudStyle.Reduced);
  assert.ok(heard(H, "Switched HUD mode. Press F12 to toggle."));
  press(p, "F12");
  press(p, "F12");
  assert.equal(H.hudVersion, HudStyle.Standard);

  // F1 opens an adminhelp; admin keys need a holder
  press(p, "F1");
  assert.ok(p.sent.some((s: string) => s.startsWith("open:say") && s.includes("adminhelp")));
  press(p, "F3");
  assert.ok(!p.sent.some((s: string) => s.includes("asay")), "not an admin");
  // F8, for admins
  p.rank = "Host";
  p.isAdmin = p.checkRights = () => true;
  const seenAt = H.invisibility;
  press(p, "F8");
  assert.equal(H.invisibility, 60, "invisimin");
  press(p, "F8");
  assert.equal(H.invisibility, seenAt);
  p.rank = null;
  p.isAdmin = p.checkRights = () => false;

  // The cyborg's module keys, and its 4 cycling its intents left
  const R = spawn("/mob/living/silicon/robot");
  const rp = client(R);
  await R.module.transformTo("/obj/item/robot_module/engineering");
  R.activateModule(R.module.modules[0]);
  R.activateModule(R.module.modules[1]);
  press(rp, "1");
  assert.equal(R.getSelectedModule(), 1);
  press(rp, "2");
  assert.equal(R.getSelectedModule(), 2);
  press(rp, "3");
  assert.equal(R.getSelectedModule(), 0, "an empty third slot only deselects");
  press(rp, "2");
  const active = R.getActiveHeld();
  press(rp, "Q");
  assert.ok(active && !R.held.includes(active), "Q puts the tool away");
  R.intent = Intent.Help;
  press(rp, "4");
  assert.equal(R.intent, Intent.Harm);

  // The AI's camera groups
  const ai = spawn("/mob/living/silicon/ai");
  const ap = client(ai);
  ai.createEye?.();
  const start = ai.aiEye.loc;
  press(ap, "Ctrl", "Numpad3");
  assert.ok(heard(ai, "Location saved to Camera Group 3."));
  ai.aiEye.setEyeLoc(floors[200]);
  press(ap, "3");
  assert.equal(ai.aiEye.loc, start);
  press(ap, "`");
  assert.equal(ai.aiEye.loc, floors[200], "back to where it was");

  // The key packet
  handleInput(p, C2S.key, { key: "Numpad5", down: true });
  handleInput(p, C2S.key, { key: "Numpad5", down: false });
  assert.equal(H.zoneSelected, "chest");
  handleInput(p, C2S.key, { key: "<script>", down: true });
  assert.ok(!p.keysHeld.has("<script>"));
});
