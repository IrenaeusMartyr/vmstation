// The virus crate should actually make people sick, and spaceacillin should fix them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("diseases spread and get cured", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleDiseases, diseasesOf } = await import("../src/game/disease/disease");
  const { supplyPacks } = await import("../src/game/cargo/packs");
  await bootGame();
  const pack = supplyPacks().find((p) => p.id === "/datum/supply_pack/medical/virus");
  assert.ok(pack?.contains.includes("/obj/item/reagent_containers/glass/bottle/ancient_coronavirus"), "china virus in the virus crate");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor")) { floor = t; break; }
  const bottle = world.spawn<any>("/obj/item/reagent_containers/glass/bottle/ancient_coronavirus", floor);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  // Injected: blood/reaction_mob() with INJECT
  bottle.reagents.reaction(h, 5);
  bottle.reagents.transferTo(h.reagents, 5);
  const virus: any = diseasesOf(h)[0];
  assert.equal(virus?.def.name, "Ancient Coronavirus", "infected");
  assert.equal(virus.constructor.name, "AncientCoronavirus", "its own disease class");
  assert.equal(virus.agent, "SARS-CoV-2 (Preserved Sol Strain)");
  assert.equal(virus.maxStages, 4);
  // The last stage takes your breath, on top of the earlier stages' cough
  const realRandom = Math.random;
  Math.random = () => 0;
  const emotes: string[] = [];
  const realEmote = h.emote;
  h.emote = (e: string) => void emotes.push(e);
  virus.stage = 4;
  const oxy = h.getOxyLoss();
  virus.stageAct();
  Math.random = realRandom;
  h.emote = realEmote;
  assert.ok(h.getOxyLoss() > oxy, "can't catch your breath");
  assert.ok(emotes.includes("cough"));
  h.reagents.add("/datum/reagent/medicine/spaceacillin", 50);
  for (let i = 0; i < 300 && diseasesOf(h).length; i++) handleDiseases(h);
  assert.equal(diseasesOf(h).length, 0, "cured");
  const d = world.spawn<any>("/mob/living/carbon/human", floor);
  d.setSpecies("dwarf");
  assert.ok(d.species.limbsIcon?.includes("dwarf"), "dwarves are short (their own body sprites)");
});
