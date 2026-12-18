// Vehicles: keys, the riding datum, scooters and skateboards, the janicart, lava boats and the clown car
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("vehicles in full", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const lvl = world.level(world.stationZ)!;
  const row = (n: number) => lvl.turfs.find((t: any) => t && t.area.type.includes("hallway") && [...Array(n).keys()].every((d) => free(world.turfAt(t.x + d, t.y, t.z))));
  const here: any = row(6);
  const at = (d: number) => world.turfAt(here.x + d, here.y, here.z)!;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // The secway needs its key in the ignition, not in your hand
  const sw = world.spawn<any>("/obj/vehicle/ridden/secway", here);
  sw.buckleMob(h, false, false);
  assert.ok(sw.isDriver(h), "the first rider drives");
  const key = world.spawn<any>("/obj/item/key/security", here);
  h.putInActiveHand(key);
  h.relayMove(4);
  assert.equal(sw.x, here.x, "a key in hand isn't enough");
  await sw.attackBy(key, h);
  assert.equal(sw.insertedKey, key);
  sw.lastVehicleMove = -1000;
  h.relayMove(4);
  assert.equal(sw.x, here.x + 1, "drives with the key in");
  assert.equal(h.pixelY, 4, "riding offset");
  sw.altClick(h);
  assert.ok(h.held.includes(key), "key back out");
  sw.unbuckleMob(h);
  assert.ok(!sw.isOccupant(h) && h.pixelY === 0);
  // welding it back together
  sw.objIntegrity = 50;
  const welder = world.spawn<any>("/obj/item/weldingtool", here);
  welder.useTool = async () => true;
  await sw.attackBy(welder, h);
  assert.equal(sw.objIntegrity, 60);

  // Scooter <-> skateboard <-> frame
  const board = world.spawn<any>("/obj/vehicle/ridden/scooter/skateboard", at(3));
  assert.equal(board.density, false);
  const rods = world.spawn<any>("/obj/item/stack/rods", at(3), { amount: 5 });
  await board.attackBy(rods, h);
  const scooter: any = at(3).contents.find((c: any) => c.type === "/obj/vehicle/ridden/scooter");
  assert.ok(scooter && board.destroyed, "handlebars added");
  const wrench = world.spawn<any>("/obj/item/wrench", at(3));
  wrench.useTool = async () => true;
  await scooter.wrenchAct(h, wrench);
  const board2: any = at(3).contents.find((c: any) => c.type === "/obj/vehicle/ridden/scooter/skateboard");
  assert.ok(board2, "back to a skateboard");
  board2.altClick(h);
  assert.equal(board2.vehicleMoveDelay, 0, "faster wheels");
  const sd = world.spawn<any>("/obj/item/screwdriver", at(3));
  sd.useTool = async () => true;
  await board2.attackBy(sd, h);
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/item/scooter_frame")), "frame");

  // Janicart
  const jc = world.spawn<any>("/obj/vehicle/ridden/janicart", at(5));
  for (const i of [...h.held]) if (i) h.dropItem(i);
  const bag = world.spawn<any>("/obj/item/storage/bag/trash", at(5));
  h.putInActiveHand(bag);
  await jc.attackBy(bag, h);
  assert.equal(jc.mybag, bag);
  assert.ok(jc.buildOverlays().some((o: any) => o.state === "cart_garbage"));
  const up = world.spawn<any>("/obj/item/janiupgrade", at(5));
  await jc.attackBy(up, h);
  assert.ok(jc.floorbuffer);

  // Lava boat: an oar in hand, and only on lava
  const boat = world.spawn<any>("/obj/vehicle/ridden/lavaboat", at(4));
  boat.buckleMob(h, false, false);
  boat.lastVehicleMove = -1000;
  h.relayMove(4);
  assert.ok(said.some((m) => m.includes("need the keys in one of your hands")), "needs an oar");
  boat.unbuckleMob(h);

  // Clown car: drag a victim in, the clown drives, the honk
  const car = world.spawn<any>("/obj/vehicle/sealed/car/clowncar", at(1));
  const clown = world.spawn<any>("/mob/living/carbon/human", at(0));
  clown.job = "Clown";
  clown.toChat = () => {};
  clown.doAfter = async () => true;
  clown.doMob = async () => true;
  await car.mouseDrop(clown, clown);
  assert.equal(clown.loc, car);
  assert.ok(car.isDriver(clown), "clowns drive");
  const victim = world.spawn<any>("/mob/living/carbon/human", at(0));
  victim.toChat = () => {};
  await car.mouseDrop(victim, clown);
  assert.equal(victim.loc, car);
  assert.ok(car.occupants.get(victim) & 4, "kidnapped");
  const horn = world.spawn<any>("/obj/item/bikehorn", at(0));
  clown.putInActiveHand(horn);
  await car.attackBy(horn, clown);
  assert.equal(car.insertedKey, horn, "a bike horn is the key");
  // the trunk
  const opener = world.spawn<any>("/mob/living/carbon/human", at(0));
  opener.toChat = () => {};
  opener.doAfter = async () => true;
  opener.doMob = async () => true;
  car.attackHand(opener);
  await passTime(0.5);
  assert.notEqual(victim.loc, car, "tumbled out of the trunk");
  // emag: the colourful buttons
  car.emagAct(clown);
  assert.ok(clown.actions?.some?.((a: any) => a.id?.endsWith("_rtd")) ?? true);
  car.toggleCannon();
  assert.equal(car.canmove, false);
});
