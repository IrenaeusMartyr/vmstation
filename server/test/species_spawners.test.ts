// Playable species from the settings; lava dwarfs through the strange portal; podpeople from replica pods
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("playable species, the dwarf portal and replica pods", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { roundstartRaces, isRoundstartRace } = await import("../src/game/mobs/species");
  const { applyPrefsToHuman } = await import("../src/game/preferences");
  const { SSticker } = await import("../src/game/ticker");
  const { ghostize } = await import("../src/game/mobs/observer");
  const { MigrantSpawner, AlcoholVessel, dwarves } = await import("../src/game/mining/dwarves");
  const { getOrgan } = await import("../src/game/medical/organs");
  const { Eyes } = await import("../src/game/medical/internal_organs/eyes");
  const { ReplicaPodSeed } = await import("../src/game/botany/replicapod");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;

  // ROUNDSTART_RACES: no lava dwarfs, no podpeople
  const ids = roundstartRaces().map((s: any) => s.id).sort();
  assert.deepEqual(ids, ["ethereal", "human", "lizard", "plasmaman", "squid"]);
  assert.ok(!isRoundstartRace("dwarf") && !isRoundstartRace("pod"));
  // A saved lava dwarf character joins as a human
  const joiner = world.spawn<any>("/mob/living/carbon/human", at(0));
  const joinerPlayer: any = { prefs: { species: "dwarf", gender: "male", age: 30, realName: "Urist", randomName: false, skinTone: "caucasian1", hairStyle: "Bald", hairColor: "#000", facialHairStyle: "Shaved", facialHairColor: "#000", eyeColor: "#000", mutantColor: "#ffffff", actionButtonsScreenLocs: {}, buttonsLocked: false, underwear: "Nude", undershirt: "Nude", socks: "Nude", backpack: "Backpack", features: {} }, userkey: "joiner" };
  applyPrefsToHuman(joiner, joinerPlayer);
  assert.equal(joiner.speciesId, "human", "not a lava dwarf from character setup");
  assert.equal(joinerPlayer.prefs.species, "human", "and the character was reset to human");

  // A ghost clicks the strange portal and migrates in as a dwarf
  SSticker.phase = "playing";
  const portal = world.spawn<any>("/obj/machinery/migrant_spawner", at(1));
  assert.equal(portal instanceof MigrantSpawner, true);
  const ghost = world.spawn<any>("/mob/dead/observer", at(1));
  const base: any = { roleBans: new Map(), isRoleBanned: () => false, openWindow() {}, userkey: "deadguy", mob: ghost, prefs: { ...joinerPlayer.prefs, species: "human", realName: "Bob", randomName: false }, setMob(m: any) { if (base.mob?.client === player) base.mob.client = null; base.mob = m; m.client = player; m.userkey = base.userkey; } };
  const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
  ghost.client = player;
  (world.players as Set<any>).add(player);
  portal.attackGhost(ghost);
  portal.becomeBy(player);
  const dwarf = player.mob;
  assert.ok(dwarf.speciesId === "dwarf" && dwarf.stat === Stat.Conscious, "a living dwarf");
  assert.notEqual(dwarf.realName, "Bob", "with a dwarvish name");
  assert.ok(dwarf.slots.w_uniform?.isType("/obj/item/clothing/under/dwarf") && dwarf.slots.shoes?.isType("/obj/item/clothing/shoes/dwarf"), "in a tunic and dwarf shoes");
  assert.ok(dwarf.slots.back?.isType("/obj/item/storage/backpack/satchel/leather"), "with a leather satchel");
  assert.equal(portal.spawnsLeft, 5, "five spawns left");
  assert.ok(dwarves().includes(dwarf));
  assert.ok(dwarf.hasLanguage("dwarvish"), "speaks Nol");
  assert.ok(["Beard (Dwarf)", "Beard (Very Long)", "Beard (Full)"].includes(dwarf.facialHairStyle), "bearded");
  // The species' organs: night vision eyes and the alcohol vessel
  const eyes = getOrgan(dwarf, "eye_sight") as any;
  assert.ok(eyes instanceof Eyes && eyes.type === "/obj/item/organ/eyes/night_vision" && dwarf.lightingAlpha === 192, "sees in the dark");
  (eyes as any).uiActionClick();
  assert.equal(dwarf.lightingAlpha, 128, "the eyes' action button cycles the darkness");
  const vessel = getOrgan(dwarf, "dwarf_organ") as any;
  assert.equal(vessel instanceof AlcoholVessel, true);
  vessel.storedAlcohol = 450;
  dwarf.adjustBruteLoss(10);
  vessel.booze(dwarf);
  assert.equal(dwarf.getBruteLoss(), 9.5, "a full vessel heals");
  // brutemod 0.9
  dwarf.applyDamage(10, "brute");
  assert.equal(dwarf.getBruteLoss(), 18.5, "tough skin");
  dwarf.adjustBruteLoss(-18.5);
  // An empty vessel hurts, but only between 0 and 24, as the original's switch: below 0 nothing matches
  const prob = Math.random;
  Math.random = () => 0;
  vessel.storedAlcohol = 10;
  vessel.booze(dwarf);
  assert.ok(dwarf.getToxLoss() >= 35, "a dry spell");
  dwarf.adjustToxLoss(-dwarf.getToxLoss());
  vessel.storedAlcohol = -5;
  vessel.booze(dwarf);
  assert.equal(dwarf.getToxLoss(), 0, "a vessel drained below empty matches no range");
  Math.random = prob;
  vessel.storedAlcohol = 250;
  // The species as the PR has it: monkey damage overlays, human hide when skinned, the hair 4px down and the
  // eyes 3px, and a line when examined
  const sp = dwarf.species;
  assert.ok(sp.damageOverlayType === "monkey" && sp.skinnedType === "/obj/item/stack/sheet/animalhide/human");
  assert.deepEqual([sp.offsetFeatures.face, sp.offsetFeatures.hair], [[0, -3], [0, -4]]);
  assert.ok(dwarf.examine(joiner).some((l: string) => l.includes("A short, sturdy creature fond of drink and industry.")));
  // Eating the vessel is a drink
  const snack = vessel.prepareEat(dwarf);
  assert.equal(snack.reagents.amount("/datum/reagent/consumable/ethanol"), 25, "stored_alcohol / 10 of ethanol");
  snack.qdel();
  // Dwarf clothes only fit dwarfs, and dwarfs can't hit the portal
  const tunic = world.spawn<any>("/obj/item/clothing/under/dwarf", at(0));
  assert.equal(joiner.canEquip(tunic, "w_uniform", true), false, "too small for a human");
  const pick = world.spawn<any>("/obj/item/pickaxe", at(1));
  assert.equal(portal.attackBy(pick, dwarf), true);
  // Out of room
  portal.spawnsLeft = 0;
  const ghost2 = world.spawn<any>("/mob/dead/observer", at(1));
  const said: string[] = [];
  ghost2.toChat = (m: string) => said.push(m);
  portal.attackGhost(ghost2);
  assert.ok(said.some((m) => m.includes("no more room")), "the fortress is full");

  // The dwarf dies; a botanist draws their blood and grows them back as a podperson
  const syringe = world.spawn<any>("/obj/item/reagent_containers/syringe", at(2));
  const botanist = world.spawn<any>("/mob/living/carbon/human", at(2));
  botanist.doAfter = async () => true;
  botanist.doMob = async () => true;
  dwarf.forceMove(at(2));
  syringe.mode = 0;
  // the fake client skipped Login(), which gives a mob with a key its mind
  const { mindInitialize } = await import("../src/game/mind");
  mindInitialize(dwarf);
  await syringe.afterAttack(dwarf, botanist, true);
  const blood = syringe.reagents.get("/datum/reagent/blood");
  assert.ok(blood && blood.data.userkey === "deadguy", "a sample with the donor in it");
  dwarf.death();
  const theirGhost = ghostize(dwarf, true) as any;
  player.mob = theirGhost;
  const seeds = world.spawn<any>("/obj/item/seeds/replicapod", at(3));
  assert.ok(seeds instanceof ReplicaPodSeed);
  syringe.mode = 1;
  await syringe.afterAttack(seeds, botanist, true);
  assert.ok(seeds.containsSample, "the seeds took the blood");
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", at(3));
  tray.myseed = seeds;
  seeds.forceMove(tray);
  tray.harvest = 1;
  tray.attackHand(botanist);
  const grown = player.mob;
  assert.ok(grown !== theirGhost && grown.speciesId === "pod", "grown back as a podperson");
  assert.equal(grown.realName, dwarf.realName, "with their name");
  assert.ok(theirGhost.destroyed, "the ghost is gone");
});
