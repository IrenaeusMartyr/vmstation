// The pyrotechnics (pyrotechnic_reagents.dm): thermite burning through a wall when lit and wiped off by cleaning,
// clf3 setting you alight, napalm, teslium doubling your shocks while it lasts, cryostylane using up your oxygen to
// chill you, and firefighting foam putting you out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pyrotechnic reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { ReagentMethod, createReagent } = await import("../src/game/reagents/reagent");
  const { thermiteOn } = await import("../src/game/turfs/thermite");
  await bootGame();

  let floor: any = null;
  const walls: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!floor && t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) floor = t;
    if (t && t.type === "/turf/closed/wall" && walls.length < 2) walls.push(t);
    if (floor && walls.length >= 2) break;
  }
  assert.ok(floor && walls.length === 2, "a floor and two walls");
  const human = () => world.spawn<any>("/mob/living/carbon/human", floor);
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };
  const splash = (path: string, target: any, volume: number, method = ReagentMethod.Touch) => {
    const R = createReagent(path);
    if (target.isTurf?.()) R.reactionTurf(target, volume);
    else R.reactionMob(target, method, volume);
  };

  // Thermite coats a wall; enough of it, lit, melts the wall away
  const [wall, cleanWall] = walls;
  const { x, y, z } = wall;
  splash("/datum/reagent/thermite", wall, 5);
  assert.equal(thermiteOn(wall), 50, "fifty units of burn");
  const user = human();
  const lighter = world.spawn<any>("/obj/item/lighter", floor);
  lighter.lit = true;
  world.events.emit("itemUsedOn", lighter, user, wall, { handled: false });
  const after = world.turfAt(x, y, z)!;
  assert.ok(!after.isType("/turf/closed/wall"), "the wall melted");
  // Cleaning wipes it off before anyone can light it
  splash("/datum/reagent/thermite", cleanWall, 5);
  world.events.emit("cleanAct", cleanWall, 2);
  assert.equal(thermiteOn(cleanWall), 0, "wiped off");

  // Napalm only clings to the outside
  const sticky = human();
  splash("/datum/reagent/napalm", sticky, 40);
  assert.equal(sticky.fireStacks, 10, "a quarter of it as fire stacks");
  const swallowed = human();
  splash("/datum/reagent/napalm", swallowed, 40, ReagentMethod.Ingest);
  assert.equal(swallowed.fireStacks, 0, "not when swallowed");

  // Chlorine trifluoride sets you alight and starts a fire where you stand
  const torched = human();
  splash("/datum/reagent/clf3", torched, 50);
  assert.ok(torched.fireStacks >= 10, "doused in it");
  assert.ok(torched.onFire, "on fire");
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/effect/hotspot")), "a fire on the floor");

  // Firefighting foam puts you out
  splash("/datum/reagent/firefighting_foam", torched, 50);
  assert.ok(!torched.onFire, "put out");
  assert.ok(torched.fireStacks <= 0, "no fuel left on them");

  // Teslium doubles how much a shock gets through, until it's gone
  const conductor = human();
  conductor.reagents.add("/datum/reagent/teslium", 5);
  tick(conductor);
  assert.equal(conductor.physiology.siemensCoeff, 2, "twice as conductive");
  conductor.reagents.delReagent("/datum/reagent/teslium");
  assert.equal(conductor.physiology.siemensCoeff, 1, "back to normal");

  // Cryostylane chills you, using up your oxygen to do it
  const chilled = human();
  const warm = chilled.bodytemperature;
  chilled.reagents.add("/datum/reagent/cryostylane", 5);
  chilled.reagents.add("/datum/reagent/oxygen", 5);
  tick(chilled);
  assert.ok(chilled.bodytemperature < warm, "colder");
  assert.ok(chilled.reagents.amount("/datum/reagent/oxygen") < 5, "oxygen used");
});
