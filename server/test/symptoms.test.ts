// Advanced disease symptoms (datums/diseases/advance/symptoms)
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("symptoms", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AdvanceDisease, makeSymptom, symptomTypes } = await import("../src/game/disease/advance");
  const { forceContractDisease, diseasesOf } = await import("../src/game/disease/disease");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  // Each case on its own tile, apart from the others, so nothing spreads between them
  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density) && floors.every((f) => Math.abs(f.x - t.x) + Math.abs(f.y - t.y) > 12)) floors.push(t);

  // Every symptom type has its own class
  for (const p of symptomTypes()) assert.notEqual(makeSymptom(p).constructor.name, "Symptom", `${p} is ported`);

  const sick = (paths: string[], stage: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floors.shift());
    forceContractDisease(h, new AdvanceDisease("/datum/disease/advance", paths.map((p) => makeSymptom(p))), false);
    const D = diseasesOf(h)[0] as any;
    D.stage = stage;
    D.carrier = false;
    return { h, D };
  };
  // Processing starts the symptoms on their delays; then they act at once
  const tick = (D: any) => {
    D.stageProb = 0;
    if (!D.processing) D.stageAct();
    for (const S of D.symptoms) S.nextActivation = 0;
    D.stageAct();
  };

  // Self-Respiration: no breathing from stage four, from the disease alone
  {
    const { h, D } = sick(["/datum/symptom/oxygen"], 3);
    h.traits.add(Trait.NoBreath, "species");
    // Symptoms only End() once their disease has started processing
    tick(D);
    D.updateStage(4);
    D.stage = 4;
    D.symptoms[0].onStageChange(4, D);
    assert.ok(h.traits.hasFrom(Trait.NoBreath, "disease"), "no breathing");
    D.cure();
    assert.ok(h.hasTrait(Trait.NoBreath), "the species' own trait stays");
    assert.ok(!h.traits.hasFrom(Trait.NoBreath, "disease"));
  }

  // Voice Change: a new voice at stage five, back when cured
  {
    const { h, D } = sick(["/datum/symptom/voice_change"], 5);
    tick(D);
    assert.ok(h.specialVoice, "speaks with another voice");
    assert.equal(h.getVoice(), h.specialVoice);
    D.cure();
    assert.equal(h.specialVoice, "");
  }

  // Vomiting: throws up at stage five, leaving infective vomit
  {
    const { h, D } = sick(["/datum/symptom/vomit"], 5);
    h.nutrition = 400;
    tick(D);
    const vomit = h.getTurf().contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/vomit"));
    assert.ok(vomit, "vomited");
    const { infectiveDiseases } = await import("../src/game/disease/infective");
    assert.equal(infectiveDiseases(vomit).length, 1, "the vomit carries the virus");
  }

  // Eternal Youth: younger at each stage
  {
    const { h, D } = sick(["/datum/symptom/youth"], 5);
    h.age = 60;
    tick(D);
    assert.equal(h.age, 21);
  }

  // Hyphema: eye damage and nearsightedness at stage five
  {
    const { h, D } = sick(["/datum/symptom/visionloss"], 5);
    const { getOrgan } = await import("../src/game/medical/organs");
    const eyes = getOrgan(h, "eye_sight")!;
    eyes.damage = 10;
    tick(D);
    assert.ok(eyes.damage >= 15, "eyes damaged");
    assert.ok(h.traits.hasFrom(Trait.Nearsight, "eye_damage"), "nearsighted");
  }

  // Necrotic Metabolism: acts in dead hosts and infects the undead
  {
    const D = new AdvanceDisease("/datum/disease/advance", []);
    D.addSymptom(makeSymptom("/datum/symptom/undead_adaptation"));
    assert.ok(D.processDead && D.infectableBiotypes.includes("undead"));
  }
});
