// Mobile docking ports (modules/shuttle/shuttle.dm, computer.dm, emergency.dm): a requested shuttle ignites, flies
// through its transit room and docks; docks it doesn't fit or that are taken are refused; escape pods linked up by
// number, launching only on red alert or emagged, heading for their random lavaland spots, and taken to CentCom
// with the emergency shuttle; the alert level rescaling a called emergency shuttle
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shuttle ports", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks, ShuttleMode, LaunchStatus, RandomDock } = await import("../src/game/shuttle/shuttle");
  const { PodConsole } = await import("../src/game/shuttle/console");
  const { setSecurityLevel, security } = await import("../src/game/announce");
  const { EMAGGED } = await import("../src/engine/obj");
  await bootGame();

  // The labor shuttle: ignition, transit, arrival
  const labor = SSshuttle.getShuttle("laborcamp")!;
  // The labor shuttle flies on the overmap (docs/2026-12-20-space.md); this checks the original's jump, so it is a plain shuttle here
  (await import("../src/game/overmap/overmap")).ships.delete("laborcamp");
  assert.equal(labor.currentDock, "laborcamp_home");
  assert.equal(labor.checkDock("laborcamp_home", true), false, "already docked there");
  assert.equal(labor.checkDock("supply_away", true), false, "the cargo shuttle is docked there");
  assert.equal(labor.checkDock("pod_away", true), false, "doesn't fit an escape pod's dock");
  // Someone aboard, not buckled in, and a loose item
  const deck = labor.turfs().find((t: any) => t.isType("/turf/open/floor") && !t.density && !t.contents.some((a: any) => a.density))!;
  const rider = world.spawn<any>("/mob/living/carbon/human", deck);
  const crate = world.spawn<any>("/obj/item/stack/sheet/metal", deck);
  assert.equal(SSshuttle.moveShuttle("laborcamp", "laborcamp_away", true), 0);
  assert.equal(labor.mode, ShuttleMode.Igniting);
  assert.equal(labor.timeLeft(1), labor.ignitionTime);
  assert.equal(labor.getModeStr(), "IGN");
  labor.timer = -1;
  labor.check();
  assert.equal(labor.mode, ShuttleMode.Call);
  assert.equal(labor.z, transitZ(), "in its transit room");
  assert.equal(labor.getStatusText(), "transit towards labor camp (00:10)");
  // movement_force: knocked down for 3 by default, nothing thrown
  assert.ok(rider.paralyzedUntil > world.time, "knocked down by the lurch");
  assert.equal(crate.getTurf(), rider.getTurf(), "THROW 0: nothing thrown");
  // Ripples on the landing spot for the last ten seconds
  labor.check();
  assert.equal(labor.ripples.length, labor.tiles.length, "rippling where it will land");
  assert.equal(labor.ripples[0].z, docks.get("laborcamp_away")!.z);
  labor.movementForce = { KNOCKDOWN: 0, THROW: 2 };
  const throws: [number, number][] = [];
  const realThrow = crate.safeThrowAt.bind(crate);
  crate.safeThrowAt = (target: any, range: number, speed: number, ...rest: any[]) => (throws.push([range, speed]), realThrow(target, range, speed, ...rest));
  labor.timer = -1;
  labor.check();
  assert.equal(labor.currentDock, "laborcamp_away");
  assert.equal(labor.ripples.length, 0, "gone once it landed");
  assert.equal(throws.length, 1, "THROW 2: the loose item flung");
  assert.ok(throws[0][0] === 2 || throws[0][0] === 3, "range 2 give or take a tenth, rounded up");
  assert.equal(throws[0][1], throws[0][0] / 5);
  labor.movementForce = { KNOCKDOWN: 3, THROW: 0 };
  assert.equal(labor.mode, ShuttleMode.Idle);
  assert.equal(SSshuttle.moveShuttle("nosuch", "laborcamp_home", true), 1);

  // The pods: numbered, each console after its own lavaland spot
  const pods = ["pod", "pod2", "pod3", "pod4"].map((id) => SSshuttle.getShuttle(id)!);
  assert.ok(pods.every(Boolean), "four pods");
  const consoles = [...world.instancesOf(PodConsole)];
  const console1 = consoles.find((c) => c.shuttleId === "pod")!;
  assert.equal(console1.possibleDestinations, "pod_lavaland1");
  assert.ok(docks.get("pod_lavaland1") instanceof RandomDock);
  const spot = docks.get("pod_lavaland1")!;
  assert.ok(spot.x >= 16 && spot.y >= 16 && spot.getTurf()?.area?.type === "/area/lavaland/surface/outdoors", "placed out on the surface");

  // Green alert: refused, and the console is admin controlled
  const floor = console1.getTurf()!;
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  h.getAccess = () => [];
  assert.ok(console1.uiData().html.includes("Request Authorization") || console1.uiData().html.includes("Send to"));
  assert.equal(SSshuttle.moveShuttle("pod", "pod_lavaland1", true, h), 2);
  assert.equal(said.at(-1), '<span class=\'warning\'>Escape pods will only launch during "Code Red" security alert.</span>');
  assert.equal(pods[0].mode, ShuttleMode.Idle);

  // Red alert: unlocked, and it launches once
  setSecurityLevel("red");
  assert.equal(console1.adminControlled, false);
  console1.uiAct(h, "move", { move: "pod_lavaland1" });
  assert.equal(pods[0].mode, ShuttleMode.Igniting);
  assert.equal(pods[0].launchStatus, LaunchStatus.EarlyLaunched);
  pods[0].timer = -1;
  pods[0].check();
  pods[0].timer = -1;
  pods[0].check();
  assert.equal(pods[0].currentDock, "pod_lavaland1");

  // Emagged on green: the second pod goes too
  setSecurityLevel("green");
  const console2 = consoles.find((c) => c.shuttleId === "pod2")!;
  console2.emagAct(h);
  assert.ok(console2.objFlags & EMAGGED);
  assert.equal(SSshuttle.moveShuttle("pod2", "pod_lavaland2", true, h), 0);
  assert.equal(pods[1].mode, ShuttleMode.Igniting);

  // The emergency shuttle's launch takes the unlaunched pods to their CentCom docks
  pods[2].onEmergencyLaunch();
  assert.equal(pods[2].launchStatus, LaunchStatus.EndgameLaunched);
  assert.equal(pods[2].z, transitZ());
  pods[2].onEmergencyDock();
  assert.equal(pods[2].currentDock, "pod3_away");
  assert.equal(pods[2].mode, ShuttleMode.Endgame);
  pods[0].onEmergencyLaunch();
  assert.equal(pods[0].currentDock, "pod_lavaland1", "already launched: stays put");
  const console3 = consoles.find((c) => c.shuttleId === "pod3")!;
  console3.uiAct(h, "move", { move: "pod_lavaland3" });
  assert.equal(said.at(-1), "<span class='warning'>You've already escaped. Never going back to that place again!</span>");

  // A called emergency shuttle: blue to red halves the time left, and red back to green quadruples it
  security.level = "blue";
  SSshuttle.request(null, "", false);
  const called = SSshuttle.timeLeft(1);
  setSecurityLevel("red");
  assert.equal(SSshuttle.timeLeft(1), called * 0.5);
  setSecurityLevel("green");
  assert.equal(SSshuttle.timeLeft(1), called * 2);

  function transitZ() {
    return SSshuttle.transitZ;
  }
});
