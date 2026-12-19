// His Grace (his_grace.dm, buffs.dm his_grace, debuffs.dm his_wrath): awakened by the latch, His hunger rising each
// process and the thresholds' grip and power, the wielder's stun absorption and healing, a meal resetting the
// thirst and adding force, drowsing when sated, turning on the owner at the frenzy, and His wrath on whoever lets go
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("His Grace", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NODROP } = await import("../src/engine/mob");
  const { HisGrace } = await import("../src/game/items/his_grace");
  const { hasStatus, statusEffects } = await import("../src/game/status_effects");
  await bootGame();
  const T = world.level(world.stationZ)!.turfs.find((t: any) => t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked())!;
  const h = world.spawn<any>("/mob/living/carbon/human", T);
  h.name = "Wielder";
  const chat: string[] = [];
  h.client = { toChat() {}, queueHud() {}, sendSound() {}, playSoundLocal() {}, sendFx() {} };
  h.toChat = (m: string) => chat.push(m);
  const hg = world.spawn<any>("/obj/item/his_grace", T);
  assert.ok(hg instanceof HisGrace);
  h.putInHands(hg);
  const tick = (id: string) => {
    const s = statusEffects(h).find((x: any) => x.def.id === id)!;
    s.def.tick!(s);
  };

  // Latched, then awakened: renamed, a little thirsty, rattling
  assert.ok(hg.examine(h).some((l: string) => l.includes("is latched closed.")));
  const baseForce = hg.force;
  hg.attackSelf(h);
  assert.ok(hg.awakened);
  assert.equal(hg.name, "His Grace");
  assert.equal(hg.bloodthirst, 1);
  assert.equal(hg.iconState, "his_grace_awakened");

  // Held, He grants His blessing: stuns absorbed, wounds closed with His hunger
  hg.process();
  assert.equal(hg.bloodthirst, 2, "an empty Grace grows hungrier by one");
  assert.ok(hasStatus(h, "his_grace"));
  assert.ok(h.stunAbsorption.has("hisgrace"));
  h.adjustBruteLoss(30);
  hg.bloodthirst = 40;
  tick("his_grace");
  assert.equal(h.getBruteLoss(), 28, "healed by a twentieth of the bloodlust");

  // The thresholds: power at hungry, spines at famished, more power at starving
  chat.length = 0;
  hg.adjustBloodthirst(60 - 40);
  assert.equal(hg.force, baseForce + 5);
  assert.ok(chat.some((m) => m.includes("hunger within you. His power grows.")));
  hg.adjustBloodthirst(40);
  assert.ok(hg.itemFlags & NODROP, "it can't be let go");
  assert.equal(hg.force, baseForce + 10);
  hg.adjustBloodthirst(20);
  assert.equal(hg.force, baseForce + 15);
  assert.ok(chat.some((m) => m.includes("must be fed, or you will become His meal. And still, His power grows.")));
  assert.ok(hg.examine(h).some((l: string) => l.includes("openly salivating")));

  // A meal: swallowed whole, the thirst back down to the count inside, the bonus up and the grip loosened
  const meal = world.spawn<any>("/mob/living/carbon/human", T);
  meal.stat = 2;
  hg.attack(meal, h);
  assert.equal(meal.loc, hg);
  assert.equal(hg.bloodthirst, 1);
  assert.equal(hg.forceBonus, 19);
  assert.ok(!(hg.itemFlags & NODROP));
  assert.equal(hg.force, baseForce + 19);
  hg.process();
  assert.equal(hg.bloodthirst, 2, "one plus half the meals, rounded down");

  // Sated, He falls asleep; the meal stays inside
  hg.bloodthirst = 0;
  hg.process();
  assert.ok(!hg.awakened);
  assert.equal(hg.name, "artistic toolbox");
  assert.equal(hg.force, baseForce);
  assert.equal(meal.loc, hg);

  // The frenzy: He turns on whoever holds Him
  hg.attackSelf(h);
  hg.bloodthirst = 140;
  hg.prevBloodthirst = 139;
  const before = h.getBruteLoss();
  hg.process();
  assert.ok(h.getBruteLoss() >= before + h.maxHealth, "the owner mauled");
  assert.ok(!hasStatus(h, "his_grace"));
  assert.ok(!(hg.itemFlags & NODROP));

  // His wrath: whoever lets go of an awakened Grace suffers until they take Him back
  h.dropItem(hg);
  hg.forceMove(null);
  h.revive(true);
  const { applyStatus } = await import("../src/game/status_effects");
  applyStatus(h, "his_grace");
  tick("his_grace");
  assert.ok(!hasStatus(h, "his_grace") && hasStatus(h, "his_wrath"));
  const tox = h.getToxLoss();
  tick("his_wrath");
  assert.ok(Math.abs(h.getToxLoss() - tox - 0.2) < 1e-9);
  hg.forceMove(T);
  h.putInHands(hg);
  tick("his_wrath");
  assert.ok(!hasStatus(h, "his_wrath"), "forgiven");
});
