// Wizard artefacts (artefact.dm, cursed heart)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wizard artefacts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 3));
    }
  };
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) { here = t; break; }
  }
  const away = world.turfAt(here.x + 1, here.y, here.z) as any;
  const wiz = world.spawn<any>("/mob/living/carbon/human", here);

  // Veal render: cows come out of the rend
  const vr = world.spawn<any>("/obj/item/veilrender/vealrender", here);
  vr.attackSelf(wiz);
  const rend = here.contents.find((c: any) => c.isType("/obj/effect/rend"));
  assert.ok(rend && rend.spawnPath.includes("cow"));
  wiz.forceMove(away); // it waits until nobody is standing in it
  rend.spawnAmtLeft = 1;
  for (let i = 0; i < 2000 && !rend.destroyed; i += 20) await ticks(20);
  assert.ok(here.contents.some((c: any) => c.isType("/mob/living/simple_animal/cow")), "moo");
  assert.ok(rend.destroyed, "spent");
  const rend2 = world.spawn<any>("/obj/effect/rend", here);
  rend2.attackBy(world.spawn<any>("/obj/item/nullrod", away), wiz);
  assert.ok(rend2.destroyed, "sealed with a null rod");

  // Necromantic stone
  const corpse = world.spawn<any>("/mob/living/carbon/human", away);
  corpse.death();
  corpse.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const stone = world.spawn<any>("/obj/item/necromantic_stone", away);
  stone.attack(corpse, wiz);
  assert.notEqual(corpse.stat, Stat.Dead, "raised");
  assert.equal(corpse.species.id, "skeleton");
  assert.ok(stone.thralls.has(corpse));
  corpse.client = null;

  // Voodoo: linked through prints on a pen
  const victim = world.spawn<any>("/mob/living/carbon/human", away);
  const pen = world.spawn<any>("/obj/item/pen", away);
  world.events.emit("touched", pen, victim, null);
  const doll = world.spawn<any>("/obj/item/voodoo", away);
  wiz.putInHands(doll);
  for (const h of wiz.held) if (h && h !== doll) wiz.dropItem(h);
  wiz.putInHands(pen);
  doll.attackBy(pen, wiz);
  assert.equal(doll.link, pen);
  assert.ok(doll.possible.includes(victim), "the victim's prints are on it");
  doll.target = victim;
  const stab = world.spawn<any>("/obj/item/kitchen/knife", away);
  doll.attackBy(stab, wiz);
  assert.ok(victim.paralyzedUntil > 0, "a stabbing pain");

  // The cursed heart
  const heart = world.spawn<any>("/obj/item/organ/heart/cursed/wizard", away);
  wiz.putInHands(heart);
  heart.attack(wiz, wiz);
  assert.equal(heart.loc, wiz, "it's in");
  wiz.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const blood = wiz.bloodVolume;
  heart.lastPump = -1000;
  heart.onLife();
  assert.ok(wiz.bloodVolume < blood, "forgot to pump");
  assert.equal(wiz.clientColours[0]?.type, "/datum/client_colour/cursed_heart_blood", "a bloody screen");
  const drained = wiz.bloodVolume;
  heart.onLife();
  assert.ok(wiz.bloodVolume < drained, "every beat missed until the next pump");
  assert.equal(wiz.clientColours.length, 1, "one colour datum, not one a beat");
  heart.lastPump = -1000;
  wiz.adjustBruteLoss(40);
  heart.pump(wiz);
  assert.ok(wiz.getBruteLoss() <= 15, "the wizard's heart heals");
  assert.equal(wiz.clientColours.length, 0, "pumping clears the screen");
  wiz.client = null;
});
