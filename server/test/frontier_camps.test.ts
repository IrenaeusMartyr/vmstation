// The Snuffers' camps in the Lantern Reach (docs/2026-12-21-frontier.md): where they are pitched, what they cost the crews
// who hold that world, and how one is cleared
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the camps", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireTimers } = await import("../src/engine/datum");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { sectors } = await import("../src/game/overmap/overmap");
  const F = await import("../src/game/frontier/factions");
  const MU = await import("../src/game/frontier/muster");
  const MK = await import("../src/game/frontier/markers");
  const CA = await import("../src/game/frontier/camps");
  const RA = await import("../src/game/frontier/raids");
  const SN = await import("../src/game/frontier/snuffers");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = true;
  await bootGame();
  const p: any = new Player("bob", "bob", "id_bob", null, null as any);
  p.inLobby = true;
  Object.defineProperty(p, "connected", { value: true, configurable: true });
  p.toChat = () => {};
  p.send = () => {};
  world.players.add(p);
  MU.musterAction(p, "muster", { faction: "nanotrasen", post: "marine" });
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
      CA.tickCamps();
    }
  };

  // ---- every world has room for one ----
  for (const s of sectors.values()) {
    if (s.kind !== "planet" || s.id === "vane" || !MK.markersOn(s).length) continue;
    let site = null;
    for (let i = 0; i < 8 && !site; i++) site = CA.siteFor(s);
    assert.ok(site, `room for a camp on ${s.name}`);
  }

  // ---- one comes of its own accord, not before its time ----
  await step(8 * 60);
  assert.equal(CA.camps.length, 0, "nothing in the first minutes");
  await step(4 * 60);
  assert.equal(CA.camps.length, 1, "a camp by the twelfth minute");
  const C = CA.camps[0];
  const n = CA.standing(C).length;
  assert.ok(n >= 4 && n <= 6, `${n} of them`);
  assert.ok(C.folk[0].type.endsWith("beadle"));
  assert.ok(C.parts.every((P: any) => P.getTurf().isType("/turf/open")), "on solid ground");
  assert.ok(!MK.markersOn(C.s).some((M) => Math.max(Math.abs(M.x - C.at.x), Math.abs(M.y - C.at.y)) < 11 && M.z === C.at.z), "not on a marker's doorstep");
  assert.equal(MK.worldHooks.lines(C.s).length, 1, "the survey says so");

  // ---- what it costs ----
  assert.equal(MK.markerHooks.worth(C.s), CA.CHILL);
  const other = [...sectors.values()].find((s) => s !== C.s && s.kind === "planet")!;
  assert.equal(MK.markerHooks.worth(other), 1, "and nowhere else");

  // ---- it grows, and goes out for flags ----
  await step(16 * 60);
  assert.ok(CA.standing(C).length > n, "there are more of them");
  const M = MK.markersOn(C.s).find((m) => m.z === C.at.z)!;
  M.holder = "nanotrasen";
  while (CA.standing(C).length < 7) C.folk.push(SN.snuffer(C.at.getStep(2)!, "snuffer"));
  C.sallies = 0;
  const before = CA.standing(C).length;
  await step(2);
  assert.ok(RA.raids.some((R) => R.M === M && !R.side), "they are after our flag");
  assert.equal(CA.standing(C).length, before - 3, "and there are fewer at home");

  // ---- the box and the cage can be had under their noses, the lamp can't ----
  const part = (k: string): any => C.parts.find((P: any) => P.type.endsWith(`/${k}`));
  const S = F.standings.nanotrasen;
  let was = { i: S.influence, c: S.credits };
  me.forceMove(part("cage").getTurf().getStep(8));
  me.life = () => {};
  me.takeDamage = me.adjustBruteLoss = () => 0;
  await part("cage").use(me, 1);
  assert.equal(S.credits, was.c + 300);
  assert.equal(Math.round(S.influence - was.i), 4);
  await part("cage").use(me, 1);
  assert.equal(S.credits, was.c + 300, "once");
  me.forceMove(part("strongbox").getTurf().getStep(8));
  const lying = me.getTurf().contents.length;
  await part("strongbox").use(me, 0.4);
  assert.ok(me.getTurf().contents.length >= lying + 3, "three things out of the box");
  await part("lamp").use(me, 1);
  assert.ok(!C.done, "not with them at your back");
  part("keg").objDestruction();
  assert.ok(part("keg") && world.turfsInRange(C.at, 5), "a keg goes off");

  // ---- cleared ----
  for (const L of CA.standing(C)) L.death();
  assert.equal(CA.standing(C).length, 0);
  assert.match(C.folk[0].iconState, /_dead$/, "they lie where they fell");
  was = { i: S.influence, c: S.credits };
  await part("lamp").use(me, 1);
  assert.ok(C.done);
  assert.equal(part("lamp").iconState, "lamp_lit");
  assert.equal(S.credits, was.c + 600);
  assert.ok(S.influence - was.i >= 12);
  assert.equal(MK.markerHooks.worth(C.s), 1, "the world pays in full");
  assert.equal(CA.campOn(C.s), null);
  // And the ground is given back, with nobody by
  me.forceMove(world.turfAt(5, 5, 1)!);
  p.connected;
  await step(12 * 60);
  assert.ok(!CA.camps.includes(C), "struck");
  assert.ok(part("lamp").destroyed);
});
