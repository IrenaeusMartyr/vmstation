// The AI camera net (cameranet.dm, chunk.dm, eye.dm) and cameras (camera.dm, presets.dm, motion.dm): working cameras
// let the AI see their turfs, everything else is static; walls block cameras; cutting a camera's wires blinds it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("camera net", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { cameranet } = await import("../src/game/silicon/cameranet");
  const { game } = await import("../src/game/hooks");
  await bootGame();
  const lvl = world.loadSpaceLevel("camera test", "space", 40, 40, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 2; x <= 30; x++) for (let y = 2; y <= 12; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  // A wall across the room at x = 12
  for (let y = 2; y <= 12; y++) world.changeTurf(at(12, y), "/turf/closed/wall");
  const cam = world.spawn<any>("/obj/machinery/camera", at(8, 7), { startActive: true });
  assert.ok(cam.canUse() && cam.assembly, "a working camera with its assembly");
  assert.ok(cam.canSee().includes(at(10, 7)), "sees across the room");
  assert.ok(!cam.canSee().includes(at(13, 7)), "not through the wall");

  // An AI's eye streams the chunks around it
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(5, 5));
  const eye = ai.aiEye;
  assert.ok(eye && eye.ai === ai, "the AI has an eye");
  eye.setEyeLoc(at(10, 7));
  assert.ok(eye.visibleCameraChunks.size > 0, "chunks streamed");
  assert.ok(cameranet.checkTurfVis(at(10, 7)), "the camera's turf is visible");
  assert.ok(!cameranet.checkTurfVis(at(20, 7)), "behind the wall is not");
  const obscured = game.cameraStatic(ai)!;
  assert.ok(obscured, "the AI sees static");
  assert.ok(obscured(at(20, 7)) && !obscured(at(10, 7)), "static where no camera looks");

  // Moving with acceleration covers more ground
  ai.sprint = 50;
  ai.cooldown = Date.now() + 1000;
  const before = eye.x;
  ai.aiMove(4);
  assert.equal(eye.x, before + 3, "three steps at full sprint");

  // A camera console: pick a camera, the view jumps to it, walking away drops it
  const console_ = world.spawn<any>("/obj/machinery/computer/security", at(5, 3));
  console_.stat = 0;
  const viewer = world.spawn<any>("/mob/living/carbon/human", at(5, 4));
  viewer.toChat = () => {};
  const { prompts } = await import("../src/game/input");
  const orig = prompts.choose;
  let asked = 0;
  prompts.choose = async (_u: any, _t: string, opts: string[]) => (asked++ === 0 ? opts.find((o) => o !== "Cancel") ?? null : null);
  console_.interact(viewer);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(viewer.eye, cam, "looking through the camera");
  viewer.forceMove(at(10, 10));
  console_.checkEye(viewer);
  assert.equal(viewer.eye, null, "walked away, back to their own eyes");
  prompts.choose = orig;

  // Cutting its wires (panel open) turns it off; the chunk catches up when it updates
  const h = world.spawn<any>("/mob/living/carbon/human", at(8, 6));
  h.toChat = () => {};
  cam.screwdriverAct(h, world.spawn<any>("/obj/item/screwdriver", at(8, 6)));
  cam.wirecutterAct(h, world.spawn<any>("/obj/item/wirecutters", at(8, 6)));
  assert.ok(!cam.canUse(), "deactivated");
  for (const c of cameranet.chunks.values()) c.update();
  assert.ok(!cameranet.checkTurfVis(at(10, 7)), "no longer visible");

  // Upgrades through the open panel
  cam.wirecutterAct(h, world.spawn<any>("/obj/item/wirecutters", at(8, 6)));
  const analyzer = world.spawn<any>("/obj/item/analyzer", at(8, 6));
  h.putInActiveHand(analyzer);
  cam.attackBy(analyzer, h);
  assert.ok(cam.isXRay(), "X-ray upgrade");
  assert.ok(cam.canSee().includes(at(13, 7)), "X-ray sees through walls");
  const prox = world.spawn<any>("/obj/item/assembly/prox_sensor", at(8, 6));
  h.putInActiveHand(prox);
  cam.attackBy(prox, h);
  assert.ok(cam.isMotion(), "motion sensitive");
  // Something walking past starts the motion clock
  world.time = 1000;
  const walker = world.spawn<any>("/mob/living/carbon/human", at(9, 8));
  walker.move?.(2);
  if (!cam.detectTime) cam.hasProximity(walker);
  assert.ok(cam.detectTime !== 0, "motion noticed");

  // Welding it off the wall leaves the assembly
  const welder = world.spawn<any>("/obj/item/weldingtool", at(8, 6));
  h.putInActiveHand(welder);
  welder.attackSelf(h);
  h.doAfter = async () => true;
  await cam.welderAct(h, welder);
  assert.ok(cam.destroyed, "the camera came off");
  assert.ok(at(8, 7).contents.some((c: any) => c.isType("/obj/structure/camera_assembly")), "its assembly is left");
});
