// Bots on BoxStation: securitrons arrest the wanted, medibots inject, cleanbots clean, floorbots repair, firebots put
// people out, honkbots retaliate, bots patrol the beacons, and assemblies build them
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("bots", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Beepsky, Secbot } = await import("../src/game/mobs/bots/secbot");
  const { patrolBeacons, BotMode } = await import("../src/game/mobs/bots/bot");
  const { assessThreat, JUDGE_IDCHECK, JUDGE_RECORDCHECK, JUDGE_EMAGGED } = await import("../src/game/combat/threat");
  const { dataCore, securityRecordOf } = await import("../src/game/datacore");
  const { mindOf } = await import("../src/game/mind");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const beacons = patrolBeacons(world.stationZ);
  assert.ok(beacons.length > 10, "box has patrol beacons");
  assert.ok([...world.mobs].some((m) => m instanceof Beepsky), "Officer Beep O'sky is on Box");
  // An open stretch of hallway
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked() || !/Hallway/.test(t.area?.name ?? "")) continue;
    if ([...world.turfsInRange(t, 3)].filter((n: any) => !n.density && !n.isBlocked()).length >= 40) { floor = t; break; }
  }
  assert.ok(floor, "a hallway");
  const at = (dx: number, dy: number) => world.turfAt(floor.x + dx, floor.y + dy, floor.z) as any;

  // assess_threat(): no ID with an unknown face, a warrant, and an emag
  const crook = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  crook.realName = crook.name = "Wanted McCrime";
  const id = world.spawn<any>("/obj/item/card/id", crook.getTurf());
  id.registeredName = crook.realName;
  id.assignment = "Assistant";
  crook.equipToSlot(id, "wear_id", true);
  mindOf(crook).assignedRole = "Assistant";
  dataCore.manifestInject(crook);
  assert.equal(assessThreat(crook, JUDGE_IDCHECK | JUDGE_RECORDCHECK), 0, "an honest assistant");
  securityRecordOf(crook.realName)!.fields.criminal = "*Arrest*";
  assert.equal(assessThreat(crook, JUDGE_RECORDCHECK), 5, "a warrant is five levels");
  assert.equal(assessThreat(crook, JUDGE_EMAGGED), 10, "everyone is a criminal to an emagged bot");

  // The securitron spots, stuns and zipties the wanted man next to it
  const bot = world.spawn<any>("/mob/living/simple_animal/bot/secbot", floor);
  bot.handleAutomatedAction();
  assert.equal(bot.target, crook, "spotted");
  await sleep(10);
  assert.equal(bot.mode, BotMode.PrepArrest, "stunned and preparing the arrest");
  assert.ok(crook.paralyzedUntil > world.time, "stunned");
  bot.handleAutomatedAction();
  assert.equal(bot.mode, BotMode.Arrest, "cuffing");
  await sleep(6300);
  assert.ok(crook.handcuffed?.isType("/obj/item/restraints/handcuffs/cable/zipties/used"), "zipties on");
  assert.equal(bot.mode, BotMode.Idle, "back to idle");

  // Hit it, and it comes after you
  const angry = world.spawn<any>("/mob/living/simple_animal/bot/secbot", at(0, 2));
  const puncher = world.spawn<any>("/mob/living/carbon/human", at(1, 2));
  puncher.intent = Intent.Harm;
  angry.attackHand(puncher);
  assert.equal(angry.target, puncher, "retaliates");
  assert.equal(angry.mode, BotMode.Hunt);
  angry.qdel();
  puncher.qdel();
  bot.qdel();
  crook.qdel();

  // The medibot injects bicaridine into a bruised patient next to it
  const med = world.spawn<any>("/mob/living/simple_animal/bot/medbot", floor);
  med.doAfter = async () => true;
  med.doMob = async () => true;
  const hurt = world.spawn<any>("/mob/living/carbon/human", at(0, 1));
  hurt.adjustBruteLoss(40);
  med.handleAutomatedAction();
  await sleep(10);
  assert.ok(hurt.reagents.has("/datum/reagent/medicine/bicaridine"), "bicaridine injected");
  // Already medicated: nothing more to do
  assert.equal(med.assessPatient(hurt), false, "no double dose");
  med.qdel();
  hurt.qdel();

  // The cleanbot cleans the blood it stands on
  const clean = world.spawn<any>("/mob/living/simple_animal/bot/cleanbot", floor);
  clean.doAfter = async () => true;
  clean.doMob = async () => true;
  const blood = world.spawn<any>("/obj/effect/decal/cleanable/blood", floor);
  // It's the only mess about
  for (const t of world.turfsInRange(floor, 10)) for (const o of [...t.contents]) if (o !== blood && o.isType("/obj/effect/decal")) o.qdel();
  for (let i = 0; i < 5 && !blood.destroyed; i++) {
    clean.handleAutomatedAction();
    await sleep(10);
  }
  assert.ok(blood.destroyed, "spotless");
  clean.qdel();

  // The floorbot repairs the broken floor under it
  const fb = world.spawn<any>("/mob/living/simple_animal/bot/floorbot", floor);
  floor.broken = true;
  fb.handleAutomatedAction();
  assert.equal(fb.mode, BotMode.Repairing, "repairing");
  await sleep(5300);
  const fixed = world.turfAt(floor.x, floor.y, floor.z) as any;
  assert.ok(!fixed.broken, "repaired");
  floor = fixed;
  fb.qdel();

  // The firebot sprays someone on fire next to it. It only sprays once its speech cooldown is up, and world.time
  // stands still in unit tests, so move the clock on
  world.time = 100000;
  const fire = world.spawn<any>("/mob/living/simple_animal/bot/firebot", floor);
  const burning = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  burning.adjustFireStacks(5);
  burning.igniteMob();
  assert.ok(burning.onFire);
  fire.handleAutomatedAction();
  await sleep(1500);
  assert.ok(!burning.onFire, "put out");
  fire.qdel();
  burning.qdel();

  // The honkbot retaliates against a harm-intent slap
  const honk = world.spawn<any>("/mob/living/simple_animal/bot/honkbot", floor);
  const slapper = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  slapper.intent = Intent.Harm;
  honk.attackHand(slapper);
  assert.equal(honk.target, slapper, "honkbot retaliates");
  honk.qdel();
  slapper.qdel();

  // Patrol: a securitron set to patrol heads for the nearest beacon
  const p = world.spawn<any>("/mob/living/simple_animal/bot/secbot", floor);
  p.autoPatrol = true;
  const start = [p.x, p.y].join();
  for (let i = 0; i < 12; i++) {
    p.handleAutomatedAction();
    await sleep(120);
  }
  assert.ok(p.patrolTarget, "has a beacon to walk to");
  assert.notEqual([p.x, p.y].join(), start, "patrolling");
  p.qdel();

  // Building: bucket + prox sensor + robot arm = cleanbot; helmet + signaler + weld + prox + arm + baton = securitron
  const tech = world.spawn<any>("/mob/living/carbon/human", floor);
  tech.doAfter = async () => true;
  tech.doMob = async () => true;
  const use = async (part: string, on: any) => {
    tech.dropItem(tech.getActiveHeld());
    const it = world.spawn<any>(part, floor);
    tech.putInHand(it, tech.activeHand);
    if (part.includes("welding")) {
      it.fuel = 20;
      it.attackSelf(tech);
    }
    it.meleeAttackChain(tech, on, {} as any);
    await sleep(10);
    return it;
  };
  const bucket = world.spawn<any>("/obj/item/reagent_containers/glass/bucket", floor);
  await use("/obj/item/assembly/prox_sensor", bucket);
  const casm = tech.held.find((x: any) => x?.isType("/obj/item/bot_assembly/cleanbot"));
  assert.ok(casm, "cleanbot assembly");
  tech.swapHand();
  await use("/obj/item/bodypart/r_arm/robot", casm);
  const built = [...world.mobs].find((m: any) => m.isType("/mob/living/simple_animal/bot/cleanbot") && m.getTurf() === tech.getTurf()) as any;
  assert.ok(built, "cleanbot built");
  assert.equal(built.robotArm, "/obj/item/bodypart/r_arm/robot", "keeps its arm");
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/sec", floor);
  tech.dropItem(tech.getActiveHeld());
  tech.swapHand();
  tech.dropItem(tech.getActiveHeld());
  const signaler = await use("/obj/item/assembly/signaler", helmet);
  void signaler;
  const sasm = tech.held.find((x: any) => x?.isType("/obj/item/bot_assembly/secbot"));
  assert.ok(sasm, "secbot assembly");
  tech.swapHand();
  for (const part of ["/obj/item/weldingtool", "/obj/item/assembly/prox_sensor", "/obj/item/bodypart/l_arm/robot", "/obj/item/melee/baton"]) await use(part, sasm);
  assert.ok(sasm.destroyed, "assembly finished");
  const sec = [...world.mobs].find((m: any) => m instanceof Secbot && m.getTurf() === tech.getTurf()) as any;
  assert.ok(sec, "securitron built");
  assert.equal(sec.robotArm, "/obj/item/bodypart/l_arm/robot", "with the arm it was given");
});
