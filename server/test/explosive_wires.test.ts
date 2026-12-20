// wires/explosive.dm on chem grenades: the dud wire is only reachable while the casing is wired, a timer attached to
// it sets the fuse, a proximity sensor makes it a landmine that arms its sensor instead of a fuse, a pulse on the wire
// sets it off, and a wrench takes the assembly back out with the beakers
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("explosive wires", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("explosive wires", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const here = world.turfAt(5, 5, lvl.z) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = () => {};
  const give = (path: string) => {
    const i = world.spawn<any>(path, here);
    H.dropItem?.(H.getActiveHeld());
    H.putInHands(i);
    return i;
  };

  const g = world.spawn<any>("/obj/item/grenade/chem_grenade", here);
  assert.equal(g.wires.colors.size, 1, "one dud");
  assert.ok(!g.wires.interactable(H), "an empty casing has no wiring to reach");
  g.attackBy(give("/obj/item/stack/cable_coil"), H);
  assert.equal(g.stage, 2);
  assert.ok(g.wires.interactable(H));

  // A timer sets the fuse from its saved time
  const color = [...g.wires.colors.keys()][0];
  const timer = give("/obj/item/assembly/timer");
  timer.savedTime = 400;
  g.wires.attachAssembly(color, timer);
  assert.equal(g.detTime, 40);
  assert.equal(timer.connected, g.wires);

  // A beaker of water, lock it, and pulse the wire: it goes off (a splash of water is a success)
  const beaker = give("/obj/item/reagent_containers/glass/beaker");
  beaker.reagents.add("/datum/reagent/water", 10);
  g.attackBy(beaker, H);
  assert.equal(g.beakers.length, 1);
  // a wrench takes the payload and the assembly back out
  g.attackBy(give("/obj/item/wrench"), H);
  assert.equal(g.beakers.length, 0);
  assert.ok(!g.wires.isAttached(color) && timer.connected === null, "the assembly comes out with the beakers");
  assert.equal(g.stage, 2, "still wired");

  // A proximity sensor: a landmine
  const prox = give("/obj/item/assembly/prox_sensor");
  g.wires.attachAssembly(color, prox);
  assert.equal(g.landminemode, prox);
  H.dropItem?.(H.getActiveHeld());
  H.putInHands(beaker);
  g.attackBy(beaker, H);
  assert.equal(g.beakers.length, 1);
  g.attackBy(give("/obj/item/screwdriver"), H);
  assert.equal(g.stage, 3, "locked");
  g.attackBy(give("/obj/item/screwdriver"), H);
  assert.equal(g.detTime, 50, "the fuse toggles (anything but 50 goes to 50)");
  assert.equal(prox.time, 5, "and overwrites the sensor's arming time");
  g.preprime(H);
  assert.ok(!g.active, "a landmine doesn't start a fuse");
  assert.ok(prox.timing, "it arms the sensor");

  // the wire pulsed: it primes
  let primed = 0;
  g.prime = () => void primed++;
  g.wires.pulseColor(color, H);
  assert.equal(primed, 1, "the pulse sets it off");

  // gibtonite: no wires until an igniter goes on
  const ore = world.spawn<any>("/obj/item/twohanded/required/gibtonite", here);
  assert.equal(ore.wires, null);
  ore.attackBy(give("/obj/item/assembly/igniter"), H);
  ore.addTimer = () => null;
  ore.wires.cutColor([...ore.wires.colors.keys()][1], H);
  assert.ok(ore.primed, "cut a dud and it's primed");
});
