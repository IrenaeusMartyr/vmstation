// The labor camp (laborstacker.dm, laborshuttle.dm): sheets earn points, points go on the prisoner's ID, and the
// claim console only releases prisoners who have met their quota
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("labor camp", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.anchored);
  let mid: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => free(world.turfAt(t!.x + dx, t!.y + dy, t!.z)))) { mid = t; break; }
  }
  const at = (dx: number, dy: number) => world.turfAt(mid.x + dx, mid.y + dy, mid.z) as any;
  // Stacker in the middle, claim console north of it (it looks south)
  const stacker = world.spawn<any>("/obj/machinery/mineral/stacking_machine/laborstacker", mid);
  const console_ = world.spawn<any>("/obj/machinery/mineral/labor_claim_console", at(0, 1));
  assert.equal(console_.stacker(), stacker);
  const gold = world.spawn<any>("/obj/item/stack/sheet/mineral/gold", null);
  gold.amount = 3;
  gold.forceMove(stacker.inputTurf());
  const goldValue = Number((await import("../src/engine/typetree")).resolvedVars("/obj/item/stack/sheet/mineral/gold").pointValue);
  assert.ok(goldValue > 0);
  stacker.process();
  assert.equal(stacker.points, 3 * goldValue, "sheets earn points");

  const prisoner = world.spawn<any>("/mob/living/carbon/human", at(-1, 0));
  const id = world.spawn<any>("/obj/item/card/id/prisoner", at(-1, 0));
  id.goal = 3 * goldValue + 1;
  prisoner.equipToSlot(id, "wear_id", true);
  assert.ok(console_.uiData(prisoner).html.includes("points away"));
  console_.uiAct(prisoner, "claim_points");
  assert.equal(id.points, 3 * goldValue);
  assert.equal(stacker.points, 0);
  assert.equal(console_.uiAct(prisoner, "move_shuttle"), false, "quota not met");
  id.goal = id.points;
  assert.ok(console_.uiData(prisoner).html.includes("Goal met!"));

  // The points checker reads the card
  const checker = world.spawn<any>("/obj/machinery/mineral/labor_points_checker", at(1, 0));
  const msgs: string[] = [];
  prisoner.toChat = (m: string) => void msgs.push(m);
  checker.attackBy(id, prisoner);
  assert.ok(msgs.some((m) => m.includes(`Points Collected:${id.points}`)));
  // Hand-fed sheets count too
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", at(-1, 0));
  glass.amount = 10;
  prisoner.putInHands(glass);
  stacker.attackBy(glass, prisoner);
  assert.ok(glass.destroyed);
  assert.equal(stacker.stacks.get("/obj/item/stack/sheet/glass"), 10);
});
