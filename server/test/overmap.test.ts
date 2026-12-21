// The overmap (docs/2026-12-20-space.md, all departures): its sectors, the planets and their air, the station's
// shuttles flown as ships (launch, burns, the brake, the autopilot, docking), charting, the exploration console,
// CentCom out of reach, the ghost role budget, the visiting ships, the Isenmark settlers' Sol Common and the spice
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
  assert.ok(om.setAutopilot(L, "saffra", "saffra_pad"));
  for (let i = 0; i < 400 && L.shuttle.currentDock !== "saffra_pad"; i++) {
    world.time += 10;
    L.shuttle.check();
    om.SSovermap.fire();
  }
  assert.equal(L.shuttle.currentDock, "saffra_pad", "the scouts land on Saffra");

  // ---- the settlers speak Sol Common alone ----
  const settlerSpawn = world.spawn<any>("/obj/effect/mob_spawn/human/tundra_settler", groundOf("isenmark"));
  settlerSpawn.create(null);
  const settler = [...groundOf("isenmark").contents].find((a: any) => a.isType("/mob/living/carbon/human")) as any;
  settlerSpawn.special?.(settler);
  assert.ok(settler.hasLanguage("sol_common") && !settler.canSpeakLanguage("galactic_common"), "only Sol Common");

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
});
