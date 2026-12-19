// The plant DNA manipulator (gene_modder.dm): extract the glow gene from a glowshroom onto a disk (destroying the
// sample), insert it into wheat after confirming, and the wheat's produce glows. Core genes are capped on extraction.
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("plant genes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.toChat = () => {};
  const m = world.spawn<any>("/obj/machinery/plantgenes", floor);
  m.stat = 0;
  const put = (i: any) => { h.putInHand(i, h.activeHand); m.attackBy(i, h); };
  put(world.spawn<any>("/obj/item/seeds/glowshroom", floor));
  put(world.spawn<any>("/obj/item/disk/plantgene", floor));
  const seed = m.seed;
  const glowIdx = seed.genes.findIndex((g: any) => g.path === "/datum/plant_gene/trait/glow");
  assert.ok(glowIdx >= 0, "glowshroom has glow");
  // first click asks for confirmation, the second does it
  m.uiAct(h, "op", { op: "extract", gene: String(glowIdx) });
  assert.equal(m.operation, "extract");
  assert.ok(m.uiData(h).html.includes("Confirm Operation"));
  m.uiAct(h, "op", { op: "extract", gene: String(glowIdx) });
  assert.equal(m.seed, null, "sample destroyed");
  assert.equal(m.disk.gene.path, "/datum/plant_gene/trait/glow");
  assert.ok(m.disk.name.includes("Bioluminescence"));

  const wheat = world.spawn<any>("/obj/item/seeds/wheat", floor);
  put(wheat);
  m.uiAct(h, "op", { op: "insert" });
  m.uiAct(h, "op", { op: "insert" });
  assert.ok(wheat.getGene("/datum/plant_gene/trait/glow"), "glow inserted");
  assert.ok(wheat.name.startsWith("experimental"));

  // a core gene extracted with stock parts is capped
  const other = world.spawn<any>("/obj/item/seeds/wheat", floor);
  m.seed.forceMove(floor);
  m.seed = null;
  put(other);
  other.setPotency(90);
  const potIdx = other.genes.findIndex((g: any) => g.path === "/datum/plant_gene/core/potency");
  m.uiAct(h, "op", { op: "extract", gene: String(potIdx) });
  m.uiAct(h, "op", { op: "extract", gene: String(potIdx) });
  assert.equal(m.disk.gene.value, m.maxPotency, "degraded to the machine's cap");

  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  wheat.forceMove(tray);
  tray.myseed = wheat;
  tray.harvest = 1;
  tray.attackHand(h);
  const prod = floor.contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/grown") && c.lightRange > 0);
  assert.ok(prod, "glowing wheat");
});
