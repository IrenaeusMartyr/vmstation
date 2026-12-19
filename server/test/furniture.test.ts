// Cabinets, tank dispensers and wooden doors (extinguisher.dm, fireaxe.dm, tank_dispenser.dm, mineral_doors.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("furniture", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const u = world.spawn<any>("/mob/living/carbon/human", floor);
  const cab = world.spawn<any>("/obj/structure/extinguisher_cabinet", floor);
  cab.attackHand(u);
  assert.ok(u.getActiveHeld()?.isType("/obj/item/extinguisher"), "took the extinguisher");
  u.unequip(u.getActiveHeld(), true);
  const disp = world.spawn<any>("/obj/structure/tank_dispenser", floor);
  assert.equal(disp.contents.length, 20, "ten of each tank");
  disp.uiAct(u, "oxygen");
  assert.ok(u.getActiveHeld()?.isType("/obj/item/tank/internals/oxygen") && disp.oxygentanks === 9, "dispensed an oxygen tank");
  // The fire axe cabinet is locked until a multitool resets it
  const axe = world.spawn<any>("/obj/structure/fireaxecabinet", floor);
  u.toChat = () => {};
  u.doAfter = async () => true;
  u.doMob = async () => true;
  for (const x of [...u.held]) if (x) u.unequip(x, true);
  axe.attackHand(u);
  assert.ok(!axe.open, "won't budge while locked");
  await axe.toggleLock(u);
  axe.attackHand(u);
  assert.ok(axe.open, "opened");
  axe.attackHand(u);
  assert.ok(u.held.some((h: any) => h?.isType("/obj/item/twohanded/fireaxe")), "took the axe");
  const door = world.spawn<any>("/obj/structure/mineral_door/wood", floor);
  // Doors open for players only, after a second
  door.addTimer = (fn: () => void) => fn();
  await door.tryToSwitchState(u);
  assert.ok(door.density, "nobody playing, nothing happens");
  u.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  u.lastBumped = -100; // the round has only just started
  await door.tryToSwitchState(u);
  assert.ok(!door.density && door.doorOpened && !door.opacity, "swung open");
  u.client = null;
});
