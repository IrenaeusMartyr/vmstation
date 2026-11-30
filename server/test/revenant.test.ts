// The revenant (antagonists/revenant/*.dm): invisible and incorporeal, unhurt unless revealed, harvests the
// helpless for essence, unlocks and casts its powers, and leaves ectoplasm when it dies
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("revenant", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  let wall: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    const w = world.turfAt(t.x + 1, t.y, t.z) as any;
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.density)) { floor = t; wall = w; break; }
  }
  const rev = world.spawn<any>("/mob/living/simple_animal/revenant", floor);
  assert.ok(rev.invisibility > 0, "invisible");
  // Through walls
  rev.relayMove(4);
  assert.equal(rev.getTurf(), wall, "drifted into the wall");
  rev.forceMove(floor);
  // Unhurt while concealed
  rev.adjustBruteLoss(50);
  assert.equal(rev.essence, 75, "no damage while concealed");
  // Harvest a helpless victim
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.unconscious(60000);
  victim.updateStat();
  rev.doAfter = async () => true;
  await rev.harvest(victim);
  assert.equal(victim.stat, Stat.Dead, "harvested");
  assert.ok(rev.essence > 75 && rev.essenceExcess > 0, `fed (${rev.essence}E, ${rev.essenceExcess}SE)`);
  assert.ok(rev.revealed, "feeding revealed it");
  // Unlock and cast Defile
  const defile = rev.actions.find((a: any) => a.id === "defile");
  defile.use(rev);
  assert.ok(rev.unlocked.has("defile"), "unlocked");
  rev.unstunTime = 0;
  const before = rev.essence;
  defile.use(rev);
  assert.equal(rev.essence, before - 30, "cast cost essence");
  // Revealed, it can be hurt, and dies into ectoplasm
  rev.revealed = true;
  rev.adjustBruteLoss(1000);
  assert.ok(rev.stasis, "dying");
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/ectoplasm/revenant")), "ectoplasm left behind");
});
