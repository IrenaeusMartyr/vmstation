// The thirty-seventh round (docs/featurefix-ledger.md): saving the character setup says so in chat; the chief engineer's
// hard hat starts off; a disarm that takes nothing is a shove, said in chat; motor oil leaves footprints; bloody hands
// and gloves don't stain what they touch; a question that has just come out from under another doesn't take a click
// meant for that one; a recharging button's tint drains from the bottom up; and the AI doesn't knock on windows
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

test("thirty-seventh round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { ROOT } = await import("../src/config");
  const { defaultPreferences } = await import("../src/net/player");
  const { handleUIAction } = await import("../src/game/ui");
  const { equipRank } = await import("../src/game/jobs");
  const F = await import("../src/game/forensics");
  const spells = await import("../src/game/spells/spell");
  await bootGame();
  const z = world.stationZ;
  const free = (t: any) => !!t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.length;
  const here: any = (world.level(z)!.turfs as any[]).find((t: any) => free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t.x + dx, t.y, t.z))));
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const mkPlayer = (userkey: string) => {
    const chat: string[] = [];
    const p: any = { userkey, key: userkey, mob: null, chat, prefs: defaultPreferences(userkey), connected: true, inLobby: true, inPanel: false, isAdmin: () => false, checkRights: () => false, isMentor: () => false, isRoleBanned: () => false, toChat: (m: string) => chat.push(m), openWindow: (w: any) => (p.window = w), closeWindow: () => (p.window = null), updateWindow: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, send: () => {} };
    return p;
  };

  // ---- Save Setup says so in chat ----
  const saver = mkPlayer("saver37");
  saver.prefs.realName = "Bob Example";
  await handleUIAction(saver, "prefs", "link", { preference: "save" });
  assert.ok(saver.chat.some((m: string) => m.includes("Character setup saved") && m.includes("Bob Example")), "saving is said in chat");

  // ---- the chief engineer's white hard hat starts with its light off ----
  const ce = world.spawn<any>("/mob/living/carbon/human", here);
  equipRank(ce, "Chief Engineer", false, null);
  const hat = ce.slots.head;
  assert.ok(hat?.isType("/obj/item/clothing/head/hardhat/white"), "the CE's hard hat");
  assert.ok(!hat.on && !hat.lightRange && hat.iconState === "hardhat0_white", "off, as in the original");
  hat.attackSelf(ce);
  assert.ok(hat.on && hat.lightRange > 0, "and it switches on");
  ce.qdel();

  // ---- a disarm that takes nothing is a shove, said in chat ----
  const pusher = world.spawn<any>("/mob/living/carbon/human", at(0));
  const pushed = world.spawn<any>("/mob/living/carbon/human", at(1));
  const seen: string[] = [];
  const said = pushed.visibleMessage.bind(pushed);
  pushed.visibleMessage = (m: string, ...rest: any[]) => (seen.push(m), said(m, ...rest));
  const realRandom = Math.random;
  // rand(1, 100) of 50: past the push, inside the disarm, with nothing held or pulled
  Math.random = () => 0.495;
  try {
    pusher.species.disarm(pusher, pushed);
  } finally {
    Math.random = realRandom;
  }
  assert.ok(seen.some((m) => m.includes("shoves")), `the shove shows in chat: ${seen.join(" | ")}`);
  pusher.qdel();
  pushed.qdel();

  // ---- motor oil leaves footprints ----
  const walker = world.spawn<any>("/mob/living/carbon/human", at(0));
  walker.toChat = () => {};
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", null);
  walker.equipToSlot(shoes, "shoes", true);
  const oil = world.spawn<any>("/obj/effect/decal/cleanable/oil", at(1));
  assert.equal(oil.bloodState, "oil", "oil's blood_state");
  assert.ok(oil.bloodiness > 0, "and something to tread in");
  walker.dir = 4;
  assert.ok(walker.step(4));
  assert.equal(shoes.bloodState, "oil", "the shoes are oily");
  assert.ok(walker.step(4));
  const print = at(2).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/footprints"));
  assert.ok(print && print.bloodState === "oil", "oily footprints");
  assert.ok(print.buildOverlays().some((o: any) => o.state === "oil1"), "drawn with footprints.dmi's oil1");
  walker.qdel();
  for (const t of [at(1), at(2), at(3)]) for (const c of [...t.contents]) if (c.isType("/obj/effect/decal/cleanable")) c.qdel();

  // ---- bloody gloves don't stain what they touch, the floor included ----
  const toucher = world.spawn<any>("/mob/living/carbon/human", at(0));
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/black", null);
  toucher.equipToSlot(gloves, "gloves", true);
  F.addBloodDNA(toucher, new Map([["abc", "A+"]]));
  assert.ok(gloves.transferBlood >= 2, "the gloves are bloody");
  F.addFingerprint(at(1), toucher);
  assert.ok(!at(1).contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/blood")), "touching the floor leaves no blood on it");
  const pen = world.spawn<any>("/obj/item/pen", at(1));
  F.addFingerprint(pen, toucher);
  assert.ok(!F.peek(pen)?.bloodDNA.size, "nor on a pen");
  assert.ok(F.peek(pen)?.fibers.size !== undefined, "fibres still");
  pen.qdel();
  toucher.qdel();

  // ---- a window that has just come out from under another doesn't take a click for a moment ----
  const windows = fs.readFileSync(path.join(ROOT, "client/src/game/windows.ts"), "utf8");
  assert.ok(windows.includes("CLICK_GUARD_MS") && windows.includes('el.addEventListener("click", guard, true)'), "the click guard");
  const close = windows.slice(windows.indexOf("  close(id: string, tellServer = false) {"), windows.indexOf("  closeTop() {"));
  assert.ok(close.includes("readyAt"), "closing one guards those it covered");

  // ---- a recharging button says how much of the recharge is left, and the hud drains its tint ----
  const caster = world.spawn<any>("/mob/living/carbon/human", at(0));
  const path0 = spells.spellPaths().find((p: string) => {
    try {
      const S: any = spells.createSpell(p);
      return S.action && S.chargeType === "recharge" && S.chargeMax > 0;
    } catch {
      return false;
    }
  })!;
  const S: any = spells.createSpell(path0);
  spells.addSpell(caster, S);
  const button = () => caster.actionButtons().find((b: any) => b.id === S.action.id);
  assert.equal(button().cooldown, undefined, "charged: no cooldown");
  S.chargeCounter = Math.round(S.chargeMax / 4);
  S.recharging = true;
  assert.deepEqual(button().cooldown, { left: S.chargeMax - S.chargeCounter, total: S.chargeMax }, "recharging: what is left of it");
  S.chargeCounter = S.chargeMax;
  S.recharging = false;
  assert.equal(button().cooldown, undefined);
  caster.qdel();
  const hud = fs.readFileSync(path.join(ROOT, "client/src/game/hud.ts"), "utf8");
  assert.ok(hud.includes("img.setCrop(0, 0, img.frame.width, h)"), "the tint is cut down from the bottom up");

  // ---- the AI doesn't knock on windows; nor does a cyborg ----
  const win: any = world.spawn("/obj/structure/window/reinforced/fulltile", at(3));
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(0));
  const heard: string[] = [];
  ai.toChat = (m: string) => heard.push(m);
  const knocks: string[] = [];
  win.playSound = (s: string) => knocks.push(s);
  win.attackAI(ai);
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(2));
  borg.toChat = (m: string) => heard.push(m);
  win.attackRobot(borg);
  assert.deepEqual(knocks, [], "no knock");
  assert.ok(!heard.some((m) => m.includes("knock")), "and nobody is told of one");
  // A hand still knocks
  const knocker = world.spawn<any>("/mob/living/carbon/human", at(2));
  knocker.toChat = () => {};
  win.attackHand(knocker);
  assert.ok(knocks.length === 1, "a hand knocks");
  // What does answer the AI still does: machines, through their own attack_ai()
  const door: any = (world.level(z)!.turfs as any[]).flatMap((t: any) => (t ? t.contents : [])).find((o: any) => o.isType("/obj/machinery/door/airlock"));
  assert.ok(door && door.attackAI !== win.attackAI, "airlocks keep their own");
  win.qdel();
  ai.qdel();
  borg.qdel();
  knocker.qdel();
});
