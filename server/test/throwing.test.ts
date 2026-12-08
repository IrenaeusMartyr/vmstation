// game/atoms_movable.dm throw_at() and datum/thrownthing: the flight ticks, landing on the target or the floor, and
// hitting whatever is in the way; the hitby() chain of living_defense.dm, carbon_defense.dm and human_defense.dm
// (thrown damage, catching in throw mode); carbon throw_item() and throw_impact(); and the stack's hitby() merge
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("throwing", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const where = (a: any) => (a?.loc?.x !== undefined ? `${a.loc.x - here.x},${a.loc.y - here.y}` : "nowhere");
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    for (const x of [...h.held]) if (x) h.dropItem(x);
    return h;
  };
  // Run the flight the way SSthrowing does
  const fly = (AM: any) => {
    for (let n = 0; AM.throwing && n < 100; n++) {
      world.time += 0.5;
      AM.throwing.tick();
    }
  };

  // throw_item(): throw mode goes off, the item leaves the hand and lands on the turf aimed at
  const A = human(0);
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  A.putInActiveHand(pen);
  A.throwModeOn();
  A.throwItem(at(3));
  assert.equal(A.throwMode, false);
  assert.ok(!A.isHolding(pen));
  assert.equal(pen.thrownBy, A);
  fly(pen);
  assert.equal(where(pen), "3,0", "landed on the target");
  assert.equal(pen.throwing, null);

  // hitby(): someone in the way takes the throwforce
  const B = human(2);
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(0));
  A.putInActiveHand(toolbox);
  const before = B.getBruteLoss();
  A.throwItem(at(5));
  fly(toolbox);
  assert.equal(where(toolbox), "1,0", "stopped by the body");
  assert.ok(B.getBruteLoss() > before, "hurt");

  // Carbon hitby(): in throw mode with an empty hand, it gets caught instead
  toolbox.setLoc(at(0), false);
  A.putInActiveHand(toolbox);
  B.throwModeOn();
  const caught = B.getBruteLoss();
  A.throwItem(at(5));
  fly(toolbox);
  assert.ok(B.isHolding(toolbox), "caught");
  assert.equal(B.throwMode, false);
  assert.equal(B.getBruteLoss(), caught);
  B.dropItem(toolbox);

  // A pacifist sets a weapon down rather than throw it
  A.traits.add(Trait.Pacifism, "test");
  toolbox.setLoc(at(0), false);
  A.putInActiveHand(toolbox);
  A.throwItem(at(5));
  assert.equal(toolbox.throwing, null);
  assert.equal(where(toolbox), "0,0");
  A.traits.delete(Trait.Pacifism, "test");
  toolbox.destroy();

  // Stack hitby(): the stack that is hit merges into the one thrown at it
  const lying = world.spawn<any>("/obj/item/stack/rods", at(1));
  lying.amount = 5;
  const thrown = world.spawn<any>("/obj/item/stack/rods", at(0));
  thrown.amount = 3;
  lying.hitby(thrown);
  assert.equal(thrown.amount, 8);
  assert.ok(lying.destroyed);
  thrown.destroy();

  // Carbon throw_impact(): two people thrown into each other both go down
  const C = human(4);
  B.setLoc(at(3), false);
  B.throwAt(at(5), 3, 1, A);
  fly(B);
  assert.equal(where(B), "3,0", "stopped by the body");
  assert.ok(B.paralyzedUntil > Date.now(), "the thrown one is knocked over");
  assert.ok(C.paralyzedUntil > Date.now(), "and so is the one hit");
});
