// The mining auxiliary base (aux_base.dm, aux_base_camera.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
// the landing zones are on lavaland
process.env.VMSTATION_NO_LAVALAND = "0";

test("the auxiliary base", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks } = await import("../src/game/shuttle/shuttle");
  await bootGame();
  const base = SSshuttle.shuttles.get("colony_drop");
  assert.ok(base, "the base is loaded in its bay");
  const consoles = [...world.instancesOf((await import("../src/game/mining/aux_base")).AuxBaseConsole)];
  const auxConsole: any = consoles.find((c: any) => c.getTurf()?.area.isType("/area/shuttle/auxillary_base"));
  assert.ok(auxConsole, "the management console is in the base");
  const builder: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/computer/camera_advanced/base_construction"));
  assert.ok(builder, "the construction console is in the bay");

  const user = world.spawn<any>("/mob/living/carbon/human", builder.getTurf().getStep(2) ?? builder.getTurf());
  const said: string[] = [];
  user.toChat = (m: string) => said.push(m);
  user.getAccess = () => [31];
  builder.stat = 0;
  builder.attackHand(user);
  const drone = builder.eyeobj;
  assert.ok(drone && user.eye === drone, "flying the drone");
  // The camera's Log out, no jumping, and the console's buttons; the drone shows to everyone while in use
  assert.deepEqual(user.actions.filter((a: any) => a.id === "camera_off" || a.id.startsWith("auxbase_") || a.id === "camera_jump").map((a: any) => a.name),
    ["Log out", "Switch Mode", "Build", "Select Airlock Type", "Select Window Type", "Place Tiny Fan", "Install Plasma Anti-Wildlife Turret"]);
  const watcher = world.spawn<any>("/mob/living/carbon/human", null);
  assert.ok(drone.visibleTo(watcher));
  // The window type changes without a word; the airlock type button does nothing (it's called with no user)
  said.length = 0;
  user.useAction("auxbase_window");
  assert.equal(builder.rcd.windowType, "/obj/structure/window/reinforced/fulltile");
  user.useAction("auxbase_airlock");
  assert.deepEqual(said, []);
  // fly to an open floor inside the base and put up a turret
  const inside = base!.turfs().find((t: any) => !t.density && !t.contents.some((c: any) => c.density));
  drone.setEyeLoc(inside);
  assert.equal(drone.getTurf(), inside);
  builder.installTurret(user);
  assert.ok(inside!.contents.some((c: any) => c.isType("/obj/machinery/porta_turret/aux_base")), "a perimeter turret");
  assert.equal(builder.turretStock, 3);
  assert.equal(auxConsole.turrets.length, 1, "linked to the base console");
  builder.placeFan(user);
  assert.equal(builder.fansRemaining, 3);
  // Logging out hides the drone again
  user.useAction("camera_off");
  assert.equal(user.eye, null);
  assert.ok(!drone.visibleTo(watcher));

  // a landing zone on lavaland
  const lava = world.levelsWithTrait("mining")[0];
  assert.ok(lava, "lavaland");
  let spot: any = null;
  for (const t of lava.turfs) {
    if (!t || !t.area.isType("/area/lavaland/surface") || t.x < 15 || t.y < 15) continue;
    const fp = base!.turfs().map((b: any) => world.turfAt(t.x + (b.x - base!.x), t.y + (b.y - base!.y), t.z));
    if (fp.every((p: any) => p && p.area.isType("/area/lavaland/surface") && !p.isType("/turf/open/lava") && !(p.isType("/turf/closed") && !p.isType("/turf/closed/mineral")))) { spot = t; break; }
  }
  assert.ok(spot, "somewhere to land");
  assert.equal(auxConsole.setLandingZone(spot, user), 0);
  const lzId = `colony_drop(${auxConsole.id})`;
  assert.ok(docks.has(lzId), "a dock for the base");
  assert.ok(auxConsole.uiData().html.includes("Send to"), "the console offers the drop");
  const bayZ = base!.z;
  const publicDock = [...docks.values()].find((d) => d.isType("/obj/docking_port/stationary/public_mining_dock"));
  assert.ok(publicDock && !docks.has("mining_public"), "the mining shuttles can't use the base's bay yet");
  world.changeTurf(spot, "/turf/closed/mineral/volcanic/lava_land_surface");
  auxConsole.uiAct(user, "move", { dest: lzId });
  await passTime(16000);
  assert.equal(base!.currentDock, lzId, "landed");
  assert.equal(base!.z, lava.z);
  assert.ok(!base!.underlying.get(`${spot.x},${spot.y}`)?.type.startsWith("/turf/closed/mineral"), "the rock it landed on is dug away");
  assert.equal(auxConsole.shuttleId, "mining", "now it runs the mining shuttle");
  assert.equal(docks.get("mining_public"), publicDock, "the bay is a public dock now");
  assert.equal(publicDock!.z, bayZ, "which stayed behind");
});
