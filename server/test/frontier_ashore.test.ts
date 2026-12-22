// What a hand and a surveyor do on a world in the Lantern Reach (docs/2026-12-21-frontier.md): the billy-can, and the sight
// pegs that make a map
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("ashore", async () => {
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
  const ME = await import("../src/game/frontier/mess");
  const TG = await import("../src/game/frontier/trig");
  const MK = await import("../src/game/frontier/markers");
  const ST = await import("../src/game/status_effects");
  const { weatherHooks } = await import("../src/game/weather");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const p: any = new Player("bob", "bob", "id_bob", null, null as any);
  p.inLobby = true;
  Object.defineProperty(p, "connected", { value: true, configurable: true });
  p.toChat = () => {};
  p.send = () => {};
  world.players.add(p);
  MU.musterAction(p, "muster", { faction: "nanotrasen", post: "surveyor" });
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
      TG.tickTrig();
    }
  };

  const SN = "/obj/item/reagent_containers/food/snacks";
  const lv = sectors.get("verdance")!.levels[0];
  const lawn = world.level(lv)!.turfs.find((T: any) => T?.area.outdoors && T.isType("/turf/open") && !T.isType("/turf/open/water") && !T.isBlocked())!;
  me.life = () => {};

  // ---- the billy-can ----
  const what = (t: string) => ME.flavourOf(world.spawn<any>(`${SN}/${t}`, lawn));
  assert.equal(what("meat/slab"), "hearty");
  assert.equal(what("grown/cabbage"), "brisk");
  assert.equal(what("grown/apple"), "steady");
  assert.equal(what("store/bread/plain"), "warming");
  assert.equal(what("spice"), "bright");
  me.forceMove(lawn);
  const can: any = world.spawn("/obj/item/billy_can", lawn);
  const put = (t: string) => can.attackBy(world.spawn<any>(`${SN}/${t}`, lawn), me);
  put("meat/slab");
  can.attackSelf(me);
  assert.equal(can.iconState, "can", "one thing isn't a meal");
  put("grown/cabbage");
  put("store/bread/plain");
  put("grown/apple");
  assert.equal(can.pot.length, 3, "and four won't go");
  can.attackSelf(me);
  assert.equal(can.iconState, "can_on");
  await step(40);
  assert.equal(can.iconState, "can_ready");
  assert.equal(can.bowls, 6);
  const alice: any = world.spawn("/mob/living/carbon/human", lawn);
  alice.name = "alice";
  const B: any = can.ladle(me);
  await B.feed(me, me);
  assert.ok(B.destroyed);
  for (const k of ["hearty", "brisk", "warming"]) assert.ok(ST.hasStatus(me, `meal_${k}`), k);
  assert.ok(!ST.hasStatus(me, "meal_steady"));
  assert.ok(me.movespeedModifiers.has("meal_brisk"));
  assert.ok(weatherHooks.shrugs(me), "the weather can wait");
  assert.ok(AI.mealHooks.keepsOff(me));
  const alone = ST.hasStatus(me, "meal_hearty")!.expires - world.time;
  await can.ladle(me).feed(alice, me);
  const together = ST.hasStatus(alice, "meal_hearty")!.expires - world.time;
  assert.ok(together > alone * 1.4, "better with company");
  assert.ok(ST.hasStatus(me, "meal_hearty")!.expires - world.time > alone * 1.4, "for whoever started, too");
  assert.equal(can.bowls, 4);
  for (let i = 0; i < 4; i++) can.ladle(me);
  assert.equal(can.iconState, "can", "scraped out");
  for (const k of ["hearty", "brisk", "warming"]) ST.removeStatus(me, `meal_${k}`);
  assert.ok(!me.movespeedModifiers.has("meal_brisk"));
  assert.ok(!weatherHooks.shrugs(me));

  // ---- every world can be mapped ----
  for (const s of sectors.values()) {
    if ((s.kind !== "planet" && s.kind !== "derelict") || !MK.markersOn(s).length) continue;
    const pegs = TG.pegsOn(s);
    assert.equal(pegs.length, 3, s.name);
    const far = (a: any, b: any) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const least = Math.min(far(pegs[0], pegs[1]), far(pegs[1], pegs[2]), far(pegs[0], pegs[2]));
    assert.ok(least >= 15, `${s.name}: ${least} paces between the nearest two`);
  }
  // ---- and is, on foot ----
  const slate: any = [...me.getAllContents()].find((A: any) => A.isType("/obj/item/survey_slate"));
  assert.ok(slate, "a surveyor has a slate");
  const V = sectors.get("verdance")!;
  const pegs = TG.pegsOn(V);
  const M = MK.markersOn(V)[0];
  M.holder = "nanotrasen";
  const paid = MK.markerHooks.influence(M);
  me.forceMove(M.getTurf());
  await slate.sight(me);
  assert.match(chat.at(-1)!, /0 of 3 sights taken.*paces/);
  const S = F.standings.nanotrasen;
  const was = S.influence;
  for (const P of pegs) {
    assert.ok(!TG.hasMap("nanotrasen", V));
    me.forceMove(P.getTurf());
    await slate.sight(me);
    assert.equal(P.iconState, "peg_sighted");
  }
  assert.ok(TG.hasMap("nanotrasen", V));
  assert.ok(!TG.hasMap("lizard", V));
  assert.equal(Math.round(S.influence - was), 15);
  assert.ok(MK.markerHooks.influence(M) > paid * 1.09);
  await step(2);
  assert.ok(me.movespeedModifiers.has("known_ground"));
  me.forceMove(world.turfAt(5, 5, 1)!);
  await step(2);
  assert.ok(!me.movespeedModifiers.has("known_ground"), "only there");
});
