// The morph: disguises, eating, healing on corpses, barfing on death; player animals attacking by clicking
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("morph", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { clickOn } = await import("../src/game/click");
  await bootGame();
  const lvl = world.loadSpaceLevel("morph test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const m = world.spawn<any>("/mob/living/simple_animal/hostile/morph", at(5, 5));
  m.client = { onScreen: () => false, pictures: [], prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };
  m.toChat = () => {};
  m.doAfter = async () => true;
  m.doMob = async () => true;
  m.canClick = () => true;
  const click = (t: any, extra: Record<string, unknown> = {}) => (m.nextClick = 0, m.nextMove = 0, clickOn(m, t, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16, ...extra } as any));

  // Shift-click a locker to become it
  const locker = world.spawn<any>("/obj/structure/closet", at(6, 5));
  click(locker, { shift: true });
  assert.ok(m.morphed && m.form === locker, "disguised");
  assert.equal(m.appearance().name, locker.name, "looks like the locker");
  assert.equal(m.name, locker.name, "the appearance carries the name");
  assert.ok((m.appearance().alpha ?? 255) >= 150);
  const { canTrack } = await import("../src/game/mobs/silicon");
  assert.ok(!canTrack(m, null), "cameras can't follow a disguised morph");
  const h = world.spawn<any>("/mob/living/carbon/human", at(7, 5));
  h.toChat = () => {};
  assert.ok(m.examine(h).join(" ").includes("doesn't look quite right"), "close examiners notice");
  // Can't eat while disguised, and the cooldown blocks changing back straight away
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(5, 6));
  click(crowbar);
  await new Promise((r) => setTimeout(r, 5));
  assert.notEqual(crowbar.loc, m, "no eating in disguise");
  m.morphTime = 0;
  const seen: string[] = [];
  const watcher = h.toChat;
  h.client = m.client;
  h.toChat = (s: string) => seen.push(s);
  click(m, { shift: true });
  h.toChat = watcher;
  h.client = null;
  assert.ok(!m.morphed, "restored");
  assert.equal(m.name, "morph");
  assert.ok(seen.some((s) => s.includes(`${locker.name} suddenly collapses in on itself`)), "the collapse still wears the disguise's name");

  // Eat the crowbar, then a corpse to heal
  click(crowbar);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(crowbar.loc, m, "swallowed");
  m.adjustBruteLoss(60);
  m.updateHealth();
  const corpse = world.spawn<any>("/mob/living/carbon/human", at(4, 5));
  corpse.death();
  click(corpse);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(corpse.loc, m, "corpse eaten");
  assert.ok(m.health > 100, `healed (${m.health})`);

  // Bite a living human
  const before = h.getBruteLoss();
  h.forceMove(at(6, 5));
  locker.forceMove(at(9, 9));
  click(h);
  assert.ok(h.getBruteLoss() > before, "bitten");

  // Wabbajacked, everything swallowed comes back up first
  const { wabbajack } = await import("../src/game/combat/magic");
  const m2 = world.spawn<any>("/mob/living/simple_animal/hostile/morph", at(15, 15));
  const snack = world.spawn<any>("/obj/item/wrench", m2);
  wabbajack(m2);
  // On the floor, or on them if they became somebody who can wear it
  assert.ok(!snack.destroyed && snack.loc && snack.loc !== m2, "the wrench is out again");

  // The AI: with no target it disguises as something in view before going idle, and drops it to fight
  const m3 = world.spawn<any>("/mob/living/simple_animal/hostile/morph", at(15, 3));
  world.spawn<any>("/obj/structure/closet", at(16, 3));
  m3.handleAutomatedAction();
  assert.ok(m3.morphed, "disguised while idle");
  m3.aggro();
  assert.ok(!m3.morphed, "restored to fight");

  // Death barfs everything back up
  m.death();
  assert.ok(crowbar.loc?.isTurf() && corpse.loc?.isTurf(), "contents released");

  // A player carp bites people too, and something harmless just nuzzles
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(10, 10));
  corgi.toChat = () => {};
  const h2 = world.spawn<any>("/mob/living/carbon/human", at(11, 10));
  const b2 = h2.getBruteLoss();
  corgi.unarmedAttack(h2, true);
  assert.equal(h2.getBruteLoss(), b2, "nuzzled, not bitten");
});
