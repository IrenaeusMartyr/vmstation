// Space pirates: the ship loads, the navigation computer designates a landing spot and the ship docks there,
// the data siphon drains cargo and blockades the supply shuttle, and the cargo hold pad sells holochips
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pirates", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks } = await import("../src/game/shuttle/shuttle");
  const { departmentBudgets } = await import("../src/game/economy");
  const { cargo, supplyShuttle } = await import("../src/game/cargo/cargo");
  await bootGame();
  const lvl = world.loadSpaceLevel("Empty Area", "space", 120, 120, []);
  const home = world.spawn<any>("/obj/docking_port/stationary", world.turfAt(40, 40, lvl.z), { mapId: "pirateship_home", name: "Deep Space" });
  const sh = SSshuttle.load("pirateship", "pirate_default", home)!;
  assert.ok(sh, "ship loaded");
  const all = sh.turfs().flatMap((t: any) => t.contents) as any[];
  const find = (type: string) => all.find((a) => a.isType(type));
  const docker = find("/obj/machinery/computer/camera_advanced/shuttle_docker");
  const scrambler = find("/obj/machinery/shuttle_scrambler");
  const pad = find("/obj/machinery/piratepad");
  const padControl = find("/obj/machinery/computer/piratepad_control");
  assert.ok(docker && scrambler && pad && padControl && find("/obj/machinery/loot_locator") && find("/obj/machinery/computer/shuttle"), "ship equipment");

  // Navigation computer: move the eye somewhere open on another space level and designate it
  const pilot = world.spawn<any>("/mob/living/carbon/human", docker.getTurf().getStep(2) ?? docker.getTurf());
  pilot.toChat = () => {};
  pilot.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };
  docker.attackHand(pilot);
  assert.ok(docker.eyeobj && pilot.eye === docker.eyeobj, "eye control");
  assert.ok(docker.eyeobj.placementImages.length > 50, "shuttle footprint");
  docker.eyeobj.setEyeLoc(world.turfAt(70, 70, lvl.z));
  pilot.useAction("shuttledocker_rotate");
  await docker.placeLandingSpot();
  assert.ok(docks.has("pirateship_custom"), "custom dock designated");
  SSshuttle.moveToDock(sh, "pirateship_custom");
  assert.equal(sh.currentDock, "pirateship_custom", "docked at the custom spot");
  assert.ok(Math.abs(sh.x - 70) < 25 && Math.abs(sh.y - 70) < 25, "near where we aimed");
  pilot.useAction("camera_off");
  assert.notEqual(pilot.eye, docker.eyeobj);

  // Siphon: blockades the supply shuttle and drains the cargo budget (only at the station)
  // A supply shuttle starting its engines is stranded, then "docked" when the blockade lifts
  const supply: any = supplyShuttle();
  supply.mode = "igniting";
  scrambler.toggleOn(pilot);
  assert.ok(scrambler.active && cargo.supplyBlocked, "blockade");
  assert.equal(supply.mode, "stranded");
  scrambler.toggleOff();
  assert.ok(!cargo.supplyBlocked);
  assert.equal(supply.mode, "docked");
  supply.mode = "idle";

  // Cargo hold pad: sell a holochip
  padControl.pad = pad;
  world.spawn<any>("/obj/item/holochip", pad.getTurf(), { credits: 500 });
  padControl.startSending();
  padControl.send();
  assert.equal(padControl.points, 500, "holochip sold at face value");

  // The crew: the first pirate founds it and its loot objective on the ship's cargo hold, the next joins it
  const { PirateAntag, PirateTeam } = await import("../src/game/ghost_roles");
  const { mindOf } = await import("../src/game/mind");
  const pirates = [0, 1].map((i) => {
    const h = world.spawn<any>("/mob/living/carbon/human", pad.getTurf());
    h.realName = h.name = `Mate Pirate${i}`;
    h.toChat = () => {};
    mindOf(h).addAntagDatum(new PirateAntag());
    return h.mind.hasAntagDatum(PirateAntag);
  });
  assert.ok(pirates[0].crew instanceof PirateTeam && pirates[1].crew === pirates[0].crew, "one crew");
  const loot = pirates[0].crew.objectives[0];
  assert.equal(loot.cargoHold, padControl);
  assert.ok(pirates.every((P: any) => P.objectives.includes(loot)), "the crew's objective on every pirate");
  assert.match(loot.explanationText, /^Acquire loot and store 50000 of credits worth in .+ cargo hold\.$/);
  const report = pirates[0].crew.roundendReport();
  assert.ok(report.includes("Space Pirates were:") && report.includes("Total loot value : 500/50000 credits") && report.includes("The pirate crew has failed."));
  assert.ok(/Loot stolen: <br>\+500 credits/.test(report), "the holochips sold");

  // The event: CentCom hails every station console with the pirates' demand; paying the whole ransom sends them away
  const { SSevents, eventsRunning } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  const { stopTimedEvents } = await import("../src/game/events/round_event");
  const comms = world.spawn<any>("/obj/machinery/computer/communications", world.turfAt(10, 10, world.stationZ));
  comms.stat = 0;
  departmentBudgets.CAR = 50000;
  SSevents.trigger("pirates");
  processRunningEvents();
  const ev = eventsRunning().at(-1) as any;
  assert.ok(ev.shipName && ev.shipName !== "Space Privateers Association", "a pirate ship name");
  const threat = comms.messages.at(-1);
  assert.equal(threat.title, "Business proposition");
  assert.equal(ev.payoff, 40000, "80% of the cargo budget, rounded down to the thousand");
  assert.ok(threat.content.includes(ev.shipName));
  threat.answered = 1;
  threat.answerCallback(1);
  assert.ok(ev.paidOff && departmentBudgets.CAR === 10000, "paid off");
  for (let i = 0; i < 61; i++) ev.process();
  assert.ok(!ev.shuttleSpawned && !eventsRunning().includes(ev), "they leave");

  // Not enough money: they come anyway
  stopTimedEvents();
  SSevents.trigger("pirates");
  processRunningEvents();
  const ev2 = eventsRunning().at(-1) as any;
  let polled = false;
  ev2.spawnShuttle = async () => {
    polled = true;
    ev2.shuttleSpawned = true;
  };
  comms.messages.at(-1).answerCallback(1);
  assert.ok(polled && !ev2.paidOff && departmentBudgets.CAR === 10000, "trying to cheat them");
  stopTimedEvents();
});
