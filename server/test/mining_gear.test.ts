// Lazarus injector, wormhole jaunter and goliath hide plates (lazarus_injector.dm, wormhole_jaunter.dm,
// armor_plate.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mining gear", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density)) { here = t; break; }
  }
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const msgs: string[] = [];
  user.toChat = (m: string) => void msgs.push(m);

  // Lazarus: dead carp comes back neutral
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", here);
  carp.aiTick = () => {};
  const laz = world.spawn<any>("/obj/item/lazarus_injector", here);
  laz.afterAttack(carp, user, true);
  assert.ok(msgs.pop()!.includes("only effective on the dead"));
  carp.death();
  laz.afterAttack(carp, user, true);
  assert.notEqual(carp.stat, 2, "revived");
  assert.deepEqual(carp.faction, ["neutral"]);
  assert.ok(!laz.loaded && laz.iconState === "lazarus_empty");
  laz.loaded = true;
  laz.afterAttack(user, user, true);
  assert.ok(msgs.pop()!.includes("lesser beings"));

  // Hide plates on an explorer suit: three at most, armour on a copy
  const suit = world.spawn<any>("/obj/item/clothing/suit/hooded/explorer", here);
  const other = world.spawn<any>("/obj/item/clothing/suit/hooded/explorer", here);
  const base = suit.armor?.melee ?? 0;
  const hide = world.spawn<any>("/obj/item/stack/sheet/animalhide/goliath_hide", here);
  hide.amount = 5;
  user.putInHands(hide);
  const { meleeAttackChain } = await import("../src/game/click");
  for (let i = 0; i < 4; i++) meleeAttackChain(hide, user, suit, {} as any);
  assert.equal(suit.armor.melee, base + 30);
  assert.equal(hide.amount, 2, "the fourth plate doesn't fit");
  assert.equal(other.armor?.melee ?? 0, base, "other suits untouched");
  assert.ok(suit.examine(user).some((l: string) => l.includes("3/3")));

  // Jaunter: opens a tunnel next to you that drops you near a station beacon
  // the station's own beacons would make the destination a coin toss
  for (const a of [...world.atoms.values()]) if (a.isType("/obj/item/beacon")) (a as any).qdel();
  const beacon = world.spawn<any>("/obj/item/beacon", world.turfAt(here.x + 10, here.y, here.z) ?? here);
  const j = world.spawn<any>("/obj/item/wormhole_jaunter", here);
  user.putInHands(j);
  j.attackSelf(user);
  assert.ok(j.destroyed, "single use");
  const tunnel = [...world.atoms.values()].find((a: any) => a.isType("/obj/effect/portal/jaunt_tunnel")) as any;
  assert.ok(tunnel, "tunnel opened");
  tunnel.crossed(user);
  const bt = beacon.getTurf();
  const ut = user.getTurf();
  assert.ok(ut.z === bt.z && Math.max(Math.abs(ut.x - bt.x), Math.abs(ut.y - bt.y)) <= 6, "somewhere near the beacon");
  assert.ok(user.paralyzedUntil > 0, "a rough ride");
});
