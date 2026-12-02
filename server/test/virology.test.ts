// Virology: symptom viruses, mutating with virus food, vaccines from the pandemic
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("virology", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { advanceDisease } = await import("../src/game/disease/virology");
  const { diseaseDef, infect, diseasesOf } = await import("../src/game/disease/disease");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const id = advanceDisease(["/datum/symptom/cough", "/datum/symptom/sneeze", "/datum/symptom/fever"]);
  const d = diseaseDef(id)!;
  assert.equal(d.symptomPaths!.length, 3);
  assert.ok(d.cures.length === 1, "has a cure");
  // Mutate: virus blood + virus food
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  beaker.reagents.add("/datum/reagent/blood", 10, { viruses: [id], bloodType: "O-" });
  beaker.reagents.add("/datum/reagent/consumable/virus_food", 5);
  const mutated = beaker.reagents.get("/datum/reagent/blood").data.viruses[0];
  assert.notEqual(mutated, id, "mutated into a new disease");
  assert.equal(diseaseDef(mutated)!.symptomPaths!.length, 4);
  // Vaccine
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  infect(h, mutated);
  assert.equal(diseasesOf(h).length, 1);
  const pan = world.spawn<any>("/obj/machinery/computer/pandemic", floor);
  pan.stat = 0;
  pan.beaker = beaker;
  beaker.forceMove(pan);
  pan.operate(`vaccine:${mutated}`, h);
  const vac = floor.contents.find((c: any) => c.reagents?.has("/datum/reagent/vaccine"));
  assert.ok(vac, "vaccine bottle");
  vac.reagents.transferTo(h.reagents, 5);
  world.events.emit("handleDiseases", h);
  assert.equal(diseasesOf(h).length, 0, "vaccinated");
});
