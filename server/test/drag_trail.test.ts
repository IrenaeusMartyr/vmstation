// makeTrail() against living.dm: someone lying down and bleeding leaves a blood trail on the tile they're dragged
// from, losing blood for it; never without bleeding or while bandaged; aliens' trails are green
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("drag trail", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(4).getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = () => {};
  H.adjustBruteLoss(50);
  H.setResting(true, true);
  H.updateMobility?.();
  assert.ok(H.lying, "on the floor");
  const r = Math.random;
  Math.random = () => 0;

  // not bleeding: nothing
  H.bleedRate = 0;
  H.step(4);
  assert.ok(!here.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/trail_holder")), "no bleeding, no trail");

  // bleeding: a trail behind, and blood lost for it
  H.bleedRate = 5;
  const from = H.loc;
  const blood = H.bloodVolume;
  H.step(4);
  Math.random = r;
  const TH = from.contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/trail_holder"));
  assert.ok(TH && TH.overlays.some((o: any) => /^l?trails_[12]$/.test(o.state)), "a smear");
  assert.ok(H.bloodVolume < blood, "blood lost");
  assert.equal(TH.existingDirs.length, 1);

  // bandaged: nothing more
  H.bleedsuppress = true;
  Math.random = () => 0;
  H.step(8);
  Math.random = r;
  assert.equal(TH.existingDirs.length, 1, "bandaged");

  // an alien's trail is green
  const A = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", here);
  A.adjustBruteLoss(10);
  assert.ok(A.getTrail().startsWith("xl"), "light alien trail");
});
