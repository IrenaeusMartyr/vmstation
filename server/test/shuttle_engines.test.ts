// Shuttle engines (shuttle_engines.dm), what they make of a flight, and hyperspace: its sounds, its flow and the stars
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shuttle engines and hyperspace", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { hyperspaceSound, ShuttleMode, TransitTurf } = await import("../src/game/shuttle/shuttle");
  const { ShuttleEngine } = await import("../src/game/shuttle/engines");
  const { game } = await import("../src/game/hooks");
  await bootGame();

  const ems = SSshuttle.emergency!;
  const engines = ems.engines().filter((E): E is InstanceType<typeof ShuttleEngine> => E instanceof ShuttleEngine && E.enginePower > 0);
  assert.ok(engines.length >= 2, "the emergency shuttle has engines");
  assert.equal(SSshuttle.engineCoeff, 1);

  // Cut free it no longer pushes, and only then comes off the floor
  const inside = ems.turfs().find((t) => t.isType("/turf/open/floor") && !t.contents.some((c) => c.density))!;
  const H = world.spawn<any>("/mob/living/carbon/human", inside);
  const tool = (type: string) => {
    const I = world.spawn<any>(type, inside);
    I.useTool = async () => true;
    I.toolStartCheck = () => true;
    return I;
  };
  const wrench = tool("/obj/item/wrench");
  const welder = tool("/obj/item/weldingtool");
  const [E, other] = engines;
  await E.wrenchAct(H, wrench);
  assert.equal(E.anchored, true, "welded to the floor");
  await E.welderAct(H, welder);
  const slower = 1 + 1 / engines.length;
  assert.ok(Math.abs(ems.engineCoeff - slower) < 1e-9, `a flight takes ${slower} times as long: ${ems.engineCoeff}`);
  await E.wrenchAct(H, wrench);
  assert.equal(E.anchored, false);
  await E.welderAct(H, welder);
  assert.ok(Math.abs(ems.engineCoeff - slower) < 1e-9, "not welded while it's loose");
  await E.wrenchAct(H, wrench);
  await E.welderAct(H, welder);
  assert.deepStrictEqual([E.anchored, ems.engineCoeff], [true, 1], "as it was");

  // One lost in flight: what's left of it takes longer
  SSshuttle.mode = ShuttleMode.Call;
  (SSshuttle as any).lastTimerLength = 1000;
  SSshuttle.setTimer(100000);
  other.destroy();
  assert.ok(Math.abs(SSshuttle.timer - world.time - 1000 * slower) < 100, "the timer follows");
  SSshuttle.mode = ShuttleMode.Idle;

  // Into hyperspace: it and the stars stream past the way the shuttle is headed, for those aboard
  assert.equal(game.parallaxMovedir(H.getTurf()), 0);
  ems.enterTransit();
  const here = H.getTurf();
  assert.ok(ems.inTransit());
  assert.equal(game.parallaxMovedir(here), ems.preferredDirection);
  let flow: any = null;
  for (let d = 1; d < 60 && !flow; d++) {
    const T = world.turfAt(here.x, here.y + d, here.z);
    if (T instanceof TransitTurf) flow = T;
  }
  assert.equal(flow?.dir, ems.preferredDirection);

  // The engines are heard at full volume wherever one is aboard
  const sent: any[] = [];
  const p: any = { connected: true, mob: H, sendSound: (s: any) => sent.push(s), playSoundLocal: (s: any) => sent.push(s) };
  world.players.add(p);
  try {
    for (const phase of ["begin", "progress", "end"] as const) hyperspaceSound(ems, phase);
  } finally {
    world.players.delete(p);
  }
  assert.deepStrictEqual(sent, ["begin", "progress", "end"].map((phase) => ({ file: `sound/effects/hyperspace_${phase}`, volume: 100 })));
});
