// Firing pins (projectiles/pins.dm): each gun is built with its pin; pins check the user, can be swapped
// when removable, the clown pin forces its way in, DNA pins lock to the first user, and a gun with no pin won't fire
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("firing pins", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  let said = "";
  h.toChat = (m: string) => (said += m);
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  assert.ok(gun.pin?.isType("/obj/item/firing_pin") && gun.pin.loc === gun, "built with its pin");
  assert.ok(gun.canTriggerGun(h), "standard pin fires");

  // a mindshield pin won't go into a gun that has a non-removable pin
  const shieldPin = world.spawn<any>("/obj/item/firing_pin/implant/mindshield", floor);
  h.putInHand(shieldPin, h.activeHand);
  shieldPin.afterAttack(gun, h, true);
  assert.ok(said.includes("already has a firing pin"));
  // the clown pin forces the old one out
  const honk = world.spawn<any>("/obj/item/firing_pin/clown", floor);
  h.unequip(shieldPin, true);
  h.putInHand(honk, h.activeHand);
  honk.afterAttack(gun, h, true);
  assert.equal(gun.pin, honk);
  assert.ok(!gun.canTriggerGun(h), "honk");
  assert.ok(said.includes("HONK!"));

  // mindshield pins check the implant, not the trait
  const gun2 = world.spawn<any>("/obj/item/gun/energy/e_gun/advtaser", floor);
  gun2.pin.qdel();
  assert.equal(gun2.pin, null);
  assert.ok(!gun2.canTriggerGun(h), "no pin, no fire");
  const pin2 = world.spawn<any>("/obj/item/firing_pin/implant/mindshield", floor);
  h.putInHand(pin2, h.activeHand);
  pin2.afterAttack(gun2, h, true);
  h.traits.add(Trait.Mindshield);
  assert.ok(!gun2.canTriggerGun(h), "trait alone isn't the implant");
  world.spawn<any>("/obj/item/implant/mindshield", null).implant(h, null, true);
  assert.ok(gun2.canTriggerGun(h));

  // DNA pins lock to whoever first tries them
  const gun3 = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  gun3.pin.qdel();
  const dna = world.spawn<any>("/obj/item/firing_pin/dna", floor);
  h.putInHand(dna, h.activeHand);
  dna.afterAttack(gun3, h, true);
  assert.ok(!gun3.canTriggerGun(h), "first try only sets the lock");
  assert.ok(gun3.canTriggerGun(h));
  const other = world.spawn<any>("/mob/living/carbon/human", floor);
  other.toChat = () => {};
  assert.ok(!gun3.canTriggerGun(other), "someone else is refused");

  // emagged pins let anyone through
  dna.emagAct(h);
  assert.ok(gun3.canTriggerGun(other));
});
