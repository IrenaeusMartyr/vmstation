// The RCD: floor, wall, airlock, deconstruct. Plus t-rays and mining scanners
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rcd and scanners", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Rcd } = await import("../src/game/items/rcd");
  const { RcdMode } = await import("../src/game/rcd_defines");
  const S = await import("../src/game/items/scanners");
  const { Glowstick: Glow } = await import("../src/game/items/flashlights");
  await bootGame();
  const deep = world.levelsWithTrait("space")[0]!;
  // A patch of empty void (ruins land randomly, so look for one)
  let X = 0, Y = 0;
  for (const c of world.level(deep.z)!.turfs) {
    if (!c || c.x < 10 || c.y < 10 || c.x > deep.width - 10 || c.y > deep.height - 10) continue;
    if ([...world.turfsInRange(c, 5)].every((n: any) => n.isType("/turf/open/space") && !n.contents.length)) { X = c.x; Y = c.y; break; }
  }
  assert.ok(X, "found the void");
  const space = world.turfAt(X, Y, deep.z)!;
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(X - 1, Y, deep.z));
  h.doAfter = async () => true; // No waiting around in tests
  h.doMob = async () => true;
  const rcd = world.spawn<any>("/obj/item/construction/rcd", h.getTurf());
  assert.ok(rcd instanceof Rcd);
  h.putInHand(rcd, h.activeHand);
  // Load it with metal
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
  rcd.mode = RcdMode.Deconstruct;
  await rcd.afterAttack(t, h, true);
  t = world.turfAt(X, Y, deep.z)!;
  assert.ok(t.isType("/turf/open/floor/plating"), "wall gone");
  rcd.mode = RcdMode.Airlock;
  await rcd.afterAttack(t, h, true);
  assert.ok(t.contents.some((c: any) => c.isType("/obj/machinery/door/airlock")), "airlock built");
  rcd.mode = RcdMode.WindowGrille;
  const t2 = world.turfAt(X + 1, Y, deep.z)!;
  rcd.mode = RcdMode.FloorWall;
  await rcd.afterAttack(t2, h, true);
  rcd.mode = RcdMode.WindowGrille;
  const t2b = world.turfAt(X + 1, Y, deep.z)!;
  await rcd.afterAttack(t2b, h, true);
  const grille = t2b.contents.find((c: any) => c.isType("/obj/structure/grille"));
  assert.ok(grille, "grille");
  await rcd.afterAttack(grille, h, true);
  assert.ok(t2b.contents.some((c: any) => c.isType("/obj/structure/window")), "window on the grille");
  rcd.matter = 0;
  rcd.mode = RcdMode.FloorWall;
  const t3 = world.turfAt(X + 2, Y, deep.z)!;
  await rcd.afterAttack(t3, h, true);
  assert.ok(world.turfAt(X + 2, Y, deep.z)!.isType("/turf/open/space"), "no matter no floor");

  // examine, and the access the next airlock gets
  assert.ok(rcd.examine(h).some((l: string) => l.startsWith("A rapid-construction-device (RCD). It currently holds 0/160")), "examine");
  rcd.uiAct(h, "topic", { access: "31" });
  rcd.uiAct(h, "topic", { access: "one" });
  assert.deepEqual(rcd.confAccess, [31]);
  assert.equal(rcd.useOneAccess, 1);
  assert.match(rcd.uiData().html, /<font color="red">Cargo&nbspBay<\/font>/);
  rcd.matter = 160;
  const t4 = world.turfAt(X, Y + 1, deep.z)!;
  rcd.mode = RcdMode.FloorWall;
  await rcd.afterAttack(t4, h, true);
  rcd.mode = RcdMode.Airlock;
  const t4b = world.turfAt(X, Y + 1, deep.z)!;
  await rcd.afterAttack(t4b, h, true);
  const door = t4b.contents.find((c: any) => c.isType("/obj/machinery/door/airlock")) as any;
  assert.deepEqual(door.reqOneAccess, [31], "one access from the RCD");
  // removing the last access clears the list
  rcd.uiAct(h, "topic", { access: "31" });
  assert.equal(rcd.confAccess, null);

  // frames need the design disk
  rcd.mode = RcdMode.Machine;
  assert.equal(rcd.upgrade, 0);
  const disk = world.spawn<any>("/obj/item/rcd_upgrade/frames", h.getTurf());
  rcd.attackBy(disk, h);
  assert.equal(rcd.upgrade, 1);
  assert.ok(disk.destroyed);
  const t5 = world.turfAt(X - 1, Y + 1, deep.z)!;
  rcd.mode = RcdMode.FloorWall;
  await rcd.afterAttack(t5, h, true);
  rcd.mode = RcdMode.Computer;
  rcd.computerDir = 4;
  const t5b = world.turfAt(X - 1, Y + 1, deep.z)!;
  await rcd.afterAttack(t5b, h, true);
  const frame = t5b.contents.find((c: any) => c.isType("/obj/structure/frame/computer")) as any;
  assert.ok(frame && frame.anchored && frame.frameState === 1 && frame.dir === 4, "computer frame");

  // a reinforced wall only for the RCDs that can take them
  const t6 = world.turfAt(X + 3, Y + 1, deep.z)!;
  const rw = t6.changeTurf("/turf/closed/wall/r_wall");
  rcd.mode = RcdMode.Deconstruct;
  assert.equal(rw.rcdVals(h, rcd), false);
  const ircd = world.spawn<any>("/obj/item/construction/rcd/combat", h.getTurf());
  ircd.mode = RcdMode.Deconstruct;
  assert.deepEqual(rw.rcdVals(h, ircd), { mode: RcdMode.Deconstruct, delay: 4000, cost: 26 });
  assert.equal(world.spawn<any>("/obj/item/construction/rcd/combat", null).matter, 500);

  // the cyborg's runs off its cell, 72 a unit
  const borg = world.spawn<any>("/mob/living/silicon/robot", world.turfAt(X - 2, Y, deep.z));
  const brcd = world.spawn<any>("/obj/item/construction/rcd/borg", borg);
  borg.cell = world.spawn<any>("/obj/item/stock_parts/cell/high", borg);
  const before = borg.cell.charge;
  assert.ok(brcd.useResource(3, borg));
  assert.equal(borg.cell.charge, before - 216);
  assert.equal(brcd.useResource(3, h), false, "only for cyborgs");

  // the RLD fires a lit glowstick for 5
  const rld = world.spawn<any>("/obj/item/construction/rld", h.getTurf());
  assert.equal(rld.iconState, "rld-5");
  rld.attackSelf(h); // light -> glow launcher
  await rld.afterAttack(world.turfAt(X - 1, Y - 3, deep.z)!, h, false);
  assert.equal(rld.matter, 195);
  assert.ok([...world.instancesOf(Glow)].some((g: any) => g.on), "glowstick lit");

  // t-ray: carrying it switched on lets you see underfloor stuff
  const tray = world.spawn<any>("/obj/item/t_scanner", h.getTurf());
  assert.ok(tray instanceof S.TRayScanner);
  h.putInHand(tray, 1 - h.activeHand);
  tray.attackSelf(h);
  assert.equal(tray.iconState, "t-ray1");
  h.client = new Proxy({} as any, { get: () => () => undefined });
  tray.process();
  assert.ok(h.trayUntil > world.time);

  // Mining scanner pings ore
  const rock = [...world.level(world.levelsWithTrait("mining")[0]?.z ?? world.stationZ)?.turfs ?? []].find((x: any) => x?.scanState);
  if (rock) {
    const ms = world.spawn<any>("/obj/item/mining_scanner", rock);
    S.mineralScanPulse(rock, 1);
    assert.ok(rock.contents.some((c: any) => c.isType("/obj/effect/temp_visual/mining_overlay")), "ore pinged");
    void ms;
  }
});
