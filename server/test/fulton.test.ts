// Fulton extraction (fulton.dm): link a pack to a beacon and send something off to land beside it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fulton extraction", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density || t.contents.some((c: any) => c.density || c.anchored)) continue;
    if (!floors.length || Math.abs(t.x - floors[0].x) > 20) floors.push(t);
    if (floors.length === 2) break;
  }
  const [here, there] = floors;
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const core = world.spawn<any>("/obj/item/fulton_core", here);
  user.putInHands(core);
  user.forceMove(there);
  core.attackSelf(user);
  for (let i = 0; i < 400 && !core.destroyed; i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 5));
  }
  const beacon = there.contents.find((c: any) => c.isType("/obj/structure/extraction_point"));
  assert.ok(beacon, "the signaller unfolds into a beacon");
  assert.ok(beacon.name.startsWith("fulton recovery beacon ("));
  user.forceMove(here);

  const pack = world.spawn<any>("/obj/item/extraction_pack", here);
  user.putInHands(pack);
  const crate = world.spawn<any>("/obj/structure/closet/crate", here);
  const msgs: string[] = [];
  user.toChat = (m: string) => void msgs.push(m);
  pack.afterAttack(crate, user, true);
  assert.ok(msgs.pop()!.includes("not linked to a beacon"));
  pack.link(user, beacon);
  pack.afterAttack(crate, user, true);
  assert.ok(msgs.pop()!.includes("outdoors"), "indoors is refused");
  pack.canUseIndoors = true;
  pack.extract(crate, user);
  assert.ok(crate.loc?.isType("/obj/effect/extraction_holder"), "up it goes");
  assert.ok(crate.anchored && !crate.density);
  assert.equal(pack.usesLeft, 2);
  // The flight takes 17.3 seconds of real time (timers run on the clock, not on ticks)
  for (const until = Date.now() + 30000; Date.now() < until && !crate.loc?.isType("/turf"); ) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 20));
  }
  const t = crate.getTurf();
  assert.ok(Math.max(Math.abs(t.x - there.x), Math.abs(t.y - there.y)) <= 1 && t.z === there.z, "lands beside the beacon");
  assert.ok(!crate.anchored && crate.density, "back to normal");
});
