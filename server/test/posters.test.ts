// Posters (contraband.dm): random designs, ripping, taking down and putting up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("posters", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { meleeAttackChain } = await import("../src/game/click");
  await bootGame();
  // A floor next to a bare wall
  let floor: any = null;
  let wall: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor")) continue;
    const w = world.turfAt(t.x, t.y + 1, t.z) as any;
    if (w?.isType("/turf/closed/wall") && !w.contents.length) { floor = t; wall = w; break; }
  }
  assert.ok(wall);
  const p = world.spawn<any>("/obj/structure/sign/poster/random", wall);
  assert.notEqual(p.iconState, "random_anything", "a real design was picked");
  assert.ok(p.name.startsWith("poster - "));
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  user.doAfter = async () => true;
  // Wirecutters roll it up
  const cutters = world.spawn<any>("/obj/item/wirecutters", floor);
  p.attackBy(cutters, user);
  const rolled = floor.contents.find((c: any) => c.isType("/obj/item/poster"));
  assert.ok(rolled && rolled.structure === p && p.loc === rolled, "rolled up");
  // Put it back up
  user.putInHands(rolled);
  meleeAttackChain(rolled, user, wall, {} as any);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(p.loc, wall, "back on the wall");
  // Rip it
  p.attackHand(user);
  assert.ok(p.destroyed && wall.contents.some((c: any) => c.isType("/obj/structure/sign/poster/ripped")), "ripped");
});
