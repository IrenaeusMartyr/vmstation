// MULE delivers a crate to a beacon and heads home, runs people over. ED-209 gets built and shoots perps
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("mulebot and ed-209", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Mulebot, deliveryBeacons } = await import("../src/game/mobs/bots/mulebot");
  const { ED209 } = await import("../src/game/mobs/bots/ed209");
  await bootGame();
  const mules = [...world.atoms.values()].filter((a) => a instanceof Mulebot) as any[];
  assert.ok(mules.length >= 1, "meta maps its MULEs");
  const mule = mules.find((m) => m.homeDestination) ?? mules[0];
  assert.match(mule.name, /MULEbot \(#\d\)/);
  const beacons = deliveryBeacons();
  assert.ok(beacons.some((b) => b.location === mule.homeDestination), "home beacon exists");
  // load a crate and send it to the nearest other beacon
  const home = mule.getTurf();
  const crate = world.spawn<any>("/obj/structure/closet/crate", home.getStep(4) && !home.getStep(4).density ? home.getStep(4) : home);
  assert.ok(mule.load(crate), "loads the crate");
  assert.equal(crate.loc, mule);
  const dest = beacons.filter((b) => b.location !== mule.homeDestination && b.z === mule.z)
    .sort((a, b) => Math.abs(a.x - home.x) + Math.abs(a.y - home.y) - (Math.abs(b.x - home.x) + Math.abs(b.y - home.y)))[0];
  assert.ok(mule.setDestination(dest.location));
  mule.start();
  for (let i = 0; i < 400 && mule.cargo; i++) mule.aiTick();
  assert.equal(mule.cargo, null, "unloaded at the destination");
  assert.ok(Math.abs(crate.x - dest.x) + Math.abs(crate.y - dest.y) <= 1, "crate dropped at the beacon");
  assert.equal(mule.muleMode, "Returning home", "auto return");
  // a non-crate gets a sigh unless hacked
  const box = world.spawn<any>("/obj/item/toolbox", mule.getTurf());
  assert.equal(mule.load(box), false);
  // Run someone over
  const h = world.spawn<any>("/mob/living/carbon/human", mule.getTurf().getStep(1) ?? mule.getTurf());
  h.setResting?.(true, true);
  h.lying = true;
  const hp = h.health;
  mule.muleMode = "Delivering";
  h.forceMove(mule.getTurf());
  mule.runOverCheck();
  assert.ok(h.health < hp, "drove over them");

  // ED-209 from scratch
  const t = h.getTurf();
  const frame = world.spawn<any>("/obj/item/robot_suit", t);
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", t);
  metal.amount = 5;
  await frame.attackBy(metal, h);
  const asm = t.contents.find((c: any) => c.isType("/obj/item/bot_assembly/ed209")) as any;
  assert.ok(asm, "frame armed");
  const welder = world.spawn<any>("/obj/item/weldingtool", t); welder.welding = true;
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", t); coil.amount = 10;
  const parts = [
    world.spawn<any>("/obj/item/bodypart/l_leg/robot", t), world.spawn<any>("/obj/item/bodypart/r_leg/robot", t),
    world.spawn<any>("/obj/item/clothing/suit/armor/vest", t), welder, world.spawn<any>("/obj/item/clothing/head/helmet", t),
    world.spawn<any>("/obj/item/assembly/prox_sensor", t), coil, world.spawn<any>("/obj/item/gun/energy/e_gun/dragnet", t),
    world.spawn<any>("/obj/item/screwdriver", t), world.spawn<any>("/obj/item/stock_parts/cell", t),
  ];
  for (const p of parts) {
    h.dropItem(h.getActiveHeld());
    h.putInHand(p, h.activeHand);
    await asm.attackBy(p, h);
  }
  const ed = t.contents.find((c: any) => c instanceof ED209) as any;
  assert.ok(ed, "ED-209 built");
  assert.equal(ed.iconState, "ed2091");
  // Emag it and watch it open fire on whoever is in view
  ed.open = true; ed.locked = false;
  ed.emagAct(null);
  const perp = world.spawn<any>("/mob/living/carbon/human", t);
  let fired = 0;
  ed.shootAt = () => { fired++; return true; };
  let seen = false;
  for (let dx = -6; dx <= 6 && !seen; dx++) for (let dy = -6; dy <= 6 && !seen; dy++) {
    const x = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
    if (!x || x.density || Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
    perp.forceMove(x);
    seen = world.mobsInView(ed, 7).includes(perp);
  }
  assert.ok(seen, "found a spot in view");
  ed.botAction();
  assert.ok(fired > 0, "emagged ED-209 shoots");
  // Lasertag ED gets named and only hunts the other team
  const blue = world.spawn<any>("/mob/living/simple_animal/bot/ed209/bluetag", t);
  assert.ok(["BLUE BALLER", "SANIC", "BLUE KILLDEATH MURDERBOT"].includes(blue.name), blue.name);
  assert.equal(blue.threat(perp), 0);
  perp.equipToSlot(world.spawn<any>("/obj/item/clothing/suit/redtag", t), "wear_suit", true);
  assert.equal(blue.threat(perp), 4);
});
