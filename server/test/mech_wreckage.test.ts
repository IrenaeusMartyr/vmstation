// Exosuit wreckage: a destroyed mech leaves salvage for welders, wirecutters and crowbars, and an AI can be recovered
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mech wreckage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech wreckage test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = () => {};
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(5, 5));
    const old = h.getActiveHeld();
    if (old) h.unequip(old);
    h.putInHands(i);
    return i;
  };

  const mech = world.spawn<any>("/obj/mecha/combat/gygax", at(5, 6));
  const cell = mech.cell;
  mech.objDestruction("brute");
  const wreck = at(5, 6).contents.find((c: any) => c.isType("/obj/structure/mecha_wreckage/gygax"));
  assert.ok(wreck, "gygax wreckage left");
  assert.ok(wreck.crowbarSalvage.includes(cell) && cell.loc === wreck, "cell kept in the wreck");

  // Crowbar pries the cell out
  const crowbar = give("/obj/item/crowbar");
  while (wreck.crowbarSalvage.length) await wreck.attackBy(crowbar, h);
  assert.equal(cell.loc, at(5, 5), "cell pried out to the user");

  // Welder: five cuts at most
  const welder = give("/obj/item/weldingtool");
  welder.welding = true;
  welder.fuel = 20;
  for (let i = 0; i < 40; i++) await wreck.attackBy(welder, h);
  assert.equal(wreck.salvageNum, 0, "salvage exhausted");
  const pieces = at(5, 5).contents.filter((c: any) => c.isType("/obj/item/stack") || c.isType("/obj/item/mecha_parts/part"));
  assert.ok(pieces.length >= 1, "salvage cut");

  // An AI pilot ends up in the wreck, and an intelliCard recovers it
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(10, 10));
  const m2 = world.spawn<any>("/obj/mecha/working/ripley", at(10, 11));
  m2.occupant = ai;
  ai.forceMove(m2);
  m2.objDestruction("brute");
  const w2 = at(10, 11).contents.find((c: any) => c.isType("/obj/structure/mecha_wreckage"));
  assert.equal(w2.AI, ai, "AI in the wreck");
  assert.equal(ai.loc, w2);
  assert.ok(w2.addedOverlays.some((o: any) => o.state === "green_laser"), "recovery beacon");
  h.forceMove(at(10, 10));
  const card = give("/obj/item/aicard");
  await card.afterAttack(w2, h, true);
  assert.equal(card.ai, ai, "AI recovered");
  assert.equal(ai.loc, card);
  assert.equal(w2.AI, ai, "the wreck still names its AI (transfer_ai never clears it)");
});
