// Felinids and mothmen (species_types/felinid.dm, mothmen.dm), and the mutant body parts they draw
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("felinids and moths", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { runEmote } = (await import("../src/game/emotes")) as any;
  const fm = await import("../src/game/mobs/felinids_moths");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.client = stub();
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    return h;
  };
  const states = (h: any) => h.buildOverlays().map((o: any) => o.state);

  // Purrbation: a human becomes a felinid with cat ears and a tail, and back
  const cat = mk();
  assert.equal(fm.purrbationToggle(cat), true);
  assert.equal(cat.speciesId, "felinid");
  assert.ok(getOrgan(cat, "ears")?.isType("/obj/item/organ/ears/cat"), "cat ears");
  assert.ok(cat.contents.some((c: any) => c.isType("/obj/item/organ/tail/cat")), "cat tail");
  assert.ok(states(cat).includes("m_ears_cat_FRONT") && states(cat).includes("m_earsinner_cat_FRONT") && states(cat).includes("m_tail_cat_FRONT"));
  assert.ok(cat.said.some((m: string) => m.includes("nya~t")));

  // Wagging
  const emote = runEmote ?? (await import("../src/game/emotes") as any).emote;
  if (emote) {
    emote(cat, "wag", true);
    assert.ok(cat.species.isWaggingTail(cat), "wagging");
    assert.ok(states(cat).includes("m_waggingtail_cat_FRONT"));
    cat.stun(10);
    assert.ok(!cat.species.isWaggingTail(cat), "a stun stops the wagging");
  } else {
    cat.species.startWaggingTail(cat);
    assert.ok(states(cat).includes("m_waggingtail_cat_FRONT"));
  }

  assert.equal(fm.purrbationToggle(cat, true), false);
  assert.equal(cat.speciesId, "human");
  assert.ok(!getOrgan(cat, "ears")?.isType("/obj/item/organ/ears/cat"), "normal ears back");
  assert.ok(!cat.contents.some((c: any) => c.isType("/obj/item/organ/tail/cat")), "tail gone");

  // Moths: wings, markings, fluttering, moth eyes, and pest killer hurts
  const moth = mk();
  moth.setSpecies("moth");
  moth.features.moth_markings = "Royal";
  moth.features.moth_wings = "Plain";
  assert.ok(getOrgan(moth, "eye_sight")?.isType("/obj/item/organ/eyes/moth"));
  assert.ok(states(moth).includes("m_moth_wings_plain_BEHIND") && states(moth).includes("m_moth_markings_royal_ADJ"));
  assert.equal(moth.species.sayMod, "flutters");
  assert.match(moth.species.randomName("male"), /^\S+ \S+$/);
  moth.reagents.add("/datum/reagent/toxin/pestkiller", 5);
  const tox = moth.toxLoss;
  moth.species.handleChemicals(moth.reagents.get("/datum/reagent/toxin/pestkiller"), moth);
  assert.ok(moth.toxLoss >= tox + 3, "pest killer");
  // Flying needs air and wings
  assert.equal(moth.species.spaceMove(moth), true, "flies in station air");
  moth.onFire = true;
  moth.fireStacks = 5;
  moth.bodytemperature = 900;
  moth.species.handleFire(moth);
  assert.equal(moth.features.moth_wings, "Burnt Off");
  assert.ok(states(moth).includes("m_moth_wings_punished_BEHIND"), "burnt wings drawn");
  assert.equal(moth.species.spaceMove(moth), false, "no wings, no flying");
});
