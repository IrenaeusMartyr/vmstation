// The limb grower (limbgrower.dm): synthflesh in, synthetic limbs out; an emag unlocks the arm blade
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the limb grower grows synthetic limbs from synthflesh", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  const g = world.spawn<any>("/obj/machinery/limbgrower", here);
  const known = g.known();
  assert.ok(known.length >= 4, `initial designs (${known.length})`);
  const arm = known.find((d: any) => d.buildPath.endsWith("/l_arm"));
  assert.ok(arm && arm.synthflesh > 0, "left arm design costs synthflesh");
  assert.ok(!known.some((d: any) => d.categories.includes("emagged") && !d.categories.includes("initial")), "no arm blade yet");

  // Not enough synthflesh: refused
  g.uiAct(h, "category", { c: "lizard" });
  assert.equal(g.uiAct(h, "make", { id: arm.id }), false, "no flesh, no limb");

  // Pour synthflesh in from a beaker
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", here);
  beaker.reagents.add("/datum/reagent/medicine/synthflesh", 100);
  beaker.amountPerTransfer = 100;
  h.putInActiveHand(beaker);
  g.attackBy(beaker, h);
  assert.ok(g.reagents.total >= 99, "poured in");
  assert.ok(g.uiData().html.includes("Browsing lizard"), "category screen");

  assert.equal(g.uiAct(h, "make", { id: arm.id }), true);
  assert.ok(g.busy, "growing");
  await new Promise((r) => setTimeout(r, 3600));
  assert.ok(!g.busy, "done");
  const limb = here.contents.find((c: any) => c.type?.startsWith("/obj/item/bodypart") && c.name === "synthetic lizard left arm");
  assert.ok(limb, "a synthetic lizard arm");
  assert.ok(g.reagents.total < 100, "flesh consumed");

  // The emag unlocks the emagged designs
  assert.ok(g.emagAct(h));
  assert.ok(g.known().some((d: any) => d.categories.includes("emagged")), "arm blade unlocked");

  // Purging chemicals
  g.uiAct(h, "dispose", { path: "/datum/reagent/medicine/synthflesh" });
  assert.equal(g.reagents.total, 0, "purged");
});
