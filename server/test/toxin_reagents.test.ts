// The toxins (toxin_reagents.dm): toxpwr damage each tick, lexorin's suffocation (not for those who don't breathe),
// chloral hydrate putting you to sleep, zombie powder's fake death coming and going, tirizene's falling stamina damage,
// heparin's bleeding, acid swallowed or splashed, plasma splashed on, mutagen's rads, lipolicide's starvation,
// amanitin's delayed damage, anacea purging medicine, and rotatium turning the screen
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("toxin reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Reagents } = await import("../src/game/reagents/holder");
  const { ReagentMethod } = await import("../src/game/reagents/reagent");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const human = () => world.spawn<any>("/mob/living/carbon/human", floor);
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };

  // Every toxin does its toxpwr in toxin damage
  const poisoned = human();
  poisoned.reagents.add("/datum/reagent/toxin", 10);
  tick(poisoned);
  assert.ok(poisoned.toxLoss > 0, "toxin damage");

  // Lexorin suffocates, unless you don't breathe
  const gasping = human();
  gasping.reagents.add("/datum/reagent/toxin/lexorin", 10);
  tick(gasping);
  assert.ok(gasping.getOxyLoss() >= 5 && gasping.losebreath >= 2, "suffocating");
  const breathless = human();
  breathless.traits.add(Trait.NoBreath, "test");
  breathless.reagents.add("/datum/reagent/toxin/lexorin", 10);
  tick(breathless);
  assert.equal(breathless.getOxyLoss(), 0, "no breath, no suffocation");

  // Chloral hydrate: confusion first, then sleep
  const drugged = human();
  drugged.reagents.add("/datum/reagent/toxin/chloralhydrate", 30);
  tick(drugged, 2);
  assert.ok(drugged.confused > 0, "confused");
  tick(drugged, 10);
  assert.ok(drugged.isSleeping(), "asleep");

  // Zombie powder fakes death while it's in you
  const zombie = human();
  zombie.reagents.add("/datum/reagent/toxin/zombiepowder", 10);
  tick(zombie);
  assert.ok(zombie.hasTrait(Trait.FakeDeath), "looks dead");
  zombie.reagents.delReagent("/datum/reagent/toxin/zombiepowder");
  assert.ok(!zombie.hasTrait(Trait.FakeDeath), "up again");

  // Tirizene hits hard at first, then less each tick down to 3
  const tired = human();
  tired.reagents.add("/datum/reagent/toxin/staminatoxin", 30);
  tick(tired);
  const first = tired.getStaminaLoss();
  assert.ok(first > 0, "stamina damage");
  tick(tired);
  assert.ok(tired.getStaminaLoss() - first < first, "falling off");

  // Heparin makes you bleed
  const bleeder = human();
  bleeder.reagents.add("/datum/reagent/toxin/heparin", 10);
  tick(bleeder);
  assert.ok(bleeder.bleedRate >= 2, "bleeding");

  // Acid swallowed burns the insides; splashed on, it eats what you're wearing or your skin
  const acid = new Reagents(50);
  acid.add("/datum/reagent/toxin/acid", 10);
  const swallowed = human();
  acid.reaction(swallowed, ReagentMethod.Ingest);
  assert.ok(swallowed.getBruteLoss() > 0, "burnt insides");

  // Plasma splashed on makes you flammable
  const plasma = new Reagents(50);
  plasma.add("/datum/reagent/toxin/plasma", 10);
  const doused = human();
  plasma.reaction(doused, ReagentMethod.Touch);
  assert.equal(doused.fireStacks, 2, "flammable");

  // Mutagen irradiates
  const mutant = human();
  mutant.reagents.add("/datum/reagent/toxin/mutagen", 10);
  tick(mutant);
  assert.ok(mutant.radiation >= 5, "irradiated");

  // Lipolicide burns through your nutrition
  const dieter = human();
  dieter.nutrition = 300;
  dieter.reagents.add("/datum/reagent/toxin/lipolicide", 10);
  tick(dieter);
  assert.ok(dieter.nutrition <= 297, "hungrier");

  // Amanitin does nothing until it's gone, then all of it at once
  const mushroom = human();
  mushroom.reagents.add("/datum/reagent/toxin/amanitin", 10);
  tick(mushroom, 5);
  const before = mushroom.toxLoss;
  mushroom.reagents.delReagent("/datum/reagent/toxin/amanitin");
  assert.ok(mushroom.toxLoss > before, "delayed damage");

  // Anacea purges medicine
  const purged = human();
  purged.reagents.add("/datum/reagent/toxin/anacea", 10);
  purged.reagents.add("/datum/reagent/medicine/spaceacillin", 20);
  tick(purged);
  assert.ok(purged.reagents.amount("/datum/reagent/medicine/spaceacillin") <= 15, "medicine purged");

  // Rotatium turns the screen every 20 cycles, and puts it back when it's gone
  const dizzy = human();
  const fx: any[] = [];
  dizzy.client = { sendFx: (p: any) => fx.push(p), sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {} };
  dizzy.reagents.add("/datum/reagent/toxin/rotatium", 50);
  tick(dizzy, 21);
  assert.ok(fx.some((p) => p.kind === "screen" && p.back), "swaying");
  dizzy.reagents.delReagent("/datum/reagent/toxin/rotatium");
  assert.deepEqual(fx.at(-1).matrix, [1, 0, 0, 1], "straightened out");
  dizzy.client = null;
});
