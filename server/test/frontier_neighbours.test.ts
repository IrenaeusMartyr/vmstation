// Whoever was on a world of the Lantern Reach before the flags (docs/2026-12-21-frontier.md): what they want, and what
// comes of bringing it
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("neighbours", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { sectors } = await import("../src/game/overmap/overmap");
  const MU = await import("../src/game/frontier/muster");
  const NB = await import("../src/game/frontier/neighbours");
  const F = await import("../src/game/frontier/factions");
  const MK = await import("../src/game/frontier/markers");
  const { FrontierHand } = await import("../src/game/frontier/rivals");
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
  me.life = () => {};
  const chat: string[] = [];
  me.toChat = (s: string) => void chat.push(s);

  // ---- one on every world, with a cloth beside them, and everything they talk about is real ----
  assert.strictEqual(NB.NEIGHBOURS.length, 9);
  for (const N of NB.NEIGHBOURS) {
    const L = NB.localOf(N.world);
    assert.ok(L, `somebody lives on ${N.world}`);
    assert.ok(sectors.get(N.world)!.levels.includes(L!.z), N.world);
    assert.ok(L!.cloth && Math.abs(L!.cloth.x - L!.x) === 1 && L!.cloth.y === L!.y, `${N.world}: a cloth`);
    assert.ok(MK.markersOn(sectors.get(N.world)!).some((M: any) => Math.max(Math.abs(M.x - L!.x), Math.abs(M.y - L!.y)) <= 9) || L!.getTurf()!.area.type === N.within, `${N.world}: by a marker, or at home`);
    for (const [t] of N.gift.contains) {
      const A = world.spawn<any>(t, me.getTurf()!);
      assert.ok(A.iconState !== undefined && !A.destroyed, t);
      A.qdel();
    }
  }

  const { DockingPort } = await import("../src/game/shuttle/shuttle");
  for (const N of NB.NEIGHBOURS) {
    const L = NB.localOf(N.world)!;
    for (const P of world.instancesOf(DockingPort)) {
      if (P.z !== L.z || !P.isType("/obj/docking_port/stationary")) continue;
      const [a, b, c, d] = P.returnCoords();
      assert.ok(L.x < Math.min(a, c) || L.x > Math.max(a, c) || L.y < Math.min(b, d) || L.y > Math.max(b, d), `${N.world}: not under a ship`);
    }
  }

  // ---- a delivery ----
  const L = NB.localOf("verdance")!;
  const f = "nanotrasen" as const;
  const S = L.with[f];
  const T = world.turfAt(L.x, L.y - 1, L.z)!.isBlocked() ? world.turfAt(L.x, L.y + 1, L.z)! : world.turfAt(L.x, L.y - 1, L.z)!;
  me.forceMove(T);
  const metal = L.who.wants.find((w) => w[2] === "sheets of metal")!;
  S.want = metal;
  let d = L.uiData(me) as any;
  assert.strictEqual(d.rank, "a stranger");
  assert.strictEqual(d.want.ready, false);
  assert.ok(d.ask && d.gift && d.hands, "strangers are owed nothing");
  L.uiAct(me, "gift");
  assert.strictEqual(S.gift, false);
  const box = world.spawn<any>("/obj/structure/closet/crate", L.cloth!.getTurf()!);
  const lot = world.spawn<any>("/obj/item/stack/sheet/metal", box, { amount: 10 });
  assert.strictEqual((L.uiData(me) as any).want.ready, true, "a crate on the cloth counts");
  L.uiAct(me, "give");
  assert.ok(lot.destroyed && S.given === 10, "part of it");
  const had = F.standings[f].influence;
  const purse = F.standings[f].credits;
  const hand = world.spawn<any>("/obj/item/stack/sheet/metal", T, { amount: 40 });
  assert.ok(L.attackBy(hand, me), "from the hand");
  assert.strictEqual(hand.amount, 25, "only what was wanted");
  assert.strictEqual(S.regard, 18);
  assert.strictEqual(S.want, null);
  assert.ok(F.standings[f].influence > had && F.standings[f].credits === purse + metal[3], "and paid for");
  assert.strictEqual(L.want(f), null, "nothing more for a while");
  world.time += 900;
  assert.ok(L.want(f), "and then something else");
  // Whose job it is does better
  const was = me.mind.assignedRole;
  me.mind.assignedRole = F.FACTIONS[f].titles.quartermaster;
  S.want = metal;
  S.given = 24;
  L.attackBy(hand, me);
  me.mind.assignedRole = was;
  assert.ok(S.regard > 36, `a quartermaster's word: ${S.regard}`);

  // ---- what they do for people they know ----
  chat.length = 0;
  L.uiAct(me, "ask");
  assert.ok(chat.some((c) => c.includes("That is <b>")), "tells the way to something");
  assert.ok((L.uiData(me) as any).ask, "and not again at once");
  L.warm(f, 20);
  assert.strictEqual((L.uiData(me) as any).rank, "a friend");
  L.uiAct(me, "gift");
  const crate = L.cloth!.getTurf()!.contents.find((A: any) => A.name.includes("a harvest")) as any;
  assert.ok(crate?.contents.length >= 4, "a crate for a friend");
  L.uiAct(me, "gift");
  assert.strictEqual(L.cloth!.getTurf()!.contents.filter((A: any) => A.name.includes("a harvest")).length, 1, "one crate");
  assert.strictEqual((L.uiData(me) as any).hands, "We hold nothing here");
  const M = MK.markersOn(sectors.get("verdance")!)[0] as any;
  M.holder = f;
  L.uiAct(me, "hands");
  const lent = [...world.instancesOf(FrontierHand)].filter((x: any) => x.post === M);
  assert.strictEqual(lent.length, 2, "two to stand by the flag");
  assert.ok(lent.every((x: any) => x.name === "Tillerman grandchild"));
  L.uiAct(me, "hands");
  assert.strictEqual([...world.instancesOf(FrontierHand)].filter((x: any) => x.post === M).length, 2, "and no more for now");

  // ---- family, once ----
  const before = F.standings[f].influence;
  L.warm(f, 40);
  assert.strictEqual(L.kin, f);
  assert.ok(F.standings[f].influence >= before + 20);
  L.warm("syndicate", 100);
  assert.strictEqual(L.kin, f, "they have already chosen");
});
