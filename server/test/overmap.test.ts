// The overmap (docs/2026-12-20-space.md, all departures): its sectors, the planets and their air, the station's
// shuttles flown as ships (launch, burns, the brake, the autopilot, docking), charting, the exploration console,
// CentCom out of reach, the ghost role budget, the visiting ships, the Isenmark settlers' Sol Common and the spice.
// Then what the redo added: engines that burn plasma and won't fly without it, the fuel port, the tug, claim flags,
// the redrawn ships, the planets' settlements and sites, their weather, the sandworm and the cargo that buys spice
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("the overmap", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const om = await import("../src/game/overmap/overmap");
  const { planetLevels, PLANETS } = await import("../src/game/overmap/planets");
  const { Helm } = await import("../src/game/overmap/helm");
  const { ExplorationConsole } = await import("../src/game/overmap/exploration");
  const { budget, spendBudget, lavalandCost } = await import("../src/game/overmap/spawner_budget");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks, ShuttleMode, transit } = await import("../src/game/shuttle/shuttle");
  const { returnAir } = await import("../src/game/atmos/air");
  await bootGame();

  // ---- the sectors: the station in the middle, lavaland beside it, the planets uncharted ----
  const station = om.sectors.get("station")!;
  const lava = om.sectors.get("lavaland")!;
  assert.ok(station && lava, "the station and lavaland are sectors");
  assert.equal(Math.hypot(station.x - lava.x, station.y - lava.y), 1, "lavaland is beside the station");
  assert.ok(station.levels.includes(world.stationZ), "the station's level");
  for (const P of PLANETS) {
    const s = om.sectors.get(P.id)!;
    assert.ok(s, `${P.name} is a sector`);
    assert.ok(!s.known, `${P.name} starts uncharted`);
    assert.equal(world.level(s.levels[0])?.trait, "planet");
    assert.ok(docks.get(`${P.id}_pad`)?.z === s.levels[0], `${P.name} has a landing pad`);
  }
  const centcom = world.levelsWithTrait("centcom")[0].z;
  assert.ok(![...om.sectors.values()].some((s) => s.levels.includes(centcom)), "CentCom isn't on the overmap");

  // ---- the planets' air ----
  const groundOf = (id: string) => {
    const lvl = planetLevels.get(id)!;
    const pad = docks.get(`${id}_pad`)!;
    return world.turfAt(pad.x, pad.y + 1, lvl.z)!;
  };
  const verdance = returnAir(groundOf("verdance"));
  assert.ok(verdance.gases.o2 > 15 && Math.abs(verdance.temperature - 293.15) < 1, "Verdance's air is breathable");
  const vesper = returnAir(groundOf("vesper"));
  assert.ok(vesper.gases.plasma > 30 && !vesper.gases.o2, "Vesper IX is plasma, no oxygen");
  assert.ok(returnAir(groundOf("isenmark")).temperature < 260, "Isenmark is freezing");
  const tree = [...world.level(planetLevels.get("verdance")!.z)!.turfs].some((t: any) => t?.contents.some((a: any) => a.isType("/obj/structure/flora/tree")));
  assert.ok(tree, "Verdance has woods");
  const water = [...world.level(planetLevels.get("verdance")!.z)!.turfs].some((t: any) => t?.isType("/turf/open/water"));
  assert.ok(water, "and a stream");
  const igloo = [...world.level(planetLevels.get("isenmark")!.z)!.turfs].filter((t: any) => t?.isType("/turf/closed/wall/mineral/snow")).length;
  assert.ok(igloo > 20, "Isenmark has its igloos");
  const spice = [...world.level(planetLevels.get("saffra")!.z)!.turfs].some((t: any) => t?.contents.some((a: any) => a.isType("/obj/structure/spice_deposit")));
  assert.ok(spice, "Saffra has spice");

  // ---- the mining shuttle is a ship, flown from its helm ----
  const S = om.ships.get("mining")!;
  assert.ok(S, "the mining shuttle is a ship");
  const sh = S.shuttle;
  const aboard = sh.turfs().flatMap((t: any) => [...t.contents]);
  assert.ok(aboard.some((a: any) => a instanceof Helm), "a helm aboard");
  assert.ok(!aboard.some((a: any) => a.type === "/obj/machinery/computer/shuttle/mining"), "in place of its console");
  for (const id of ["arrivals", "supply", "emergency"]) assert.ok(!om.ships.has(id), `the ${id} shuttle stays basic`);
  assert.ok(om.engineCount(S) > 0 && om.maxSpeed(S) > 0, "engines and speed");
  const fire = (n: number) => {
    for (let i = 0; i < n; i++) {
      world.time += 10;
      sh.check();
      om.SSovermap.fire();
    }
  };
  // Launch: ignition, then out into space over the station
  assert.ok(om.launch(S), "launched");
  assert.equal(sh.mode, ShuttleMode.Igniting);
  fire(Math.ceil(sh.ignitionTime / 10) + 1);
  assert.equal(sh.z, transit.z, "in space");
  assert.equal(om.currentSector(S), station, "over the station");
  // A burn east, then the brake
  assert.ok(om.burn(S, 4));
  assert.ok(S.vx > 0, "moving east");
  fire(2);
  assert.ok(S.x > station.x, "it moved");
  while (om.speedOf(S) > 0) om.brake(S);
  assert.equal(om.speedOf(S), 0, "stopped");
  // The autopilot to lavaland, docking at the mining base
  assert.ok(om.setAutopilot(S, "lavaland", "mining_away"));
  for (let i = 0; i < 200 && sh.currentDock !== "mining_away"; i++) fire(1);
  assert.equal(sh.currentDock, "mining_away", "docked at the mining base by autopilot");
  assert.equal(om.currentSector(S), lava);
  // A console's "Send to" flies there the same way
  const consoleHome = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/computer/shuttle/mining" && a.z === world.stationZ) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", consoleHome.getTurf());
  consoleHome.uiAct(user, "move", { move: "mining_home" });
  assert.ok(S.autopilot?.dock === "mining_home", "the console sends it by autopilot");
  for (let i = 0; i < 300 && sh.currentDock !== "mining_home"; i++) fire(1);
  assert.equal(sh.currentDock, "mining_home", "home again");

  // ---- charting: flying over a planet charts it; the long-range scan charts the nearest ----
  const verdanceSector = om.sectors.get("verdance")!;
  assert.ok(om.setAutopilot(S, "verdance"));
  for (let i = 0; i < 400 && !(om.inSpace(S) && om.canApproach(S) && om.currentSector(S) === verdanceSector); i++) fire(1);
  assert.ok(verdanceSector.known, "flying there charts Verdance");
  assert.ok(om.docksFor(S, verdanceSector).some((D: any) => D.mapId === "verdance_pad"), "its pad is a dock for the ship");
  assert.ok(om.dock(S, "verdance_pad"));
  for (let i = 0; i < 10 && sh.currentDock !== "verdance_pad"; i++) fire(1);
  assert.equal(sh.currentDock, "verdance_pad", "landed on Verdance");
  // The helm designates landing spots on the sector's levels only
  const helm = aboard.find((a: any) => a instanceof Helm) as any;
  const pilot = world.spawn<any>("/mob/living/carbon/human", helm.getTurf());
  helm.uiAct(pilot, "designate", {});
  assert.deepEqual(helm.zLock, [planetLevels.get("verdance")!.z], "the designator is on Verdance");
  helm.removeEyeControl(pilot);
  assert.ok(/Verdance/.test(helm.uiData().html), "the helm shows where it is");
  // CentCom's docks are out of reach
  sh.request("ferry_away", pilot);
  assert.ok(/isn't on the overmap/.test(S.status), "CentCom can't be flown to");

  const ex = [...world.instancesOf(ExplorationConsole)][0] as any;
  assert.ok(ex && ex.getTurf().area.type.startsWith("/area/bridge"), "an exploration console on the bridge");
  const before = [...om.sectors.values()].filter((s) => s.known).length;
  ex.nextScan = 0;
  assert.ok(ex.longRangeScan());
  assert.equal([...om.sectors.values()].filter((s) => s.known).length, before + 1, "the scan charts one more");
  assert.ok(!ex.longRangeScan(), "then it recharges");
  assert.ok(/Sector Overview/.test(ex.uiData().html) && /mining shuttle/.test(ex.uiData().html), "the console lists the station's ships");
  ex.uiAct(pilot, "recall", { ship: "mining" });
  assert.equal(S.autopilot?.sector, "station", "recalled");

  // ---- the ghost role budget: lavaland first, then the planets and the ships ----
  assert.equal(budget.lavaland, lavalandCost(lava.levels), "lavaland counted");
  assert.ok(budget.picked.length + budget.dropped.length >= 5, "every group was weighed");
  for (const id of budget.dropped) assert.ok(![...world.atoms.values()].some((a: any) => a.budgetGroup === id && !a.destroyed), `${id} cleared`);
  let kept = false;
  let dropped = false;
  spendBudget(lava.levels, [{ id: "a", cost: 1, keep: () => (kept = true), drop: () => {} }, { id: "b", cost: 99, keep: () => {}, drop: () => (dropped = true) }], budget.lavaland + 1);
  assert.ok(kept && dropped, "kept what fits, dropped what doesn't");

  // ---- a visiting ship: in space, flown to a pad ----
  const { spawnVisitingShip } = await import("../src/game/overmap/setup");
  const L = (om.ships.get("lizard_scout") ?? spawnVisitingShip("lizard_scout", "lizard_scout"))!;
  assert.ok(L && om.inSpace(L), "the scouts' ship is out in space");
  assert.ok(L.shuttle.turfs().some((t: any) => t.contents.some((a: any) => a instanceof Helm)), "with a helm");
  const eng = await import("../src/game/overmap/engines");
  const lizardTank = eng.fuelOf(L.shuttle);
  assert.equal(eng.thrustersOf(L.shuttle).length, 4, "four thrusters");
  assert.ok(eng.thrustersOf(L.shuttle).every((T: any) => T.heater()), "each fed by a heater");
  assert.ok(Math.abs(lizardTank.fuel / lizardTank.capacity - 0.75) < 0.01, "a visiting ship comes with three quarters of its plasma");
  assert.equal(L.shuttle.turfs().flatMap((t: any) => [...t.contents]).filter((a: any) => a instanceof eng.FuelPort).length, 2, "a fuel port for each engine room");
  const everything = (a: any): any[] => [a, ...[...(a.contents ?? [])].flatMap(everything)];
  assert.ok(L.shuttle.turfs().flatMap((t: any) => [...t.contents].flatMap(everything)).some((i: any) => i.isType("/obj/item/claim_flag/lizard")), "and the standards it came to plant");
  assert.ok(om.setAutopilot(L, "saffra", "saffra_pad"));
  for (let i = 0; i < 400 && L.shuttle.currentDock !== "saffra_pad"; i++) {
    world.time += 10;
    L.shuttle.check();
    om.SSovermap.fire();
  }
  assert.equal(L.shuttle.currentDock, "saffra_pad", "the scouts land on Saffra");
  assert.ok(eng.fuelOf(L.shuttle).fuel < lizardTank.fuel, "the flight burned plasma");
  assert.equal(om.launchCost(L), eng.LAUNCH_FUEL * eng.PLANET_LAUNCH, "lifting off a planet costs three times a dock");

  // ---- the settlers speak Sol Common alone ----
  const settlerSpawn = world.spawn<any>("/obj/effect/mob_spawn/human/tundra_settler", groundOf("isenmark"));
  settlerSpawn.create(null);
  const settler = [...groundOf("isenmark").contents].find((a: any) => a.isType("/mob/living/carbon/human")) as any;
  settlerSpawn.special?.(settler);
  assert.ok(settler.hasLanguage("sol_common") && !settler.canSpeakLanguage("galactic_common"), "only Sol Common");
  const carried = everything(settler);
  assert.ok(carried.some((i: any) => i.isType("/obj/item/twohanded/spear")) && carried.some((i: any) => i.isType("/obj/item/restraints/legcuffs/bola")), "and come armed for the hunt");

  // ---- the spice ----
  const deposit = [...world.level(planetLevels.get("saffra")!.z)!.turfs].flatMap((t: any) => (t ? [...t.contents] : [])).find((a: any) => a.isType("/obj/structure/spice_deposit")) as any;
  const harvester = world.spawn<any>("/mob/living/carbon/human", deposit.getTurf());
  harvester.doAfter = async () => true;
  await deposit.harvest(harvester);
  assert.ok(harvester.allItems().some((i: any) => i.isType("/obj/item/reagent_containers/food/snacks/spice")), "a handful of spice");
  const { getDNA } = await import("../src/game/genetics/dna");
  const { TELEPATHY, MINDREAD, TK } = await import("../src/game/genetics/mutation");
  const { spiceTaken } = await import("../src/game/overmap/spice");
  const has = (m: string) => !!getDNA(harvester)?.checkMutation(m);
  harvester.reagents.add("/datum/reagent/drug/spice", 3);
  harvester.reagents.metabolize(harvester, true);
  assert.ok(has(TELEPATHY) && !has(MINDREAD), "telepathy at once");
  harvester.reagents.add("/datum/reagent/drug/spice", 20);
  harvester.reagents.metabolize(harvester, true);
  assert.ok(has(MINDREAD) && has(TK), "mind reading and telekinesis with more");
  assert.ok(harvester.actions.some((a: any) => a.id === "spice_voice"), "and the Voice");
  for (let i = 0; i < 300 && spiceTaken(harvester) < 25; i++) {
    harvester.reagents.add("/datum/reagent/drug/spice", 0.2);
    harvester.reagents.metabolize(harvester, false);
  }
  assert.equal(harvester.eyeColor, "#1f4bff", "the eyes go blue");
  harvester.reagents.clear();
  assert.ok(!has(TELEPATHY) && !harvester.actions.some((a: any) => a.id === "spice_voice"), "gone when it wears off");
  assert.equal(harvester.eyeColor, "#1f4bff", "the eyes stay blue");

  // ---- fuel: the mining shuttle came home on what it had, and flies on nothing else ----
  for (let i = 0; i < 400 && sh.currentDock !== "mining_home"; i++) fire(1);
  assert.equal(sh.currentDock, "mining_home", "recalled home");
  const tank = eng.fuelOf(sh);
  assert.ok(tank.capacity > 0 && tank.fuel < tank.capacity, "the flying burned plasma");
  assert.equal(om.launchCost(S), eng.LAUNCH_FUEL, "a dock in space is a cheap launch");
  const port = sh.turfs().flatMap((t: any) => [...t.contents]).find((a: any) => a instanceof eng.FuelPort) as any;
  assert.ok(port && port.bank().length, "a fuel port in the cabin, joined to the heaters");
  for (const H of eng.heatersOf(sh)) H.fuel = 0;
  assert.equal(eng.readyThrusters(sh).length, 0);
  assert.ok(!om.launch(S, pilot) && /plasma/i.test(S.status), "dry, it won't lift");
  assert.ok(!om.setAutopilot(S, "lavaland", "mining_away") && /plasma/i.test(S.status), "nor take a course");
  assert.ok(/Plasma/.test(helm.uiData().html) && /0%/.test(helm.uiData().html), "the helm shows the gauge");
  // Sheets of solid plasma, ten moles each
  pilot.forceMove(port.getTurf());
  const sheets = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", port.getTurf(), { amount: 5 });
  port.attackBy(sheets, pilot);
  assert.equal(Math.round(eng.fuelOf(sh).fuel), 5 * eng.SHEET_FUEL, "five sheets are fifty moles");
  // A tank of plasma, vented in
  const plasmaTank = world.spawn<any>("/obj/item/tank/internals/plasma/full", port.getTurf());
  const inTank = plasmaTank.air.get("plasma");
  assert.ok(inTank > 1);
  port.attackBy(plasmaTank, pilot);
  assert.ok(Math.abs(eng.fuelOf(sh).fuel - (50 + inTank)) < 0.01 && plasmaTank.air.get("plasma") < 0.01, "a tank empties into the heaters");
  // A canister wrenched onto the port fills them
  const can = world.spawn<any>("/obj/machinery/portable_atmospherics/canister/toxins", port.getTurf());
  assert.ok(can.connect(port), "a canister on the port");
  for (let i = 0; i < 200 && eng.fuelOf(sh).fuel < tank.capacity - 0.5; i++) port.processAtmos();
  assert.ok(eng.fuelOf(sh).fuel > tank.capacity - 0.5, "the canister fills the heaters");
  can.disconnect();
  // Full, it lifts, and a burn costs each thruster two moles
  assert.ok(om.launch(S, pilot), "fed, it lifts");
  fire(Math.ceil(sh.ignitionTime / 10) + 1);
  assert.ok(om.inSpace(S));
  const beforeBurn = eng.fuelOf(sh).fuel;
  assert.ok(om.burn(S, 4));
  assert.ok(Math.abs(beforeBurn - eng.fuelOf(sh).fuel - eng.BURN_FUEL * eng.thrustersOf(sh).length) < 0.01, "a burn costs two moles a thruster");
  // Out of plasma in flight: it drifts, and the station's tug brings it home
  fire(3);
  for (const H of eng.heatersOf(sh)) H.fuel = 0;
  assert.ok(!om.burn(S, 4) && /Out of plasma/.test(S.status), "dry, it drifts");
  assert.ok(/Send tug/.test(ex.uiData().html), "the exploration console offers the tug");
  ex.uiAct(pilot, "tug", { ship: "mining" });
  assert.ok(S.towed, "taken in tow");
  for (let i = 0; i < 2000 && sh.currentDock !== "mining_home"; i++) fire(1);
  assert.equal(sh.currentDock, "mining_home", "towed home");
  fire(2);
  assert.ok(!S.towed, "and let go");
  for (const H of eng.heatersOf(sh)) H.fuel = H.capacity;

  // ---- claims: a flag planted on a world, counted in its survey, pulled up again ----
  const claimsOf = await import("../src/game/overmap/claims");
  const flagsOn = (id: string) => claimsOf.claims(om.sectors.get(id)!);
  assert.equal(flagsOn("verdance").get("nanotrasen"), 1, "Nanotrasen's flag flies over the colony");
  assert.equal(flagsOn("isenmark").get("settlers"), 1, "the settlers' over Holdfast");
  assert.equal(flagsOn("vesper").get("lizard"), 1, "and an old imperial standard on Vesper IX");
  assert.equal(flagsOn("saffra").size, 0, "nobody holds Saffra");
  const standard = world.spawn<any>("/obj/item/claim_flag/lizard", harvester.getTurf());
  harvester.putInHands(standard);
  await standard.plant(harvester);
  assert.equal(flagsOn("saffra").get("lizard"), 1, "until a standard is planted");
  assert.ok(om.sectors.get("saffra")!.survey!().some((l: string) => /held by the Lizard Empire/.test(l)), "the survey says who holds it");
  const planted = [...world.instancesOf(claimsOf.ClaimFlag)].find((F: any) => F.z === harvester.z && !F.destroyed) as any;
  await planted.pullUp(harvester);
  assert.equal(flagsOn("saffra").size, 0, "and pulled up again");
  const station13 = world.spawn<any>("/obj/item/claim_flag/nanotrasen", consoleHome.getTurf());
  await station13.plant(user);
  assert.ok(!station13.destroyed, "a flag means nothing off a world");
  const { supplyPackMap } = await import("../src/game/cargo/packs");
  for (const pack of ["/datum/supply_pack/misc/survey_kit", "/datum/supply_pack/materials/shuttle_fuel"]) assert.ok(supplyPackMap().has(pack), `${pack} can be ordered`);

  // ---- the settlements and what's on the planets ----
  const on = (id: string) => [...world.level(planetLevels.get(id)!.z)!.turfs].flatMap((t: any) => (t ? [...t.contents] : []));
  const sleepers = (group: string) => [...world.atoms.values()].filter((a: any) => a.budgetGroup === group && !a.destroyed).length;
  for (const [group, n] of [["verdance_colony", 4], ["isenmark_settlers", 3], ["vesper_plasmamen", 2]] as const) if (budget.picked.includes(group)) assert.equal(sleepers(group), n, `${group}: ${n} sleepers`);
  const verdanceThings = on("verdance");
  for (const t of ["/obj/machinery/autolathe", "/obj/machinery/hydroponics/soil", "/mob/living/simple_animal/cow", "/obj/structure/beebox", "/mob/living/simple_animal/hostile/bear"]) assert.ok(verdanceThings.some((a: any) => a.isType(t)), `Verdance has ${t}`);
  const isenmarkThings = on("isenmark");
  for (const t of ["/obj/structure/ice_hole", "/obj/machinery/smartfridge/drying_rack", "/mob/living/simple_animal/pet/penguin", "/obj/structure/fluff/iced_abductor", "/mob/living/simple_animal/hostile/skeleton/ice"]) assert.ok(isenmarkThings.some((a: any) => a.isType(t)), `Isenmark has ${t}`);
  const vesperThings = on("vesper");
  for (const t of ["/obj/structure/vesper_heart", "/obj/structure/plasma_crystal", "/obj/machinery/portable_atmospherics/canister/toxins", "/mob/living/simple_animal/hostile/skeleton/plasmaminer", "/obj/structure/tank_dispenser/plasma"]) assert.ok(vesperThings.some((a: any) => a.isType(t)), `Vesper IX has ${t}`);
  const saffraThings = on("saffra");
  for (const t of ["/obj/machinery/reagentgrinder", "/mob/living/simple_animal/hostile/mimic/crate", "/mob/living/simple_animal/hostile/asteroid/goldgrub", "/obj/item/kitchen/knife/wormtooth", "/obj/structure/flora/tree/palm"]) assert.ok(saffraThings.some((a: any) => a.isType(t)), `Saffra has ${t}`);
  for (const id of ["verdance", "isenmark", "vesper", "saffra"]) assert.ok(on(id).some((a: any) => a.isType("/obj/item/paper") && /tablet rubbing/.test(a.name)), `${id} has its piece of the old story`);
  assert.ok(!returnAir(groundOf("vesper")).gases.o2, "nothing on Vesper IX let oxygen in");

  // Vesper's crystal breaks up into sheets a ship can burn
  const crystal = vesperThings.find((a: any) => a.isType("/obj/structure/plasma_crystal")) as any;
  const crystalTurf = crystal.getTurf();
  const digger = world.spawn<any>("/mob/living/carbon/human", crystalTurf);
  const pickaxe = world.spawn<any>("/obj/item/pickaxe", crystalTurf);
  pickaxe.useTool = async () => true;
  await crystal.mine(pickaxe, digger);
  const got = crystalTurf.contents.find((a: any) => a.isType("/obj/item/stack/sheet/mineral/plasma")) as any;
  assert.ok(crystal.destroyed && got?.amount >= 3, "a crystal gives sheets of plasma");
  // The Heart shows whoever touches it something
  const heart = vesperThings.find((a: any) => a.isType("/obj/structure/vesper_heart")) as any;
  assert.ok(heart.attackHand(digger));

  // Isenmark's fishing holes
  const realRandom = Math.random;
  Math.random = () => 0.99;
  const hole = isenmarkThings.find((a: any) => a.isType("/obj/structure/ice_hole")) as any;
  const fisher = world.spawn<any>("/mob/living/carbon/human", hole.getTurf());
  fisher.doAfter = async () => true;
  await hole.fish(fisher, 80);
  assert.ok(fisher.allItems().some((i: any) => i.isType("/obj/item/reagent_containers/food/snacks/icefish")), "a fish through the ice");
  Math.random = realRandom;

  // ---- weather: each world has its own, and it does what it says ----
  const { SSweather, WeatherStage } = await import("../src/game/weather");
  const { Soil } = await import("../src/game/botany/hydroponics");
  const soil = verdanceThings.find((a: any) => a instanceof Soil) as any;
  soil.waterlevel = 0;
  const rain = SSweather.runWeather("/datum/weather/rain", [planetLevels.get("verdance")!.z]);
  rain.start();
  assert.equal(soil.waterlevel, soil.maxwater, "rain waters the fields");
  rain.end();
  const blooms = () => on("saffra").filter((a: any) => a.isType("/obj/structure/spice_deposit") && !a.destroyed).length;
  const before2 = blooms();
  const storm = SSweather.runWeather("/datum/weather/sandstorm", [planetLevels.get("saffra")!.z]);
  storm.start();
  assert.equal(storm.stage, WeatherStage.Main);
  const caught = world.spawn<any>("/mob/living/carbon/human", groundOf("saffra"));
  storm.weatherAct(caught);
  assert.ok(caught.getBruteLoss() > 0, "a sandstorm scours a bare face");
  storm.end();
  assert.ok(blooms() > before2, "and leaves fresh spice behind it");
  for (const [id, type] of [["isenmark", "/datum/weather/snow_storm/isenmark"], ["vesper", "/datum/weather/acid_rain/vesper"]] as const) {
    const W = SSweather.runWeather(type, [planetLevels.get(id)!.z]);
    assert.ok(W.impactedAreas.size > 0 && ![...W.impactedAreas].some((A: any) => /building|ruin|cave/.test(A.type)), `${type} falls outdoors only`);
    W.end();
  }

  // ---- the worm comes to the sound of digging ----
  const { spiceDug } = await import("../src/game/overmap/planet_life");
  const { SStimer } = await import("../src/controllers/subsystems");
  const sandTurf = [...world.level(planetLevels.get("saffra")!.z)!.turfs].find((t: any) => t?.type === "/turf/open/floor/planetary/sand" && !t.contents.length && t.x > 20 && t.x < 120 && t.y > 60 && t.y < 120) as any;
  const worms = () => on("saffra").filter((a: any) => a.isType("/mob/living/simple_animal/hostile/asteroid/sandworm") && !a.destroyed).length;
  assert.equal(worms(), 0, "no worm to begin with");
  Math.random = () => 0;
  spiceDug(sandTurf, harvester);
  Math.random = realRandom;
  assert.equal(worms(), 0, "the sand hums first");
  world.time += 100;
  SStimer.fire();
  assert.equal(worms(), 1, "then the worm breaks the surface");

  // ---- cargo buys the spice ----
  const { exportItemAndContents } = await import("../src/game/cargo/exports");
  const handful = world.spawn<any>("/obj/item/reagent_containers/food/snacks/spice", consoleHome.getTurf());
  const report = exportItemAndContents(handful, undefined, { dryRun: true });
  assert.ok([...report.totalValue.values()].reduce((n, v) => n + v, 0) >= 200, "a handful of spice sells");
});
