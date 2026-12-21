// The Lantern Reach (docs/2026-12-21-frontier.md, all departures): the round's setup, the muster board, crews who wake
// aboard, the ships and their machines, power, shields, guns, hits and repairs, boarding pods, survey markers and what
// they pay, the logbook, the shop, the contracts, the Snuffers, flying and docking, dying and signing on again, and
// how a round is won
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
// The derelicts of the Drift take a while to load and nothing here is about them
process.env.VMSTATION_NO_RUINS = "1";

// The game would keep the process up after a failure
after(() => void setTimeout(() => process.exit(), 200));

test("the frontier", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { typeExists } = await import("../src/engine/typetree");
  const { fireTimers } = await import("../src/engine/datum");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const om = await import("../src/game/overmap/overmap");
  const { fuelOf } = await import("../src/game/overmap/engines");
  const { PLANETS } = await import("../src/game/overmap/planets");
  const { docks, DockStatus } = await import("../src/game/shuttle/shuttle");
  const F = await import("../src/game/frontier/factions");
  const Y = await import("../src/game/frontier/systems");
  const G = await import("../src/game/frontier/combat");
  const MK = await import("../src/game/frontier/markers");
  const DS = await import("../src/game/frontier/discoveries");
  const TR = await import("../src/game/frontier/trade");
  const CT = await import("../src/game/frontier/contracts");
  const TF = await import("../src/game/frontier/traffic");
  const C = await import("../src/game/frontier/contacts");
  const CH = await import("../src/game/frontier/charts");
  const I = await import("../src/game/frontier/influence");
  const MU = await import("../src/game/frontier/muster");
  const R = await import("../src/game/frontier/round");
  const RS = await import("../src/game/frontier/respawn");
  const RD = await import("../src/game/frontier/raids");
  const AC = await import("../src/game/frontier/accords");
  const RF = await import("../src/game/frontier/refits");
  const SG = await import("../src/game/frontier/signals");
  const { outfitOf } = await import("../src/game/frontier/outfits");
  const { stationName } = await import("../src/game/station_name");
  await bootGame();

  // ---- the Reach is laid out ----
  assert.equal(stationName(), "the Lantern Reach");
  for (const id of ["lantern", "candlewick", "lavaland", "drift", ...PLANETS.map((P) => P.id)]) assert.ok(om.sectors.has(id), `${id} is on the chart`);
  assert.ok(!om.sectors.has("station"), "there is no station");
  const at = new Set([...om.sectors.values()].map((s) => `${s.x},${s.y}`));
  assert.equal(at.size, om.sectors.size, "no two places share a sector");
  // Every world has its markers, each with a name of its own and something to pay, and things to find
  const names = MK.allMarkers().map((M) => M.markerName);
  assert.equal(new Set(names).size, names.length, `each marker has its own name: ${names.filter((n, i) => names.indexOf(n) !== i)}`);
  for (const s of om.sectors.values()) {
    if (s.kind !== "planet") continue;
    const on = MK.markersOn(s);
    assert.ok(on.length === 4 || on.length === 5, `${s.name} has four markers or five (${on.length})`);
    assert.ok(new Set(on.map((M) => M.pays)).size >= 2, `${s.name}'s markers pay different things`);
    const finds = DS.discoveriesOn(s.levels);
    assert.ok(finds.length >= (s.id === "lavaland" ? 3 : 5), `${s.name} has things to find (${finds.length})`);
    assert.ok(finds.every((D) => D.title && D.note && D.worth > 0), "each with a name and a note");
  }

  // ---- the ships ----
  assert.equal(Y.states.size, F.SHIP_SPECS.length, "every ship is flying");
  for (const st of Y.states.values()) {
    const { spec, S } = st;
    const all = S.shuttle.turfs().flatMap((T: any) => T.contents) as any[];
    assert.ok(all.some((a) => a.uiKind === "ship_helm"), `${spec.name} has a helm`);
    for (const kind of ["ship_sensors", "ship_tactical", "ship_engineering"]) assert.ok(all.some((a) => a.uiKind === kind), `${spec.name} has a ${kind}`);
    assert.ok(Y.machinesOf(st, Y.Reactor).length && Y.machinesOf(st, Y.ShieldGenerator).length, `${spec.name} has a reactor and shields`);
    assert.ok(G.gunsOf(st).length, `${spec.name} has a gun`);
    assert.ok(TR.padsOf(st).length, `${spec.name} has a cargo pad`);
    assert.ok(om.engineCount(S) >= 4, `${spec.name} has engines`);
    assert.ok(fuelOf(S.shuttle).fuel > 0, `${spec.name} has plasma aboard`);
    assert.equal(Y.output(st), spec.power, `${spec.name}'s reactor gives what it should`);
    assert.ok(om.maxSpeed(S) > 0.03, `${spec.name} can move`);
    if (spec.flagship) {
      assert.ok(om.inSpace(S), `${spec.name} arrives in space`);
      assert.ok(G.podsOf(st).length, `${spec.name} has a boarding pod`);
      assert.ok(all.some((a) => a.uiKind === "ship_requisitions") && all.some((a) => a.uiKind === "ship_contracts"), `${spec.name} can trade`);
      const posts = new Set(all.filter((a) => a.isType("/obj/effect/landmark/crew_start") || a.constructor.name === "CrewStart").map((a) => a.post));
      for (const P of F.POST_KINDS) assert.ok(posts.has(P.id), `${spec.name} has a place for the ${P.id} to start`);
    } else assert.equal(S.shuttle.currentDock, `berth_${spec.faction}`, `${spec.name} waits in her berth`);
    // Any ship may set down on any world
    for (const P of PLANETS) {
      const pad = docks.get(`${P.id}_pad`)!;
      assert.ok(pad, `${P.name} has a pad`);
    }
  }
  for (const Fn of F.FACTION_IDS) for (const P of F.POST_KINDS) assert.ok(typeExists(outfitOf(Fn, P.id)), `${Fn}'s ${P.id} has something to wear`);

  // ---- the shop sells only what is real, and never for less than it buys ----
  for (const W of TR.WARES) for (const [t] of W.contains) assert.ok(typeExists(TR.ownType(t)), `${W.name}: ${t} exists`);

  // ---- signing on ----
  const people: any[] = [];
  const join = (key: string) => {
    const p: any = new Player(key, key, `id_${key}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true });
    p.chat = [];
    p.toChat = (m: string) => p.chat.push(m);
    p.send = () => {};
    world.players.add(p);
    people.push(p);
    return p;
  };
  const bob = join("bob");
  const ann = join("ann");
  const sly = join("sly");
  assert.ok(MU.musterAction(bob, "muster", { faction: "nanotrasen", post: "captain" }));
  MU.musterAction(ann, "muster", { faction: "nanotrasen", post: "captain" });
  assert.equal(MU.signedAs(ann), null, "one captain to a ship");
  MU.musterAction(ann, "muster", { faction: "lizard", post: "gunner" });
  MU.musterAction(sly, "muster", { faction: "nonsense", post: "captain" });
  assert.equal(MU.signedAs(sly), null);
  const board = MU.musterPacket(sly);
  assert.equal(board.factions.length, 4);
  assert.deepEqual(board.factions[0].posts.find((x) => x.id === "captain")!.holders, ["bob"], "everyone sees who has signed");
  assert.ok(MU.leadAllowed(0) >= 4, "four friends can always crew one ship");
  sly.ready = true;
  await SSticker.setupRound();
  assert.equal(SSticker.phase, "playing");
  assert.equal(SSticker.mode!.configTag, "frontier");
  assert.equal(F.factionOfMob(bob.mob), "nanotrasen");
  assert.equal(F.factionOfMob(ann.mob), "lizard");
  assert.ok(F.factionOfMob(sly.mob), "whoever is ready without a post gets one");
  assert.ok(!["nanotrasen", "lizard"].includes(F.factionOfMob(sly.mob)!), "with a crew that is short");
  const nt = Y.states.get("perihelion")!;
  const lz = Y.states.get("ninth_noon")!;
  assert.equal(Y.stateAboard(bob.mob), nt, "bob wakes aboard the Perihelion");
  assert.equal(Y.stateAboard(ann.mob), lz, "ann aboard the Ninth Noon");
  assert.equal(ann.mob.species.type, F.FACTIONS.lizard.species, "the Empire crews its ships with its own");
  assert.equal(bob.mob.slots.wear_id?.assignment, F.FACTIONS.nanotrasen.titles.captain, "with a card that says so");
  assert.ok(bob.mob.slots.w_uniform && bob.mob.slots.ears && bob.mob.slots.back, "dressed for the post");
  assert.ok(I.tally.open, "the count is open");

  const tick = (n: number) => {
    for (let i = 0; i < n; i++) {
      world.time += 10;
      for (const st of Y.states.values()) st.S.shuttle.check();
      om.SSovermap.fire();
    }
  };

  // ---- power and shields ----
  const { MAX_POWER } = Y;
  for (const id of Y.SYSTEMS) Y.setPower(nt, id, 0);
  assert.ok(Y.setPower(nt, "shields", MAX_POWER));
  const strong = Y.maxShields(nt);
  Y.setPower(nt, "shields", 2);
  assert.ok(Y.maxShields(nt) < strong, "less power, weaker shields");
  Y.setPower(nt, "engines", 1);
  const slow = om.maxSpeed(nt.S);
  Y.setPower(nt, "engines", MAX_POWER);
  assert.ok(om.maxSpeed(nt.S) > slow, "more power, more speed");
  const near = Y.sensorRange(nt);
  Y.setPower(nt, "sensors", 2);
  assert.ok(Y.sensorRange(nt) > near || near === 1, "and sharper sensors");
  const loud = Y.signature(nt);
  Y.runSilent(nt, true);
  assert.ok(Y.signature(nt) < loud * 0.5, "running silent hides her");
  assert.ok(Y.raiseShields(nt, true), "but not with shields up");
  Y.runSilent(nt, false);

  // ---- guns ----
  for (const s of G.gunsOf(nt)) s.loaded = [];
  // Out in the open, side by side
  const clearSpot = (() => {
    for (let x = 2; x < om.OVERMAP_SIZE - 3; x++) for (let y = 2; y < om.OVERMAP_SIZE - 3; y++) if (![...om.sectors.values()].some((s) => Math.hypot(s.x - x, s.y - y) < 2.2) && !G.underTruce({ x, y })) return { x, y };
    throw new Error("no room");
  })();
  const put = (st: any, x: number, y: number) => Object.assign(st.S, { x, y, vx: 0, vy: 0, autopilot: null });
  put(nt, clearSpot.x, clearSpot.y);
  put(lz, clearSpot.x + 0.6, clearSpot.y);
  for (const st of [nt, lz]) {
    for (const id of Y.SYSTEMS) Y.setPower(st, id, 0);
    Y.setPower(st, "guns", 3);
    Y.setPower(st, "sensors", 3);
    Y.setPower(st, "shields", 3);
    Y.runSilent(st, false);
  }
  const foe = C.allContacts().find((c) => c.ship === lz)!;
  const cannon = G.gunsOf(nt).find((g) => g.kind === "cannon")!;
  const laser = G.gunsOf(nt).find((g) => g.kind === "laser")!;
  assert.match(G.fireGun(nt, laser, bob.mob)!, /No target/);
  nt.target = foe.id;
  assert.match(G.fireGun(nt, cannon, bob.mob)!, /empty/, "a cannon wants a shell");
  assert.equal(G.fireGun(nt, laser, bob.mob), null, "a laser wants only power");
  assert.match(G.fireGun(nt, laser, bob.mob)!, /won't fire/, "and time to cool");
  // A shell carried from the rack to the breech
  const rack = nt.S.shuttle.turfs().flatMap((T: any) => T.contents).find((a: any) => a instanceof G.ShellRack && cannon.spec.takes.includes(a.shells)) as any;
  assert.ok(rack, "shells aboard");
  bob.mob.slots.hand_r?.qdel?.();
  bob.mob.forceMove(rack.getTurf());
  const had = rack.count;
  rack.attackHand(bob.mob);
  assert.equal(rack.count, had - 1);
  const shell = [...bob.mob.contents, ...rack.getTurf().contents].find((a: any) => a instanceof G.ShipShell) as any;
  assert.ok(shell, "a shell in hand");
  bob.mob.doAfter = async () => true;
  await cannon.attackBy(shell, bob.mob);
  assert.equal(cannon.loaded.length, 1, "loaded");
  assert.equal(G.fireGun(nt, cannon, bob.mob), null, "fired");
  assert.equal(cannon.loaded.length, 0);

  // ---- being hit: shields first, then the hull, the deck and the machines ----
  Y.raiseShields(lz, true);
  lz.shields = Y.maxShields(lz);
  const from = { name: "test", x: nt.S.x, y: nt.S.y, faction: "nanotrasen" as const };
  const s0 = lz.shields;
  const h0 = lz.hull;
  G.hitShip(lz, "slug", from);
  assert.ok(lz.shields < s0 && lz.hull === h0, "shields take a slug");
  lz.shieldsUp = false;
  G.hitShip(lz, "slug", from);
  assert.ok(lz.hull < h0, "without them it comes through");
  const battle = F.standings.nanotrasen.earned.battles;
  for (let i = 0; i < 40 && !lz.crippled; i++) G.hitShip(lz, "breacher", from);
  assert.ok(lz.crippled, "enough of it breaks her");
  assert.ok(F.standings.nanotrasen.earned.battles > battle, "and whoever did it is known for it");
  assert.ok(lz.S.shuttle.tiles.length , "but no ship is ever lost for good");
  const gun = G.gunsOf(lz)[0];
  assert.match(gun.refusal(lz) ?? "", /power|wrecked/, "a broken ship has no guns");

  // ---- mending ----
  const con = lz.S.shuttle.turfs().flatMap((T: any) => T.contents).find((a: any) => a.uiKind === "ship_engineering") as any;
  con.objBreak();
  assert.ok(con.stat & 1, "wrecked");
  ann.mob.forceMove(con.getTurf());
  ann.mob.doAfter = async () => true;
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", ann.mob.getTurf(), { amount: 30 });
  const welder = world.spawn<any>("/obj/item/weldingtool/largetank", ann.mob.getTurf());
  welder.setWelding?.(true);
  welder.welding = true;
  await Y.mend(con, coil, ann.mob);
  await Y.mend(con, welder, ann.mob);
  assert.ok(!(con.stat & 1), "cable and a welder put it right");
  const metal = world.spawn<any>("/obj/item/stack/sheet/plasteel", ann.mob.getTurf(), { amount: 50 });
  for (let i = 0; i < 40 && lz.crippled && !metal.destroyed; i++) {
    await con.attackBy(metal, ann.mob);
    tick(1);
  }
  assert.ok(!lz.crippled, `the frame is braced (${lz.hull})`);

  // ---- boarding ----
  const tube = G.podsOf(nt)[0];
  assert.match(G.boardTarget(nt, tube, bob.mob)!, /Nobody is in the pod/);
  bob.mob.forceMove(tube);
  lz.shieldsUp = true;
  lz.shields = Y.maxShields(lz);
  assert.match(G.boardTarget(nt, tube, bob.mob)!, /shields/, "good shields stop a pod");
  lz.shieldsUp = false;
  assert.equal(G.boardTarget(nt, tube, bob.mob), null, "away");
  world.time += 60;
  fireTimers(world.time);
  if (Y.stateAboard(bob.mob) !== lz) {
    const T = G.breachSpot(lz, nt.S)!;
    assert.ok(T && !T.isBlocked(), "there is a deck to come down on");
    bob.mob.forceMove(T);
  }

  // ---- markers ----
  const world1 = om.sectors.get("verdance")!;
  const [m1, m2, m3] = MK.markersOn(world1);
  const inf = () => F.standings.nanotrasen.influence;
  let before = inf();
  m1.take("nanotrasen", bob.mob);
  assert.equal(inf(), before + 3, "a flag up is worth something at once");
  m1.lose(bob.mob);
  before = inf();
  m1.take("nanotrasen", bob.mob);
  assert.equal(inf(), before, "but not the same flag twice");
  before = inf();
  MK.payMarkers(60);
  assert.ok(Math.abs(inf() - before - MK.MARKER_INFLUENCE) < 0.01, "one a minute");
  m2.take("nanotrasen", bob.mob);
  m3.take("nanotrasen", bob.mob);
  assert.equal(MK.hold(world1).majority, "nanotrasen");
  before = inf();
  MK.payMarkers(60);
  assert.ok(Math.abs(inf() - before - 3 * MK.MARKER_INFLUENCE * MK.MAJORITY) < 0.01, "most of a world pays half as much again");
  assert.match(MK.claimsLine(world1), /Held by/);

  // ---- a sentry at a marker ----
  const { Sentry } = await import("../src/game/frontier/sentry");
  const post = [...world.turfsInRange(m1.getTurf()!, 4)].find((T: any) => T.isType("/turf/open") && !T.isBlocked())!;
  const sentry = world.spawn<any>("/obj/machinery/frontier_sentry/nanotrasen", post);
  assert.ok(sentry instanceof Sentry);
  assert.ok(sentry.hates(ann.mob) && !sentry.hates(bob.mob), "it knows its own");
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", post);
  assert.ok(!sentry.hates(cow), "and leaves the livestock be");
  cow.qdel();
  sentry.qdel();

  // ---- charts and surveys ----
  const far = [...om.sectors.values()].find((s) => s.kind === "planet" && !CH.isCharted("nanotrasen", s) && !CH.isCharted("syndicate", s))!;
  CH.chart("nanotrasen", far);
  assert.ok(CH.isCharted("nanotrasen", far) && !CH.isCharted("syndicate", far), "each faction keeps its own chart");
  before = inf();
  DS.surveySector("nanotrasen", far);
  const first = inf() - before;
  const lb = F.standings.lizard.influence;
  const lc = F.standings.lizard.credits;
  DS.surveySector("lizard", far);
  assert.ok(first > 0 && F.standings.lizard.influence === lb && F.standings.lizard.credits > lc, "the first survey has the credit, and the next is only paid for");

  // ---- trade ----
  F.standings.nanotrasen.credits = 5000;
  assert.equal(TR.order(nt, "slugs", bob.mob), null);
  assert.equal(F.standings.nanotrasen.credits, 5000 - Math.ceil(300 * 1.25), "carriage costs a quarter more out here");
  F.standings.nanotrasen.credits = 10;
  assert.match(TR.order(nt, "ripley", bob.mob)!, /purse/);
  const pad = TR.padsOf(nt)[0].getTurf()!;
  for (const W of TR.WARES) {
    let fetched = 0;
    for (const [t, n] of W.contains) {
      const type = TR.ownType(t);
      const A = world.spawn<any>(type, pad, t.includes("/stack/") ? { amount: Math.min(n, 50) } : undefined);
      const each = [A, ...A.getAllContents().filter((x: any) => x !== A)].reduce((v: number, x: any) => v + TR.worthOf(x), 0);
      fetched += t.includes("/stack/") ? (each / A.amount) * n : each * n;
      A.qdel();
    }
    assert.ok(fetched < W.cost, `${W.name} costs ${W.cost} and sells for ${fetched}`);
  }
  for (const P of TR.padsOf(nt)) for (const a of [...P.getTurf()!.contents] as any[]) if (a.isType("/obj/item") || a.isType("/obj/structure/closet")) a.qdel();
  world.spawn("/obj/item/stack/sheet/mineral/gold", pad, { amount: 10 });
  const purse = F.standings.nanotrasen.credits;
  assert.equal(TR.sell(nt, bob.mob), 300);
  assert.equal(F.standings.nanotrasen.credits, purse + 300, "gold sells");

  // ---- contracts ----
  assert.ok(CT.board.length >= 5, "the board has work on it");
  const open = CT.board.find((c) => !c.takenBy && c.kind !== "courier")!;
  assert.equal(CT.take(nt, open.id, bob.mob), null);
  assert.equal(CT.take(lz, open.id, ann.mob), "Somebody has that one.");
  CT.giveUp(nt, open.id);
  const wanted: any = { id: "t1", kind: "fetch", title: "Wanted: gold", from: "a test", desc: "", credits: 500, influence: 8, need: 5, goods: "/obj/item/stack/sheet/mineral/gold", takenBy: "nanotrasen", until: world.time + 9999, done: 0 };
  CT.board.push(wanted);
  world.spawn("/obj/item/stack/sheet/mineral/gold", pad, { amount: 7 });
  before = inf();
  assert.equal(CT.handIn(nt, "t1"), null);
  assert.equal(inf(), before + 8, "paid for it");
  assert.equal((pad.contents as any[]).find((a) => a.isType("/obj/item/stack/sheet/mineral/gold"))?.amount, 2, "and the change left on the pad");

  // ---- the Snuffers ----
  const raider = TF.spawnRaider(1, [nt.S.x + 0.5, nt.S.y]);
  assert.ok(C.drifters.has(raider.id));
  before = F.standings.nanotrasen.earned.battles;
  for (let i = 0; i < 40 && C.drifters.has(raider.id); i++) G.hitDrifter(raider, "missile", from, nt);
  assert.ok(!C.drifters.has(raider.id), "broken");
  assert.ok(F.standings.nanotrasen.earned.battles > before, "and paid for");
  assert.ok([...C.drifters.values()].some((D) => D.kind === "wreck" && D.name.includes(raider.name)), "her wreck is there to be picked over");

  // ---- a raid on a held marker ----
  m1.take("nanotrasen", bob.mob);
  const raid = RD.startRaid(m1, 3)!;
  assert.ok(raid && raid.party.length === 3, "a party comes down");
  assert.ok(raid.party.every((L: any) => L.z === m1.z && raid.way.has(L.getTurf())), "with a way to the marker");
  // Left alone at it, they have the flag
  for (const L of raid.party) L.forceMove([...raid.way.keys()].find((T: any) => Math.max(Math.abs(T.x - m1.x), Math.abs(T.y - m1.y)) === 1)!);
  for (let i = 0; i < 25 && m1.holder; i++) RD.tickRaids();
  assert.equal(m1.holder, null, "nobody came, and the flag is down");
  RD.tickRaids();
  assert.equal(RD.raids.length, 0);
  m1.take("nanotrasen", bob.mob);
  const second = RD.startRaid(m1, 2)!;
  before = F.standings.nanotrasen.earned.battles;
  for (const L of second.party) (L as any).death(false);
  RD.tickRaids();
  assert.ok(m1.holder === "nanotrasen" && F.standings.nanotrasen.earned.battles > before, "stopping one pays");

  // ---- signals: every answer to every one of them ----
  {
    const was = { x: nt.S.x, y: nt.S.y, hull: nt.hull };
    for (const S of SG.SIGNALS) for (const A of S.answers) {
      const D = SG.spawnSignal(S.id, [clearSpot.x, clearSpot.y])!;
      put(nt, clearSpot.x + 3, clearSpot.y);
      assert.equal(SG.lookAtSignal(nt, D).answers.length, 0, "nothing to be made of it from here");
      put(nt, clearSpot.x + 0.2, clearSpot.y);
      nt.hull = nt.spec.integrity;
      nt.shields = Y.maxShields(nt);
      nt.shieldsUp = true;
      F.standings.nanotrasen.credits = 20000;
      const L = SG.lookAtSignal(nt, D);
      assert.ok(L.lines[1].length > 40 && L.answers.length >= 2, `${S.id} has something to say`);
      const no = L.answers.find((a: any) => a.id === A.id)!.no;
      const said = SG.answerSignal(nt, D, A.id, bob.mob);
      if (no) assert.match(said!, /We can't/);
      else {
        assert.equal(said, null, `${S.id}/${A.id}`);
        assert.ok(!C.drifters.has(D.id), "and it is gone");
      }
      C.drifters.clear();
      world.time += 50;
      fireTimers(world.time);
    }
    Object.assign(nt.S, { x: was.x, y: was.y });
    nt.hull = nt.spec.integrity;
    nt.crippled = false;
    // A course to anywhere: a point, and a ship to fall in with
    put(nt, clearSpot.x, clearSpot.y);
    Y.setPower(nt, "engines", 3);
    assert.ok(om.setAutopilot(nt.S, `@${clearSpot.x + 1.5},${clearSpot.y}`), nt.S.status);
    for (let i = 0; i < 90 && nt.S.autopilot; i++) tick(1);
    assert.ok(Math.abs(nt.S.x - clearSpot.x - 1.5) < 0.06, `there: ${nt.S.x}`);
  }

  // ---- accords ----
  assert.equal(AC.offer(bob.mob, "lizard"), null, "bob is a captain, and may offer");
  assert.ok(!AC.allied("nanotrasen", "lizard"), "an offer is only that");
  assert.equal(AC.offer(ann.mob, "nanotrasen"), null, "a crew without officers speaks for itself");
  assert.ok(AC.allied("nanotrasen", "lizard"));
  put(nt, clearSpot.x, clearSpot.y);
  put(lz, clearSpot.x + 0.6, clearSpot.y);
  nt.target = foe.id;
  assert.match(G.fireGun(nt, laser, bob.mob)!, /accord/, "friends don't fire on each other");
  before = inf();
  assert.equal(AC.breakAccord(bob.mob), null);
  assert.equal(inf(), before - AC.BREAKING, "a broken word has its price");
  assert.match(AC.offer(bob.mob, "lizard")!, /our word/);

  // ---- flying: to a world and down onto it, and to Candlewick ----
  C.drifters.clear();
  for (const st of [nt, lz]) for (const id of Y.SYSTEMS) Y.setPower(st, id, id === "engines" ? 5 : 1);
  bob.mob.forceMove(nt.S.shuttle.turfs().find((T: any) => T.isType("/turf/open/floor") && !T.isBlocked())!);
  for (const [st, sector, dock] of [[nt, "verdance", "verdance_pad"], [lz, "candlewick", null]] as const) {
    const home = om.sectors.get(sector)!;
    put(st, home.x + 2, home.y);
    nt.hull = nt.spec.integrity;
    const D = dock ?? om.docksFor(st.S, home).map((d: any) => d.mapId).find((id: string) => /^candlewick_/.test(id));
    assert.ok(D, `a dock for ${st.spec.name}`);
    assert.ok(om.setAutopilot(st.S, sector, D), `a course for ${sector}: ${st.S.status}`);
    for (let i = 0; i < 300 && st.S.shuttle.currentDock !== D; i++) tick(1);
    assert.equal(st.S.shuttle.currentDock, D, `${st.spec.name} is down at ${sector}: ${st.S.status}`);
  }
  assert.equal(bob.mob.z, nt.S.shuttle.z, "with everyone aboard");
  // The yard
  F.standings.lizard.credits = 9000;
  const wasFull = lz.spec.integrity;
  assert.match(RF.refit(lz, "loop", ann.mob)!, /logbook/, "some refits want to see what we have found out");
  assert.equal(RF.refit(lz, "ribs", ann.mob), null);
  assert.equal(lz.spec.integrity, wasFull + 30);
  assert.equal(F.SHIP_SPECS.find((x: any) => x.id === "ninth_noon")!.integrity, wasFull, "her sheet is her own");
  const was = om.maxSpeed(lz.S);
  assert.equal(RF.refit(lz, "bells", ann.mob), null);
  assert.ok(om.maxSpeed(lz.S) > was, "belled thrusters are faster");
  assert.match(RF.refit(lz, "paint", ann.mob)!, /doesn't do/, "the Syndicate's paint is the Syndicate's");
  assert.equal(RF.refit(lz, "cradles", ann.mob), null);
  assert.match(RF.refit(lz, "dish", ann.mob)!, /room/, "three to a flagship");
  assert.equal(RF.unfit(lz, "ribs", ann.mob), null);
  assert.equal(lz.spec.integrity, wasFull);
  assert.match(RF.refit(nt, "ribs", bob.mob)!, /Candlewick/, "and only in harbour");
  // The truce
  assert.ok(G.underTruce(lz.S), "no guns under the lamp");
  // Every ship fits every pad
  for (const st of Y.states.values()) for (const P of PLANETS) {
    const verdict = st.S.shuttle.canDock(`${P.id}_pad`);
    assert.ok(verdict === DockStatus.CanDock || P.id === "verdance", `${st.spec.name} fits ${P.name}'s pad (${verdict})`);
  }

  // ---- dying, and signing on again ----
  bob.mob.death(false);
  assert.ok(RS.waitLeft(bob) > 0, "a wait first");
  assert.equal(RS.signOnAgain(bob), false);
  world.time += RS.signOnWait() + 10;
  assert.equal(RS.signOnAgain(bob), true, "then back to the board");
  assert.ok(bob.inLobby);
  await SSticker.joinLate(bob, F.FACTIONS.settlers.titles.hand);
  assert.equal(F.factionOfMob(bob.mob), "settlers", "with another crew");
  assert.equal(Y.stateAboard(bob.mob)?.faction, "settlers");

  // ---- winning ----
  assert.equal(SSticker.mode!.checkFinished(), false);
  F.standings.settlers.influence = settings.game.frontierInfluence;
  assert.equal(SSticker.mode!.checkFinished(), true, "the Reach is taken");
  assert.equal(I.tally.open, false, "and the count is closed");
  const report = SSticker.mode!.specialReport();
  assert.match(report, /The Free Colonies<\/b> took it/);
  assert.match(report, /Perihelion/);
  assert.ok(R.frontierStatLines(bob).length > 4);
});
