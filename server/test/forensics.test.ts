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
  crook.ckey = "crook";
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
});
