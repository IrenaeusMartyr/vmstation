// game/atoms.dm: handle_ricochet() and the projectile's ricochet roll in Bump(), CheckParts() moving crafted parts
// into the result, onAwayMission(), and \a's article (none for a proper, capitalised name)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("atoms", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { CHECK_RICOCHET_1 } = await import("../src/engine/obj");
  const { onAwayMission } = await import("../src/game/levels");
  const { aAn } = await import("../src/game/util");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;

  // A reflective blob has CHECK_RICOCHET_1; a sure ricochet bounces the bullet off its face with a shorter range
  const blob = world.spawn<any>("/obj/structure/blob/shield/reflective", at(2));
  assert.ok(blob.flags1 & CHECK_RICOCHET_1, "the flag comes from the typetree");
  const bullet = world.spawn<any>("/obj/item/projectile/bullet", at(1));
  assert.equal(bullet.decayedRange, bullet.range);
  bullet.ricochetChance = 100;
  bullet.setAngle(90);
  const range = bullet.range;
  assert.equal(bullet.bump(blob), true, "bounced");
  assert.equal(bullet.ricochets, 1);
  assert.equal(bullet.range, range - 5, "reflect_range_decrease");
  assert.ok(bullet.ignoreSourceCheck);
  assert.equal(Math.round(bullet.angle), 270, "straight back off the west face");
  // ricochets_max caps it
  bullet.ricochets = bullet.ricochetsMax;
  const integrity = blob.objIntegrity;
  bullet.bump(blob);
  assert.equal(bullet.ricochets, bullet.ricochetsMax, "no more bounces");
  assert.ok(blob.objIntegrity < integrity && bullet.destroyed, "it hits instead");
  // Without the roll, it hits
  const second = world.spawn<any>("/obj/item/projectile/bullet", at(1));
  second.ricochetChance = 0;
  second.bump(blob);
  assert.ok(second.ricochets === 0 && second.destroyed);
  // Atoms without the flag never ricochet
  const table = world.spawn<any>("/obj/structure/table", at(3));
  const third = world.spawn<any>("/obj/item/projectile/bullet", at(1));
  third.ricochetChance = 100;
  third.bump(table);
  assert.equal(third.ricochets, 0);

  // CheckParts(): the parts go inside the result, out of whoever's hands they were in
  const H = world.spawn<any>("/mob/living/carbon/human", at(0));
  for (const x of [...H.held]) if (x) H.dropItem(x);
  const rod = world.spawn<any>("/obj/item/stack/rods", at(0));
  H.putInActiveHand(rod);
  const loose = world.spawn<any>("/obj/item/screwdriver", at(0));
  const made = world.spawn<any>("/obj/item/storage/box", at(0));
  made.checkParts([rod, loose]);
  assert.ok(rod.loc === made && loose.loc === made && !H.isHolding(rod));

  // onAwayMission(): only on an away level
  assert.equal(onAwayMission(H), false);

  // \a: an article for common names, none for proper ones
  assert.equal(aAn("apple"), "an apple");
  assert.equal(aAn("Drone (12)"), "Drone (12)");
});
