// the RCD: floor, wall, airlock, deconstruct. plus t-rays and mining scanners
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rcd and scanners", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Rcd, RcdMode } = await import("../src/game/items/rcd");
  const S = await import("../src/game/items/scanners");
  await bootGame();
  const deep = world.levelsWithTrait("space")[0]!;
  // a patch of empty void (ruins land randomly, so look for one)
  let X = 0, Y = 0;
  for (const c of world.level(deep.z)!.turfs) {
    if (!c || c.x < 10 || c.y < 10 || c.x > deep.width - 10 || c.y > deep.height - 10) continue;
    if ([...world.turfsInRange(c, 5)].every((n: any) => n.isType("/turf/open/space") && !n.contents.length)) { X = c.x; Y = c.y; break; }
  }
  assert.ok(X, "found the void");
  const space = world.turfAt(X, Y, deep.z)!;
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(X - 1, Y, deep.z));
  h.doAfter = async () => true; // no waiting around in tests
  const rcd = world.spawn<any>("/obj/item/construction/rcd", h.getTurf());
  assert.ok(rcd instanceof Rcd);
  h.putInHand(rcd, h.activeHand);
  // load it with metal
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", h.getTurf());
  metal.amount = 50;
  rcd.attackBy(metal, h);
  assert.equal(rcd.matter, 160, "full up (40 sheets)");
  assert.equal(metal.amount, 10);

  await rcd.afterAttack(space, h, true);
  let t = world.turfAt(X, Y, deep.z)!;
  assert.ok(t.isType("/turf/open/floor/plating"), "built a floor");
  assert.equal(rcd.matter, 157);
  await rcd.afterAttack(t, h, true);
  t = world.turfAt(X, Y, deep.z)!;
  assert.ok(t.isType("/turf/closed/wall"), "built a wall");
  rcd.choose(h, RcdMode.Deconstruct);
  await rcd.afterAttack(t, h, true);
  t = world.turfAt(X, Y, deep.z)!;
  assert.ok(t.isType("/turf/open/floor/plating"), "wall gone");
  rcd.choose(h, RcdMode.Airlock);
  await rcd.afterAttack(t, h, true);
  assert.ok(t.contents.some((c: any) => c.isType("/obj/machinery/door/airlock")), "airlock built");
  rcd.choose(h, RcdMode.WindowGrille);
  const t2 = world.turfAt(X + 1, Y, deep.z)!;
  rcd.choose(h, RcdMode.FloorWall);
  await rcd.afterAttack(t2, h, true);
  rcd.choose(h, RcdMode.WindowGrille);
  const t2b = world.turfAt(X + 1, Y, deep.z)!;
  await rcd.afterAttack(t2b, h, true);
  const grille = t2b.contents.find((c: any) => c.isType("/obj/structure/grille"));
  assert.ok(grille, "grille");
  await rcd.afterAttack(grille, h, true);
  assert.ok(t2b.contents.some((c: any) => c.isType("/obj/structure/window")), "window on the grille");
  rcd.matter = 0;
  rcd.choose(h, RcdMode.FloorWall);
  const t3 = world.turfAt(X + 2, Y, deep.z)!;
  await rcd.afterAttack(t3, h, true);
  assert.ok(world.turfAt(X + 2, Y, deep.z)!.isType("/turf/open/space"), "no matter no floor");

  // t-ray: carrying it switched on lets you see underfloor stuff
  const tray = world.spawn<any>("/obj/item/t_scanner", h.getTurf());
  assert.ok(tray instanceof S.TRayScanner);
  h.putInHand(tray, 1 - h.activeHand);
  tray.attackSelf(h);
  assert.equal(tray.iconState, "t-ray1");
  tray.process();
  assert.ok(h.trayUntil > Date.now());

  // mining scanner pings ore
  const rock = [...world.level(world.levelsWithTrait("mining")[0]?.z ?? world.stationZ)?.turfs ?? []].find((x: any) => x?.scanState);
  if (rock) {
    const ms = world.spawn<any>("/obj/item/mining_scanner", rock);
    S.mineralScanPulse(rock, 1);
    assert.ok(rock.contents.some((c: any) => c.isType("/obj/effect/temp_visual/mining_overlay")), "ore pinged");
    void ms;
  }
});
