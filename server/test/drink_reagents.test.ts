// The soft drinks (drink_reagents.dm): orange juice for suffocation, carrot juice curing damaged eyes' short sight,
// Nothing for mimes, coffee waking you up, Grey Bull's shock immunity coming and going, Red Queen's size changes
// undone at the end, Doctor's Delight not starving doctors, and nuka cola's nerf (#53)
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("drink reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { mindOf } = await import("../src/game/mind");
  const { EYE_DAMAGE } = await import("../src/game/medical/internal_organs/eyes");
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

  // Carrot juice clears blurry eyes, and in time the short sight that damaged eyes give
  const squinting = human();
  squinting.eyeBlurry = 10;
  squinting.becomeNearsighted(EYE_DAMAGE);
  squinting.reagents.add("/datum/reagent/consumable/carrotjuice", 50);
  tick(squinting);
  assert.ok(squinting.eyeBlurry < 10, "clearer");
  tick(squinting, 60);
  assert.ok(!squinting.traits.hasFrom(Trait.Nearsight, EYE_DAMAGE), "sees far again");

  // Nothing silences and heals mimes
  const mime = human();
  mime.job = "Mime";
  mime.adjustBruteLoss(10);
  mime.reagents.add("/datum/reagent/consumable/nothing", 5);
  tick(mime);
  assert.ok(mime.silent >= 30, "silent");
  assert.ok(mime.getBruteLoss() < 10, "healed");

  // Coffee wakes you up
  const sleepy = human();
  sleepy.dizziness = 10;
  sleepy.drowsyness = 10;
  sleepy.reagents.add("/datum/reagent/consumable/coffee", 5);
  tick(sleepy);
  assert.equal(sleepy.dizziness, 5, "less dizzy");
  assert.equal(sleepy.drowsyness, 7, "less drowsy");

  // Grey Bull makes you shock immune while it lasts
  const insulated = human();
  insulated.reagents.add("/datum/reagent/consumable/grey_bull", 5);
  tick(insulated);
  assert.ok(insulated.hasTrait(Trait.ShockImmune), "shock immune");
  insulated.reagents.delReagent("/datum/reagent/consumable/grey_bull");
  assert.ok(!insulated.hasTrait(Trait.ShockImmune), "not any more");

  // Red Queen changes your size, and puts it back at the end
  const alice = human();
  alice.reagents.add("/datum/reagent/consumable/red_queen", 10);
  tick(alice, 5);
  alice.reagents.delReagent("/datum/reagent/consumable/red_queen");
  assert.equal(alice.resize, 1, "normal size");

  // Doctor's Delight leaves you hungry, unless you're a doctor
  const patient = human();
  patient.nutrition = 300;
  patient.reagents.add("/datum/reagent/consumable/doctor_delight", 5);
  tick(patient);
  const doctor = human();
  mindOf(doctor).assignedRole = "Medical Doctor";
  doctor.nutrition = 300;
  doctor.reagents.add("/datum/reagent/consumable/doctor_delight", 5);
  tick(doctor);
  assert.ok(patient.nutrition < doctor.nutrition, "doctors keep their lunch");

  // Nuka cola is only a sugar rush now (#53): no speed
  const wired = human();
  wired.reagents.add("/datum/reagent/consumable/nuka_cola", 5);
  tick(wired);
  assert.ok(wired.jitteriness >= 5, "wired");
  assert.ok([...wired.movespeedModifiers.values()].every((m: any) => m.slowdown >= 0), "no free sprint");
});
