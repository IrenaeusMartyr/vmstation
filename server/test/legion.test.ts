// Legion (megafauna/legion.dm): skulls sent after its target, the charge, sentinels whose blood pulses pierce
// everyone down their line, the splits down to the last skull and its staff of storms
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An open floor with clear floor `n` tiles all around it */
function clearSquare(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -n; dx <= n && ok; dx++) {
      for (let dy = -n; dy <= n && ok; dy++) {
        const c = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
      }
    }
    if (ok) return t;
  }
  return null;
}

test("legion", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSweather, WeatherStage } = await import("../src/game/weather");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z);
  const LEGION = "/mob/living/simple_animal/hostile/megafauna/legion";

  // A skull goes after its target, sharing its faction
  const legion = world.spawn<any>(LEGION, centre);
  legion.aiStatus = 3;
  const prey = world.spawn<any>("/mob/living/carbon/human", at(3, 0));
  legion.target = prey;
  legion.createLegionSkull();
  const skull = centre.contents.find((c: any) => c.type === "/mob/living/simple_animal/hostile/asteroid/hivelordbrood/legion") as any;
  assert.ok(skull, "a skull");
  assert.equal(skull.target, prey, "after the target");
  assert.equal(skull.faction, legion.faction, "the same faction");
  skull.qdel();

  // Charging: into melee, then back to its ranged distances (and speed 2) six seconds later
  legion.chargeTarget();
  assert.ok(legion.charging && !legion.ranged && legion.minimumDistance === 0 && legion.speed === 0, "charging");
  legion.resetCharge();
  assert.ok(!legion.charging && legion.ranged && legion.retreatDistance === 5 && legion.speed === 2, "reset");

  // Sentinels on clear turfs it can see
  legion.createLegionTurrets();
  const turrets = [...world.turfsInRange(centre, 4)].flatMap((t: any) => t.contents.filter((c: any) => c.type === "/obj/structure/legionturret"));
  assert.ok(turrets.length >= 2 && turrets.length <= 6, `between two and six sentinels (${turrets.length})`);
  for (const t of turrets) t.qdel();

  // A sentinel's blood pulse pierces everyone down its line
  prey.forceMove(at(-2, 2));
  const behind = world.spawn<any>("/mob/living/carbon/human", at(-2, 3));
  const turret = world.spawn<any>("/obj/structure/legionturret", at(-2, -2));
  turret.fire(prey);
  await wait(1000);
  // SSprojectiles doesn't run here: fly the pulse
  const { SSprojectiles } = await import("../src/game/combat/weapons");
  const pulses = [...SSprojectiles.flying].filter((p: any) => p.isType("/obj/item/projectile/beam/legion")) as any[];
  assert.equal(pulses.length, 1, "a blood pulse");
  for (let i = 0; i < 10 && pulses[0].stepOnce(); i++);
  assert.ok(prey.getFireLoss() + prey.getBruteLoss() > 0, "the target hit");
  assert.ok(behind.getFireLoss() + behind.getBruteLoss() > 0, "and whoever was behind them");
  prey.qdel();
  behind.qdel();

  // Splitting: three of them each time, smaller and smaller, until the last drops its staff
  const living = () => [...world.mobs].filter((m: any) => m.type === LEGION && !m.destroyed) as any[];
  legion.adjustBruteLoss(legion.maxHealth + 10);
  assert.equal(living().length, 3, "three");
  assert.ok(living().every((l) => l.size === 2 && l.maxHealth === 350 && l.health === 350), "size two, at full health");
  for (const l of living()) l.adjustBruteLoss(l.maxHealth + 10);
  assert.equal(living().length, 9, "nine");
  assert.ok(living().every((l) => l.size === 1 && l.maxHealth === 200), "the smallest");
  const last = living();
  for (const l of last.slice(1)) l.adjustBruteLoss(l.maxHealth + 10);
  await wait(50);
  const finalOne = last[0];
  const T = finalOne.getTurf();
  finalOne.adjustBruteLoss(finalOne.maxHealth + 10);
  await wait(50);
  assert.equal(living().length, 0, "all gone");
  const staff = T.contents.find((c: any) => c.type === "/obj/item/staff/storm") as any;
  assert.ok(staff, "the staff of storms");

  // The staff calls down a storm on the area, and dispels it
  const user = world.spawn<any>("/mob/living/carbon/human", centre);
  user.putInHands(staff);
  staff.attackSelf(user);
  const storm = [...SSweather.processing].find((W: any) => W.name === "staff storm") as any;
  assert.ok(storm && storm.areaType === centre.area.type && storm.stage === WeatherStage.Startup, "a storm on the way");
  staff.attackSelf(user);
  assert.equal(storm.stage, WeatherStage.Startup, "still recharging");
  staff.stormCooldown = 0;
  staff.attackSelf(user);
  assert.equal(storm.stage, WeatherStage.WindDown, "dispelled");
  storm.end();
});
