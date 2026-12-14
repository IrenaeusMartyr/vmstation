// Regenerative cores (regenerative_core.dm): they rot unless stabilized or implanted, implanted they revive their
// owner in crit, taken out they decay, and every core draws as the legion's soul once its icon updates
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("regenerative core", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasStatus } = await import("../src/game/status_effects");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density)) { here = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const msgs: string[] = [];
  h.toChat = (m: string) => void msgs.push(m);

  // The hivelord's core keeps its own sprite until something updates its icon
  const hive = world.spawn<any>("/obj/item/organ/regenerative_core", here);
  assert.equal(hive.iconState, "roro core 2");
  const serum = world.spawn<any>("/obj/item/hivelordstabilizer", here);
  serum.afterAttack(h, h, true);
  assert.ok(msgs.pop()!.includes("only works on certain types"));
  serum.afterAttack(hive, h, true);
  assert.ok(hive.preserved && serum.destroyed);
  assert.equal(hive.iconState, "legion_soul", "update_icon() draws the legion's soul");
  assert.ok(!hive.buildOverlays().some((o: any) => o.state === "legion_soul_crackle"), "no crackle once preserved");

  // The legion's soul crackles; it rots at four minutes
  const legion = world.spawn<any>("/obj/item/organ/regenerative_core/legion", here);
  assert.ok(legion.buildOverlays().some((o: any) => o.state === "legion_soul_crackle"));
  legion.goInert();
  assert.equal(legion.iconState, "legion_soul_inert");
  assert.ok(legion.desc.includes("has become inert"));
  legion.applyTo(h, h);
  assert.ok(msgs.pop()!.includes("has decayed"));

  // Smeared on, the status effect
  const fresh = world.spawn<any>("/obj/item/organ/regenerative_core/legion", here);
  fresh.applyTo(h, h);
  assert.ok(hasStatus(h, "Regenerative Core") && fresh.destroyed);

  // Implanted: preserved, with the use action; in crit it revives them and is used up
  const implant = world.spawn<any>("/obj/item/organ/regenerative_core/legion", here);
  implant.insert(h);
  assert.ok(implant.preserved && getOrgan(h, "hivecore") === implant);
  assert.ok(h.actions.some((a: any) => a.name.startsWith("Use ")));
  h.adjustBruteLoss(150);
  implant.onLife();
  assert.ok(implant.destroyed, "used up");
  assert.ok(h.health > h.critThreshold, "revived");

  // Taken out it decays at once
  const out = world.spawn<any>("/obj/item/organ/regenerative_core", here);
  out.insert(h);
  out.remove(h);
  assert.ok(out.inert && out.name === "decayed regenerative core");
  assert.equal(out.prepareEat(), null);
});
