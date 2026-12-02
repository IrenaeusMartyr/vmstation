// photo albums, picture frames, AI camera, newscaster photos
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("photography odds and ends", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { PictureFrame, PhotoAlbum, siliconLibrary } = await import("../src/game/items/photography");
  const { newsNetwork } = await import("../src/game/machinery/newscaster");
  const { runVerb } = await import("../src/game/verbs");
  await bootGame();
  let floor = null as any, wall = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const w = t.getStep(1);
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.isType("/obj/machinery") || c.isType("/obj/structure"))) { floor = t; wall = w; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.doAfter = async () => true;
  const id = world.spawn<any>("/obj/item/card/id", floor);
  id.registeredName = "Snap Shot";
  id.assignment = "Curator";
  h.equipToSlot(id, "wear_id", true);
  const cam = world.spawn<any>("/obj/item/camera", floor);
  h.putInHand(cam, h.activeHand);
  cam.afterAttack(floor, h, true);
  const photo = h.held.find((i: any) => i?.isType("/obj/item/photo"));
  assert.ok(photo?.picture, "took a photo");

  // album takes photos and nothing else
  const album = world.spawn<any>("/obj/item/storage/photo_album", floor);
  assert.ok(album instanceof PhotoAlbum);
  assert.equal(album.canInsert(world.spawn<any>("/obj/item/pen", floor), null, true), false, "pens don't go in albums");
  assert.ok(album.canInsert(photo, null, true));

  // Newscaster story with the photo in hand
  newsNetwork.createChannel("Station Pics", "Test", false);
  const nc = world.spawn<any>("/obj/machinery/newscaster", floor);
  nc.stat = 0;
  nc.uiAct(h, "submit", { channel: "Station Pics", body: "look at this", photo: true });
  const story = newsNetwork.channels.find((c: any) => c.name === "Station Pics")!.messages[0];
  assert.ok(story.photo, "story has the photo");
  assert.ok(nc.uiData(h).channels.find((c: any) => c.name === "Station Pics").messages[0].hasPhoto);

  // frame it and hang it (the newscaster comes off the wall first: one item per wall)
  nc.qdel();
  const frame = world.spawn<any>("/obj/item/wallframe/picture", floor);
  await frame.attackBy(photo, h);
  assert.equal(frame.displayed, photo);
  h.dropItem(h.getActiveHeld());
  h.putInHand(frame, h.activeHand);
  frame.afterAttack(wall, h, true);
  const hung = floor.contents.find((c: any) => c instanceof PictureFrame) as any;
  assert.ok(hung, "frame on the wall");
  assert.equal(hung.framed, photo, "photo moved into the hung frame");
  assert.equal(photo.loc, hung);
  // Wirecutters get the photo back out
  h.putInHand(world.spawn<any>("/obj/item/wirecutters", floor), h.activeHand);
  await hung.attackBy(h.getActiveHeld(), h);
  assert.equal(hung.framed, null);

  // The AI camera: toggle camera mode, click something, it lands in the library
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor.getStep(2) ?? floor);
  const fake = { mob: ai, openWindow: () => {} } as any;
  runVerb(fake, "siliconcameramode", {});
  const pre = { handled: false };
  world.events.emit("preClick", ai, floor, pre);
  assert.ok(pre.handled, "camera mode ate the click");
  assert.equal(siliconLibrary(ai).pics.length, 1, "image recorded");
  // Borgs upload to the AI
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  runVerb({ mob: borg, openWindow: () => {} } as any, "siliconcameramode", {});
  const pre2 = { handled: false };
  world.events.emit("preClick", borg, floor, pre2);
  assert.equal(siliconLibrary(ai).pics.length, 2, "borg photo synced to the AI");
  runVerb({ mob: borg, openWindow: () => {} } as any, "borgprintimage", { n: 0 });
  assert.ok(borg.getTurf().contents.some((c: any) => c.isType("/obj/item/photo") && c.picture), "borg printed a photo");
});
