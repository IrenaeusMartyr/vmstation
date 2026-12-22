// The worlds' own sicknesses in the Lantern Reach (docs/2026-12-21-frontier.md): how they are caught, what keeps them off, and
// how a surgeon finds out what cures them
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the ailments", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireTimers } = await import("../src/engine/datum");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { sectors } = await import("../src/game/overmap/overmap");
  const F = await import("../src/game/frontier/factions");
  const MU = await import("../src/game/frontier/muster");
  const AI = await import("../src/game/frontier/ailments");
  const { typeExists, resolvedVars } = await import("../src/engine/typetree");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const p: any = new Player("bob", "bob", "id_bob", null, null as any);
  p.inLobby = true;
  Object.defineProperty(p, "connected", { value: true, configurable: true });
  p.toChat = () => {};
  p.send = () => {};
  world.players.add(p);
  MU.musterAction(p, "muster", { faction: "nanotrasen", post: "surgeon" });
  await SSticker.setupRound();
  const me = p.mob;
  me.doAfter = async () => true;
  const chat: string[] = [];
  me.toChat = (s: string) => void chat.push(s);
  const step = async (seconds: number) => {
    for (let i = 0; i < seconds; i += 2) {
      world.time += 20;
      fireTimers(world.time);
      await null;
      AI.tickAilments();
    }
  };

  // ---- one to a world, each with an alert to show for it ----
  for (const A of AI.AILMENTS) {
    assert.equal(sectors.get(A.world)?.kind, "planet", A.world);
    assert.ok(typeExists(`/obj/screen/alert/status_effect/ailment_${A.id}`));
    assert.equal(resolvedVars(`/obj/screen/alert/status_effect/ailment_${A.id}`).iconState, A.id);
  }
  assert.equal(new Set(AI.AILMENTS.map((A) => A.world)).size, AI.AILMENTS.length);
  const kit: any = [...me.getAllContents()].find((A: any) => A.isType("/obj/item/physic_case"));
  assert.ok(kit, "a surgeon has a physic case");

  // ---- caught out of doors, and not with the right thing on ----
  const lv = sectors.get("verdance")!.levels[0];
  const lawn = [...world.level(lv)!.turfs].find((T: any) => T?.area.outdoors && T.isType("/turf/open") && !T.isType("/turf/open/water") && !T.isBlocked())!;
  me.forceMove(lawn);
  me.life = () => {};
  const hay = AI.ailmentOf("verdance")!;
  me.slots.wear_mask = null;
  await step(200);
  assert.equal(AI.suffering(me), null, "not in the first minutes");
  me.slots.wear_mask = world.spawn("/obj/item/clothing/mask/surgical", me);
  await step(3000);
  assert.equal(AI.suffering(me), null, "a mask keeps it off");
  me.slots.wear_mask = null;
  for (let i = 0; i < 40 && !AI.suffering(me); i++) await step(60);
  assert.equal(AI.suffering(me)?.id, "shivers");
  assert.equal(AI.catchIt(me, "toe"), false, "one at a time");
  for (const f of hay.signs) f(me);

  // ---- the simples ----
  const mob: any = world.spawn("/mob/living/simple_animal/hostile/carp", lawn);
  assert.equal(AI.simpleOf(mob), null, "not alive");
  mob.death();
  assert.equal(AI.simpleOf(mob), "flesh");
  assert.equal(AI.simpleOf(lawn), "earth");
  const flora: any = world.spawn("/obj/structure/flora/tree/pine", lawn);
  assert.equal(AI.simpleOf(flora), "leaf");
  assert.equal(AI.simpleOf(world.spawn("/obj/item/stack/ore/iron", lawn)), "stone");
  assert.equal(AI.simpleOf(world.spawn("/obj/structure/sink", lawn)), "water");
  assert.equal(kit.preAttack(flora, me), true);
  await null;
  await null;
  await null;
  assert.equal(kit.stock.leaf, 2);
  assert.match(kit.mixUp("leaf", "leaf", me), /more of it/);
  assert.match(kit.mixUp("leaf", "stone", me), /no stone/);
  for (const s of AI.SIMPLES) kit.stock[s] = 6;

  // ---- trying them ----
  const S = F.standings.nanotrasen;
  const cure = AI.cureOf("shivers");
  assert.equal(new Set(cure).size, 2);
  const vial = (a: any, b: any): any => {
    assert.equal(kit.mixUp(a, b, me), null);
    return [...world.instancesOf((AI as any).Physic)].filter((V: any) => !V.destroyed).pop();
  };
  const others = AI.SIMPLES.filter((s) => !cure.includes(s));
  const take = async (V: any, P: any = me) => {
    await V.give(P, me);
    return AI.notes.nanotrasen.get("shivers");
  };
  assert.equal((await take(vial(others[0], others[1])))!.get(`${others[0]}+${others[1]}`), 0);
  const V2 = vial(cure[0], others[0]);
  await V2.give(me, me);
  assert.ok(!V2.destroyed, "one at a time goes down");
  world.time += 400;
  assert.ok([...(await take(V2))!.values()].includes(1), "one of the two was right");
  assert.ok(AI.suffering(me));
  world.time += 400;
  let was = S.influence;
  await take(vial(cure[1], cure[0]));
  assert.equal(AI.suffering(me), null, "cured");
  assert.ok(AI.immune(me, "shivers"));
  assert.equal(Math.round(S.influence - was), 12, "found, and first");
  assert.equal(AI.catchIt(me, "shivers"), false, "once is enough");

  // ---- and once it is known ----
  const alice: any = world.spawn("/mob/living/carbon/human", lawn);
  alice.name = "alice";
  const V3 = vial(cure[0], cure[1]);
  assert.match(V3.name, /hay shivers/);
  was = S.influence;
  await take(V3, alice);
  assert.ok(AI.immune(alice, "shivers"), "it keeps it off");
  assert.equal(S.influence, was);
  const carol: any = world.spawn("/mob/living/carbon/human", lawn);
  assert.ok(AI.catchIt(carol, "shivers"));
  await take(vial(cure[0], cure[1]), carol);
  assert.equal(AI.suffering(carol), null);
  assert.equal(Math.round(S.influence - was), 1);

  // ---- it passes, and what it did goes with it ----
  const dave: any = world.spawn("/mob/living/carbon/human", lawn);
  for (const A of AI.AILMENTS) {
    assert.ok(AI.catchIt(dave, A.id), A.id);
    for (const f of A.signs) f(dave);
    if (A.id === "toe") assert.ok(dave.movespeedModifiers.has("blue_toe"));
    if (A.id === "cough") assert.equal(dave.lightRange, 2);
    (await import("../src/game/status_effects")).removeStatus(dave, `ailment_${A.id}`);
  }
  assert.ok(!dave.movespeedModifiers.has("blue_toe"));
  assert.equal(dave.lightRange, 0);
  // The window says what the notes do
  const ui: any = kit.uiData(me);
  assert.equal(ui.ailments.length, AI.AILMENTS.length);
  assert.equal(ui.ailments.find((x: any) => x.id === "shivers").first, "Nanotrasen");
  AI.clearAilments();
  assert.equal(AI.notes.nanotrasen.size, 0);
});
