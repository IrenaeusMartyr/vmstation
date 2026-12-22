// The station's supply catalogue and its bounties, aboard ship (docs/2026-12-21-frontier.md)
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_NO_RUINS = "1";
process.env.VMSTATION_NO_AWAY = "1";
process.env.VMSTATION_NO_LAVALAND = "1";
process.env.VMSTATION_NO_STATION = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the catalogue and the letters", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { fireTimers } = await import("../src/engine/datum");
  const Y = await import("../src/game/frontier/systems");
  const K = await import("../src/game/frontier/catalogue");
  const T = await import("../src/game/frontier/trade");
  const C = await import("../src/game/frontier/contracts");
  const F = await import("../src/game/frontier/factions");
  const { supplyPacks } = await import("../src/game/cargo/packs");
  const { Stack } = await import("../src/game/items/items");
  const { newBounty } = await import("../src/game/cargo/bounties");
  settings.game.frontierRivals = false;
  await bootGame();
  const run = async (ds: number) => { for (let i = 0; i < ds; i += 10) { world.time += 10; fireTimers(world.time); await null; } };
  const nt = Y.shipsOfFaction("nanotrasen").find((s) => s.spec.flagship)!;
  const sy = Y.shipsOfFaction("syndicate").find((s) => s.spec.flagship)!;
  const bob: any = world.spawn("/mob/living/carbon/human", T.padsOf(nt)[0].getTurf()!, {});

  // ---- every pack there is makes a crate that opens, and none pays to buy and sell again ----
  const theirs = K.catalogue("nanotrasen");
  assert.ok(theirs.length > 150, `${theirs.length} packs`);
  assert.ok(K.catalogue("syndicate").length > theirs.length, "the Syndicate has more under the counter");
  assert.ok(theirs.every((P) => !P.contraband && !P.hidden));
  const spot = [...world.turfsInRange(T.padsOf(nt)[0].getTurf()!, 3)].find((t) => !t.density && !t.contents.length)!;
  const pays: string[] = [];
  for (const P of supplyPacks()) {
    const [box] = K.crateOf(P, spot) as any[];
    assert.ok(box && !box.destroyed && !box.locked && !box.reqAccess.length && !box.reqOneAccess.length, P.id);
    T.markBought([box]);
    const back = [box, ...box.getAllContents()].reduce((n: number, A: any) => n + (A.isType("/mob") ? 0 : T.worthOf(A)), 0);
    if (back * 1.3 >= P.cost * K.TO_THE_POINT) pays.push(`${P.name}: ${back} for ${P.cost * K.TO_THE_POINT}`);
    for (const A of [...box.getAllContents()]) if (!A.destroyed) A.qdel();
    box.qdel();
    for (const A of [...spot.contents]) if (!(A as any).destroyed) (A as any).qdel();
  }
  assert.deepEqual(pays, [], "nothing pays to sell back");
  void Stack;

  // ---- looking through it and sending for something ----
  let d = K.catalogueData(nt, bob);
  assert.ok(d.groups.length >= 8 && d.packs.length && d.packs.every((p) => p.has), "it opens on a page");
  K.browse(bob, d.groups[0], "pizza");
  d = K.catalogueData(nt, bob);
  assert.ok(d.packs.some((p) => /pizza/i.test(p.name)));
  F.standings.nanotrasen.credits = 10;
  assert.match(K.orderPack(nt, d.packs[0].id, bob)!, /costs/);
  assert.ok(K.orderPack(nt, supplyPacks().find((P) => P.contraband)!.id, bob), "contraband isn't sold to Nanotrasen");
  F.standings.nanotrasen.credits = 20000;
  const pizza = d.packs.find((p) => /pizza/i.test(p.name))!;
  assert.equal(K.orderPack(nt, pizza.id, bob), null);
  assert.equal(F.standings.nanotrasen.credits, 20000 - pizza.cost);
  await run(700);
  assert.ok(T.onPads(nt).some((A) => A.getAllContents().some((x) => x.isType("/obj/item/pizzabox"))), "the pizza is on the pad");
  for (const A of T.onPads(nt)) (A as any).qdel();
  assert.equal(K.orderPack(sy, supplyPacks().find((P) => P.contraband && !P.special && !P.DropPodOnly)!.id, bob), null);

  // ---- Central Command's letters ----
  C.board.length = 0;
  for (let i = 0; i < 400 && C.board.length < 3; i++) { const c = C.letter(); if (c) C.board.push(c); }
  assert.equal(C.board.length, 3, "three letters at a time");
  assert.equal(C.letter(), null);
  C.board.length = 0;
  const B = newBounty("/datum/bounty/item/assistant/briefcase") as any;
  const c: any = { id: "x1", kind: "letter", title: "By letter", from: "Central Command, by post", desc: "", credits: 500, influence: 5, need: B.requiredCount, letter: B, takenBy: null, until: 0, done: 0 };
  C.board.push(c);
  assert.equal(C.take(nt, "x1", bob), null);
  assert.match(C.handIn(nt, "x1")!, /None/);
  const pad = T.padsOf(nt)[0].getTurf()!;
  const mine = F.standings.nanotrasen.credits;
  for (let i = 0; i < B.requiredCount; i++) world.spawn(B.wantedTypes[0], pad);
  assert.equal(C.handIn(nt, "x1"), null);
  assert.ok(!C.board.includes(c) && F.standings.nanotrasen.credits === mine + 500, "done and paid");
});
