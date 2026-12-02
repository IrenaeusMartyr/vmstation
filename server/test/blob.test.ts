// The blob (modules/antagonists/blob): placing a core, expanding and attacking, the special blobs and their costs,
// strains, spores, the reflective shield's upgrade path and the station integrity census
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blob", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { landmarks } = await import("../src/game/jobs");
  const { validBlobstrains, makeStrain } = await import("../src/game/antag/blob/strains");
  const { SSblobProcessing } = await import("../src/game/antag/blob/structures");
  const { StationState } = await import("../src/game/station_state");
  await bootGame();

  // Every strain but the abstract ones, each with its typetree name and colours
  const strains = validBlobstrains();
  assert.strictEqual(strains.length, 14, `strains: ${strains.length}`);

  // An open stretch of station floor in a blob-allowed area
  const open = (t: any) => t && t.isType("/turf/open/floor") && !t.contents.some((c: any) => c.density) && (t.area as any).blobAllowed !== false;
  let T: any = null;
  for (const L of [...landmarks("/obj/effect/landmark/blobstart"), ...landmarks("/obj/effect/landmark/start")]) {
    const t = L.getTurf() as any;
    if (open(t) && world.neighbours(t).filter(open).length >= 3) {
      T = t;
      break;
    }
  }
  assert.ok(T, "found a spot for the core");

  const O = world.spawn<any>("/mob/camera/blob", T, { startingPoints: 60 });
  assert.match(O.name, /^Blob Overmind \(\d+\)$/);
  assert.ok(strains.includes(O.blobstrain.path), "rolled a valid strain");
  assert.strictEqual(O.color, O.blobstrain.complementaryColor);
  for (const p of strains) assert.ok(makeStrain(p, O)!.name, `${p} has a name`);
  assert.strictEqual(O.blobPoints, 60);

  // Too early to place it by hand, but the pop override skips that
  assert.ok(!O.placeBlobCore(0), "too early to place the core");
  assert.ok(O.placeBlobCore(0, true), "placed the core");
  const core = O.blobCore;
  assert.ok(core?.isType("/obj/structure/blob/core"));
  assert.ok(O.blobsLegit.has(core), "the core counts towards critical mass");
  assert.strictEqual(core.maxIntegrity, 400);
  assert.strictEqual(core.pointReturn, -1);

  // Expanding onto a clear tile costs BLOB_SPREAD_COST and makes a normal blob
  const target = world.neighbours(T).filter(open).find((n: any) => n.x === T.x || n.y === T.y)!;
  O.lastAttack = 0;
  O.expandBlob(target);
  const normal = target.contents.find((c: any) => c.isType("/obj/structure/blob/normal")) as any;
  assert.ok(normal, "expanded");
  assert.strictEqual(O.blobPoints, 56);
  assert.strictEqual(normal.maxIntegrity, 25);
  assert.strictEqual(normal.overmind, O);

  // Normal blobs take a quarter of brute damage while healthy (and the strain may change that)
  const before = normal.objIntegrity;
  normal.overmind = null;
  normal.takeDamage(8, "brute", "melee", false);
  assert.strictEqual(normal.objIntegrity, before - 2, "a quarter of brute");
  normal.overmind = O;
  normal.objIntegrity = 25;
  normal.updateIcon();

  // Shield, then reflective: a strong blob, then reflective for another 15
  O.blobPoints = 100;
  O.createShield(target);
  const shield = target.contents.find((c: any) => c.isType("/obj/structure/blob/shield")) as any;
  assert.ok(shield && !shield.isType("/obj/structure/blob/shield/reflective"), "became a shield blob");
  assert.strictEqual(O.blobPoints, 85);
  assert.ok(shield.atmosblock, "healthy shields block air");
  O.createShield(target);
  const reflective = target.contents.find((c: any) => c.isType("/obj/structure/blob/shield/reflective")) as any;
  assert.ok(reflective, "the shield became reflective");
  assert.strictEqual(O.blobPoints, 70);

  // Removing a blob refunds its point_return
  O.removeBlob(target);
  assert.ok(!target.contents.some((c: any) => c.isType("/obj/structure/blob")), "removed");
  assert.strictEqual(O.blobPoints, 78);
  O.removeBlob(T);
  assert.ok(!core.destroyed, "the core can't be removed");

  // Attacking someone standing next to the blob
  const H = world.spawn<any>("/mob/living/carbon/human", target);
  const hp = H.health;
  O.lastAttack = 0;
  O.expandBlob(target);
  assert.ok(H.health < hp || H.stat !== 0 || O.blobstrain.path.endsWith("regenerative_materia"), "the blob hurt them");
  H.qdel();

  // A factory near the core puts out spores when pulsed
  O.lastAttack = 0;
  O.expandBlob(target);
  const fresh = target.contents.find((c: any) => c.isType("/obj/structure/blob/normal")) as any;
  assert.ok(fresh, "expanded again once they were gone");
  {
    O.blobPoints = 100;
    const factory = O.createSpecial(60, "/obj/structure/blob/factory", 7, true, target) as any;
    assert.ok(factory?.isType("/obj/structure/blob/factory"), "built a factory");
    factory.sporeDelay = 0;
    factory.pulseTimestamp = 0;
    factory.bePulsed();
    assert.strictEqual(factory.spores.size, 1, "made a spore");
    const spore = [...factory.spores][0] as any;
    assert.strictEqual(spore.overmind, O);
    assert.ok(O.blobMobs.has(spore));
    spore.death();
    assert.ok(factory.sporeDelay > 0, "a spore's death puts the factory on cooldown");
  }

  // The core pulses the area: it heals, earns points and grows
  const count = O.blobsLegit.size;
  O.blobPoints = 0;
  for (let i = 0; i < 20; i++) {
    for (const b of O.blobsLegit) b.pulseTimestamp = 0;
    O.blobstrain.resourceDelay = 0;
    SSblobProcessing.fire();
  }
  assert.ok(O.blobPoints > 0, "the core made points");
  assert.ok(O.blobsLegit.size >= count, "the blob grew or held");

  // Critical mass starts the victory
  O.blobwincount = 1;
  O.process();
  assert.ok(O.victoryInProgress, "reached critical mass");
  assert.strictEqual(O.blobPoints, Infinity);

  // The station census
  const st = new StationState();
  st.count();
  assert.ok(st.floor > 0 && st.wall > 0, "counted the station");
  assert.strictEqual(st.score(st), 1, "an untouched station is whole");
});
