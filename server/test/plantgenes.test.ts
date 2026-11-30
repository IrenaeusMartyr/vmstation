// dna manipulator: move the glow gene from a glowshroom into wheat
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
  const m = world.spawn<any>("/obj/machinery/plantgenes", floor);
  m.stat = 0;
  const put = (i: any) => { h.putInHand(i, h.activeHand); m.attackBy(i, h); };
  put(world.spawn<any>("/obj/item/seeds/glowshroom", floor));
  put(world.spawn<any>("/obj/item/disk/plantgene", floor));
  const glow = m.seed.genes.find((g: string) => g.includes("/glow"));
  assert.ok(glow, "glowshroom has glow");
  m.operate(`extract:${glow}`, h);
  assert.equal(m.seed, null);
  assert.equal(m.disk.gene, glow);
  h.unequip(h.getActiveHeld(), true);
  const wheat = world.spawn<any>("/obj/item/seeds/wheat", floor);
  put(wheat);
  m.operate("insert", h);
  assert.ok(wheat.genes.includes(glow));
  const tray = world.spawn<any>("/obj/machinery/hydroponics/constructable", floor);
  wheat.forceMove(tray);
  tray.myseed = wheat;
  tray.harvest = 1;
  tray.doHarvest(h);
  const prod = floor.contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/grown") && c.lightRange > 0);
  assert.ok(prod, "glowing wheat");
});
