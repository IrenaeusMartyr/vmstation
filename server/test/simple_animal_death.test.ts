// simple_animal death(): drop_loot() from the loot list (modified types included), the deathgasp with the animal's
// deathmessage, del_on_death; the say verb from speak_emote; and the deathgasp of carbons and silicons (carbon/death.dm,
// silicon/death.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("simple animal death", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const observer = world.spawn<any>("/mob/living/carbon/human", world.turfAt(here.x + 2, here.y, here.z));
  const seen: string[] = [];
  observer.toChat = (m: string) => seen.push(m);
  observer.hearMessage = (m: string) => seen.push(m);
  observer.client = new Proxy({ mob: observer }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });
  const saw = (text: string) => seen.some((m) => m.includes(text));
  const has = (path: string, test: (c: any) => boolean = () => true) => here.contents.some((c: any) => c.isType(path) && test(c));
  const clear = () => {
    for (const c of [...here.contents]) if (c !== observer && !c.isType("/obj/machinery") && !c.isType("/obj/structure")) c.qdel();
  };

  // A swarmer: its loot, its deathmessage, and it is deleted
  const swarmer = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", here);
  swarmer.death();
  assert.ok(has("/obj/effect/decal/cleanable/robot_debris") && has("/obj/item/stack/ore/bluespace_crystal"), "swarmer loot");
  assert.ok(saw("explodes with a sharp pop!"), "deathmessage");
  assert.ok(swarmer.destroyed, "del_on_death");
  clear();

  // A construct: ectoplasm and the shattered heap; the angelic ones leave angelic ectoplasm
  const juggernaut = world.spawn<any>("/mob/living/simple_animal/hostile/construct/armored", here);
  juggernaut.death();
  assert.ok(has("/obj/item/ectoplasm") && saw("collapses in a shattered heap."));
  clear();
  const angel = world.spawn<any>("/mob/living/simple_animal/hostile/construct/armored/angelic", here);
  angel.death();
  assert.ok(has("/obj/item/ectoplasm/angelic"), "angelic ectoplasm");
  assert.equal(here.contents.filter((c: any) => c.isType("/obj/item/ectoplasm")).length, 1, "only the one");
  clear();

  // A modified type in the loot list keeps its vars: the laughter demon leaves a kitten called Laughter
  const laughter = world.spawn<any>("/mob/living/simple_animal/slaughter/laughter", here);
  laughter.death();
  assert.ok(has("/mob/living/simple_animal/pet/cat/kitten", (c) => c.name === "Laughter"), "Laughter");
  assert.ok(saw("fades out, as all of its friends are released from its prison of hugs."));
  clear();

  // Without a deathmessage, a simple animal that stays behind just stops moving, and lies there dead
  // say(): an animal talks through the language system, with its speak_emote verb
  const talker = world.spawn<any>("/mob/living/simple_animal/cow", here);
  talker.realName = talker.name = "Daisy";
  talker.say("hello there");
  assert.ok(seen.some((m) => m.includes("Daisy") && /moos( hauntingly)?, .*Hello there/.test(m)), "the cow moos it");
  talker.qdel();
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", here);
  cow.realName = cow.name = "Bessie";
  cow.death();
  assert.ok(saw("<b>Bessie</b> stops moving..."), "stops moving");
  assert.ok(!cow.destroyed && cow.density === false && cow.iconState === "cow_dead");
  clear();

  // A gibbed animal makes no sound
  seen.length = 0;
  const swarmer2 = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", here);
  swarmer2.death(true);
  assert.ok(!saw("explodes with a sharp pop!"), "no gasp when gibbed");
  assert.ok(has("/obj/item/stack/ore/bluespace_crystal"), "but still the loot");
  clear();

  // A person's deathgasp, and a cyborg's
  const victim = world.spawn<any>("/mob/living/carbon/human", world.turfAt(here.x + 1, here.y, here.z));
  victim.realName = victim.name = "Ed Doe";
  victim.death();
  assert.ok(saw("seizes up and falls limp,") && saw("eyes dead and lifeless..."), "human deathgasp");
  const borg = world.spawn<any>("/mob/living/silicon/robot", world.turfAt(here.x + 1, here.y, here.z));
  borg.death();
  assert.ok(saw("shudders violently for a moment before falling still, its eyes slowly darkening."), "robot deathgasp");
});
