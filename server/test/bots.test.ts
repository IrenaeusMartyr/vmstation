// Bots on box: beepsky arrests the wanted, medibots heal, cleanbots clean, patrols walk the beacons
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("bots", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const B = await import("../src/game/mobs/bots/types");
  const { patrolBeacons } = await import("../src/game/mobs/bots/bot");
  const { addCrewRecord, datacore } = await import("../src/game/machinery/consoles");
  await bootGame();
  const tick = (b: any, n: number) => { for (let i = 0; i < n; i++) b.aiTick(); };
  const beacons = patrolBeacons(world.stationZ);
  console.log("patrol beacons:", beacons.length);
  assert.ok(beacons.length > 10, "box has patrol beacons");
  const beepsky = [...world.mobs].find((m) => m instanceof B.Secbot) as any;
  assert.ok(beepsky, "beepsky on box");
  // find an open floor with room
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked() || !/Hallway/.test(t.area?.name ?? "")) continue;
    if ([...world.turfsInRange(t, 3)].filter((n: any) => !n.density && !n.isBlocked()).length >= 30) { floor = t; break; }
  }
  // Secbot vs a wanted crook
  const bot = world.spawn<any>("/mob/living/simple_animal/bot/secbot", floor);
  const crook = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 3, floor.y, floor.z));
  crook.realName = crook.name = "Wanted McCrime";
  const id = world.spawn<any>("/obj/item/card/id", crook.getTurf());
  id.registeredName = crook.realName; id.assignment = "Assistant";
  crook.equipToSlot(id, "wear_id", true);
  addCrewRecord(crook);
  datacore.find((r: any) => r.name === crook.realName)!.criminal = "*Arrest*";
  tick(bot, 1);
  assert.equal(bot.target, crook, "spotted");
  for (let i = 0; i < 20 && !crook.lying; i++) bot.aiTick();
  assert.ok(crook.lying || crook.paralyzedUntil > Date.now(), "stunned");
  tick(bot, 2);
  await new Promise((r) => setTimeout(r, 6500));
  assert.ok(crook.handcuffed, "zipties on");
  // Medibot heals a hurt guy
  const med = world.spawn<any>("/mob/living/simple_animal/bot/medbot", floor);
  const hurt = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x, floor.y + 2, floor.z));
  hurt.adjustBruteLoss(40);
  for (let i = 0; i < 10; i++) med.aiTick();
  await new Promise((r) => setTimeout(r, 3500));
  assert.ok(hurt.reagents.has("/datum/reagent/medicine/bicaridine"), "bicaridine injected");
  // Cleanbot cleans a blood splat
  const clean = world.spawn<any>("/mob/living/simple_animal/bot/cleanbot", floor);
  const spot = [...world.turfsInRange(floor, 2)].find((n: any) => n !== floor && !n.density && !n.isBlocked() && Math.abs(n.x - floor.x) + Math.abs(n.y - floor.y) === 2 && world.lineOfSight(floor, n)) as any;
  const blood = world.spawn<any>("/obj/effect/decal/cleanable/blood", spot);
  for (let i = 0; i < 10 && !blood.destroyed; i++) { clean.aiTick(); await new Promise((r) => setTimeout(r, 120)); }
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(blood.destroyed, "spotless");
  // Patrol: beepsky with patrol on walks to a beacon
  const p = world.spawn<any>("/mob/living/simple_animal/bot/secbot", floor);
  p.autoPatrol = true;
  const start = [p.x, p.y].join();
  for (let i = 0; i < 30; i++) p.aiTick();
  assert.notEqual([p.x, p.y].join(), start, "patrolling");
  assert.ok(p.patrolTarget, "has a beacon to walk to");

  // Building: bucket + prox sensor + robot arm = cleanbot. helmet + signaler + weld + prox + arm + baton = beepsky jr
  const { meleeAttackChain } = await import("../src/game/click");
  const tech = world.spawn<any>("/mob/living/carbon/human", floor);
  tech.doAfter = async () => true;
  const use = (part: string, on: any) => {
    tech.dropItem(tech.getActiveHeld());
    const it = world.spawn<any>(part, floor);
    tech.putInHand(it, tech.activeHand);
    if (part.includes("welding")) { it.fuel = 20; it.attackSelf(tech); }
    meleeAttackChain(it, tech, on, {} as any);
    return it;
  };
  const bucket = world.spawn<any>("/obj/item/reagent_containers/glass/bucket", floor);
  use("/obj/item/assembly/prox_sensor", bucket);
  const casm = tech.held.find((x: any) => x?.isType("/obj/item/bot_assembly/cleanbot"));
  assert.ok(casm, "cleanbot assembly");
  tech.swapHand();
  use("/obj/item/bodypart/r_arm/robot", casm);
  assert.ok([...world.mobs].some((m: any) => m.isType("/mob/living/simple_animal/bot/cleanbot") && m.getTurf() === tech.getTurf()), "cleanbot built");
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/sec", floor);
  tech.dropItem(tech.getActiveHeld()); tech.swapHand(); tech.dropItem(tech.getActiveHeld());
  use("/obj/item/assembly/signaler", helmet);
  const sasm = tech.held.find((x: any) => x?.isType("/obj/item/bot_assembly/secbot"));
  assert.ok(sasm, "secbot assembly");
  tech.swapHand();
  for (const part of ["/obj/item/weldingtool", "/obj/item/assembly/prox_sensor", "/obj/item/bodypart/l_arm/robot", "/obj/item/melee/baton"]) use(part, sasm);
  assert.ok(sasm.destroyed, "assembly finished");
  assert.ok([...world.mobs].some((m: any) => m instanceof B.Secbot && m.getTurf() === tech.getTurf() && m !== bot && m !== p), "securitron built");
});
