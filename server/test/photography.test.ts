// Photography (camera.dm, camera_image_capturing.dm, photo.dm, album.dm, frame.dm, silicon_camera.dm): the camera's
// zoom, film, holodisk slot and customisation, the picture's description (sized one under what it shows, as the
// original's), the photo's scribble and labelling, albums, the newscaster, frames, and the silicons' cameras
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("photography", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { PictureFrame, PhotoAlbum, AICamera, RobotCamera } = await import("../src/game/items/photography");
  const { newsNetwork } = await import("../src/game/machinery/newscaster");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  let floor = null as any, wall = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const w = t.getStep(1);
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.isType("/obj/machinery") || c.isType("/obj/structure"))) { floor = t; wall = w; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.name = "Snap Shot";
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const id = world.spawn<any>("/obj/item/card/id", floor);
  id.registeredName = "Snap Shot";
  id.assignment = "Curator";
  h.equipToSlot(id, "wear_id", true);
  const cam = world.spawn<any>("/obj/item/camera", floor);
  h.putInHand(cam, h.activeHand);

  // The zoom, by alt-click: kept within its bounds
  const nums = [9, 0];
  prompts.num = async () => nums.shift() ?? null;
  cam.altClick(h);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([cam.pictureSizeX, cam.pictureSizeY], [4, 1]);
  cam.pictureSizeX = cam.pictureSizeY = 2;
  assert.ok(cam.examine(h).some((l: string) => l.includes("Alt-click to change its focusing")));

  // A picture: no customising, so "photo - picture"; the description one meter short of the three it shows
  prompts.choose = async () => "No";
  cam.afterAttack(floor, h, true);
  await new Promise((r) => setTimeout(r, 20));
  const photo = h.held.find((i: any) => i?.isType("/obj/item/photo"));
  assert.ok(photo?.picture, "took a photo");
  assert.equal(photo.name, "photo - picture");
  assert.equal(photo.picture.w, 3);
  assert.ok(photo.desc.startsWith("This is a photo of an area of 2 meters by 2 meters."));
  assert.ok(photo.desc.includes("You can also see Snap Shot on the photo. They are holding a camera."), photo.desc);
  assert.equal(cam.picturesLeft, 9);
  assert.equal(cam.iconState, "camera_off");
  assert.equal(cam.canTarget(floor, h), false, "not again until it's ready");
  cam.cooldownDone();
  assert.ok(cam.on && cam.iconState === "camera");

  // Customised: named, described and captioned
  prompts.choose = async () => "Yes";
  const answers = ["Party", "The party", "What a night"];
  prompts.text = async () => answers.shift() ?? "";
  h.traits.add(Trait.Photographer, "test");
  h.dropItem(photo);
  cam.afterAttack(floor, h, true);
  await new Promise((r) => setTimeout(r, 20));
  const party = h.held.find((i: any) => i?.isType("/obj/item/photo"));
  assert.equal(party.name, "photo - Party");
  assert.ok(party.desc.startsWith("The party - This is a photo"));
  assert.equal(party.scribble, "What a night");

  // Film: refused while there's some left
  const film = world.spawn<any>("/obj/item/camera_film", floor);
  chat.length = 0;
  cam.attackBy(film, h);
  assert.ok(chat.at(-1)!.includes("still has some film in it!"));

  // A holodisk in the back records whoever it's pointed at, and only a mob
  const disk = world.spawn<any>("/obj/item/disk/holodisk", floor);
  h.dropItem(party);
  h.putInHands(disk);
  cam.attackBy(disk, h);
  assert.equal(cam.disk, disk);
  cam.cooldownDone();
  cam.afterAttack(floor, h, true);
  assert.ok(chat.at(-1)!.includes("Invalid holodisk target."));
  cam.afterAttack(h, h, true);
  assert.equal(disk.record.callerName, "Snap Shot");
  await new Promise((r) => setTimeout(r, 20));
  h.dropItem(h.held.find((i: any) => i?.isType("/obj/item/photo")));
  cam.attackSelf(h);
  assert.equal(cam.disk, null);
  assert.ok(h.isHolding(disk), "ejected into the hand");

  // The photo: a scribble on the back, and a label (the original's missing space)
  h.dropItem(disk);
  h.putInHands(photo);
  prompts.text = async () => "Hello";
  await photo.attackBy(world.spawn<any>("/obj/item/pen", floor), h);
  assert.equal(photo.scribble, "Hello");
  prompts.text = async () => "Us";
  await runVerb({ mob: h, openWindow: () => {} } as any, "renamephoto", {});
  assert.equal(photo.name, "photo- 'Us'");

  // The album takes photos and nothing else
  const album = world.spawn<any>("/obj/item/storage/photo_album", floor);
  assert.ok(album instanceof PhotoAlbum);
  assert.equal(album.canInsert(world.spawn<any>("/obj/item/pen", floor), null, true), false, "pens don't go in albums");
  assert.ok(album.canInsert(photo, null, true));

  // A newscaster story with the photo in hand
  newsNetwork.createChannel("Station Pics", "Test", false);
  const nc = world.spawn<any>("/obj/machinery/newscaster", floor);
  nc.stat = 0;
  await nc.uiAct(h, "set_attachment", {});
  nc.scannedUser = "Test";
  nc.msg = "look at this";
  nc.channelName = "Station Pics";
  newsNetwork.submitArticle(nc.msg, "Test", "Station Pics", nc.picture);
  const story = newsNetwork.channels.find((c: any) => c.channelName === "Station Pics")!.messages[0];
  assert.ok(story.img, "story has the photo");
  nc.qdel();

  // Framed and hung, then cut out (the frame's already empty when it says what was cut away)
  const frame = world.spawn<any>("/obj/item/wallframe/picture", floor);
  await frame.attackBy(photo, h);
  assert.equal(frame.displayed, photo);
  h.dropItem(h.getActiveHeld());
  h.putInHand(frame, h.activeHand);
  frame.afterAttack(wall, h, true);
  const hung = floor.contents.find((c: any) => c instanceof PictureFrame) as any;
  assert.ok(hung, "frame on the wall");
  assert.equal(hung.framed, photo);
  assert.equal(photo.loc, hung);
  let seen = "";
  h.visibleMessage = (m: string) => (seen = m);
  h.putInHand(world.spawn<any>("/obj/item/wirecutters", floor), h.activeHand);
  await hung.attackBy(h.getActiveHeld(), h);
  assert.equal(hung.framed, null);
  assert.ok(seen.includes("cuts away  from"), seen);

  // The AI's camera: Take Image, then a click; numbered from naught
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor.getStep(2) ?? floor);
  assert.ok(ai.aicamera instanceof AICamera && ai.aicamera.loc === ai);
  ai.toChat = () => {};
  ai.useAction("image_take");
  assert.ok(ai.aicamera.inCameraMode);
  ai.nextMove = 0;
  ai.clickOn(floor, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!ai.aicamera.inCameraMode, "one picture a toggle");
  assert.equal(ai.aicamera.stored.length, 1);
  assert.equal(ai.aicamera.stored[0].name, `Image 0 (taken by ${ai.name})`);

  // A cyborg's go to its AI's camera
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  assert.ok(borg.aicamera instanceof RobotCamera);
  borg.toChat = () => {};
  borg.connectedAi = ai;
  borg.aicamera.toggleCameraMode(borg);
  borg.nextMove = 0;
  borg.clickOn(floor, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ai.aicamera.stored.length, 2, "saved to the remote database");
  assert.equal(ai.aicamera.stored[1].name, `Image 1 (taken by ${borg.name})`);

  // Printing one, for toner
  prompts.choose = async (_u: any, _t: string, o: string[]) => o[1];
  borg.toner = 20;
  await borg.aicamera.borgPrint(borg);
  assert.ok(borg.getTurf().contents.some((c: any) => c.isType("/obj/item/photo") && c.picture === ai.aicamera.stored[1]), "printed");
  assert.equal(borg.toner, 18);
  assert.equal(borg.aicamera.stored.length, 2, "synced with its AI on the way");
});
