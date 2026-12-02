// Light floors and tiles, grass digging, foamed plating, liquid plasma
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("special floors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 30);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  // glass + cable -> wired glass -> + metal -> light tile -> placed on plating
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", spots[0], { amount: 2 });
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", spots[0], { amount: 10 });
  const out = { handled: false };
  world.events.emit("itemUsedOn", coil, h, glass, out);
  assert.ok(out.handled && coil.amount === 5 && glass.amount === 1);
  const wired: any = spots[0].contents.find((c: any) => c.isType("/obj/item/stack/light_w"));
  assert.ok(wired, "wired glass");
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", spots[0], { amount: 2 });
  wired.attackBy(metal, h);
  const tile: any = spots[0].contents.find((c: any) => c.isType("/obj/item/stack/tile/light"));
  assert.ok(tile, "light tile");
  tile.lightState = 1;
  const plating: any = spots[1].changeTurf("/turf/open/floor/plating");
  plating.attackBy(tile, h);
  const lf: any = world.turfAt(spots[1].x, spots[1].y, spots[1].z);
  assert.ok(lf.isType("/turf/open/floor/light"), "a light floor");
  assert.equal(lf.state, 1, "the tile's flicker came with it");
  // fix it with a bulb, then cycle colours
  const bulb = world.spawn<any>("/obj/item/light/bulb", spots[1]);
  h.putInActiveHand(bulb);
  lf.attackBy(bulb, h);
  assert.equal(lf.state, 0);
  lf.attackHand(h);
  assert.equal(lf.iconState, "light_on-r");
  for (let i = 0; i < 8; i++) lf.attackHand(h);
  assert.equal(lf.on, false, "cycled off");
  assert.equal(lf.iconState, "light_off");

  // grass: dig it up
  const grass: any = spots[2].changeTurf("/turf/open/floor/grass");
  const shovel = world.spawn<any>("/obj/item/shovel", spots[2]);
  grass.attackBy(shovel, h);
  const dug: any = world.turfAt(spots[2].x, spots[2].y, spots[2].z);
  assert.ok(dug.isType("/turf/open/floor/plating"), "dug up");

  // foamed plating: a tile makes it plating
  const foam: any = spots[3].changeTurf("/turf/open/floor/plating/foam");
  const ptile = world.spawn<any>("/obj/item/stack/tile/plasteel", spots[3], { amount: 2 });
  foam.attackBy(ptile, h);
  assert.ok(world.turfAt(spots[3].x, spots[3].y, spots[3].z)!.type === "/turf/open/floor/plating");

  // liquid plasma: scoop it
  const lava: any = spots[4].changeTurf("/turf/open/lava/plasma");
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", spots[0]);
  lava.attackBy(beaker, h);
  assert.ok(beaker.reagents.get("/datum/reagent/toxin/plasma"), "scooped plasma");
});
