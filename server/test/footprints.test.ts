// Bloody footprints (cleanable.dm Crossed, humans.dm's blood and footprints, human_movement.dm Move, _shoes.dm): shoes
// pick up blood from a puddle, leave fading prints step by step, and come clean; drips grow into a splatter; clown
// shoes make their wearer waddle; the absorbent galoshes never get bloody
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("footprints", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { isWaddling } = await import("../src/game/components/waddling");
  const { addSplatterFloor } = await import("../src/game/objects/cleanables");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.length;
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) {
      here = t;
      break;
    }
  }
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(0));
  h.toChat = () => {};
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", null);
  h.equipToSlot(shoes, "shoes", true);

  // A big puddle one step east
  const puddle = world.spawn<any>("/obj/effect/decal/cleanable/blood", at(1));
  puddle.bloodiness = 100;
  h.dir = 4;
  assert.ok(h.step(4), "stepped in");
  assert.equal(puddle.bloodiness, 0, "the puddle gives it all");
  assert.equal(shoes.bloodState, "blood");
  // Crossed() filled the shoes; Move() then printed the puddle's own tile, a step's worth lighter
  assert.equal(shoes.bloodyShoes.blood, 95, "the shoes soak it up");
  const first = at(1).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/footprints"));
  assert.ok(first, "prints in the puddle");
  assert.equal(first.bloodiness, 95 - 20);
  assert.ok(first.enteredDirs & 4, "heading east");
  assert.equal(first.alpha, 150 + first.bloodiness);
  // The next step: leaving the prints costs a step's blood, and the new tile is printed
  assert.ok(h.step(4));
  assert.ok(first.exitedDirs & 4, "left heading east");
  const fp = at(2).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/footprints"));
  assert.ok(fp, "footprints");
  assert.equal(shoes.bloodyShoes.blood, 95 - 5 - 5);
  assert.equal(fp.bloodiness, 85 - 20);

  // Washing clears the shoes
  world.events.emit("cleanAct", shoes, 2);
  assert.equal(shoes.bloodyShoes.blood, 0);
  assert.equal(shoes.bloodState, "no blood whatsoever");

  // Drips: up to five on a tile, then a splatter takes over
  const bleeder = world.spawn<any>("/mob/living/carbon/human", at(4));
  for (let i = 0; i < 5; i++) addSplatterFloor(bleeder, at(4), true);
  const drip = at(4).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/drip"));
  assert.equal(drip.drips, 5);
  addSplatterFloor(bleeder, at(4), true);
  assert.ok(drip.destroyed, "replaced");
  const splat = at(4).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/splatter"));
  assert.ok(splat && splat.bloodiness >= 20, "by a splatter");
  bleeder.qdel();

  // Clown shoes waddle
  const clown = world.spawn<any>("/obj/item/clothing/shoes/clown_shoes", null);
  h.unequip(shoes, true);
  h.equipToSlot(clown, "shoes", true);
  assert.ok(isWaddling(h), "waddling");
  h.unequip(clown);
  assert.ok(!isWaddling(h), "not any more");

  // Absorbent galoshes don't take blood
  const galoshes = world.spawn<any>("/obj/item/clothing/shoes/galoshes/dry", null);
  assert.equal(galoshes.canBeBloody, false);
});
