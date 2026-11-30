// Stack crafting recipes extracted from the original (stack_recipes.json): windows from glass, chairs from
// wood, grilles from rods, the full metal list, and the original building checks
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("stack recipes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.area.type.includes("hallway") && free(t) && t.contents.length < 3) { here = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = new Proxy({}, { get: () => () => {} });
  h.doAfter = async () => true;
  const make = async (path: string, amount: number, title: string) => {
    const s = world.spawn<any>(path, here, { amount });
    for (const x of [...h.held]) if (x) h.dropItem(x);
    h.putInHands(s);
    const i = s.recipes.findIndex((r: any) => r.title === title);
    assert.ok(i >= 0, `${path} can make a ${title}`);
    await s.build(h, i);
    return s;
  };

  // Glass makes windows; a second one facing the same way won't fit
  await make("/obj/item/stack/sheet/glass", 10, "directional window");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/window")), "a window");
  const glass = await make("/obj/item/stack/sheet/glass", 10, "directional window");
  assert.equal(glass.amount, 10, "no room for another facing the same way");
  for (const c of [...here.contents]) if (c.isType("/obj/structure/window")) c.qdel();

  // Wood makes a chair; rods make a grille
  const wood = await make("/obj/item/stack/sheet/mineral/wood", 10, "wooden chair");
  assert.equal(wood.amount, 7, "three planks");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/chair/wood")), "a wooden chair");
  for (const c of [...here.contents]) if (c.isType("/obj/structure/chair")) c.qdel();
  // Tiles come out in fours
  const before = here.contents.filter((c: any) => c.isType("/obj/item/stack/tile/wood")).length;
  await make("/obj/item/stack/sheet/mineral/wood", 5, "wood floor tile");
  const tiles = here.contents.find((c: any) => c.isType("/obj/item/stack/tile/wood"));
  assert.ok(tiles && tiles.amount === 4 && before === 0, "four tiles from a plank");

  // Metal has the whole original list now (bar stools, office chairs, and so on)
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", here, { amount: 50 });
  assert.ok(metal.recipes.length > 40 && metal.recipes.some((r: any) => r.title === "bar stool"), "the full metal list");
  // Adamantine makes servant golem shells
  const adamantine = world.spawn<any>("/obj/item/stack/sheet/mineral/adamantine", here, { amount: 1 });
  assert.ok(adamantine.recipes.some((r: any) => r.result === "/obj/item/golem_shell/servant"));
  await make("/obj/item/stack/rods", 5, "grille");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/grille")), "a grille");
});
