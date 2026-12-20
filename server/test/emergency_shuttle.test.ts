// The emergency shuttle's timeline (controllers/subsystem/shuttle.dm, shuttle/emergency.dm): calls scaled by the
// alert level, recalls flying home as long as they had flown, requestEvac's refusals, canRecall's deadlines, hostile
// environments stranding the launch, the crew-death autocall, autoEvac, and the hijacked shuttle's destination
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("emergency shuttle", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle, ShuttleMode, shuttleCallerList } = await import("../src/game/shuttle/emergency");
  const { SSticker } = await import("../src/game/ticker");
  const { security } = await import("../src/game/announce");
  const { settings } = await import("../src/config");
  await bootGame();
  assert.ok(SSshuttle.emergency, "an emergency shuttle");
  const reset = () => {
    SSshuttle.mode = ShuttleMode.Idle;
    SSshuttle.timer = 0;
    SSshuttle.emergencyNoRecall = false;
  };

  // Buying a replacement from a communications console, out of the cargo budget, once a round
  const { departmentBudgets } = await import("../src/game/economy");
  const here = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const comms = world.spawn<any>("/obj/machinery/computer/communications", here);
  const captain = world.spawn<any>("/mob/living/carbon/human", here);
  const told: string[] = [];
  captain.toChat = (m: string) => told.push(m);
  comms.authenticated = 2;
  comms.uiAct(captain, "purchase_menu", {});
  assert.ok(comms.uiData(captain).html.includes("Meta Station Emergency Shuttle | 4000 Credits"), "the catalogue");
  assert.ok(!comms.uiData(captain).html.includes("Backup Shuttle"), "not for sale");
  comms.uiAct(captain, "buyshuttle", { chosen_shuttle: "zeta" });
  assert.equal(told.at(-1), "You have not met the requirements for purchasing this shuttle.");
  departmentBudgets.CAR = 5000;
  const old = SSshuttle.emergency!;
  comms.uiAct(captain, "buyshuttle", { chosen_shuttle: "meta" });
  assert.equal(SSshuttle.shuttlePurchased, true);
  assert.equal(departmentBudgets.CAR, 1000);
  assert.notEqual(SSshuttle.emergency, old, "replaced");
  assert.equal(old.tiles.length, 0, "the old one ceased");
  assert.ok(SSshuttle.emergency!.turfs().length > 0);
  comms.uiAct(captain, "buyshuttle", { chosen_shuttle: "box" });
  assert.equal(told.at(-1), "A replacement shuttle has already been purchased.");

  // Called on green it takes twice the call time; on red half
  security.level = "green";
  SSshuttle.request(null, "", false);
  assert.equal(SSshuttle.mode, ShuttleMode.Call);
  assert.equal(SSshuttle.timeLeft(1), 12000);
  assert.equal(SSshuttle.emergencyCallAmount, 1);
  // A recall flies home in the time it had flown
  SSshuttle.timer -= 200000;
  SSshuttle.cancel(null);
  assert.equal(SSshuttle.mode, ShuttleMode.Recall);
  assert.equal(SSshuttle.timeLeft(1), 2000);
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Idle);
  reset();
  security.level = "red";
  SSshuttle.request(null, "", true);
  assert.equal(SSshuttle.timeLeft(1), 3000);
  // Too late to recall on red with under a quarter of the call time left
  assert.equal(SSshuttle.canRecall(), true);
  SSshuttle.setTimer(100000);
  assert.equal(SSshuttle.canRecall(), false);
  reset();

  // requestEvac: refuelling early in the round, then a reason needed above green
  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  SSticker.roundStartTime = world.time;
  SSshuttle.requestEvac(h, "a very good reason indeed");
  assert.ok(said.at(-1)!.startsWith("The emergency shuttle is refueling."), said.at(-1));
  SSticker.roundStartTime = world.time - settings.game.shuttleRefuelDelay;
  SSshuttle.requestEvac(h, "short");
  assert.equal(said.at(-1), "You must provide a reason.");
  SSshuttle.requestEvac(h, "a very good reason indeed");
  assert.equal(SSshuttle.mode, ShuttleMode.Call);
  SSshuttle.requestEvac(h, "a very good reason indeed");
  assert.equal(said.at(-1), "The emergency shuttle is already on its way.");

  // It docks, and a hostile environment strands it when the engines fire
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Docked);
  assert.equal(SSshuttle.emergency!.z, world.stationZ);
  // Only this test's hostile environment (the boot's game mode may have registered its own)
  SSshuttle.hostileEnvironments.clear();
  const blob = { destroyed: false };
  SSshuttle.registerHostileEnvironment(blob);
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Stranded);
  assert.equal(SSshuttle.getTimerStr(), "--:--");
  assert.equal(SSshuttle.getModeStr(), "ERR");
  // With no timer running, check() doesn't look again: it waits on the environment being cleared
  blob.destroyed = true;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Stranded);
  SSshuttle.clearHostileEnvironment(blob);
  assert.equal(SSshuttle.mode, ShuttleMode.Docked, "resolved: three minutes to board");
  assert.equal(SSshuttle.timeLeft(1), 1800);

  // Launches into transit, and with nobody aboard lands at CentCom
  SSshuttle.timer = -1;
  SSshuttle.fire();
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Escape);
  assert.equal(SSshuttle.emergency!.z, SSshuttle.transitZ);
  assert.equal(SSshuttle.isHijacked(), false);
  SSticker.endRound = () => {};
  SSshuttle.timer = -1;
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Endgame);
  reset();

  // Crew death: recalls are jammed; an idle shuttle's timer reads as the port's ten-second call time, so only a
  // shuttle already on its way is hurried, to 40% of the call time
  settings.game.emergencyShuttleAutocallThreshold = 0.5;
  SSticker.phase = "playing";
  SSticker.joinedPlayers.add("someone");
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Idle);
  assert.equal(SSshuttle.emergencyNoRecall, true);
  reset();
  SSshuttle.request(null, "", false, 2);
  SSshuttle.fire();
  assert.equal(SSshuttle.emergencyNoRecall, true);
  assert.equal(SSshuttle.timeLeft(1), SSshuttle.emergencyCallTime * 0.4);
  settings.game.emergencyShuttleAutocallThreshold = 0;
  reset();

  // autoEvac: no communications console left on the station, and it calls itself at 2.5 times the call time
  security.level = "blue";
  for (const c of [...shuttleCallerList]) shuttleCallerList.delete(c);
  SSshuttle.autoEvac();
  assert.equal(SSshuttle.mode, ShuttleMode.Call);
  assert.equal(SSshuttle.timeLeft(1), SSshuttle.emergencyCallTime * 2.5);
  security.level = "green";
});
