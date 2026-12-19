// Virology: advanced diseases in blood, the virus food reactions, mixing blood samples, the PanD.E.M.I.C and vaccines
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("virology", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AdvanceDisease, makeSymptom, archiveDiseases } = await import("../src/game/disease/advance");
  const { diseasesOf, resistancesOf, forceContractDisease } = await import("../src/game/disease/disease");
  const { ReagentMethod: { Inject: INJECT } } = await import("../src/game/reagents/reagent");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const make = (paths: string[]) => new AdvanceDisease("/datum/disease/advance", paths.map((p) => makeSymptom(p)));

  // Properties add up from the symptoms; the id is their sorted ids
  const D = make(["/datum/symptom/cough", "/datum/symptom/sneeze", "/datum/symptom/fever"]);
  assert.equal(D.symptoms.length, 3);
  assert.equal(D.cures.length, 1, "one cure");
  assert.equal(D.totalTransmittable(), D.symptoms.reduce((a: number, S: any) => a + S.transmittable, 0));
  assert.ok(archiveDiseases.has(D.getDiseaseId()), "archived");

  // Blood keeps its own copy; virus food evolves it by a level one or two symptom
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  beaker.reagents.add("/datum/reagent/blood", 10, { viruses: [D] });
  const inBlood = () => beaker.reagents.get("/datum/reagent/blood").data.viruses[0];
  assert.notEqual(inBlood(), D, "the blood has a copy");
  beaker.reagents.add("/datum/reagent/consumable/virus_food", 5);
  assert.equal(inBlood().symptoms.length, 4, "evolved");
  assert.ok(inBlood().symptoms.at(-1).level <= 2);
  // Synaptizine devolves, formaldehyde neuters
  beaker.reagents.add("/datum/reagent/medicine/synaptizine", 1);
  assert.equal(inBlood().symptoms.length, 3, "devolved");
  beaker.reagents.add("/datum/reagent/toxin/formaldehyde", 1);
  assert.equal(inBlood().symptoms.filter((S: any) => S.neutered).length, 1, "neutered");

  // Mixing two samples mixes their advanced diseases into one
  const other = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);
  other.reagents.add("/datum/reagent/blood", 10, { viruses: [make(["/datum/symptom/headache"])] });
  other.reagents.transferTo(beaker.reagents, 10);
  const viruses = beaker.reagents.get("/datum/reagent/blood").data.viruses;
  assert.equal(viruses.length, 1, "one virus after mixing");
  assert.ok(viruses[0].symptoms.some((S: any) => S.path === "/datum/symptom/headache"), "with the other's symptom");

  // The PanD.E.M.I.C reads the sample, names the strain, prints a culture
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const pan = world.spawn<any>("/obj/machinery/computer/pandemic", floor);
  pan.stat = 0;
  pan.attackBy(beaker, h);
  if (pan.beaker !== beaker) {
    pan.beaker = beaker;
    beaker.forceMove(pan);
  }
  const data = pan.uiData();
  assert.ok(data.hasBlood && data.viruses.length === 1, "sees the virus");
  assert.equal(data.viruses[0].name, "Unknown");
  const strain = archiveDiseases.get(viruses[0].getDiseaseId());
  const { prompts } = await import("../src/game/input");
  prompts.text = async () => "Test Plague";
  h.forceMove(floor);
  pan.uiAct(h, "rename_disease", { index: 1 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(strain!.name, "Test Plague", "renamed through the prompt");
  assert.equal(pan.uiData().viruses[0].name, "Test Plague", "named");
  pan.uiAct(h, "create_culture_bottle", { index: 1 });
  const culture = floor.contents.find((c: any) => c.name === "Test Plague culture bottle");
  assert.ok(culture, "culture bottle");
  assert.ok(pan.wait, "recharging");

  // Antibodies make vaccines, which cure and immunise
  forceContractDisease(h, viruses[0], true);
  assert.equal(diseasesOf(h).length, 1, "infected");
  const id = diseasesOf(h)[0].getDiseaseId();
  beaker.reagents.get("/datum/reagent/blood").data.resistances = [id];
  assert.equal(pan.uiData().resistances[0].name, "Test Plague");
  pan.wait = false;
  pan.uiAct(h, "create_vaccine_bottle", { index: id });
  const vac = floor.contents.find((c: any) => c.reagents?.has("/datum/reagent/vaccine"));
  assert.ok(vac, "vaccine bottle");
  vac.reagents.reaction(h, INJECT);
  assert.equal(diseasesOf(h).length, 0, "cured");
  assert.ok(resistancesOf(h).has(id), "immune");

  // Drawn blood carries the donor's diseases
  const sick = world.spawn<any>("/mob/living/carbon/human", floor);
  forceContractDisease(sick, make(["/datum/symptom/itching"]), true);
  const data2: Record<string, unknown> = {};
  world.events.emit("bloodData", sick, data2);
  assert.equal((data2.viruses as any[]).length, 1, "blood data has the virus");
});
