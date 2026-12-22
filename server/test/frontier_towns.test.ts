// The Free Colonies' towns in the Lantern Reach (docs/2026-12-21-frontier.md): a bell, houses out of crates, and sleepers who
// wake up, work, eat and leave when there is nothing to eat
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("a town", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireTimers } = await import("../src/engine/datum");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const F = await import("../src/game/frontier/factions");
  const MU = await import("../src/game/frontier/muster");
  const MK = await import("../src/game/frontier/markers");
  const TW = await import("../src/game/frontier/towns");
  const TR = await import("../src/game/frontier/trade");
  const { SLEEPERS, TOWN_TRADES } = await import("../src/game/frontier/town_people");
  const { typeExists, initial } = await import("../src/engine/typetree");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const p: any = new Player("bob", "bob", "id_bob", null, null as any);
  p.inLobby = true;
  Object.defineProperty(p, "connected", { value: true, configurable: true });
  p.toChat = () => {};
  p.send = () => {};
  world.players.add(p);
  MU.musterAction(p, "muster", { faction: "settlers", post: "captain" });
  await SSticker.setupRound();
  const me = p.mob;
  me.doAfter = async () => true;
  const chat: string[] = [];
  me.toChat = (s: string) => void chat.push(s);

  assert.equal(new Set(SLEEPERS.map((S) => S.id)).size, SLEEPERS.length, "nobody is in two pods");
  for (const t of Object.keys(TOWN_TRADES)) assert.ok(SLEEPERS.some((S) => S.trade === t), `somebody is a ${t}`);
  for (const W of TR.WARES.filter((x) => x.only)) for (const [t] of W.contains) assert.ok(typeExists(t), `${W.name}: ${t}`);
  assert.ok(F.FACTION_IDS.length === 4);

  // ---- a marker on Verdance with room by it ----
  const { sectors } = await import("../src/game/overmap/overmap");
  const levels = sectors.get("verdance")!.levels;
  const bellAt = (M: any) => {
    const item: any = world.spawn(TW.BELL_ITEM, M.getTurf());
    M.holder = "settlers";
    for (let r = 2; r <= 12; r++) for (let dx = -r; dx <= r; dx++) for (const dy of [-r, r]) {
      const T = world.turfAt(M.x + dx, M.y + dy, M.z);
      if (T && typeof item.site(T, "settlers") !== "string") return { T, item };
    }
    M.holder = null;
    item.qdel();
    return null;
  };
  // The one with the most open ground
  const open = (M: any) => [...world.turfsInRange(M, 13)].filter((T) => T.area.outdoors && T.isType("/turf/open") && !T.isType("/turf/open/water") && !T.isBlocked()).length;
  const M = MK.allMarkers().filter((m) => levels.includes(m.z)).sort((a, b) => open(b) - open(a))[0];
  const B0 = bellAt(M)!;
  assert.ok(B0, "there is somewhere for the bell");
  assert.match(B0.item.site(B0.T, "lizard"), /isn't your bell/);
  me.forceMove(B0.T);
  await B0.item.hang(me);
  const B = TW.towns()[0];
  assert.ok(B && B.live, "the bell is up, under our flag");
  assert.ok(typeof world.spawn<any>(TW.BELL_ITEM, me.getTurf()).site(me.getTurf(), "settlers") === "string", "one town to a place");
  assert.equal(B.folk().length, 0);

  // An old house may stand near it with a bed left in it, and the counting below is of the beds we bring
  for (const T of world.turfsInRange(B, TW.BOUNDS + 2)) for (const A of [...T.contents]) if (A.isType("/obj/structure/bed")) A.qdel();

  // ---- houses, unfolded where there is room for them ----
  const put = async (kit: string) => {
    const K: any = world.spawn(`${TW.TOWN_KIT}/${kit}`, me.getTurf());
    for (const T of [...world.turfsInRange(B, TW.BOUNDS - 1)].sort((a, b) => Math.hypot(a.x - B.x, a.y - B.y) - Math.hypot(b.x - B.x, b.y - B.y))) {
      if (T.isBlocked() || typeof K.place(T) === "string") continue;
      me.forceMove(T);
      await K.unfold(me);
      if (K.destroyed) return true;
    }
    return false;
  };
  const step = async (seconds: number) => {
    for (let i = 0; i < seconds; i += 2) {
      for (let k = 0; k < 4; k++) {
        world.time += 5;
        fireTimers(world.time);
        // Doors take their time over opening
        for (let n = 0; n < 4; n++) await null;
      }
      TW.tickTowns();
    }
  };
  assert.ok(await put("hall"), "room for a hall");
  assert.ok(await put("house"), "and a house");
  await step(6);
  assert.ok(B.beds().length >= 4, `beds under a roof, with air (${B.beds().length})`);
  assert.ok(B.store("larder")!.stock > 0 && B.store("hearth")!.stock > 0, "the hall is stocked");
  const need = (id: string) => B.needs().find((n: any) => n.id === id)!;
  assert.ok(need("water").ok && need("fire").ok && need("beds").ok, JSON.stringify(B.needs()));
  assert.ok(!need("watch").ok && !need("physic").ok);

  // ---- waking people ----
  const wake = async (id: string) => {
    const T = B.ground(1, 6)!;
    const P: any = world.spawn<any>(TW.SLEEPER_POD, T).fill(id);
    me.forceMove(T);
    await P.wake(me);
    return P;
  };
  for (const id of ["wenna", "jory", "rosalind", "marguerite"]) assert.equal((await wake(id)).who, null, `${id} is up`);
  assert.equal(B.folk().length, 4);
  assert.ok((await wake("dob")).who, "there is no fifth bed");
  assert.match(chat[chat.length - 1], /no bed free/);
  const before = F.standings.settlers.influence;
  await step(20);
  assert.equal(B.stage, 2, "a hamlet");
  assert.ok(F.standings.settlers.influence > before + 29, "and paid for");
  assert.ok(need("watch").ok, "Marguerite is on the gate");

  // ---- left to themselves for a quarter of an hour ----
  B.store("larder")!.stock = 24;
  await step(900);
  assert.ok(B.plots().length >= 2, `Wenna has dug (${B.plots().length})`);
  assert.ok(B.decor().length >= 2, `Jory has built (${B.decor().length})`);
  assert.ok(B.store("larder")!.stock > 5, `they aren't starving (${B.store("larder")!.stock})`);
  assert.equal(B.folk().length, 4, "nobody has left");
  assert.ok(B.folk().every((P) => Math.max(Math.abs(P.x - B.x), Math.abs(P.y - B.y)) <= TW.BOUNDS + 5), "or wandered off");
  assert.ok(B.heart > 60, `in good heart (${B.heart})`);

  // ---- a crated work goes up under somebody's own feet ----
  const WK = await import("../src/game/frontier/works");
  const plot = [...world.turfsInRange(M, 5)].find((T) => Math.max(Math.abs(T.x - M.x), Math.abs(T.y - M.y)) >= 2 && T.isType("/turf/open") && !T.isType("/turf/open/water") && !T.isBlocked())!;
  me.forceMove(plot);
  const C: any = world.spawn(`${WK.WORK_CASE}/beacon`, me.getTurf());
  await C.build(me);
  assert.ok(C.destroyed && WK.worksAt(M).length === 1, `a beacon by the marker: ${chat[chat.length - 1]}`);

  // ---- the stores take things by hand ----
  const H = B.store("hearth")!;
  H.stock = 0;
  const wood: any = world.spawn("/obj/item/stack/sheet/mineral/wood", me.getTurf());
  wood.amount = 20;
  await H.attackBy(wood, me);
  assert.equal(H.stock, 20);
  const chicken: any = world.spawn("/obj/item/reagent_containers/food/snacks/meat/slab", me.getTurf());
  const had = B.store("larder")!.stock;
  await B.store("larder")!.attackBy(chicken, me);
  assert.ok(B.store("larder")!.stock > had && chicken.destroyed, "food goes in the larder");

  // ---- other trades, the window, the alarm ----
  const wenna = B.folk().find((P) => P.who.id === "wenna")!;
  assert.ok(await B.uiAct(me, "trade", { id: wenna.id, trade: "miner" }));
  assert.equal(wenna.trade, "miner");
  assert.ok(wenna.pace < 0.9, "she is slower at that");
  const ui: any = B.uiData(me);
  assert.equal(ui.folk.length, 4);
  assert.match(ui.next, /Village/);
  await B.uiAct(me, "alarm", {});
  await step(60);
  assert.ok(B.folk().filter((P) => P.trade !== "watch" && !P.getTurf()!.area.outdoors).length >= 2, "indoors");
  await B.uiAct(me, "alarm", {});

  // ---- nothing to eat, no fire, and in the end one of them goes back to bed ----
  M.holder = "lizard";
  const poor = F.standings.settlers.influence;
  await step(20);
  assert.equal(F.standings.settlers.influence, poor, "somebody else's flag pays us nothing");
  for (const P of B.folk()) P.trade = "miner";
  for (let i = 0; i < 60 && B.folk().length === 4; i++) {
    for (const k of ["larder", "hearth"] as const) B.store(k)!.stock = 0;
    for (const P of B.folk()) P.revive?.(true);
    for (const b of B.beds()) if (i === 0) b.qdel();
    await step(30);
  }
  assert.ok(B.folk().length < 4, `somebody has had enough (${B.heart})`);
  assert.ok([...world.instancesOf(TW.SleeperPod)].filter((x) => x.who && Math.abs(x.x - B.x) < 10).length >= 2, "and is in a pod by the bell");
  assert.ok(initial(TW.BELL, "name"));
});
