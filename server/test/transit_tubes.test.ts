// Transit tubes: board a pod at one terminus, ride the tube, get out at the other end
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("transit tubes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("tube test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (type: string, x: number, y: number, dir: number) => {
    const a = world.spawn<any>(type, at(x, y));
    a.dir = dir;
    a.initTubeDirs?.();
    a.updateIcon();
    return a;
  };
  const wait = async (cond: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await passTime(50);
    return cond();
  };
  // West terminus (tube to the east), a straight run, an S-bend down a row (curve, diagonal step, curve) and the
  // east terminus (tube to the west)
  const a = spawn("/obj/structure/transit_tube/station/reverse", 3, 5, 1);
  assert.deepEqual(a.tubeDirs, [4]);
  for (let x = 4; x <= 5; x++) spawn("/obj/structure/transit_tube/horizontal", x, 5, 8);
  assert.deepEqual(spawn("/obj/structure/transit_tube/curved", 6, 5, 8).tubeDirs, [6, 8]);
  assert.deepEqual(spawn("/obj/structure/transit_tube/curved", 7, 4, 4).tubeDirs, [4, 9]);
  spawn("/obj/structure/transit_tube/horizontal", 8, 4, 8);
  const b = spawn("/obj/structure/transit_tube/station/reverse", 9, 4, 2);
  assert.deepEqual(b.tubeDirs, [8]);
  const pod = world.spawn<any>("/obj/structure/transit_tube_pod", at(3, 5));
  pod.dir = 4;
  // Stations launch pods on their own; hold this one until we're aboard
  a.launchCooldown = world.time + 60000;
  b.launchCooldown = world.time + 60000;

  // Board: the station opens, and walking in from the boarding side puts you in the pod
  const h = world.spawn<any>("/mob/living/carbon/human", at(3, 4));
  h.toChat = () => {};
  h.client = new Proxy({} as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  a.attackHand(h);
  assert.ok(await wait(() => a.openStatus === 0, 2000), "station opened");
  h.dir = a.boardingDir;
  a.bumpedBy(h);
  assert.equal(h.loc, pod, "aboard");
  assert.equal(pod.iconState, "pod_occupied");

  // Choosing a way along the tube launches it
  a.launchCooldown = 0;
  pod.relaymove(h, 4);
  assert.ok(await wait(() => pod.getTurf() === at(9, 4)), `arrived (at ${pod.getTurf()?.x},${pod.getTurf()?.y})`);
  assert.equal(h.loc, pod, "still aboard");
  assert.ok(await wait(() => b.openStatus === 0 && !b.podMoving, 3000), "arrival station opens");
  assert.equal(pod.dir, 8, "terminus turned the pod around");
  // The pod's own air kept the rider breathing
  assert.ok(pod.returnAir().get("o2") > 0);
  // Out the far side
  b.launchCooldown = world.time + 60000;
  pod.relaymove(h, (({ 1: 2, 2: 1, 4: 8, 8: 4 }) as any)[b.boardingDir]);
  assert.equal(h.loc, at(9, 4), "climbed out");

  // A crowbar takes the empty pod out as a loose pod, and it goes back in by dragging
  const cb = world.spawn<any>("/obj/item/crowbar", at(9, 4));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  pod.attackBy(cb, h);
  assert.ok(pod.destroyed, "pod removed");
  const loose = at(9, 4).contents.find((o: any) => o.isType("/obj/structure/c_transit_tube_pod"));
  assert.ok(loose, "loose pod left");
  await b.mouseDrop(loose, h);
  assert.ok(at(9, 4).contents.some((o: any) => o.isType("/obj/structure/transit_tube_pod")), "pod reinserted");
});
