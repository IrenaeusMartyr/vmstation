// Machines in crates, a research web to a crew, and the trades people bring aboard (docs/2026-12-21-frontier.md)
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

test("trades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { fireTimers } = await import("../src/engine/datum");
  const { Mind } = await import("../src/game/mind");
  const { hasTrade } = await import("../src/game/mind");
  const Y = await import("../src/game/frontier/systems");
  const O = await import("../src/game/frontier/outfitters");
  const T = await import("../src/game/frontier/trade");
  const C = await import("../src/game/frontier/callings");
  const F = await import("../src/game/frontier/factions");
  const W = await import("../src/game/frontier/webs");
  const { SSresearch } = await import("../src/game/research/techweb");
  settings.game.frontierRivals = false;
  await bootGame();
  const run = async (ds: number) => { for (let i = 0; i < ds; i += 10) { world.time += 10; fireTimers(world.time); await null; } };
  const nt = Y.shipsOfFaction("nanotrasen").find((s) => s.spec.flagship)!;
  const pad = T.padsOf(nt)[0].getTurf()!;
  const somebody = (name: string, f: any, at = pad): any => {
    const H: any = world.spawn("/mob/living/carbon/human", at, {});
    H.name = H.realName = name;
    H.mind = new Mind(name);
    H.mind.current = H;
    H.chat = [];
    H.toChat = (s: string) => void H.chat.push(s);
    F.enlist(H.mind, f);
    return H;
  };

  // ---- every machine there is comes out of its crate, whole, and belongs to whoever opened it ----
  const all = [...O.machines().values()];
  assert.ok(all.length > 150, `${all.length} machines`);
  assert.ok(new Set(all.map((m) => m.group)).size >= 8);
  const floor = [...nt.S.shuttle.turfs()].find((t: any) => t.isType("/turf/open") && !t.contents.length && [1, 2].every((d) => { const X = world.turfAt(t.x + d, t.y, t.z); return X && !X.density && !X.contents.some((A) => A.density); }))!;
  assert.ok(floor, "there is room aboard for something");
  const bad: string[] = [];
  for (const m of all) {
    const crate = O.crated(m.type, floor);
    assert.equal(crate.blocked(floor), null, `${m.name}: ${crate.blocked(floor)}`);
    try {
      const A: any = crate.setUp(floor, "nanotrasen");
      if (A.destroyed || !crate.destroyed) bad.push(`${m.name} isn't there`);
      if (A.reqAccess?.length) bad.push(`${m.name} is locked`);
    } catch (e: any) {
      bad.push(`${m.name}: ${e.message}`);
    }
    for (const t of [floor, world.turfAt(floor.x + 1, floor.y, floor.z)!]) for (const A of [...t.contents] as any[]) if (!A.destroyed && A.isType("/obj")) A.qdel();
  }
  assert.deepEqual(bad, []);

  // ---- a crew's research is its own ----
  const lathe: any = O.crated("/obj/machinery/rnd/production/protolathe", floor).setUp(floor, "nanotrasen");
  assert.equal(lathe.hostResearch, W.webOf("nanotrasen"));
  const before = { ...W.webOf("nanotrasen").researchPoints };
  W.webHooks.learnt("nanotrasen", 10);
  assert.notDeepEqual(W.webOf("nanotrasen").researchPoints, before, "data is worth points");
  assert.notEqual(W.webOf("nanotrasen"), W.webOf("lizard"));
  const node = [...W.webOf("nanotrasen").availableNodes.keys()].find((id) => !W.webOf("nanotrasen").researchedNodes.has(id))!;
  W.webOf("nanotrasen").researchNodeId(node, true);
  assert.ok(W.webOf("nanotrasen").researchedNodes.has(node) && !W.webOf("lizard").researchedNodes.has(node) && !SSresearch.scienceTech.researchedNodes.has(node), "and nobody else's");
  lathe.qdel();

  const { RndServer } = await import("../src/game/research/servers");
  // ---- a server earns for its own crew ----
  for (const S of [...world.instancesOf(RndServer)]) S.qdel();
  const server: any = O.crated("/obj/machinery/rnd/server", floor).setUp(floor, "nanotrasen");
  server.working = true;
  SSresearch.roundRunning = true;
  SSresearch.fire();
  const had = Object.values(W.webOf("nanotrasen").researchPoints)[0], theirs = Object.values(W.webOf("lizard").researchPoints)[0] ?? 0;
  world.time += 100;
  SSresearch.fire();
  assert.ok(Object.values(W.webOf("nanotrasen").researchPoints)[0] > had + 500);
  assert.equal(Object.values(W.webOf("lizard").researchPoints)[0] ?? 0, theirs);
  server.qdel();

  // ---- everybody brings what they were ----
  for (const K of C.CALLINGS) {
    const H = somebody(`bob the ${K.job}`, "nanotrasen");
    C.takeUp(H, "hand", null, K.job);
    assert.ok(hasTrade(H, K.job), K.job);
    const bag = H.held.find((I: any) => I?.name.startsWith("sea bag")) as any;
    assert.ok(bag, `${K.job} has a bag: ${H.chat}`);
    const chits = bag.contents.filter((I: any) => I instanceof C.Chit);
    assert.equal(chits.length, K.chits.length, `${K.job}'s chits are good`);
    assert.ok(bag.contents.length - chits.length >= 4, `${K.job} has a kit: ${bag.contents.map((x: any) => x.name)}`);
    for (const t of Object.keys(K.bag ?? {})) assert.ok(bag.contents.some((x: any) => x.isType(t)), `${K.job}: ${t}`);
    H.qdel();
    bag.qdel();
  }
  const H = somebody("alice", "nanotrasen");
  C.takeUp(H, "surgeon", null, null);
  assert.ok(hasTrade(H, "Medical Doctor"), "a surgeon is a doctor");
  C.takeUp(H, "hand", null, "Chaplain");
  assert.ok(H.mind.isHoly);
  // ---- a chit brings its machine, once ----
  const chit: any = world.spawn(C.CHIT, H);
  chit.goodFor("/obj/machinery/deepfryer");
  chit.attackSelf(H);
  chit.attackSelf(H);
  await run(700);
  const crates = [...nt.S.shuttle.turfs()].flatMap((t) => t.contents).filter((A) => A instanceof O.MachineCrate);
  assert.equal(crates.length, 1, `one crate on the pad: ${H.chat.slice(-2)}`);
  assert.ok(chit.destroyed);
  // two of a trade to a crew
  world.players.clear();
  for (const n of ["b1", "b2", "b3"]) { const X = somebody(n, "nanotrasen"); world.players.add({ mob: X, connected: true, mind: X.mind } as any); C.takeUp(X, "hand", null, "Clown"); if (n === "b3") assert.ok(!hasTrade(X, "Clown")); else assert.ok(hasTrade(X, "Clown")); }
  world.players.clear();
});
