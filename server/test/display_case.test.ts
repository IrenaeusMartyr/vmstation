// Display cases, the chassis and trophy cases (displaycase.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("display cases", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 40);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // the captain's case: a laser inside, locked to CentCom special ops
  const cap = world.spawn<any>("/obj/structure/displaycase/captain", spots[1]);
  assert.ok(cap.showpiece?.isType("/obj/item/gun/energy/laser/captain"), "the antique laser");
  const id = world.spawn<any>("/obj/item/card/id", spots[1]);
  id.access = [];
  h.getAccess = () => [];
  await cap.attackBy(id, h);
  assert.ok(!cap.open && said.some((m) => m.includes("Access denied")));
  h.forceMove(spots[1]);
  cap.attackHand(h);
  assert.ok(cap.objIntegrity < cap.maxIntegrity, "kicked");
  // breaking it sets off the alarm
  let alarm = "";
  const borg = world.spawn<any>("/mob/living/silicon/robot", spots[1]);
  borg.triggerAlarm = (kind: string) => ((alarm = kind), true);
  cap.takeDamage((cap.objIntegrity - 30) / 0.7);
  assert.ok(cap.broken && !cap.density, "smashed");
  assert.equal(alarm, "Burglar");
  cap.attackHand(h);
  assert.ok(spots[1].contents.some((c: any) => c.isType("/obj/item/gun/energy/laser/captain")), "taken out");
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", spots[1], { amount: 5 });
  await cap.attackBy(glass, h);
  assert.ok(!cap.broken && glass.amount === 3, "fixed");

  // building one from a chassis
  h.forceMove(spots[2]);
  const ch = world.spawn<any>("/obj/structure/displaycase_chassis", spots[2]);
  const el = world.spawn<any>("/obj/item/electronics/airlock", spots[2]);
  el.accesses = [5];
  h.putInActiveHand(el);
  await ch.attackBy(el, h);
  const g10 = world.spawn<any>("/obj/item/stack/sheet/glass", spots[2], { amount: 10 });
  await ch.attackBy(g10, h);
  const built = spots[2].contents.find((c: any) => c.type === "/obj/structure/displaycase");
  assert.ok(built && ch.destroyed, "built");
  assert.deepEqual(built.reqAccess, [5]);
  h.getAccess = () => [5];
  await built.attackBy(id, h);
  assert.ok(built.open, "opened with access");
  const toy = world.spawn<any>("/obj/item/toy/plush/carpplushie", spots[2]);
  h.putInActiveHand(toy);
  await built.attackBy(toy, h);
  assert.equal(built.showpiece, toy, "on display");

  // trophy case
  h.forceMove(spots[3]);
  const tc = world.spawn<any>("/obj/structure/displaycase/trophy", spots[3]);
  const horn = world.spawn<any>("/obj/item/bikehorn", spots[3]);
  h.putInActiveHand(horn);
  await tc.attackBy(horn, h);
  assert.ok(said.some((m) => m.includes("old fashioned physical lock")));
  const key = world.spawn<any>("/obj/item/key/displaycase", spots[3]);
  h.held[1] = null;
  h.putInHand(key, 1);
  await tc.attackBy(key, h);
  assert.equal(tc.isLocked, false);
  h.dropItem(key);
  await tc.attackBy(horn, h);
  assert.equal(tc.showpiece, horn);
  assert.equal(tc.addedRoundstart, false);
  tc.setPlaque(h, "Honk.");
  assert.equal(tc.trophyMessage, "Honk.");
});
