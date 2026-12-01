// Holofloors can't be pried; light bulbs shatter and can be rigged with plasma
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("holofloors and light bulbs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { meleeAttackChain } = await import("../src/game/click");
  await bootGame();
  const lvl = world.loadSpaceLevel("holo test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.doAfter = async () => true;
  const click = { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 } as any;

  world.changeTurf(at(6, 6), "/turf/open/floor/holofloor/grass");
  const cb = world.spawn<any>("/obj/item/crowbar", at(5, 5));
  h.putInHands(cb);
  meleeAttackChain(cb, h, at(6, 6), click);
  assert.ok(world.turfAt(6, 6, lvl.z)!.isType("/turf/open/floor/holofloor/grass"), "can't pry a hologram");
  at(6, 6).breakTile();
  assert.ok(!at(6, 6).broken);

  // Bulbs shatter underfoot
  const bulb = world.spawn<any>("/obj/item/light/bulb", at(8, 8));
  assert.equal(bulb.iconState, "lbulb");
  bulb.crossed(h);
  assert.equal(bulb.status, 2, "stepped on");
  assert.equal(bulb.iconState, "lbulb-broken");

  // A plasma-rigged tube goes into the fixture rigged
  const tube = world.spawn<any>("/obj/item/light/tube", at(5, 5));
  const syr = world.spawn<any>("/obj/item/reagent_containers/syringe", at(5, 5));
  syr.reagents.add("/datum/reagent/toxin/plasma", 5);
  tube.attackBy(syr, h);
  assert.ok(tube.rigged, "rigged");
  const fixture = world.spawn<any>("/obj/machinery/light", at(9, 9));
  fixture.status = 1; // empty
  h.dropItem(cb);
  h.putInHands(tube);
  fixture.attackBy(tube, h);
  assert.ok(fixture.rigged, "the fixture is rigged now");
});
