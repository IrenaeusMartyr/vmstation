// human.dm's smaller procs: clean_blood() with bloody hands and gloves (detective_work.dm add_fibers), replace_records_name(),
// update_health_hud()'s health doll and stamina, update_gravity() with the species' override_float
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("human.dm procs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { addBloodDNA, addFingerprint, peek } = await import("../src/game/forensics");
  const { dataCore } = await import("../src/game/datacore");
  const { fullyReplaceCharacterName } = await import("../src/game/mobs/naming");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { here = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", here);

  // Bloody bare hands show on the body, until washed. They don't stain what they touch: the original's
  // atom/add_fibers() that would is never called
  assert.ok(addBloodDNA(h, new Map([["abc", "A+"]])), "add_blood_DNA on a human returns TRUE");
  assert.ok(h.bloodyHands >= 2, "bloody hands");
  assert.ok(h.buildOverlays().some((o: any) => o.state === "bloodyhands"), "the overlay");
  const cup = world.spawn<any>("/obj/item/pen", here);
  addFingerprint(cup, h);
  assert.ok(!peek(cup)?.bloodDNA.has("abc"), "the pen isn't bloodied by touching it");
  world.events.emit("cleanAct", h, 2);
  assert.equal(h.bloodyHands, 0, "washed");
  // Gloves take the blood instead, and the wash cleans them
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/black", here);
  h.equipToSlot(gloves, "gloves", true);
  addBloodDNA(h, new Map([["def", "B+"]]));
  assert.ok(gloves.transferBlood >= 2 && peek(gloves)?.bloodDNA.has("def"), "bloody gloves");
  world.events.emit("cleanAct", h, 2);
  assert.ok(gloves.transferBlood === 0 && !peek(gloves)?.bloodDNA.size, "gloves washed");

  // A new name renames the records
  h.realName = h.name = "Old Name";
  mindOf(h).assignedRole = "Assistant";
  dataCore.manifestInject(h);
  fullyReplaceCharacterName(h, "Old Name", "New Name");
  for (const L of [dataCore.general, dataCore.medical, dataCore.security]) assert.ok(L.some((R: any) => R.fields.name === "New Name") && !L.some((R: any) => R.fields.name === "Old Name"), "records renamed");

  // The health doll and the stamina-aware health
  h.adjustStaminaLoss(50);
  assert.equal(h.healthHud().state, "health3", "stamina counts");
  h.getBodypart("l_arm").receiveDamage(30, 0);
  h.getBodypart("r_leg").dropLimb();
  const doll = h.healthDoll();
  assert.equal(doll.state, "healthdoll_OVERLAY");
  assert.ok(doll.overlays.includes("l_arm3") && doll.overlays.includes("r_leg6"), JSON.stringify(doll.overlays));
  h.death();
  assert.equal(h.healthDoll().state, "healthdoll_DEAD");
});
