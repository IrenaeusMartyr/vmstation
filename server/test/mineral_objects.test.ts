// Plasma/uranium airlocks, false walls and statues, art moodlets and the petrified statue
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mineral objects", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { airOf } = await import("../src/game/atmos/air");
  const mo = await import("../src/game/objects/mineral_objects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const [a, b, c, d] = [spots[0], spots[30], spots[60], spots[90]];
  const h = world.spawn<any>("/mob/living/carbon/human", a);
  h.toChat = () => {};

  // A plasma airlock goes up when something hot touches it
  const door = world.spawn<any>("/obj/machinery/door/airlock/plasma", b);
  const before = airOf(b)!.get("plasma");
  const lighter = world.spawn<any>("/obj/item/lighter", a);
  lighter.lit = true;
  door.attackBy(lighter, h);
  assert.ok(door.destroyed, "burnt");
  assert.ok(airOf(b)!.get("plasma") > before + 400, "plasma everywhere");
  assert.ok(b.contents.some((x: any) => x.isType("/obj/structure/door_assembly")), "an empty frame left");

  // A plasma statue too, and the art moodlet
  const statue = world.spawn<any>("/obj/structure/statue/plasma/scientist", c);
  assert.ok(statue instanceof mo.PlasmaStatue);
  assert.ok(mo.artValue(statue) > 0);
  const lines: string[] = [];
  world.events.emit("examinate", h, statue, lines);
  statue.temperatureExpose(null, 1000);
  assert.ok(statue.destroyed, "ignited by heat");

  // A bananium statue honks once in a while
  const clown = world.spawn<any>("/obj/structure/statue/bananium/clown", d);
  clown.honk();
  assert.ok(clown.spamFlag);

  // Welding a statue apart drops its material
  const gold = world.spawn<any>("/obj/structure/statue/gold/hos", d);
  gold.deconstruct(true);
  assert.ok(d.contents.some((x: any) => x.isType("/obj/item/stack/sheet/mineral/gold")), "gold back");

  // The petrified statue: smash it and they're gone, let it go and they're free
  const v = world.spawn<any>("/mob/living/carbon/human", a);
  const pet = world.spawn<any>("/obj/structure/statue/petrified", a);
  pet.petrified = v;
  v.forceMove(pet);
  pet.qdel();
  assert.equal(v.loc, a, "released");
  const v2 = world.spawn<any>("/mob/living/carbon/human", a);
  const pet2 = world.spawn<any>("/obj/structure/statue/petrified", a);
  pet2.petrified = v2;
  v2.forceMove(pet2);
  pet2.deconstruct(false);
  assert.ok(v2.destroyed || v2.stat === Stat.Dead, "shattered with them inside");
});
