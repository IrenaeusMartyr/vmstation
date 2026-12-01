// Playable species from the settings; lava dwarfs from their stasis pods; podpeople from replica pods
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("playable species, lava dwarf pods and replica pods", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { roundstartRaces, isRoundstartRace } = await import("../src/game/mobs/species");
  const { applyPrefsToHuman } = await import("../src/game/preferences");
  const { SSticker } = await import("../src/game/ticker");
  const { ghostize } = await import("../src/game/mobs/observer");
  const { LavaDwarfSpawn } = await import("../src/game/mob_spawn");
  const { ReplicaPodSeed } = await import("../src/game/botany/replicapod");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;

  // ROUNDSTART_RACES: no lava dwarfs, no podpeople (ethereals are listed but not in the game)
  const ids = roundstartRaces().map((s: any) => s.id).sort();
  assert.deepEqual(ids, ["human", "lizard", "plasmaman", "squid"]);
  assert.ok(!isRoundstartRace("dwarf") && !isRoundstartRace("pod"));
  // A saved lava dwarf character joins as a human
  const joiner = world.spawn<any>("/mob/living/carbon/human", at(0));
  const joinerPlayer: any = { prefs: { species: "dwarf", gender: "male", age: 30, realName: "Urist", randomName: false, skinTone: "caucasian1", hairStyle: "Bald", hairColor: "#000", facialHairStyle: "Shaved", facialHairColor: "#000", eyeColor: "#000", underwear: "Nude", undershirt: "Nude", socks: "Nude", backpack: "Backpack", features: {} }, ckey: "joiner" };
  applyPrefsToHuman(joiner, joinerPlayer);
  assert.equal(joiner.speciesId, "human", "not a lava dwarf from character setup");
  assert.equal(joinerPlayer.prefs.species, "human", "and the character was reset to human");

  // A ghost clicks a dwarven stasis pod and becomes a lava dwarf
  SSticker.phase = "playing";
  const pod = world.spawn<any>("/obj/effect/mob_spawn/human/lava_dwarf", at(1));
  assert.ok(pod instanceof LavaDwarfSpawn);
  const ghost = world.spawn<any>("/mob/dead/observer", at(1));
  const base: any = { ckey: "deadguy", mob: ghost, setMob(m: any) { if (base.mob?.client === player) base.mob.client = null; base.mob = m; m.client = player; m.ckey = base.ckey; } };
  const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
  ghost.client = player;
  (world.players as Set<any>).add(player);
  pod.attackGhost(ghost);
  const dwarf = player.mob;
  assert.ok(dwarf.speciesId === "dwarf" && dwarf.stat === Stat.Conscious, "a living lava dwarf");
  assert.ok(dwarf.held.some((i: any) => i?.isType("/obj/item/pickaxe")), "with a pickaxe");
  assert.equal(pod.uses, 2, "two pods left");

  // The dwarf dies; a botanist draws their blood and grows them back as a podperson
  const syringe = world.spawn<any>("/obj/item/reagent_containers/syringe", at(2));
  const botanist = world.spawn<any>("/mob/living/carbon/human", at(2));
  botanist.doAfter = async () => true;
  dwarf.forceMove(at(2));
  syringe.mode = 0;
  await syringe.useOn(dwarf, botanist);
  const blood = syringe.reagents.get("/datum/reagent/blood");
  assert.ok(blood && blood.data.ckey === "deadguy", "a sample with the donor in it");
  dwarf.death();
  const theirGhost = ghostize(dwarf, true) as any;
  player.mob = theirGhost;
  const seeds = world.spawn<any>("/obj/item/seeds/replicapod", at(3));
  assert.ok(seeds instanceof ReplicaPodSeed);
  syringe.mode = 1;
  await syringe.useOn(seeds, botanist);
  assert.ok(seeds.sample(), "the seeds took the blood");
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", at(3));
  tray.myseed = seeds;
  seeds.forceMove(tray);
  tray.harvest = 1;
  tray.doHarvest(botanist);
  const grown = player.mob;
  assert.ok(grown !== theirGhost && grown.speciesId === "pod", "grown back as a podperson");
  assert.equal(grown.realName, dwarf.realName, "with their name");
  assert.ok(theirGhost.destroyed, "the ghost is gone");
});
