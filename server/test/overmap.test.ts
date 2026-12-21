// The overmap (docs/2026-12-20-space.md, all departures): its sectors, the planets and their air, the station's
// shuttles flown as ships (launch, burns, the brake, the autopilot, docking), charting, the exploration console,
// CentCom out of reach, the ghost role budget, the visiting ships, the Isenmark settlers' Sol Common and the spice.
// Then what the redo added: engines that burn plasma and won't fly without it, the fuel port, the tug, claim flags,
// the redrawn ships, the planets' settlements and sites, their weather, the sandworm and the cargo that buys spice.
// Then the seed ship: twenty sleepers of five kinds who speak Galactic Uncommon, paid for before anything else, with
// its own access and registry console, ten thrusters on a tenth of their plasma, and a hull that fits a landing pad
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";
// The budget as a normal round has it: .env.testing turns it off for build/dev.sh
process.env.VMSTATION_ALL_GHOST_ROLES = "false";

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
  const seed = await import("../src/game/overmap/seedship");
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
    assert.equal(s.known, P.id === seed.seedShipDestination.id, `${P.name} starts uncharted, unless the seed ship came to it`);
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
  const seedPicked = [...budget.picked];
  assert.ok(budget.picked.length + budget.dropped.length >= 5, "every group was weighed");
  for (const id of budget.dropped) assert.ok(![...world.atoms.values()].some((a: any) => a.budgetGroup === id && !a.destroyed), `${id} cleared`);
  let kept = false;
  let dropped = false;
  spendBudget(lava.levels, [{ id: "a", cost: 1, keep: () => (kept = true), drop: () => {} }, { id: "b", cost: 99, keep: () => {}, drop: () => (dropped = true) }], budget.lavaland + 1);
  assert.ok(kept && dropped, "kept what fits, dropped what doesn't");
  // What goes first is weighed against the whole budget, before lavaland; the rest get what both leave
  const went: string[] = [];
  const group = (id: string, cost: number, first = false) => ({ id, cost, first, keep: () => void went.push(id), drop: () => {} });
  spendBudget(lava.levels, [group("one", 1), group("two", 2), group("ship", 20, true)], budget.lavaland + 21);
  assert.deepEqual(went, ["ship", "one"], "the first group, then what's left after it and lavaland");
  went.length = 0;
  spendBudget(lava.levels, [group("one", 1), group("ship", 20, true)], 20);
  assert.deepEqual(went, ["ship"], "at twenty points the seed ship is everything");
  went.length = 0;
  spendBudget(lava.levels, [group("one", 1), group("ship", 20, true)], 19);
  assert.ok(!went.includes("ship"), "and under twenty it doesn't come");
  // The debugging setting keeps every group, whatever it costs
  went.length = 0;
  spendBudget(lava.levels, [group("one", 1), group("two", 200), group("ship", 20, true)], 0, true);
  assert.deepEqual([...went].sort(), ["one", "ship", "two"], "VMSTATION_ALL_GHOST_ROLES leaves nothing out");
  // Lavaland always spawns: its roles are on the map before the budget is counted, and no budget removes them
  const { MobSpawn } = await import("../src/game/mob_spawn");
  const lavaRoles = () => [...world.instancesOf(MobSpawn)].filter((S: any) => lava.levels.includes(S.z) && S.ghostUsable && !S.roundstart && !S.destroyed).length;
  const lavaBefore = lavaRoles();
  assert.ok(lavaBefore > 0 && budget.lavaland >= lavaBefore, "lavaland has its ghost roles, with the seed ship holding every point");
  spendBudget(lava.levels, [group("one", 1)], 0);
  assert.equal(lavaRoles(), lavaBefore, "and keeps them with no budget at all");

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
  // No wormsign from this dig: the worm has its own part further down
  const dice = Math.random;
  Math.random = () => 0.99;
  await deposit.harvest(harvester);
  Math.random = dice;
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
  world.time += 40;
  SStimer.fire();
  assert.equal(worms(), 1, "then a furrow shows, out among the dunes");
  // It comes under the sand, as Dune's do: a furrow nothing can hurt, that feels only what stands on sand
  const worm = on("saffra").find((a: any) => a.isType("/mob/living/simple_animal/hostile/asteroid/sandworm")) as any;
  const isSand = (t: any) => t?.type === "/turf/open/floor/planetary/sand";
  assert.ok(worm.burrowed && !worm.density && worm.hasTrait("godmode") && worm.iconState === "wormsign" && worm.name === "wormsign", "burrowed: a furrow, not a worm");
  assert.ok(isSand(worm.getTurf()) && Math.max(Math.abs(worm.x - sandTurf.x), Math.abs(worm.y - sandTurf.y)) >= 9, "and it starts well off");
  harvester.forceMove(sandTurf);
  harvester.setStat?.(0);
  const startNear = [4, 5, 6, -4, -5, -6].map((dx) => world.turfAt(sandTurf.x + dx, sandTurf.y, sandTurf.z)).find(isSand) as any;
  worm.forceMove(startNear);
  assert.equal(worm.sense(), harvester, "it feels someone standing on sand");
  const offSand = [...world.level(sandTurf.z)!.turfs].find((t: any) => t?.isType("/turf/open") && !isSand(t) && !t.isType("/turf/open/lava") && !t.isType("/turf/open/water")) as any;
  harvester.forceMove(offSand);
  assert.notEqual(worm.sense(), harvester, "and not someone off it: rock and decks carry nothing");
  harvester.forceMove(sandTurf);
  const hurtBefore = harvester.getBruteLoss();
  let sawMaw = false;
  for (let i = 0; i < 200 && worm.burrowed; i++) {
    world.time += 3;
    SStimer.fire();
    if (sandTurf.contents.some((a: any) => a.isType("/obj/effect/temp_visual/worm_maw"))) sawMaw = true;
    assert.ok(isSand(worm.getTurf()), "it never leaves the sand");
  }
  assert.ok(sawMaw, "the sand sinks into a ring of teeth first");
  assert.ok(!worm.burrowed && worm.getTurf() === sandTurf && worm.density && !worm.hasTrait("godmode") && worm.iconState.startsWith("sandworm") && worm.name === "sandworm", "then it comes up through where they stood, and can be fought");
  assert.ok(harvester.getBruteLoss() > hurtBefore, "and whoever stood there is bitten");
  harvester.forceMove(offSand);
  for (let i = 0; i < 200 && !worm.burrowed; i++) {
    world.time += 3;
    SStimer.fire();
  }
  assert.ok(worm.burrowed && worm.hasTrait("godmode"), "with nobody beside it, it dives again");
  worm.qdel();

  // ---- cargo buys the spice ----
  const { exportItemAndContents } = await import("../src/game/cargo/exports");
  const handful = world.spawn<any>("/obj/item/reagent_containers/food/snacks/spice", consoleHome.getTurf());
  const report = exportItemAndContents(handful, undefined, { dryRun: true });
  assert.ok([...report.totalValue.values()].reduce((n, v) => n + v, 0) >= 200, "a handful of spice sells");

  // ---- the seed ship: the whole default budget, in orbit over the world it was sent to ----
  {
  const { settings } = await import("../src/config");
  const D = om.ships.get(seed.SEED_SHIP)!;
  assert.ok(D && om.inSpace(D), "the seed ship is out in space");
  if (settings.game.ghostRoleBudget === 20) assert.ok(seedPicked.length === 1 && seedPicked[0] === seed.SEED_GROUP, "by default it takes every point");
  const world0 = om.sectors.get(seed.seedShipDestination.id!)!;
  assert.ok(world0?.known && D.x === world0.x && D.y === world0.y, "over its world, which its arrival charts");
  const aboard = D.shuttle.turfs().flatMap((t: any) => [...t.contents]);
  const all = aboard.flatMap(everything);
  assert.ok(all.some((a: any) => a.isType("/obj/item/paper") && String(a.info).includes(world0.name)), "the arrival report names it");
  const pods = aboard.filter((a: any) => a.isType("/obj/effect/mob_spawn/human/seed_ship"));
  assert.equal(pods.length, seed.SEED_SHIP_COST, "twenty sleepers, a point each");
  assert.ok(pods.every((S: any) => S.budgetGroup === seed.SEED_GROUP && S.ghostUsable !== false), "all of them the ship's");
  const count = (post: string) => pods.filter((S: any) => S.type === `/obj/effect/mob_spawn/human/seed_ship${post}`).length;
  assert.deepEqual([count("/captain"), count("/executive"), count("/marshal"), count("/deputy"), count("/chief"), count("/engineer"), count("/doctor"), count("/quartermaster"), count("")], [1, 1, 1, 2, 1, 2, 2, 1, 9], "a captain, an executive captain, security, engineering, doctors, a quartermaster and nine settlers");
  assert.ok(aboard.some((a: any) => a instanceof Helm), "a helm on the bridge");
  assert.equal(eng.thrustersOf(D.shuttle).length, 10, "ten thrusters");
  assert.ok(eng.thrustersOf(D.shuttle).every((T: any) => T.heater()), "each fed by a heater");
  assert.equal(aboard.filter((a: any) => a instanceof eng.FuelPort).length, 2, "a fuel port for each bank");
  const seedTank = eng.fuelOf(D.shuttle);
  assert.ok(Math.abs(seedTank.fuel / seedTank.capacity - seed.SEED_SHIP_FUEL) < 0.01, "and a tenth of its plasma left");
  for (const type of ["/obj/machinery/power/rtg/advanced", "/obj/machinery/portable_atmospherics/canister/air", "/obj/machinery/autolathe", "/obj/machinery/sleeper", "/obj/mecha/working/ripley", "/obj/item/survivalcapsule", "/obj/item/claim_flag/settlers", "/obj/item/circuitboard/machine/smes", "/obj/item/solar_assembly", "/obj/item/seeds/wheat"]) assert.ok(all.some((a: any) => a.isType(type)), `${type} aboard`);

  // Whoever wakes is of one of the Colonies' kinds, speaks Galactic Uncommon, and carries the ship's access
  const wake = (post: string, kind: string) => {
    const pod = pods.find((S: any) => S.type === `/obj/effect/mob_spawn/human/seed_ship${post}` && !S.destroyed)!;
    const spot = pod.getTurf();
    pod.kind = kind;
    pod.create(null);
    const m = [...spot.contents].find((a: any) => a.isType("/mob/living/carbon/human") && !woken.includes(a)) as any;
    pod.special(m, null);
    woken.push(m);
    assert.ok(pod.destroyed, "a sleeper wakes one colonist");
    return m;
  };
  const woken: any[] = [];
  const chief = wake("/chief", "/datum/species/plasmaman");
  assert.equal(chief.species.id, "plasmaman");
  assert.ok(chief.internal && chief.slots.head?.isType("/obj/item/clothing/head/helmet/space/plasmaman"), "a plasmaman wakes sealed in, breathing from the tank");
  assert.ok(everything(chief).some((i: any) => i.isType("/obj/item/areaeditor/blueprints")), "the chief engineer has the blueprints");
  const exec = wake("/executive", "/datum/species/lizard");
  assert.equal(exec.species.id, "lizard");
  const colonist = wake("", "/datum/species/ethereal");
  for (const m of [chief, exec, colonist]) assert.ok(m.hasLanguage("galactic_uncommon") && !m.canSpeakLanguage("galactic_common") && m.getLanguageHolder().selectedDefaultLanguage === "galactic_uncommon", "Galactic Uncommon, not Common");
  assert.ok(exec.hasLanguage("draconic"), "a lizard keeps Draconic");
  assert.ok(everything(colonist).some((i: any) => i.isType("/obj/item/claim_flag/settlers")), "a settler carries the Colonies' flag");
  const A = seed.SHIP_ACCESS;
  assert.deepEqual([...chief.slots.wear_id.access].sort(), [A.crew, A.command, A.engineering], "the chief engineer's card");
  assert.deepEqual([...colonist.slots.wear_id.access], [A.crew], "a settler's card");
  assert.equal(colonist.slots.wear_id.assignment, "Settler");
  const doorNamed = (name: string) => aboard.find((a: any) => a.isType("/obj/machinery/door/airlock") && a.name === name) as any;
  assert.ok(doorNamed("Engineering").allowed(chief) && !doorNamed("Engineering").allowed(colonist), "engineering opens for engineers");
  assert.ok(doorNamed("Bridge").allowed(exec) && !doorNamed("Bridge").allowed(colonist), "the bridge for command");
  assert.ok(doorNamed("port lock").allowed(colonist) && !doorNamed("port lock").allowed(pilot), "and the locks for the crew, not for strangers");

  // Every off-station role's pack holds what its outfit lists: nothing too big to go in is quietly lost
  const { equipOutfit } = await import("../src/game/jobs");
  const { resolvedVars } = await import("../src/engine/typetree");
  const posts = ["", "/captain", "/executive", "/marshal", "/deputy", "/chief", "/engineer", "/doctor", "/quartermaster"].map((p) => `/datum/outfit/seed_ship${p}`);
  for (const outfit of [...posts, "/datum/outfit/colonist", "/datum/outfit/colonist/mayor", "/datum/outfit/tundra_settler", "/datum/outfit/plasmaman_native", "/datum/outfit/lizard_scout", "/datum/outfit/syndicate_explorer"]) {
    const model = world.spawn<any>("/mob/living/carbon/human", exec.getTurf());
    equipOutfit(model, outfit);
    const listed = (resolvedVars(outfit) as any).backpackContents as Record<string, number>;
    const packed = [...(model.slots.back?.contents ?? [])];
    for (const [type, n] of Object.entries(listed)) assert.equal(packed.filter((i: any) => i.type === type).length, n, `${outfit}: ${n} ${type} in the pack`);
    if (posts.includes(outfit)) for (const slot of ["w_uniform", "shoes", "back", "wear_id"]) assert.ok(model.slots[slot], `${outfit}: ${slot}`);
    model.qdel();
  }

  // The registry: the executive captain's console writes the ship's access onto a card
  const registry = aboard.find((a: any) => a instanceof seed.ShipRegistry) as any;
  assert.ok(registry, "a registry console in the executive office");
  const blank = world.spawn<any>("/obj/item/card/id", exec.getTurf());
  exec.putInHands(blank);
  registry.attackBy(blank, exec);
  assert.equal(registry.card, blank, "it takes a card");
  assert.ok(!registry.uiAct(colonist, "post", { post: "deputy" }) && !blank.access.includes(A.security), "a settler can't write to it");
  assert.ok(registry.uiAct(exec, "post", { post: "deputy" }));
  assert.deepEqual([...blank.access].sort(), [A.crew, A.security], "a deputy's doors");
  assert.equal(blank.assignment, "Deputy");
  assert.ok(registry.uiAct(exec, "access", { access: A.medical }) && blank.access.includes(A.medical), "one access at a time too");
  assert.ok(!registry.uiAct(exec, "access", { access: 1 }), "but only the ship's own");
  assert.ok(String(registry.uiData().html).includes("Deputy"));
  assert.ok(registry.uiAct(exec, "eject", {}) && !registry.card && blank.loc !== registry, "and gives it back");

  // ---- the branch's own sprites: every state a type names is in the sheet it names ----
  const { iconStates, iconSize } = await import("../src/engine/iconpaths");
  const drawn: Record<string, string[]> = {};
  for (const sheet of ["objects", "screens", "mobs", "big", "clothes", "clothes_worn"]) drawn[`icons/vm/space/${sheet}`] = iconStates(`icons/vm/space/${sheet}`);
  assert.ok(Object.values(drawn).every((states) => states.length > 0), "the six sheets are there");
  const garments = ["/obj/item/clothing/under/colony", "/obj/item/clothing/under/colony/command", "/obj/item/clothing/under/colony/medic", "/obj/item/clothing/under/dress/colony", "/obj/item/clothing/under/homespun", "/obj/item/clothing/under/dress/homespun", "/obj/item/clothing/under/furs", "/obj/item/clothing/under/imperial_scout"];
  const spriteTypes = [
    ...["nanotrasen", "lizard", "syndicate", "settlers"].flatMap((side) => [`/obj/item/claim_flag/${side}`, `/obj/structure/claim_flag/${side}`]),
    "/obj/item/reagent_containers/food/snacks/spice", "/obj/structure/spice_deposit", "/obj/structure/plasma_crystal", "/obj/structure/vesper_heart", "/obj/structure/ice_hole",
    "/obj/item/reagent_containers/food/snacks/icefish", "/obj/item/kitchen/knife/wormtooth", "/mob/living/simple_animal/hostile/asteroid/sandworm", "/mob/living/simple_animal/pet/fox/snow",
    "/obj/effect/mob_spawn/human/seed_ship", "/obj/effect/mob_spawn/human/seed_ship/captain", "/obj/structure/bed/seed_pod", "/obj/effect/temp_visual/worm_maw",
    ...["verdance", "isenmark", "vesper", "saffra"].map((w) => `/obj/structure/builders_pillar/${w}`),
    ...garments,
  ];
  const seen = new Set<string>();
  for (const type of spriteTypes) {
    const v = resolvedVars(type) as any;
    assert.ok(drawn[v.icon], `${type} is drawn in the space sheets`);
    for (const key of ["iconState", "iconLiving", "iconAggro", "iconDead"]) {
      if (!v[key]) continue;
      assert.ok(drawn[v.icon].includes(v[key]), `${type}: ${key} ${v[key]} is in ${v.icon}`);
      seen.add(`${v.icon}:${v[key]}`);
    }
    assert.ok(!v.color, `${type} is no longer another sprite tinted`);
  }
  assert.equal(new Set(spriteTypes.filter((t) => t.includes("claim_flag")).map((t) => (resolvedVars(t) as any).iconState)).size, 8, "each side's flag has its own look, planted and rolled");
  assert.deepEqual(iconSize("icons/vm/space/big"), { width: 64, height: 64 });
  for (const type of ["/mob/living/simple_animal/hostile/asteroid/sandworm", "/obj/structure/vesper_heart"]) assert.equal((resolvedVars(type) as any).pixelX, -16, `${type} is centred on its tile`);
  for (const state of ["wormsign", "sandworm_rise", "sandworm_dive", "worm_maw"]) assert.ok(drawn["icons/vm/space/big"].includes(state), `${state} drawn`);
  // Clothes: folded and worn, and on the people they were made for
  for (const type of garments) {
    const v = resolvedVars(type) as any;
    assert.ok(v.alternateWornIcon === "icons/vm/space/clothes_worn" && drawn["icons/vm/space/clothes_worn"].includes(v.itemColor), `${type} has a worn sprite`);
  }
  assert.equal(exec.slots.w_uniform?.type, "/obj/item/clothing/under/colony/command", "the executive captain wears the Colonies' navy");
  assert.equal(colonist.slots.w_uniform?.type, "/obj/item/clothing/under/colony", "a settler their teal");
  const wornLook = (exec as any).wornOverlaysOf("w_uniform", exec.slots.w_uniform).at(-1);
  assert.ok(wornLook.icon === "icons/vm/space/clothes_worn" && wornLook.state === "colony_command", "and it is drawn on them from the worn sheet");
  for (const [outfit, uniform] of [["/datum/outfit/colonist", "/obj/item/clothing/under/homespun"], ["/datum/outfit/tundra_settler", "/obj/item/clothing/under/furs"], ["/datum/outfit/lizard_scout", "/obj/item/clothing/under/imperial_scout"]]) assert.equal((resolvedVars(outfit) as any).uniform?.$type, uniform, `${outfit} wears ${uniform}`);
  assert.ok(all.some((a: any) => a.isType("/obj/item/clothing/under/dress/colony")), "dresses in the waking lockers");
  // The Builders' pillar on each world
  for (const w of ["verdance", "isenmark", "vesper", "saffra"]) assert.ok(on(w).some((a: any) => a.isType(`/obj/structure/builders_pillar/${w}`)), `${w} has its pillar`);
  // The sounds made for the branch: every one the code plays is a file
  const fs = await import("node:fs");
  const played = new Set<string>();
  for (const file of fs.readdirSync(new URL("../src/game/overmap/", import.meta.url))) for (const m of fs.readFileSync(new URL(`../src/game/overmap/${file}`, import.meta.url), "utf8").matchAll(/sound\/vm\/space\/[a-z_]+\.ogg/g)) played.add(m[0]);
  assert.ok(played.size >= 15, `fifteen sounds of the branch's own are played (${played.size})`);
  for (const sound of played) assert.ok(fs.existsSync(new URL(`../../client/public/assets/${sound}`, import.meta.url)), `${sound} exists`);
  // The consoles' screens, and the fuel port's plate over its connector
  const screenOf = (console: any) => console.screenOverlays().find((o: any) => o.icon === "icons/vm/space/screens")?.state;
  assert.equal(screenOf(aboard.find((a: any) => a instanceof Helm)), "helm");
  assert.equal(screenOf(registry), "registry");
  assert.equal(screenOf([...world.atoms.values()].find((a: any) => a instanceof ExplorationConsole)), "exploration");
  assert.ok(registry.buildOverlays().some((o: any) => o.icon === "icons/vm/space/screens"), "a powered console shows it");
  for (const state of ["helm", "exploration", "registry"]) assert.ok(drawn["icons/vm/space/screens"].includes(state), `${state} screen drawn`);
  const seedPort = aboard.find((a: any) => a instanceof eng.FuelPort) as any;
  seedPort.updateIcon();
  assert.ok(seedPort.deviceOverlays.some((o: any) => o.icon === "icons/vm/space/objects" && o.state === "fuel_port") && drawn["icons/vm/space/objects"].includes("fuel_port"), "the fuel port's plate");
  // A sleeper who has woken leaves the pod open behind them
  assert.ok([...chief.getTurf().contents].some((a: any) => a.isType("/obj/structure/bed/seed_pod")), "an empty pod where the chief engineer slept");

  // She fits a landing pad, and setting down costs her two moles a thruster
  const isen = om.sectors.get("isenmark")!;
  [D.x, D.y] = [isen.x, isen.y];
  D.vx = D.vy = 0;
  assert.ok(om.dock(D, "isenmark_pad"), `the seed ship can set down on a pad: ${D.status}`);
  for (let i = 0; i < 400 && D.shuttle.currentDock !== "isenmark_pad"; i++) {
    world.time += 10;
    D.shuttle.check();
    om.SSovermap.fire();
  }
  assert.equal(D.shuttle.currentDock, "isenmark_pad", "the seed ship lands on Isenmark");
  assert.ok(D.shuttle.turfs().every((t: any) => t.z === isen.levels[0]), "all of her");
  assert.ok(Math.abs(seedTank.fuel - eng.fuelOf(D.shuttle).fuel - eng.DOCK_FUEL * 10) < 0.01, "for twenty moles");
  assert.equal(om.launchCost(D) * 10, 120, "and lifting off again would cost a hundred and twenty");

  // ---- the ships and planets as redrawn (row 24) ----
  // Each has a sheet of sprites of its own, and every state a type names in one is drawn in it
  const { allTypes } = await import("../src/engine/typetree");
  const redrawn = ["scout", "surveyor", "seedship", "verdance", "isenmark", "vesper", "saffra"].map((sheet) => `icons/vm/space/${sheet}`);
  const sheetStates: Record<string, string[]> = Object.fromEntries(redrawn.map((sheet) => [sheet, iconStates(sheet)]));
  const typesOn = new Map<string, number>();
  for (const [type] of allTypes()) {
    const v = resolvedVars(type) as any;
    if (!redrawn.includes(v.icon)) continue;
    typesOn.set(v.icon, (typesOn.get(v.icon) ?? 0) + 1);
    if (v.iconState) assert.ok(sheetStates[v.icon].includes(v.iconState), `${type}: ${v.iconState} is drawn in ${v.icon}`);
  }
  for (const sheet of redrawn) assert.ok(sheetStates[sheet].length > 0 && typesOn.get(sheet), `${sheet} is drawn, and has types that use it`);

  // A ship is walked from her lock and a world from its landing pad: nothing stands in a doorway or walls a room in
  const isDoor = (a: any) => a.isType("/obj/machinery/door") || a.isType("/obj/structure/mineral_door") || a.isType("/obj/structure/fence/door");
  const onEdge = (a: any) => (a.isType("/obj/structure/window") && !a.fulltile) || a.isType("/obj/structure/railing");
  const inTheWay = (a: any) => a.density && !isDoor(a) && !onEdge(a) && !a.isType("/mob") && !a.isType("/obj/effect/mob_spawn");
  const canStand = (T: any) => !T.density && ![...T.contents].some(inTheWay);
  const walk = (from: any, within?: Set<any>) => {
    const walked = new Set<any>([from]);
    const queue = [from];
    while (queue.length) {
      for (const N of world.neighbours(queue.pop())) {
        if (walked.has(N) || !canStand(N) || (within && !within.has(N))) continue;
        walked.add(N);
        queue.push(N);
      }
    }
    return walked;
  };
  const onBoard = (ship: any, type: string) => ship.shuttle.turfs().flatMap((T: any) => [...T.contents]).filter((a: any) => a.isType(type));
  const explorer = (om.ships.get("syndicate_explorer") ?? spawnVisitingShip("syndicate_explorer", "syndicate_explorer"))!;
  for (const ship of [L, explorer, D]) {
    const decks = new Set<any>(ship.shuttle.turfs());
    const lock = onBoard(ship, "/obj/docking_port/mobile")[0].getTurf();
    const walked = walk(lock, decks);
    const lost = [...decks].filter((T: any) => canStand(T) && !walked.has(T) && !T.isType("/turf/open/floor/plating/airless") && !T.isType("/turf/open/space"));
    assert.equal(lost.length, 0, `every deck of ${ship.shuttle.name} can be walked to from her lock: ${lost.slice(0, 6).map((T: any) => `${T.x},${T.y}`).join(" ")}`);
    for (const pod of onBoard(ship, "/obj/effect/mob_spawn")) assert.ok([pod.getTurf(), ...world.neighbours(pod.getTurf())].some((T: any) => walked.has(T)), `${ship.shuttle.name}: a sleeper can get out of its pod`);
    assert.ok(eng.thrustersOf(ship.shuttle).every((T: any) => T.heater()), `${ship.shuttle.name}: every thruster has its heater`);
    assert.ok(onBoard(ship, "/obj/machinery/atmospherics/components/unary/vent_pump").length >= 10 && onBoard(ship, "/obj/machinery/airalarm").length >= 6, `${ship.shuttle.name} has air in every room, and alarms`);
  }
  for (const P of PLANETS) {
    const pad = docks.get(`${P.id}_pad`)!;
    const walked = walk(world.turfAt(pad.x, pad.y, pad.z));
    assert.ok(walked.size > 4000, `most of ${P.name} can be walked from its landing pad: ${walked.size} tiles`);
    for (const F of world.instancesOf(claimsOf.ClaimFlag)) if (F.z === pad.z && !F.destroyed) assert.ok(walked.has(F.getTurf()), `${P.name}: the flag over the settlement can be walked to`);
  }

  // The scouts' ship: gilded, with the furniture of their own they brought
  assert.ok(L.shuttle.turfs().some((T: any) => T.isType("/turf/closed/wall/mineral/titanium/imperial")), "a gilded hull");
  for (const type of ["/obj/structure/sign/sun_banner", "/obj/structure/sign/wall_skull", "/obj/structure/basking_lamp", "/obj/structure/brazier", "/obj/structure/hide_rug"]) assert.ok(onBoard(L, type).length, `${type} aboard`);
  assert.ok(onBoard(L, "/obj/structure/war_drum")[0].attackHand(harvester), "the war drum can be beaten");
  // Her orrery knows the worlds the sector's scouts have found, and which of them the Empire holds
  const orrery = onBoard(L, "/obj/structure/orrery")[0];
  const ball = (name: string) => orrery.examine(harvester).find((l: string) => l.includes(name)) as string | undefined;
  assert.ok(ball("Saffra")?.includes("no pin"), "Saffra is engraved on the orrery, and bare");
  const standards = [0, 1].map(() => world.spawn<any>("/obj/structure/claim_flag/lizard", groundOf("saffra")));
  assert.ok(ball("Saffra")?.includes("the Empire holds it"), "and pinned once the standard is in");
  for (const F of standards) F.destroy();

  // The Syndicate's ship: three sleepers, six thrusters in two banks, and a chart of who claims what
  assert.equal(onBoard(explorer, "/obj/effect/mob_spawn").length, 3);
  assert.equal(eng.thrustersOf(explorer.shuttle).length, 6, "six thrusters");
  assert.equal(onBoard(explorer, eng.FUEL_PORT).length, 2, "a fuel port for each bank");
  assert.ok(onBoard(explorer, eng.FUEL_PORT).every((F: any) => F.bank().length === 3), "of three heaters");
  assert.ok(onBoard(explorer, "/obj/structure/sign/claims_chart")[0].examine(harvester).length > 4, "the claims chart lists the worlds");

  // The seed ship: a deck to an area, each with its own APC on the one grid
  assert.ok(new Set(D.shuttle.turfs().map((T: any) => T.area.type)).size >= 10, "ten areas aboard");
  assert.equal(onBoard(D, "/obj/machinery/power/apc").length, 10, "an APC in each");
  assert.ok(onBoard(D, "/obj/machinery/atmospherics/components/unary/vent_scrubber").length >= 20, "scrubbers as well as vents");
  }
});
