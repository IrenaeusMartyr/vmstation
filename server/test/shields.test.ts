// riot shields block, breach shields seal space, reflectors bend beams
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shields and reflectors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Projectile } = await import("../src/game/combat/weapons");
  await bootGame();
  const z = world.stationZ;
  let floor = null as any;
  for (const t of world.level(z)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && t.getStep(4) && !t.getStep(4)!.isBlocked()) { floor = t; break; }
  const a = world.spawn<any>("/mob/living/carbon/human", floor);
  const d = world.spawn<any>("/mob/living/carbon/human", floor.getStep(4));
  const shield = world.spawn<any>("/obj/item/shield/riot", floor);
  d.putInHand(shield, d.activeHand);
  assert.ok(shield.blockChance > 0, `riot shield block chance ${shield.blockChance}`);
  const bat = world.spawn<any>("/obj/item/melee/baton", floor);
  let blocks = 0;
  for (let i = 0; i < 40; i++) if (d.checkShields(a, 10, "the baton", "melee")) blocks++;
  assert.ok(blocks > 5 && blocks < 40, `blocked ${blocks}/40`);
  void bat;

  // breach shield on open space
  let space = null as any;
  for (const t of world.level(z)!.turfs) if (t && t.isType("/turf/open/space") && t.x > 20 && t.y > 20) { space = t; break; }
  const gen = world.spawn<any>("/obj/machinery/shieldgen", space);
  gen.anchored = true;
  gen.attackHand(a);
  assert.ok(gen.active && gen.shields.length > 10, `projected ${gen.shields.length} shield tiles`);
  gen.attackHand(a);
  assert.equal(gen.shields.length, 0);

  // reflector box pointing east: a beam fired north comes out heading east
  const ref = world.spawn<any>("/obj/structure/reflector/box", space);
  ref.rotationAngle = 90;
  const p = world.spawn<any>("/obj/item/projectile/beam", null);
  p.setAngle(0);
  assert.ok(ref.reflect(p), "reflected");
  assert.ok(Math.abs(p.angle - 90) < 1, `now heading ${p.angle}`);
  const bullet = world.spawn<any>("/obj/item/projectile/bullet", null);
  assert.equal(ref.reflect(bullet), false, "bullets don't reflect");
  void Projectile;
});
