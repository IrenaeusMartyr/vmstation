// The recycler: items to minerals, logs to planks, the safety stop for humans and brains, emagged crushing, and the
// butchering of what it kills
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("recycler", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("recycler test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const r = world.spawn<any>("/obj/machinery/recycler", at(5, 5));
  r.stat = 0;
  r.updateIcon();
  assert.equal(r.iconState, "grinder-o1");
  assert.equal(r.amountProduced, 62.5, "a tier one manipulator salvages 12.5% more");
  assert.ok(r.examine(world.spawn<any>("/mob/living/carbon/human", at(4, 5))).some((l: string) => l.includes("Reclaiming <b>62.5%</b>")));

  // A sheet of metal in, about five eighths of it back out
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", at(6, 5), { amount: 10 });
  metal.forceMove(at(5, 5));
  r.crossed(metal, at(6, 5));
  assert.ok(metal.destroyed, "eaten");
  const out = at(5, 5).contents.find((o: any) => o.isType("/obj/item/stack/sheet/metal") && !o.destroyed);
  assert.ok(out && out.amount === 6, `got ${out?.amount}`);

  // A log becomes planks
  const log = world.spawn<any>("/obj/item/grown/log", at(5, 5));
  r.eat(log);
  assert.ok(log.destroyed);
  assert.ok(at(5, 5).contents.some((o: any) => o.isType("/obj/item/stack/sheet/mineral/wood")), "planks");

  // A human stops it until it reboots
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  r.eat(h);
  assert.ok(r.safetyMode, "safety stop");
  assert.equal(r.iconState, "grinder-o0");
  assert.equal(h.getBruteLoss(), 0);
  r.reboot();
  assert.ok(!r.safetyMode);

  // Emagged it crushes them, bloodies itself and takes their things
  r.emagAct(h);
  assert.ok(r.objFlags & 1 << 0 || r.objFlags, "emagged");
  const hat = world.spawn<any>("/obj/item/clothing/head/hardhat", at(5, 5));
  h.equipToSlot(hat, "head");
  r.eat(h);
  assert.ok(h.getBruteLoss() >= 100, "crushed");
  assert.ok(r.blood && r.iconState.endsWith("bld"), "bloody");
  assert.ok(hat.destroyed, "hat recycled");

  // A dead animal crossing it is butchered
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", at(5, 5));
  cow.death();
  r.crossed(cow, at(6, 5));
  assert.ok(cow.destroyed, "gibbed");
  assert.ok(at(5, 5).contents.some((o: any) => o.isType("/obj/item/reagent_containers/food/snacks/meat") && !o.destroyed), "meat left on it");
});
