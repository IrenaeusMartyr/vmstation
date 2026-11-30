// Original PopulateContents: lockers, boxes and kits come with their stuff
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("populate contents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const t0 = Date.now();
  await bootGame();
  console.log(`boot ${Date.now() - t0}ms`);
  const all = [...world.atoms.values()];
  const sec = all.find((a) => a.type === "/obj/structure/closet/secure_closet/security") as any;
  assert.ok(sec, "map has a security locker");
  assert.ok(sec.contents.some((c: any) => c.isType("/obj/item/clothing/suit/armor/vest")), "sec locker has a vest");
  const fire = all.find((a) => a.isType("/obj/structure/closet/firecloset")) as any;
  if (fire) assert.ok(fire.contents.some((c: any) => c.isType("/obj/item/extinguisher")), "fire closet has an extinguisher");
  const floor = sec.getTurf();
  const box = world.spawn<any>("/obj/item/storage/box/survival", floor);
  assert.ok(box.contents.some((c: any) => c.isType("/obj/item/tank/internals/emergency_oxygen")), "survival box has oxygen");
  const tb = world.spawn<any>("/obj/item/storage/toolbox/mechanical", floor);
  assert.equal(tb.contents.length, 6, "mechanical toolbox has 6 tools");
  const kit = world.spawn<any>("/obj/item/storage/firstaid/regular", floor);
  assert.ok(kit.contents.some((c: any) => c.isType("/obj/item/healthanalyzer")), "first aid kit has an analyzer");
  const elec = world.spawn<any>("/obj/item/storage/toolbox/electrical", floor);
  const coil = elec.contents.find((c: any) => c.isType("/obj/item/stack/cable_coil"));
  assert.equal(coil?.amount, 30, "MAXCOIL coils");
  const matches = world.spawn<any>("/obj/item/storage/box/matches", floor);
  assert.ok(matches.contents.length >= 7, `matchbox filled (${matches.contents.length})`);
  const emptyBox = world.spawn<any>("/obj/item/storage/firstaid/regular", floor);
  void emptyBox;
});
