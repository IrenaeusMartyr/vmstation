// The ore processing line (machine_processing/stacking/unloading.dm): ore boxes, the unloading machine, the
// furnace and its console, and the stacking machine and its console
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ore processing line", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.anchored || c.isMob?.());
  let mid: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!free(t)) continue;
    const ok = [[-1, 0], [1, 0], [0, 1], [0, -1], [1, -1]].every(([dx, dy]) => free(world.turfAt(t!.x + dx, t!.y + dy, t!.z)));
    if (ok) { mid = t; break; }
  }
  assert.ok(mid, "found room");
  const at = (dx: number, dy: number) => world.turfAt(mid.x + dx, mid.y + dy, mid.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", at(0, 1));

  // Ore box west of an unloader, which empties it out east
  const box = world.spawn<any>("/obj/structure/ore_box", at(-1, 0));
  const ore = world.spawn<any>("/obj/item/stack/ore/iron", at(0, 1));
  ore.amount = 12;
  user.putInHands(ore);
  box.attackBy(ore, user);
  assert.equal(ore.loc, box, "ore boxed");
  const unloader = world.spawn<any>("/obj/machinery/mineral/unloading_machine", mid);
  unloader.process();
  assert.equal(ore.getTurf(), at(1, 0), "unloaded to the output side");
  unloader.qdel();
  box.qdel();

  // Furnace: input north, output south, five sheets at a time
  const furnace = world.spawn<any>("/obj/machinery/mineral/processing_unit", mid);
  const console_ = world.spawn<any>("/obj/machinery/mineral/processing_unit_console", at(-1, 0));
  console_.machinedir = 4;
  ore.forceMove(at(0, 1));
  furnace.process();
  assert.ok(ore.destroyed, "ore taken in");
  assert.equal(furnace.stored.get("/obj/item/stack/sheet/metal"), 12);
  assert.ok(console_.uiData().html.includes("Smelter"));
  console_.uiAct(user, "material", { type: "/obj/item/stack/sheet/metal" });
  console_.uiAct(user, "toggle", {});
  assert.ok(furnace.on);
  furnace.process();
  const sheets = at(0, -1).contents.filter((c: any) => c.isType("/obj/item/stack/sheet/metal"));
  assert.equal(sheets.reduce((n: number, s: any) => n + s.amount, 0), 5, "five sheets smelted");
  furnace.process();
  furnace.process();
  furnace.process();
  assert.equal(furnace.stored.get("/obj/item/stack/sheet/metal"), 0);
  assert.ok(!furnace.on, "switches off when out of material");
  for (const s of at(0, -1).contents.filter((c: any) => c.isType("/obj/item/stack/sheet"))) s.qdel();
  console_.qdel();
  furnace.qdel();

  // Stacker: input east, output west, stacks of fifty
  const stacker = world.spawn<any>("/obj/machinery/mineral/stacking_machine", mid);
  const sconsole = world.spawn<any>("/obj/machinery/mineral/stacking_unit_console", at(0, 1));
  sconsole.machinedir = 2;
  for (const n of [40, 20]) {
    const s = world.spawn<any>("/obj/item/stack/sheet/glass", null);
    s.amount = n;
    s.forceMove(at(1, 0));
  }
  stacker.process();
  const out = () => at(-1, 0).contents.filter((c: any) => c.isType("/obj/item/stack/sheet/glass"));
  assert.equal(out().reduce((n: number, s: any) => n + s.amount, 0), 50, "a full stack out");
  assert.equal(stacker.stacks.get("/obj/item/stack/sheet/glass"), 10);
  sconsole.uiAct(user, "release", { type: "/obj/item/stack/sheet/glass" });
  assert.equal(out().reduce((n: number, s: any) => n + s.amount, 0), 60, "the remainder released");
});
