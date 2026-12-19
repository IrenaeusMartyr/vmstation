// The common diseases (datums/diseases): stages, cures and resistance, contact and airborne contracting, viable
// hosts, and some of the diseases' own behaviour
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("common diseases", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const D = await import("../src/game/disease/disease");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.toChat = () => {};

  // Typetree vars
  const flu = D.makeDisease("/datum/disease/flu");
  assert.strictEqual(flu.name, "The Flu");
  assert.strictEqual(flu.maxStages, 3);
  assert.deepStrictEqual(flu.cures, ["/datum/reagent/medicine/spaceacillin"]);

  // Contracting, and no second copy
  assert.ok(D.forceContractDisease(h, flu));
  assert.ok(!D.forceContractDisease(h, D.makeDisease("/datum/disease/flu")), "already has it");
  const mine = D.diseasesOf(h)[0];
  assert.ok(mine !== flu && mine.affectedMob === h, "a copy went in");

  // The cure walks it down and cures it, leaving a resistance
  h.reagents.add("/datum/reagent/medicine/spaceacillin", 100);
  for (let i = 0; i < 500 && D.diseasesOf(h).length; i++) mine.stageAct();
  assert.strictEqual(D.diseasesOf(h).length, 0, "cured");
  assert.ok(D.resistancesOf(h).has("/datum/disease/flu"), "resistant");
  assert.ok(!D.forceContractDisease(h, D.makeDisease("/datum/disease/flu")), "can't catch it again");

  // Viable hosts: brainrot needs a human with a brain
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", floor);
  assert.ok(!D.forceContractDisease(monkey, D.makeDisease("/datum/disease/brainrot")), "not in monkeys");

  // Appendicitis inflames the appendix at stage 2
  const h2 = world.spawn<any>("/mob/living/carbon/human", floor);
  h2.toChat = () => {};
  D.infect(h2, "appendicitis", true);
  const app = D.diseasesOf(h2)[0];
  app.stage = 2;
  app.stageProb = 0; // or it can move on to stage 3 first
  app.stageAct();
  assert.ok((getOrgan(h2, "appendix") as any).inflamed, "inflamed");

  // Heart failure ends in a heart attack
  D.infect(h2, "heart_failure", true);
  const hf = D.diseasesOf(h2).find((x: any) => x.id === "heart_failure")!;
  hf.stage = 5;
  hf.stageProb = 0;
  hf.stageAct();
  assert.ok((getOrgan(h2, "heart") as any).stopped, "the heart stopped");
  assert.ok(!D.diseasesOf(h2).includes(hf), "and the disease is done");

  // Pierrot's throat honks words
  const h3 = world.spawn<any>("/mob/living/carbon/human", floor);
  D.infect(h3, "pierrot_throat", true);
  const pt = D.diseasesOf(h3)[0] as any;
  pt.stage = 4;
  const realRandom = Math.random;
  Math.random = () => 0;
  const args = { message: "please stop honking", spans: [] as string[] };
  pt.handleSpeech(args);
  Math.random = realRandom;
  assert.ok(args.message.includes("HONK") && args.spans.includes("clown"), args.message);

  // The health analyzer report
  const lines: string[] = [];
  const { healthScan } = await import("../src/game/medical/medical");
  healthScan({ toChat: (s: string) => lines.push(s) } as any, h3);
  assert.ok(lines.some((l) => l.includes("Pierrot&#39;s Throat") && l.includes("Stage: 4/4")), lines.join("\n"));
});
