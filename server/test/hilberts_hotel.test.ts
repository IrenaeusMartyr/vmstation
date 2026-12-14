// Hilbert's Hotel (hilbertshotel.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("Hilbert's Hotel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.userkey = "guest";
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const sphere = world.spawn<any>("/obj/item/hilbertshotel", here);
  h.putInActiveHand(sphere);

  sphere.checkIn(h, 0);
  sphere.checkIn(h, 1.5);
  assert.ok(said.some((m) => m.includes("not a valid room number")));
  sphere.checkIn(h, 42);
  assert.equal(sphere.loc, here, "the sphere stays behind");
  const room = sphere.openRooms.get(42);
  assert.ok(room, "room 42 is open");
  assert.equal(h.z, room.z, "we're in the room");
  assert.ok(world.turfAt(room.x0, room.y0, room.z)!.contents.length >= 0);
  // leave something behind
  const crayon = world.spawn<any>("/obj/item/toy/crayon/red", h.getTurf());
  const spot = [crayon.x - room.x0, crayon.y - room.y0];
  // leave through the door
  let door: any = null;
  for (let i = 0; i < 16 && !door; i++) for (let j = 0; j < 15 && !door; j++) {
    const t: any = world.turfAt(room.x0 + i, room.y0 + j, room.z);
    if (t?.isType("/turf/closed/indestructible/hoteldoor")) door = t;
  }
  assert.ok(door, "the room has a door");
  // stand next to it and leave
  const by = [1, 2, 4, 8].map((d) => door.getStep(d)).find((t: any) => t && !t.density);
  h.forceMove(by);
  door.leave(h);
  assert.equal(h.getTurf(), sphere.getTurf(), "back where the sphere is");
  assert.ok(!sphere.openRooms.has(42) && sphere.packedRooms.has(42), "the empty room was packed away");
  assert.equal(crayon.loc, null, "its things went with it");

  // coming back unpacks it as it was
  sphere.checkIn(h, 42);
  const room2 = sphere.openRooms.get(42);
  assert.ok(room2);
  assert.equal(crayon.x - room2.x0, spot[0]);
  assert.equal(crayon.y - room2.y0, spot[1], "the crayon is where we left it");

  // the analyzer
  const an = world.spawn<any>("/obj/item/analyzer/hilbertsanalyzer", h.getTurf());
  said.length = 0;
  an.afterAttack(sphere, h, true);
  assert.ok(said.includes("Currently Occupied Rooms:") && said.includes("42"));

  // the research logs set the mystery room
  const logs = world.spawn<any>("/obj/item/paper/crumpled/docslogs", here);
  const hotel = await import("../src/game/ruins/hilberts_hotel");
  assert.ok(logs.info.includes(hotel.mysteryRoomNumber.toString(16).toUpperCase()));
});
