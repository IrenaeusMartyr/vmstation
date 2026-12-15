// Hardsuit jetpacks (jetpack.dm's /obj/item/tank/jetpack/suit and hardsuit.dm's jetpack var)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hardsuit jetpacks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const here = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });

  // The blood-red hardsuit comes with one built in
  const suit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/shielded/syndi", here);
  assert.ok(suit.suitJetpack?.isType("/obj/item/tank/jetpack/suit"), "built in");
  assert.ok(h.equipToSlot(suit, "wear_suit", true));
  assert.ok(h.actions.some((a: any) => a.name === "Toggle Jetpack"), "a toggle button");
  // It needs a tank in suit storage
  suit.suitJetpack.toggle(h);
  assert.equal(suit.suitJetpack.on, false, "no tank, no thrust");
  const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", here);
  assert.ok(h.equipToSlot(tank, "s_store", true), "tank stowed");
  suit.suitJetpack.toggle(h);
  assert.ok(suit.suitJetpack.on, "on");
  const moles = tank.air.totalMoles();
  assert.ok(suit.suitJetpack.allowThrust(0.01, h), "thrusting");
  assert.ok(tank.air.totalMoles() < moles, "using the tank's gas");
  // Taking the suit off turns it off the next time it runs
  h.unequip(suit);
  suit.suitJetpack.process();
  assert.equal(suit.suitJetpack.on, false);

  // Upgrades can be fitted to a plain hardsuit and screwed back out
  const eng = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/engine", here);
  const kit = world.spawn<any>("/obj/item/tank/jetpack/suit", here);
  h.putInHands(kit);
  eng.attackBy(kit, h);
  assert.equal(eng.suitJetpack, kit, "installed");
  const driver = world.spawn<any>("/obj/item/screwdriver", here);
  eng.attackBy(driver, h);
  assert.equal(eng.suitJetpack, null, "removed");
});
