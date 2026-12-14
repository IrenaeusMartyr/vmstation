// Effects: step triggers (the message, the thrower stopping at a stopper, the teleporter), the bump teleporter, the
// proximity monitor (an armed sensor beeping for someone walking into range, and following its host), countdowns
// (the hourglass), decals refusing groundless turfs, blessings one to a tile, and webs taking double from fire
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("effects procs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();

  // A clear run of five floor tiles going east
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.area.type.includes("hallway")) continue;
    let ok = true;
    let c: any = t;
    for (let i = 0; i < 5 && ok; i++) {
      if (!c || !c.isType("/turf/open/floor") || c.density || c.contents.some((x: any) => x.density)) ok = false;
      c = c?.getStep(4);
    }
    if (ok) {
      here = t;
      break;
    }
  }
  assert.ok(here);
  const east = (n: number) => {
    let c = here;
    for (let i = 0; i < n; i++) c = c.getStep(4);
    return c;
  };
  const said: string[] = [];
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = (m: string) => said.push(m);
  H.client = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : () => false) }) as any;

  // The message trigger: once, then gone
  const msg = world.spawn<any>("/obj/effect/step_trigger/message", east(1));
  msg.message = "Mind the gap.";
  H.forceMove(east(1));
  assert.ok(said.includes("<span class='info'>Mind the gap.</span>"));
  assert.ok(msg.destroyed);

  // The thrower flings east a tile at a time until the stopper ahead
  H.forceMove(here);
  const thrower = world.spawn<any>("/obj/effect/step_trigger/thrower", east(1));
  thrower.direction = 4;
  thrower.tiles = 0;
  world.spawn<any>("/obj/effect/step_trigger/stopper", east(4));
  H.forceMove(east(1));
  assert.strictEqual(H.mobilityMove, false, "held still while flung");
  await tick(1500);
  // The stopper ahead ends the throw, but only after the step onto it
  assert.strictEqual(H.getTurf(), east(4), "stops on the stopper");
  assert.ok(thrower.affecting.length === 0);
  thrower.qdel();

  // The teleporter: fixed coordinates
  const tele = world.spawn<any>("/obj/effect/step_trigger/teleporter", east(2));
  tele.teleportX = here.x;
  tele.teleportY = here.y;
  tele.teleportZ = here.z;
  H.forceMove(east(2));
  assert.strictEqual(H.getTurf(), here);
  tele.qdel();

  // Bump teleporters: walking into one comes out at its target's id
  const bt1 = world.spawn<any>("/obj/effect/bump_teleporter", east(4));
  const bt2 = world.spawn<any>("/obj/effect/bump_teleporter", here);
  bt1.mapId = "a";
  bt1.idTarget = "b";
  bt2.mapId = "b";
  H.forceMove(east(3));
  bt1.bumpedBy(H);
  assert.strictEqual(H.getTurf(), here);
  bt1.qdel();
  bt2.qdel();

  // The proximity sensor: armed on the floor with range two, it beeps for someone stepping into range
  const sensor = world.spawn<any>("/obj/item/assembly/prox_sensor", east(4));
  sensor.secured = true;
  sensor.toggleScan(true);
  sensor.sensitivityChange(1);
  assert.strictEqual(sensor.proximityMonitor.checkers.length, 25);
  let pulses = 0;
  sensor.pulse = () => pulses++;
  // Widening the range while armed already sensed (and started the cooldown)
  sensor.nextActivate = 0;
  H.forceMove(here);
  await tick();
  assert.strictEqual(pulses, 0, "out of range");
  H.forceMove(east(2));
  await tick();
  assert.strictEqual(pulses, 1, "sensed on entering range");
  // The monitor follows its host
  sensor.forceMove(here);
  assert.ok(sensor.proximityMonitor.checkers.every((c: any) => Math.max(Math.abs(c.x - here.x), Math.abs(c.y - here.y)) <= 2));
  sensor.qdel();

  // The hourglass: flipped, it counts down for ghosts; stopped, it stops
  const glass = world.spawn<any>("/obj/item/hourglass", here);
  assert.ok(glass.countdown);
  glass.attackSelf(H);
  assert.ok(said.some((m) => m.includes("You flip the hourglass")));
  assert.strictEqual(glass.countdown.getValue(), 60);
  glass.attackSelf(H);
  assert.strictEqual(glass.finishTime, null);
  assert.strictEqual(glass.iconState, "hourglass_idle");

  // Decals: none on walls or where there's no ground
  const space = world.level(world.stationZ)!.turfs.find((t: any) => t?.isType("/turf/open/space"));
  if (space) {
    const blood = world.spawn<any>("/obj/effect/decal/cleanable/blood", space);
    await tick();
    assert.ok(blood.destroyed, "no blood in space");
  }
  const blood2 = world.spawn<any>("/obj/effect/decal/cleanable/blood", east(1));
  await tick();
  assert.ok(!blood2.destroyed);

  // Blessings: one to a tile
  world.spawn<any>("/obj/effect/blessing", east(1));
  const b2 = world.spawn<any>("/obj/effect/blessing", east(1));
  await tick();
  assert.ok(b2.destroyed);

  // Webs: fire does double, blows a quarter
  const web = world.spawn<any>("/obj/structure/spider/stickyweb", east(2));
  assert.strictEqual(web.runObjArmor(4, "burn", "melee"), 8);
  assert.strictEqual(web.runObjArmor(4, "brute", "melee"), 1);
});
