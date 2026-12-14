// Forensics (forensics.dm, detectivework): prints, gloves, fibres, blood, cleaning, the scanner and evidence bags
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("forensics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const F = await import("../src/game/forensics");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) { here = t; break; }
  }
  const crook = world.spawn<any>("/mob/living/carbon/human", here);
  crook.userkey = "crook";
  if (crook.slots.gloves) { const g = crook.slots.gloves; crook.unequip(g, true); g.qdel(); }
  const knife = world.spawn<any>("/obj/item/kitchen/knife", here);
  world.events.emit("touched", knife, crook, null);
  assert.ok(F.peek(knife)!.fingerprints.has(crook.fingerprint), "bare hands leave prints");
  assert.ok(F.peek(knife)!.hiddenprints.get("crook")!.startsWith("First: "), "admin trail");
  // Gloves take the prints instead
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/black", here);
  crook.equipToSlot(gloves, "gloves", true);
  const box = world.spawn<any>("/obj/structure/closet", here);
  world.events.emit("touched", box, crook, null);
  assert.ok(!F.peek(box)!.fingerprints.has(crook.fingerprint), "no prints through gloves");
  assert.ok(F.peek(gloves)!.fingerprints.has(crook.fingerprint), "the gloves have them");
  // Blood on the weapon
  const victim = world.spawn<any>("/mob/living/carbon/human", here);
  F.addBloodDNA(knife, F.bloodOf(victim));
  assert.equal(F.peek(knife)!.bloodDNA.get(victim.dnaUE), victim.bloodType);
  // The scanner reads it all
  const det = world.spawn<any>("/mob/living/carbon/human", here);
  const scanner = world.spawn<any>("/obj/item/detective_scanner", here);
  det.putInHands(scanner);
  await scanner.scan(knife, det);
  const log = scanner.log.join("\n");
  assert.ok(log.includes(crook.fingerprint) && log.includes(victim.dnaUE), "prints and blood in the log");
  // Washing gets the blood off but not the prints
  F.cleanAct(knife, F.CLEAN_MEDIUM);
  assert.equal(F.peek(knife)!.bloodDNA.size, 0);
  assert.ok(F.peek(knife)!.fingerprints.size > 0);
  // Evidence bag
  const bag = world.spawn<any>("/obj/item/evidencebag", here);
  det.unequip(scanner, true);
  det.putInHands(bag);
  bag.afterAttack(knife, det, true);
  assert.equal(knife.loc, bag);
  bag.attackSelf(det);
  assert.ok(det.held.includes(knife), "taken back out");
  // Out of a box and into the bag; the bag forgets it when it's destroyed
  const evidence = world.spawn<any>("/obj/item/storage/box/evidence", here);
  assert.equal(evidence.contents.filter((c: any) => c.isType("/obj/item/evidencebag")).length, 6, "six bags to a box");
  const pen = world.spawn<any>("/obj/item/pen", evidence);
  det.unequip(knife, true);
  knife.forceMove(here);
  bag.afterAttack(pen, det, true);
  assert.equal(pen.loc, bag, "taken from the box");
  assert.equal(bag.iconState, "evidence");
  pen.qdel();
  assert.equal(bag.iconState, "evidenceobj", "emptied when its contents go");
  assert.equal(bag.desc, "An empty evidence bag.");
  // The floor's blood goes in a splatter; gloves are good for a few bloody prints even without blood
  const floorBefore = here.contents.filter((c: any) => c.isType("/obj/effect/decal/cleanable/blood/splatter")).length;
  F.addBloodDNA(here, F.bloodOf(victim));
  const splats = here.contents.filter((c: any) => c.isType("/obj/effect/decal/cleanable/blood/splatter"));
  assert.equal(splats.length, Math.max(1, floorBefore));
  assert.equal(F.peek(splats[0])!.bloodDNA.get(victim.dnaUE), victim.bloodType);
  F.addBloodDNA(gloves, new Map());
  assert.ok(gloves.transferBlood >= 2 && gloves.transferBlood <= 4);
  // Other mobs don't take blood
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", here);
  F.addBloodDNA(corgi, F.bloodOf(victim));
  assert.ok(!F.peek(corgi)?.bloodDNA.size);
  // Fibres with their article
  crook.unequip(gloves, true);
  const plain = world.spawn<any>("/obj/item/clothing/under/color/grey", here);
  if (crook.slots.w_uniform) crook.slots.w_uniform.qdel();
  crook.equipToSlot(plain, "w_uniform", true);
  const rock = world.spawn<any>("/obj/item/kitchen/knife", here);
  for (let i = 0; i < 200 && !F.peek(rock)?.fibers.size; i++) F.addFibers(rock, crook);
  assert.ok(F.peek(rock)!.fibers.has(`Fibers from a ${plain.name}.`), [...F.peek(rock)!.fibers].join());
  // The rag smothers its user
  const rag = world.spawn<any>("/obj/item/reagent_containers/glass/rag", here);
  assert.equal(rag.reagents.maxVolume, 5);
  const { SuicideDamage } = await import("../src/engine/item");
  assert.equal(rag.suicideAct(det), SuicideDamage.Oxy);
});
