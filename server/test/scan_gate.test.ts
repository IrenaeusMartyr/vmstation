// The scanner gate (scan_gate.dm): scans whoever walks under it and buzzes on a match
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the scanner gate scans what passes under it", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { dataCore, DataRecord } = await import("../src/game/datacore");
  const { infect } = await import("../src/game/disease/disease");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const g = world.spawn<any>("/obj/machinery/scanner_gate", here);
  g.stat = 0;

  assert.equal(g.performScan(h), undefined, "off does nothing");
  g.uiAct(h, "set_mode", { v: "Guns" });
  assert.equal(g.performScan(h), false, "unarmed");
  h.putInActiveHand(world.spawn<any>("/obj/item/gun/energy/laser", here));
  assert.equal(g.performScan(h), true, "a gun in hand");
  assert.equal(g.scanline, "alarm");
  g.uiAct(h, "toggle_reverse", {});
  assert.equal(g.performScan(h), false, "reversed");
  g.uiAct(h, "toggle_reverse", {});

  g.uiAct(h, "set_mode", { v: "Mindshield" });
  assert.equal(g.performScan(h), false);
  h.traits.add(Trait.Mindshield);
  assert.equal(g.performScan(h), true, "mindshielded");

  g.uiAct(h, "set_mode", { v: "Wanted" });
  assert.equal(g.performScan(h), true, "no record at all is suspicious");
  const record = new DataRecord();
  record.fields = { name: h.visibleName(), criminal: "None" };
  dataCore.security.push(record);
  assert.equal(g.performScan(h), false, "a clean record");
  record.fields.criminal = "*Arrest*";
  assert.equal(g.performScan(h), true, "wanted");

  g.uiAct(h, "set_mode", { v: "Species" });
  assert.equal(g.performScan(h), true, "human by default");
  g.uiAct(h, "set_target_species", { v: "Lizardperson" });
  assert.equal(g.performScan(h), false);

  g.uiAct(h, "set_mode", { v: "Nutrition" });
  h.nutrition = 700;
  assert.equal(g.performScan(h), true, "obese");
  g.uiAct(h, "set_target_nutrition", { v: "Starving" });
  assert.equal(g.performScan(h), false);
  h.nutrition = 100;
  assert.equal(g.performScan(h), true, "starving");

  g.uiAct(h, "set_mode", { v: "Disease" });
  assert.equal(g.performScan(h), false, "healthy");
  assert.ok(infect(h, "cold", true));
  g.uiAct(h, "set_disease_threshold", { v: "Positive" });
  assert.equal(g.performScan(h), true, "a cold counts above positive");
  g.uiAct(h, "set_disease_threshold", { v: "BIOHAZARD" });
  assert.equal(g.performScan(h), false, "but not as a biohazard");

  // Walking through it scans you
  g.uiAct(h, "set_mode", { v: "Guns" });
  g.scanline = "passive";
  g.crossed(h, null);
  assert.equal(g.scanline, "alarm", "crossing scans");

  // The ID lock
  const id = world.spawn<any>("/obj/item/card/id", here);
  id.access = [20, 19];
  g.attackBy(id, h);
  assert.ok(g.locked, "locked");
  assert.equal(g.uiAct(h, "set_mode", { v: "Off" }), false, "locked panel");
  const stranger = world.spawn<any>("/mob/living/carbon/human", here);
  stranger.toChat = () => {};
  const cheap = world.spawn<any>("/obj/item/card/id", here);
  g.attackBy(cheap, stranger);
  assert.ok(g.locked, "no access, still locked");
  g.emagAct(h);
  assert.ok(!g.locked, "the emag fries the lock");
  g.attackBy(id, h);
  assert.ok(!g.locked, "and it can't be locked again");
});
