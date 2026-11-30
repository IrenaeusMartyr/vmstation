// cameras take photos of what they see
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("camera and photos", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Camera, Photo } = await import("../src/game/items/camera");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const subject = world.spawn<any>("/mob/living/carbon/human", floor);
  subject.realName = subject.name = "Smiley McPhoto";
  const cam = world.spawn<any>("/obj/item/camera", floor);
  assert.ok(cam instanceof Camera);
  h.putInHand(cam, h.activeHand);
  cam.afterAttack(floor, h);
  const photo = h.held.find((x: any) => x instanceof Photo) as any;
  assert.ok(photo?.picture, "printed a photo");
  assert.equal(photo.picture.w, 3);
  assert.ok(photo.picture.atoms.length > 2, "has stuff in it");
  assert.ok(photo.desc.includes("Smiley McPhoto"), "describes who's in it");
  assert.equal(cam.picturesLeft, 9);
  cam.afterAttack(floor, h);
  assert.equal(cam.picturesLeft, 9, "cooldown");
});
