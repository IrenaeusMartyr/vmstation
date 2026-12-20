// The shuttle navigation computer (navigation_computer.dm, camera_advanced.dm) and the navigation beacon
// (spaceship_navigation_beacon.dm): the eye starting on the locked levels and speeding up, the footprint turning,
// jumping to known docks and unlocked beacons, designating with the designate time, a hidden shuttle's landing spot
// refused as an unknown object, the old custom port deleted once its shuttle flies off, and walking away ending it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("navigation computer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks, hiddenShuttleTurfs, turfKey } = await import("../src/game/shuttle/shuttle");
  const { ShuttleDocker, DockerLanding } = await import("../src/game/shuttle/docker");
  const { SpaceshipNavigationBeacon } = await import("../src/game/shuttle/navigation_beacon");
  const { prompts } = await import("../src/game/input");
  const { EAST } = await import("@vmstation/shared");
  await bootGame();

  const syndie = SSshuttle.getShuttle("syndicate")!;
  const docker = [...world.instancesOf(ShuttleDocker)].find((D) => D.shuttleId === "syndicate")!;
  assert.ok(docker, "the infiltrator's navigation computer");
  assert.ok(docker.seeHidden && docker.jumpPorts.has("syndicate_ne"));
  assert.ok(docker.zLock.includes(world.stationZ), "kept to the station");

  const spot = docker.getTurf()!;
  const pilot = world.spawn<any>("/mob/living/carbon/human", world.turfAt(spot.x, spot.y - 1, spot.z) ?? spot);
  const chat: string[] = [];
  pilot.toChat = (m: string) => chat.push(m);
  let view = 7;
  pilot.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow() {}, updateWindow() {}, sendSound() {}, playSoundLocal() {}, queueHud() {}, toChat() {}, sendFx() {}, sendProgress() {}, setViewRange: (v: number) => (view = v) };

  // Use: the eye starts off the console's level, in the middle of the first locked one, at the console's view range
  docker.attackHand(pilot);
  const eye = docker.eyeobj!;
  assert.equal(pilot.eye, eye);
  assert.equal(pilot.remoteControl, eye);
  assert.equal(pilot.machine, docker);
  assert.equal(eye.z, docker.zLock[0]);
  assert.equal(view, 13);
  assert.ok(eye.placementImages.length > 100, "the infiltrator's footprint");
  assert.deepEqual(pilot.actions.map((a: any) => a.id), ["camera_off", "camera_jump", "shuttledocker_rotate", "shuttledocker_place"]);
  // update_remote_sight(): only the turfs, without lighting
  assert.equal(pilot.sight, 1 | 16, "BLIND|SEE_TURFS");
  assert.equal(pilot.lightingAlpha, 0, "no lighting");

  // Moving: a step at a time, then two once it's kept going
  const level = world.level(eye.z)!;
  eye.setEyeLoc(world.turfAt(60, Math.floor(level.height / 2), eye.z));
  for (let i = 0; i < 21; i++) eye.remoteMove(pilot, EAST);
  assert.equal(eye.x, 81);
  eye.remoteMove(pilot, EAST);
  assert.equal(eye.x, 83, "two steps at speed");

  // Rotating: a quarter turn clockwise, footprint and offsets
  const before = eye.placementImages.map((I: any) => [I.dx, I.dy]);
  const [xo, yo] = [docker.xOffset, docker.yOffset];
  const dir = eye.dir;
  pilot.useAction("shuttledocker_rotate");
  assert.notEqual(eye.dir, dir);
  assert.deepEqual([docker.xOffset, docker.yOffset], [yo, -xo]);
  assert.deepEqual(eye.placementImages.map((I: any) => [I.dx, I.dy]), before.map(([dx, dy]: number[]) => [dy, -dx]));
  for (let i = 0; i < 3; i++) docker.rotateLandingSpot();

  // Jumping: the docks it knows (named, numbered) and the beacons, a locked one listed with nowhere to go
  const beacon = world.spawn<any>("/obj/machinery/spaceship_navigation_beacon", world.turfAt(100, 100, world.stationZ));
  assert.ok(beacon instanceof SpaceshipNavigationBeacon);
  const locked = world.spawn<any>("/obj/machinery/spaceship_navigation_beacon", world.turfAt(110, 100, world.stationZ));
  locked.empAct(1);
  assert.ok(locked.locked, "an EMP locks it");
  let options: string[] = [];
  prompts.choose = async (_u: any, _t: string, o: string[]) => ((options = o), o.find((x) => x.includes("located: 100 100")) ?? null);
  pilot.useAction("camera_jump");
  await new Promise((r) => setImmediate(r));
  assert.ok(options.some((o) => /^\(\d+\)\S/.test(o) && o.endsWith(docks.get("syndicate_ne")!.name)), "a dock, numbered");
  assert.ok(options.some((o) => o.endsWith(`${locked.name} locked`)));
  assert.equal(eye.x, 100);
  assert.ok(chat.some((m) => m.includes("Jumped to")));

  // Designating somewhere clear in open space
  const clearAt = (() => {
    for (let x = 30; x < level.width - 30; x += 5) {
      for (let y = 30; y < level.height - 30; y += 5) {
        eye.setEyeLoc(world.turfAt(x, y, eye.z));
        if (docker.checkLandingSpot() === DockerLanding.Clear) return [x, y];
      }
    }
    return null;
  })();
  assert.ok(clearAt, "somewhere to land");
  assert.ok(eye.placementImages.every((I: any) => I.state === "green"));
  await docker.placeLandingSpot();
  const custom = docks.get("syndicate_custom")!;
  assert.ok(custom, "the custom port");
  assert.equal(custom.hidden, true, "as hidden as its shuttle");
  assert.equal(custom.dir, eye.dir);
  assert.ok(eye.placedImages.length === eye.placementImages.length);

  // The designate time: moving the eye off the spot aborts it
  docker.designateTime = 1000;
  const waiting = docker.placeLandingSpot();
  assert.ok(chat.at(-1)!.includes("Targeting transit location, please wait 1 second..."));
  eye.setEyeLoc(world.turfAt(clearAt![0] + 1, clearAt![1], eye.z));
  pilot.tickDoAfters(world.time);
  await waiting;
  assert.equal(chat.at(-1), "<span class='warning'>Operation aborted.</span>");
  docker.designateTime = 0;

  // The infiltrator lands there: its landing turfs are hidden as the space they were
  assert.ok(syndie.initiateDocking("syndicate_custom", 0, true));
  assert.equal(syndie.currentDock, "syndicate_custom");
  const landed = syndie.turfs();
  assert.ok(landed.every((T: any) => hiddenShuttleTurfs.get(turfKey(T))?.type.startsWith("/turf/open/space")), "hidden as space");

  // Another console that can't see hidden ports: landing on it is refused as an unknown object
  const mining = SSshuttle.getShuttle("mining")!;
  const other = world.spawn<any>("/obj/machinery/computer/camera_advanced/shuttle_docker", world.turfAt(spot.x + 2, spot.y, spot.z), { shuttleId: "mining" });
  const otherPilot = world.spawn<any>("/mob/living/carbon/human", world.turfAt(spot.x + 2, spot.y - 1, spot.z));
  otherPilot.toChat = (m: string) => chat.push(m);
  other.attackHand(otherPilot);
  assert.ok(other.eyeobj && mining, "the mining shuttle's eye");
  other.eyeobj.setEyeLoc(world.turfAt(syndie.x, syndie.y, syndie.z));
  const covers = other.eyeobj.placementImages.every((I: any) => hiddenShuttleTurfs.has(turfKey({ x: syndie.x + I.dx, y: syndie.y + I.dy, z: syndie.z })));
  assert.ok(covers, "the footprint is all on the hidden shuttle");
  assert.equal(other.checkLandingSpot(), DockerLanding.BlockedByHiddenPort);
  assert.ok(other.eyeobj.placementImages.every((I: any) => I.state === "green"), "it looks clear");
  await other.placeLandingSpot();
  assert.equal(chat.at(-1), "<span class='warning'>Unknown object detected in landing zone. Please designate another location.</span>");
  other.seeHidden = true;
  assert.equal(other.checkLandingSpot(), DockerLanding.Blocked, "seen for what it is");

  // A new spot while docked at the custom port: the old one keeps the shuttle, and goes once it flies off
  // One tile over: its own tiles, and its own port's bounds, are no obstacle
  eye.setEyeLoc(world.turfAt(clearAt![0] + 1, clearAt![1], eye.z));
  assert.equal(docker.checkLandingSpot(), DockerLanding.Clear, "a second spot");
  await docker.placeLandingSpot();
  const old = docks.get(syndie.currentDock!)!;
  assert.equal(old, custom);
  assert.equal(old.name, "Old custom location");
  assert.ok(old.deleteAfter);
  assert.notEqual(docks.get("syndicate_custom"), custom, "the new spot takes the id");
  syndie.enterTransit();
  assert.ok(custom.destroyed, "deleted after flying off");
  assert.equal(syndie.previous, null);

  // Walking away ends it
  pilot.forceMove(world.turfAt(spot.x + 5, spot.y - 5, spot.z));
  docker.checkEye(pilot);
  assert.equal(pilot.eye, null);
  assert.equal(pilot.remoteControl, null);
  assert.equal(docker.currentUser, null);
  assert.equal(view, 7);
  assert.ok(!pilot.actions.some((a: any) => a.id.startsWith("shuttledocker") || a.id.startsWith("camera_")));

  // The beacon: a multitool locks it shut, and renames it with the panel open
  const tech = world.spawn<any>("/mob/living/carbon/human", world.turfAt(99, 100, world.stationZ));
  tech.toChat = () => {};
  const tool = world.spawn<any>("/obj/item/multitool", tech.getTurf());
  await beacon.multitoolAct(tech, tool);
  assert.ok(beacon.locked);
  beacon.panelOpen = true;
  prompts.text = async () => "Alpha";
  await beacon.multitoolAct(tech, tool);
  assert.equal(beacon.name, "Beacon_Alpha");
  assert.ok(beacon.examine(tech).some((l: string) => l.includes("LOCKED")));
});
