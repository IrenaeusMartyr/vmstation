// mob_movement.dm client/Move(): the walking cadence and diagonal delay, Process_Grab() and resist_grab(), confusion
// turning the step, Process_Incorpmove() (straight through walls; the jaunt barred by salt and NOJAUNT_1), the dense
// pull turning you around, and user_movement_hooks
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mob movement", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NOJAUNT_1 } = await import("../src/engine/atom");
  const { IncorporealMove, GRAB_AGGRESSIVE, GRAB_PASSIVE } = await import("../src/game/mobs/living");
  const { NORTH, EAST, WEST, NORTHEAST, SOUTH } = await import("@vmstation/shared");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.area.type.includes("hallway") || !free(t)) continue;
    const row = (dy: number) => [0, 1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y + dy, t!.z)));
    if (row(0) && row(1)) { here = t; break; }
  }
  const at = (dx: number, dy = 0) => world.turfAt(here.x + dx, here.y + dy, here.z) as any;
  const where = (a: any) => (a?.loc?.x !== undefined ? `${a.loc.x - here.x},${a.loc.y - here.y}` : "nowhere");
  const human = (dx: number, dy = 0) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx, dy));
    for (const x of [...h.held]) if (x) h.dropItem(x);
    return h;
  };
  const walk = (m: any, dir: number) => {
    // the last step long ago, so the delay counts from now and not from it
    m.nextStep = -1000;
    m.relayMove(dir);
  };

  // A step sets the next one a movement delay later; a diagonal one, twice that
  const A = human(0);
  const before = world.time;
  walk(A, EAST);
  assert.equal(where(A), "1,0");
  const delay = A.movementDelay();
  assert.ok(Math.abs(A.nextStep - before - delay) < 1e-9, "one delay");
  walk(A, NORTHEAST);
  assert.equal(where(A), "2,1");
  assert.ok(A.nextStep - world.time >= delay * 2 - 0.5, "twice the delay");
  walk(A, SOUTH);
  A.setLoc(at(0), false);

  // Process_Grab(): an aggressive grab holds you as restrained; a passive one is shrugged off by walking away
  const B = human(1);
  B.startPulling(A);
  B.grabState = GRAB_AGGRESSIVE;
  assert.equal(A.restrained(), true, "an aggressive grab restrains");
  assert.equal(A.restrained(true), false, "unless the grab is ignored");
  B.grabState = GRAB_PASSIVE;
  walk(A, NORTH);
  assert.equal(A.pulledBy, null, "broke free");
  assert.equal(where(A), "0,1");
  A.setLoc(at(0), false);
  // Incapacitated in someone's grip, the step is lost for a second
  B.startPulling(A);
  A.paralyze(5000);
  walk(A, NORTH);
  assert.equal(where(A), "0,0");
  assert.ok(A.nextStep - world.time > 900);
  B.stopPulling();
  A.paralyzedUntil = 0;
  A.updateMobility();

  // Confusion over 40 sends you any which way
  A.confused = 100;
  // pick() lands on east, the third of the eight directions, so the step stays inside the free rows
  const rnd = Math.random;
  Math.random = () => 2.5 / 8;
  walk(A, NORTH);
  Math.random = rnd;
  assert.equal(where(A), "1,0", "turned east instead");
  A.confused = 0;
  A.setLoc(at(0), false);

  // Dragging something dense, you walk backwards
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(4));
  A.setLoc(at(3), false);
  A.startPulling(crate);
  walk(A, WEST);
  assert.equal(where(A), "2,0");
  assert.equal(A.dir, EAST, "facing what's dragged");
  A.stopPulling();
  crate.destroy();

  // user_movement_hooks hear the step the player chose
  const heard: number[] = [];
  A.userMovementHooks.push({ interceptUserMove: (d: number) => heard.push(d) });
  walk(A, EAST);
  assert.deepEqual(heard, [EAST]);
  A.userMovementHooks.length = 0;

  // INCORPOREAL_MOVE_BASIC: straight through a wall
  const wall = world.spawn<any>("/turf/closed/wall", at(4, 1));
  A.setLoc(at(3, 1), false);
  A.incorporealMove = IncorporealMove.Basic;
  walk(A, EAST);
  assert.equal(where(A), "4,1", "inside the wall");
  // INCORPOREAL_MOVE_JAUNT: salt bars the way, as does NOJAUNT_1
  A.incorporealMove = IncorporealMove.Jaunt;
  A.setLoc(at(0, 1), false);
  world.spawn("/obj/effect/decal/cleanable/food/salt", at(1, 1));
  walk(A, EAST);
  assert.equal(where(A), "0,1", "salted");
  at(0, 0).flags1 |= NOJAUNT_1;
  walk(A, SOUTH);
  assert.equal(where(A), "0,1", "NOJAUNT");
  at(0, 0).flags1 &= ~NOJAUNT_1;
  walk(A, SOUTH);
  assert.equal(where(A), "0,0");
  assert.ok(wall);

  // Dead and walking: off to the afterlife
  const C = human(2);
  C.death();
  walk(C, EAST);
  assert.equal(where(C), "2,0");
});
