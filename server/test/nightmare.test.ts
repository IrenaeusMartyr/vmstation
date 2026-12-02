// The nightmare: species, organs, the light eater, shadow walk, bullet dodging and the heart's revival
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nightmare", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const lvl = world.loadSpaceLevel("nightmare test", "space", 30, 30, []);
  for (let x = 2; x <= 28; x++) for (let y = 2; y <= 28; y++) world.changeTurf(world.turfAt(x, y, lvl.z)!, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // A lit area is always fully bright, so this one needs dynamic lighting to have any darkness
  for (let x = 2; x <= 28; x++) for (let y = 2; y <= 28; y++) if (at(x, y).area) at(x, y).area.dynamicLighting = true;
  const n = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  n.toChat = () => {};
  n.setSpecies("nightmare");
  assert.equal(n.species.id, "nightmare");
  assert.ok(getOrgan(n, "brain")?.isType("/obj/item/organ/brain/nightmare"), "tumorous mass");
  assert.ok(getOrgan(n, "heart")?.isType("/obj/item/organ/heart/nightmare"), "heart of darkness");
  const S = await import("../src/game/spells/spell");
  const walk = S.spellsOf(n).mob.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/targeted/shadowwalk") as any;
  assert.ok(walk, "shadow walk");
  const blade = n.held.find((i: any) => i?.isType("/obj/item/light_eater"));
  assert.ok(blade, "light eater in hand");
  assert.ok(n.name !== "unknown");

  // Shadow walk in the dark, then light reveals it
  walk.click(n);
  const holder = n.loc;
  assert.ok(holder?.isType("/obj/effect/dummy/phased_mob/shadow") && holder.invisibility > 0, "melted into the shadows");
  const lamp = world.spawn<any>("/obj/item/flashlight/lamp", at(6, 5));
  lamp.lightRange = 4;
  lamp.lightPower = 1;
  holder.process();
  assert.ok(n.loc?.isTurf() && holder.destroyed, "revealed by the light");

  // The light eater eats the lamp
  blade.afterAttack(lamp, n, true);
  assert.ok(lamp.destroyed, "lamp disintegrated");

  // Bullets pass through it in the dark
  const out = { deflect: false, blocked: false, pierce: false };
  world.events.emit("mobProjectileHit", n, world.spawn<any>("/obj/item/projectile/bullet", at(20, 20)), out);
  assert.ok(out.pierce, "dodged");

  // A dead nightmare in the dark comes back
  n.death();
  const heart = getOrgan(n, "heart") as any;
  heart.respawnProgress = 39;
  heart.process();
  assert.notEqual(n.stat, 2, "revived");

  // Eating the heart gives you the blade
  const h = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  h.toChat = () => {};
  const heart2 = world.spawn<any>("/obj/item/organ/heart/nightmare", at(10, 10));
  h.putInHands(heart2);
  heart2.attack(h, h);
  assert.ok(getOrgan(h, "heart") === heart2, "heart inside");
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/light_eater")), "arm reforms into a blade");
});
