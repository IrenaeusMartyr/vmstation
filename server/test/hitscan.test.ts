// Pixel trajectories and hitscan (projectile.dm's fire/process/pixel_move/process_hitscan and the tracers of
// tracer.dm): a hitscan laser lands at once and leaves its tracer, muzzle flash and impact; a bullet flies a tile per
// pixel move; pellets weaken as they go, the heavy pulse stops in a mob, and the beam rifle aims on the mouse press, turns
// its user to the mouse as it's dragged and fires on the release
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hitscan", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSprojectiles } = await import("../src/game/combat/weapons");
  const { clientMouseDown, clientMouseDrag, clientMouseUp } = await import("../src/game/click");
  await bootGame();

  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5, 6].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) {
      here = t;
      break;
    }
  }
  assert.ok(here, "a straight stretch of hallway");
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.toChat = () => {};
    return h;
  };
  const shooter = human(0);

  // A hitscan laser: the target is burnt the moment it's fired, and the beam is drawn from the muzzle to the impact
  const target = human(4);
  const P = world.spawn<any>("/obj/item/projectile/beam/laser", null, { hitscan: true });
  P.preparePixelProjectile(target, shooter);
  P.firer = shooter;
  P.fire();
  assert.ok(P.destroyed, "done at once");
  assert.ok(target.getFireLoss() > 0, "and the target burnt");
  const effects = (path: string) => [0, 1, 2, 3, 4].flatMap((dx) => at(dx).contents.filter((c: any) => c.type === path));
  const tracers = effects("/obj/effect/projectile/tracer/laser");
  assert.equal(tracers.length, 1, "one tracer");
  assert.equal(tracers[0].turn, 90, "turned east");
  assert.ok(tracers[0].scaleY > 2.5 && tracers[0].scaleY < 4, `stretched from the muzzle to where it went in (${tracers[0].scaleY})`);
  assert.equal(effects("/obj/effect/projectile/muzzle/laser").length, 1, "a muzzle flash");
  assert.equal(effects("/obj/effect/projectile/impact/laser").length, 1, "an impact");
  target.qdel();

  // A bullet goes a tile a pixel move, at the angle it was fired
  const B = world.spawn<any>("/obj/item/projectile/bullet", null);
  B.preparePixelProjectile(at(6), shooter);
  B.firer = shooter;
  B.fire();
  assert.equal(B.loc, at(1), "a tile out on firing");
  B.pixelMove(1);
  assert.equal(B.loc, at(2), "and another");
  assert.ok(SSprojectiles.processing.has(B), "processed until it's done");
  B.qdel();
  assert.ok(!SSprojectiles.processing.has(B), "and no longer");

  // Pellets lose damage with every tile
  const pellet = world.spawn<any>("/obj/item/projectile/bullet/pellet/shotgun_buckshot", null);
  pellet.preparePixelProjectile(at(6), shooter);
  pellet.firer = shooter;
  pellet.fire();
  assert.equal(pellet.damage, 12.5 - 0.75, "weaker by a tile");
  pellet.qdel();

  // The heavy pulse's pierce is BULLET_ACT_FORCE_PIERCE, which living bullet_act() turns into a plain hit: it stops in
  // the first in line
  const first = human(2);
  const second = human(3);
  const third = human(4);
  const pulse = world.spawn<any>("/obj/item/projectile/beam/pulse/heavy", null);
  pulse.preparePixelProjectile(third, shooter);
  pulse.firer = shooter;
  pulse.fire();
  for (let i = 0; i < 10 && !pulse.destroyed; i++) pulse.pixelMove(1);
  assert.ok(first.getFireLoss() + first.getBruteLoss() > 0, "the first in line hit");
  assert.equal(pulse.life, 10, "a life spent");
  assert.equal(second.getFireLoss() + second.getBruteLoss(), 0, "and no further");
  for (const h of [first, second, third]) h.qdel();

  // The beam rifle: the press starts the aim, dragging east turns the user, the release fires along it
  const mark = human(5);
  const rifle = world.spawn<any>("/obj/item/gun/energy/beam_rifle/debug", null);
  shooter.putInHands(rifle);
  assert.equal(shooter.getActiveHeld(), rifle, "in hand");
  assert.ok(shooter.canMobMousedown(null, {}), "it takes the mouse");
  const client: any = new Proxy({ mob: shooter, activeMousedownItem: null, mouseParams: null, mouseObject: null, pixelX: 0, pixelY: 0 }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });
  shooter.client = client;
  shooter.dir = 1;
  clientMouseDown(client, mark, { px: 16, py: 16, sx: 160, sy: 0 });
  assert.equal(client.activeMousedownItem, rifle, "pressed on it");
  assert.ok(rifle.aiming, "aiming");
  clientMouseDrag(client, mark, { px: 16, py: 16, sx: 160, sy: 0 });
  assert.equal(rifle.lastangle, 90, "the mouse is east");
  assert.equal(shooter.dir, 4, "and they turn to it");
  clientMouseUp(client, mark, { px: 16, py: 16, sx: 160, sy: 0 });
  assert.equal(client.activeMousedownItem, null, "released");
  assert.ok(!rifle.aiming, "no longer aiming");
  assert.ok(mark.getFireLoss() > 0, "the beam seared them");
  shooter.client = null;
});
