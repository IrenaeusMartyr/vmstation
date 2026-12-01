// Police and telescopic batons, the contractor baton, the Stinger and the sabre's sheath
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("batons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("baton test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const cop = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  cop.toChat = (m: string) => chat.push(m);
  const perp = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  perp.toChat = () => {};

  const baton = world.spawn<any>("/obj/item/melee/classic_baton", at(5, 5));
  cop.putInHands(baton);
  cop.intent = "help";
  await baton.attack(perp, cop);
  assert.ok(perp.paralyzedUntil > Date.now(), "knocked down");
  perp.paralyzedUntil = 0;
  await baton.attack(perp, cop);
  assert.ok(perp.paralyzedUntil <= Date.now(), "cooldown between knockdowns");

  // Telescopic: collapsed it does nothing special, extended it knocks down
  const tele = world.spawn<any>("/obj/item/melee/classic_baton/telescopic", at(5, 5));
  assert.ok(!tele.on && tele.force === 0 && tele.iconState === "telebaton_0");
  tele.attackSelf(cop);
  assert.ok(tele.on && tele.force === 10 && tele.iconState === "telebaton_1", "extended");
  await tele.attack(perp, cop);
  assert.ok(perp.paralyzedUntil > Date.now());
  tele.attackSelf(cop);
  assert.equal(tele.wClass, 2, "collapses small");

  // Contractor baton: jitters and stutters, tells you when it's charging
  perp.paralyzedUntil = 0;
  const cb = world.spawn<any>("/obj/item/melee/classic_baton/telescopic/contractor_baton", at(5, 5));
  cb.attackSelf(cop);
  await cb.attack(perp, cop);
  assert.ok(perp.stuttering >= 20 && perp.jitteriness >= 20, "shocked");
  chat.length = 0;
  await cb.attack(perp, cop);
  assert.ok(chat.some((m) => m.includes("still charging")));

  // The Stinger poisons
  const bee = world.spawn<any>("/obj/item/melee/beesword", at(5, 5));
  bee.afterAttack(perp, cop, true);
  assert.ok(perp.reagents.amount("/datum/reagent/toxin") >= 4);

  // Sabre sheath sound
  const sounds: string[] = [];
  const belt = world.spawn<any>("/obj/item/storage/belt/sabre", at(5, 5));
  const orig = belt.playSound.bind(belt);
  belt.playSound = (f: string, ...r: any[]) => (sounds.push(f), orig(f, ...r));
  const sabre = belt.contents.find((c: any) => c.isType("/obj/item/melee/sabre"));
  assert.ok(sabre, "belt holds a sabre");
  sabre.forceMove(at(5, 5));
  belt.storageInsert(sabre, null, true);
  assert.ok(sounds.includes("sound/items/unsheath.ogg") && sounds.includes("sound/items/sheath.ogg"), `sheath sounds: ${sounds}`);
});
