// Mineral walls and floors: uranium radiates, plasma burns, bananium honks, wood chops, alien floors don't break
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mineral turfs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { airOf } = await import("../src/game/atmos/air");
  await bootGame();
  const lvl = world.loadSpaceLevel("mineral test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // Give the test floors normal air
  for (const t of lvl.turfs) {
    const a = t && airOf(t);
    if (a) {
      a.gases = { o2: 21, n2: 79 };
      a.temperature = 293;
    }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // Uranium: touching it irradiates whoever's close
  world.changeTurf(at(6, 5), "/turf/closed/wall/mineral/uranium");
  // last_event + 15 has to have passed on the world clock
  (at(6, 5) as any).lastEvent = world.time - 1600;
  const rad = h.radiation ?? 0;
  let pulses = 0;
  const radMod = await import("../src/game/radiation");
  const origAct = h.radAct.bind(h);
  h.radAct = (n: number) => (pulses++, origAct(n));
  at(6, 5).attackHand(h);
  for (let i = 0; i < 3; i++) (radMod.SSradiation as any).fire(1);
  assert.ok(pulses > 0 && (h.radiation ?? 0) >= rad, "irradiated");

  // A lit welder on a plasma wall: a girder and a cloud of burning plasma
  // Built on top of the floor, so burning it away leaves the floor (and its air) behind
  at(8, 8).placeOnTop("/turf/closed/wall/mineral/plasma");
  const weld = world.spawn<any>("/obj/item/weldingtool", at(5, 5));
  weld.welding = true;
  at(8, 8).attackBy(weld, h);
  const after = world.turfAt(8, 8, lvl.z)!;
  assert.ok(!after.isType("/turf/closed/wall"), "wall gone");
  assert.ok(after.contents.some((o: any) => o.isType("/obj/structure/girder")), "girder left");
  assert.ok((airOf(after)?.get("plasma") ?? 0) > 100, "plasma released");

  // Plasma floors catch from fire
  // make_plating() scrapes down to the baseturf, and this level was space
  world.changeTurf(at(12, 12), "/turf/open/floor/mineral/plasma", undefined, 0, "/turf/open/floor/plating");
  const pf = at(12, 12);
  airOf(pf)!.gases = { o2: 21, n2: 79 };
  pf.temperatureExpose(airOf(pf), 1000, 2500);
  assert.ok(world.turfAt(12, 12, lvl.z)!.isType("/turf/open/floor/plating"), "burnt to plating");

  // Bananium honks
  world.changeTurf(at(3, 3), "/turf/open/floor/mineral/bananium");
  const sounds: string[] = [];
  const b = at(3, 3);
  const orig = b.playSound.bind(b);
  b.playSound = (f: string, ...r: any[]) => (sounds.push(f), orig(f, ...r));
  h.forceMove(b);
  assert.ok(sounds.includes("clownstep"), "squeak");

  // Wooden walls come apart under an axe
  world.changeTurf(at(15, 15), "/turf/closed/wall/mineral/wood");
  const axe = world.spawn<any>("/obj/item/hatchet", at(5, 5));
  at(15, 15).attackBy(axe, h);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!world.turfAt(15, 15, lvl.z)!.isType("/turf/closed/wall"), "chopped down");

  // Alien floors
  world.changeTurf(at(17, 17), "/turf/open/floor/mineral/abductor");
  assert.match(at(17, 17).iconState, /^alienpod[1-9]$/);
  at(17, 17).breakTile();
  assert.ok(!at(17, 17).broken);
});
