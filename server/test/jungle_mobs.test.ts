// The jungle mobs (simple_animal/hostile/jungle/): the mega arachnid hanging back from the crippled while it reloads
// and fading when it loses interest, its flesh snare leaving unarmed restraints; the leaper hopping near its target
// with a bubble readied and its eyes red, belly flopping onto the helpless and throwing everyone clear, its venom
// bubbles and their toxin; the mook winding up and slashing three times; the seedling's volley, its solar beam on the
// far away and hurting it to interrupt the beam
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("jungle mobs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AIStatus } = await import("../src/game/mobs/simple");
  const { hasStatus } = await import("../src/game/status_effects");
  const { SSprojectiles } = await import("../src/game/combat/weapons");
  await bootGame();
  // A clear run of floor to the east
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -1; dx <= 9 && ok; dx++) {
      for (let dy = -1; dy <= 1 && ok; dy++) {
        const n = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!n || n.density || !n.isType("/turf/open/floor") || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false;
      }
    }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor);
  const at = (dx: number, dy = 0) => world.turfAt(floor.x + dx, floor.y + dy, floor.z) as any;
  const wait = (ds: number) => new Promise<void>((r) => world.spawn<any>("/obj/item/pen", null).addTimer(r, ds));
  // SSthrowing doesn't run here: fly a thrown thing to its landing
  const land = (AM: any) => { for (let i = 0; i < 100 && AM.throwing; i++) { world.time += 50; AM.throwing.tick(); } };

  // The mega arachnid: faint until it's interested, hanging back from the crippled while it reloads
  const arachnid = world.spawn<any>("/mob/living/simple_animal/hostile/jungle/mega_arachnid", at(0));
  assert.ok(arachnid.faction.includes("jungle"));
  assert.equal(arachnid.projectiletype, "/obj/item/projectile/mega_arachnid");
  const prey = world.spawn<any>("/mob/living/carbon/human", at(5));
  arachnid.aggro();
  assert.equal(arachnid.alpha, 255);
  arachnid.target = prey;
  arachnid.rangedCooldown = world.time + 5000;
  prey.adjustBruteLoss(60);
  arachnid.life(2);
  assert.equal(arachnid.retreatDistance, 9, "keeps its distance from the crippled");
  assert.equal(arachnid.alpha, 125);
  arachnid.rangedCooldown = 0;
  arachnid.life(2);
  assert.equal(arachnid.retreatDistance, 0);
  arachnid.loseAggro();
  assert.equal(arachnid.alpha, 50);
  // The snare leaves its restraints, unarmed as they are in the original
  const snare = world.spawn<any>("/obj/item/projectile/mega_arachnid", null);
  snare.onHit(prey);
  const cuffs = at(5).contents.find((c: any) => c.isType("/obj/item/restraints/legcuffs/beartrap/mega_arachnid"));
  assert.ok(cuffs && !prey.legcuffed);
  cuffs.qdel();
  arachnid.qdel();
  prey.qdel();

  // The leaper: a hop near its target with a bubble readied, its eyes red
  const leaper = world.spawn<any>("/mob/living/simple_animal/hostile/jungle/leaper", at(0));
  assert.equal(leaper.hasPullVerb, false);
  const victim = world.spawn<any>("/mob/living/carbon/human", at(6));
  leaper.toggleAi(AIStatus.On);
  leaper.target = victim;
  leaper.rangedCooldown = 0;
  leaper.hop();
  assert.ok(leaper.hopping && leaper.projectileReady);
  leaper.updateIcons();
  assert.equal(leaper.iconState, "leaper_alert");
  // AI leapers don't fire without a readied bubble
  const wasReady = leaper.projectileReady;
  leaper.projectileReady = false;
  leaper.openFire(victim);
  assert.equal(leaper.rangedCooldown, 0, "held its fire");
  leaper.projectileReady = wasReady;
  land(leaper);
  assert.equal(leaper.hopping, false, "landed");
  assert.ok(leaper.density);
  // The helpless get belly flopped: a lily pad, then everyone around thrown clear
  leaper.forceMove(at(0));
  victim.forceMove(at(3));
  victim.paralyze(200);
  const bystander = world.spawn<any>("/mob/living/carbon/human", at(4));
  leaper.bellyFlop();
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/effect/temp_visual/leaper_crush")));
  await wait(3100);
  land(leaper);
  assert.equal(leaper.hopping, false);
  assert.ok(victim.getBruteLoss() >= 35, "crushed");
  assert.ok(bystander.getBruteLoss() >= 35);
  // Its bubbles: venom, and floating ones where they run out
  const bubble = world.spawn<any>("/obj/structure/leaper_bubble", at(8));
  assert.ok(bubble.movementType & 8, "floating");
  const walker = world.spawn<any>("/mob/living/carbon/human", at(7));
  walker.step(4);
  assert.ok(bubble.destroyed, "popped");
  assert.equal(walker.reagents.amount("/datum/reagent/toxin/leaper_venom"), 5);
  // Ten units of venom are toxic
  walker.reagents.add("/datum/reagent/toxin/leaper_venom", 5);
  const tox = walker.getToxLoss();
  walker.reagents.metabolize(walker);
  assert.ok(walker.getToxLoss() > tox);
  leaper.qdel();
  victim.qdel();
  bystander.qdel();
  walker.qdel();

  // The mook: wound up, then three slashes at the helpless
  const mook = world.spawn<any>("/mob/living/simple_animal/hostile/jungle/mook", at(0));
  const mark = world.spawn<any>("/mob/living/carbon/human", at(1));
  mark.paralyze(200);
  mook.target = mark;
  mook.attackTarget(mark);
  assert.equal(mook.attackState, 1, "warming up");
  assert.equal(mook.iconState, "mook_warmup");
  assert.equal(mook.step(4), false, "rooted while warming up");
  const before = mark.getBruteLoss();
  await wait(1600);
  assert.ok(mark.getBruteLoss() >= before + 45, "slashed three times");
  mook.death();
  assert.ok(mook.desc.includes("machine made"));
  mark.qdel();

  // The seedling: a volley of thirteen shots, then recovery
  const seedling = world.spawn<any>("/mob/living/simple_animal/hostile/jungle/seedling", at(0));
  const shot = world.spawn<any>("/mob/living/carbon/human", at(2));
  seedling.target = shot;
  seedling.openFire(shot);
  assert.equal(seedling.combatantState, 1);
  assert.equal(seedling.iconState, "seedling_charging");
  await wait(800);
  assert.equal(seedling.combatantState, 2, "firing");
  // Its shots pass through jungle mobs
  const bolt = world.spawn<any>("/obj/item/projectile/seedling", null);
  assert.equal(bolt.canHitTarget(world.spawn<any>("/mob/living/simple_animal/hostile/jungle/mook", at(9))), false);
  await wait(3000);
  assert.equal(seedling.combatantState, 0, "back to neutral");
  // SSprojectiles doesn't run here: fly the shots
  const shots = [...SSprojectiles.processing].filter((p: any) => p.isType("/obj/item/projectile/seedling"));
  assert.equal(shots.length, 13, "thirteen shots");
  for (const p of shots) for (let i = 0; i < 20 && !p.destroyed; i++) p.pixelMove(1);
  assert.ok(shot.getFireLoss() > 0, "burned by the volley");
  // The solar beam on the far away, with the indicator on their screen; hurting the seedling interrupts it
  const far = world.spawn<any>("/mob/living/carbon/human", at(9, 1));
  seedling.target = far;
  seedling.rangedCooldown = 0;
  seedling.combatantState = 1;
  seedling.solarBeamStartup(far);
  assert.equal(seedling.combatantState, 2);
  assert.ok(hasStatus(far, "seedling beam indicator"));
  assert.ok(far.providedScreenObjs().some((o: any) => o.state === "seedling_beam_indicator" && typeof o.angle === "number"));
  seedling.adjustBruteLoss(5);
  assert.equal(seedling.combatantState, 3, "interrupted");
  assert.equal(hasStatus(far, "seedling beam indicator"), null);
  // the interrupted beam's timer still runs out, and AttackRecovery() would end a beam started before it does
  await wait(4000);
  // Uninterrupted, the beam burns them
  seedling.combatantState = 1;
  seedling.solarBeamStartup(far);
  await wait(4000);
  assert.ok(far.getFireLoss() >= 30, "the beam came down");
});
