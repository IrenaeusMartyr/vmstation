// The MULE delivers a crate to a beacon and heads home, runs people over and has a wire panel. The ED-209 gets built,
// and shoots perps once emagged; the lasertag editions only see the other team
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("mulebot and ed-209", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Mulebot } = await import("../src/game/mobs/bots/mulebot");
  const { ED209 } = await import("../src/game/mobs/bots/ed209");
  const { deliveryBeacons, BotMode } = await import("../src/game/mobs/bots/bot");
  const { assessThreat } = await import("../src/game/combat/threat");
  const { WIRE_POWER1, WIRE_LOADCHECK } = await import("../src/game/wires");
  await bootGame();
  const mules = [...world.atoms.values()].filter((a) => a instanceof Mulebot) as any[];
  assert.ok(mules.length >= 1, "Meta maps its MULEs");
  const mule = mules.find((m) => m.homeDestination) ?? mules[0];
  assert.match(mule.name, /^MULEbot \(.+\)$/);
  const beacons = deliveryBeacons();
  assert.ok(beacons.some((b) => b.location === mule.homeDestination), "home beacon exists");

  // Load a crate and send it to the nearest other beacon
  const home = mule.getTurf();
  const crate = world.spawn<any>("/obj/structure/closet/crate", home);
  mule.loadThing(crate);
  assert.equal(mule.load, crate, "loads the crate");
  assert.equal(crate.loc, mule);
  const dest = beacons.filter((b) => b.location !== mule.homeDestination && b.z === mule.z)
    .sort((a, b) => Math.abs(a.x - home.x) + Math.abs(a.y - home.y) - (Math.abs(b.x - home.x) + Math.abs(b.y - home.y)))[0];
  mule.setDestination(dest.location);
  assert.equal(mule.destination, dest.location, "destination set from the beacon");
  assert.ok(mule.path.length, "a route");
  mule.start();
  assert.equal(mule.mode, BotMode.Deliver);
  for (let i = 0; i < 600 && mule.load; i++) {
    mule.processBot();
    await Promise.resolve();
  }
  assert.equal(mule.load, null, "unloaded at the destination");
  assert.ok(Math.abs(crate.x - dest.x) + Math.abs(crate.y - dest.y) <= 1, "crate dropped at the beacon");
  await Promise.resolve();
  assert.equal(mule.destination, mule.homeDestination, "auto return home");
  assert.equal(mule.mode, BotMode.Blocked);

  // Anything but a crate gets a sigh, unless the load check wire is cut
  const box = world.spawn<any>("/obj/item/storage/toolbox", mule.getTurf());
  mule.loadThing(box);
  assert.equal(mule.load, null, "only crates");
  mule.wires.cut(WIRE_LOADCHECK);
  mule.loadThing(box);
  assert.equal(mule.load, box, "hacked, it loads anything");
  mule.unload(0);
  mule.wires.cut(WIRE_LOADCHECK);

  // Driving onto someone runs them over and leaves it bloody
  const h = world.spawn<any>("/mob/living/carbon/human", mule.getTurf());
  const hp = h.health;
  h.crossed(mule, null);
  assert.ok(h.health < hp, "drove over them");
  assert.equal(mule.bloodiness, 4, "bloody wheels");

  // Cutting a main power wire cuts its power
  mule.open = false;
  assert.ok(mule.hasPower());
  mule.wires.cut(WIRE_POWER1);
  assert.ok(!mule.hasPower(), "no power with a main power wire cut");

  // ED-209 from scratch
  const t = h.getTurf();
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const frame = world.spawn<any>("/obj/item/robot_suit", t);
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", t);
  metal.amount = 5;
  await frame.attackBy(metal, h);
  const asm = t.contents.find((c: any) => c.isType("/obj/item/bot_assembly/ed209")) as any;
  assert.ok(asm, "frame armed");
  const welder = world.spawn<any>("/obj/item/weldingtool", t);
  welder.fuel = 20;
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", t);
  coil.amount = 10;
  const parts = [
    world.spawn<any>("/obj/item/bodypart/l_leg/robot", t), world.spawn<any>("/obj/item/bodypart/r_leg/robot", t),
    world.spawn<any>("/obj/item/clothing/suit/armor/vest", t), welder, world.spawn<any>("/obj/item/clothing/head/helmet", t),
    world.spawn<any>("/obj/item/assembly/prox_sensor", t), coil, world.spawn<any>("/obj/item/gun/energy/e_gun/dragnet", t),
    world.spawn<any>("/obj/item/screwdriver", t), world.spawn<any>("/obj/item/stock_parts/cell", t),
  ];
  for (const p of parts) {
    h.dropItem(h.getActiveHeld());
    h.putInHand(p, h.activeHand);
    if (p === welder) p.attackSelf(h);
    await asm.attackBy(p, h);
    await sleep(10);
  }
  const ed = t.contents.find((c: any) => c instanceof ED209) as any;
  assert.ok(ed, "ED-209 built");
  assert.equal(ed.iconState, "ed2091");
  assert.equal(ed.projectile, "/obj/item/projectile/energy/net", "nets while sane");

  // Emagged, it shoots whoever it can see
  ed.open = true;
  ed.locked = false;
  ed.emagAct(null);
  assert.equal(ed.emagged, 2);
  assert.equal(ed.projectile, "/obj/item/projectile/beam", "lasers once emagged");
  const perp = world.spawn<any>("/mob/living/carbon/human", t);
  let fired = 0;
  ed.shootAt = () => void fired++;
  let seen = false;
  for (let dx = -6; dx <= 6 && !seen; dx++) for (let dy = -6; dy <= 6 && !seen; dy++) {
    const x = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
    if (!x || x.density || Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
    perp.forceMove(x);
    seen = world.mobsInView(ed, 7).includes(perp);
  }
  assert.ok(seen, "found a spot in view");
  ed.handleAutomatedAction();
  assert.ok(fired > 0, "emagged ED-209 shoots");

  // The lasertag edition is named after three deciseconds, and only hunts the other team
  const blue = world.spawn<any>("/mob/living/simple_animal/bot/ed209/bluetag", t);
  await sleep(400);
  assert.ok(["BLUE BALLER", "SANIC", "BLUE KILLDEATH MURDERBOT"].includes(blue.name), blue.name);
  assert.equal(assessThreat(perp, blue.judgementCriteria(), blue.lasercolor), 0);
  perp.equipToSlot(world.spawn<any>("/obj/item/clothing/suit/redtag", t), "wear_suit", true);
  assert.equal(assessThreat(perp, blue.judgementCriteria(), blue.lasercolor), 4);
});
