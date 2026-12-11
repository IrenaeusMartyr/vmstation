// update_remote_sight() (atoms.dm, camera_advanced.dm, camera.dm, atmosmachinery.dm, cryo.dm) and the cyborg's
// update_sight() with its vision modules (robot.dm, inventory.dm): a camera's viewer loses ghosts and, unless it is
// X-ray, all extra sight; the remote eye sees turfs and blackness; a ventcrawler sees the turfs through blackness;
// a cyborg holding meson vision sees turfs without lighting until it puts the module away
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("remote sight", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { BLIND, SEE_TURFS, SEE_MOBS, SEE_OBJS, SEE_BLACKNESS } = await import("../src/engine/mob");
  await bootGame();
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  const client = new Proxy({} as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });

  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.client = client;
  H.updateSight();
  const own = H.sight;

  // through a normal camera
  const cam = world.spawn<any>("/obj/machinery/camera", here);
  H.resetPerspective(cam);
  assert.equal(H.sight, 0, "nothing extra");
  assert.equal(H.seeInvisible, 25, "no ghosts");
  assert.equal(H.seeInDark, 2);
  // an X-ray one
  cam.isXRay = () => true;
  H.updateSight();
  assert.equal(H.sight & (SEE_TURFS | SEE_MOBS | SEE_OBJS), SEE_TURFS | SEE_MOBS | SEE_OBJS, "x-ray");
  assert.equal(H.seeInDark, 8);

  // a remote eye
  const eye = world.spawn<any>("/mob/camera/aiEye/remote", here);
  H.resetPerspective(eye);
  assert.equal(H.sight, SEE_TURFS | SEE_BLACKNESS);

  // inside the pipes
  const vent = world.spawn<any>("/obj/machinery/atmospherics/components/unary/vent_pump", here);
  H.resetPerspective(vent);
  assert.equal(H.sight & (SEE_TURFS | BLIND), SEE_TURFS | BLIND, "the turfs through blackness");
  // but not from cryo
  const cryo = world.spawn<any>("/obj/machinery/atmospherics/components/unary/cryo_cell", here);
  H.resetPerspective(cryo);
  assert.equal(H.sight & BLIND, 0, "no pipe vision in cryo");

  H.resetPerspective(null);
  assert.equal(H.sight, own, "back to their own eyes");

  // ---- the cyborg's meson vision ----
  const R = world.spawn<any>("/mob/living/silicon/robot", here);
  R.client = client;
  await R.module.transformTo("/obj/item/robot_module/engineering");
  const i = R.module.modules.find((m: any) => m.isType("/obj/item/borg/sight/meson"));
  assert.ok(i, "engineering borgs have meson vision");
  R.activateModule(i);
  R.selectModule(1);
  assert.equal(R.sightMode, 1);
  assert.ok(R.sight & SEE_TURFS && R.lightingAlpha === 0 && R.seeInDark === 1, "mesons");
  R.uneqActive();
  assert.equal(R.sightMode, 0);
  assert.ok(!(R.sight & SEE_TURFS) && R.lightingAlpha === 255, "put away");
});
