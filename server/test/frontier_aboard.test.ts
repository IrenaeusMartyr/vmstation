// Trouble aboard (docs/2026-12-21-frontier.md): the station's random events and stowaways on one ship at a time, and turncoats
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

test("trouble aboard", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { fireTimers } = await import("../src/engine/datum");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { Observer } = await import("../src/game/mobs/observer");
  const { GhostRole, processRunningEvents, runningEvents } = await import("../src/game/events/round_event");
  const { onStage, resume, stage } = await import("../src/game/events/stage");
  const { stationName } = await import("../src/game/station_name");
  const { Apc } = await import("../src/game/power/apc");
  const Y = await import("../src/game/frontier/systems");
  const F = await import("../src/game/frontier/factions");
  const MU = await import("../src/game/frontier/muster");
  const AB = await import("../src/game/frontier/aboard");
  const TC = await import("../src/game/frontier/turncoats");
  const { uplinkOf } = await import("../src/game/uplink/uplink");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const run = async (ds: number) => { for (let i = 0; i < ds; i += 10) { world.time += 10; fireTimers(world.time); if (i % 20 === 0) processRunningEvents(); await null; } };
  const join = (key: string) => {
    const p: any = new Player(key, key, `id_${key}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    p.heard = [];
    p.toChat = (s: string) => void p.heard.push(s);
    p.send = p.sendSound = p.playSoundLocal = p.sendFx = p.openWindow = () => {};
    world.players.add(p);
    return p;
  };
  // The other crews first: none may be much bigger than the rest
  for (const f of ["syndicate", "settlers"]) for (const post of ["captain", "chief", "hand"]) MU.musterAction(join(`${f}_${post}`), "muster", { faction: f, post });
  const crew = [["lizard", "captain"], ["lizard", "chief"], ["lizard", "hand"], ["nanotrasen", "mind"], ["nanotrasen", "captain"], ["nanotrasen", "chief"], ["nanotrasen", "engineer"], ["nanotrasen", "surgeon"], ["nanotrasen", "hand"]].map(([faction, post], i) => {
    const p = join(`crew${i}`);
    MU.musterAction(p, "muster", { faction, post });
    assert.ok(MU.signedAs(p), p.heard.join());
    return p;
  });
  // Mapped as the rest of this reads: six of the company's, then two of the Empire's
  crew.push(...crew.splice(0, 3));
  await SSticker.setupRound();
  await run(50);
  const nt = Y.shipsOfFaction("nanotrasen").find((s) => s.spec.flagship)!, lz = Y.shipsOfFaction("lizard").find((s) => s.spec.flagship)!;

  // ---- where it is ----
  const S = AB.stageOf(nt);
  assert.equal(stage(), null);
  assert.equal(onStage(S, stationName), "NTV Perihelion");
  assert.ok(S.floors()!.length > 300 && S.floors()!.every((T) => Y.stateAboard(T) === nt));
  assert.ok(S.areas()!.length > 6);
  assert.ok(crew.slice(0, 6).every((p) => S.has(p.mob)) && !S.has(crew[6].mob));

  // ---- what there is to happen, for this many ----
  const could = (st: any) => new Set(AB.troubles(st).map((T) => T.id));
  assert.ok(could(nt).has("ion_storm") && could(nt).has("anomaly_grav") && !could(nt).has("blob"));
  assert.ok(could(lz).has("grid_check") && !could(lz).has("ion_storm") && !could(lz).has("blob"));

  // ---- somebody dead who wants to be it ----
  let volunteers = 0;
  const cast: any[] = [];
  GhostRole.prototype.getCandidates = async function (this: any) {
    await new Promise((r) => setImmediate(r));
    assert.equal(stage(), null, "nothing is on a stage while the dead are asked");
    const out = [0, 1].map(() => {
      const p = join(`ghost${volunteers++}`);
      p.inLobby = false;
      const O: any = world.spawn("/mob/dead/observer", nt.S.shuttle.turfs()[0]);
      p.setMob(O);
      cast.push(p);
      return p;
    });
    resume(this.stage);
    return out;
  };

  // ---- every one of them, aboard one ship and nowhere else ----
  const failed: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => void failed.push(a.map(String).join(" "));
  const theirs = [...lz.S.shuttle.turfs()].flatMap((T: any) => T.contents).length;
  const lights = [...world.instancesOf(Apc)].filter((A) => Y.stateAboard(A) === lz).map((A: any) => A.failureTimer);
  for (const T of AB.TROUBLES) {
    if (["blob", "portal_storm_syndicate", "portal_storm_narsie", "space_dragon", "abductor", "anomaly_vortex"].includes(T.id)) continue;
    const before = cast.length;
    crew[1].heard.length = 0;
    assert.ok(AB.befall(nt, T.id), T.id);
    await run(100);
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    await run(60);
    assert.equal(stage(), null, `${T.id} leaves the stage as it found it`);
    if (T.ghosts && !["spawn_swarmer", "sentience"].includes(T.id)) {
      const M = cast[before]?.mob, N = cast[before + 1]?.mob;
      const it = [M, N].find((X) => X && !(X instanceof Observer));
      assert.ok(it, `${T.id}: somebody is it`);
      assert.equal(Y.stateAboard(it), nt, `${T.id} is aboard her: ${it?.type}`);
    }
    for (const E of [...runningEvents]) E.kill();
  }
  console.warn = warn;
  assert.deepEqual(failed, []);
  assert.ok(Math.abs([...lz.S.shuttle.turfs()].flatMap((T: any) => T.contents).length - theirs) < 12, "the other ship has none of it");
  assert.deepEqual([...world.instancesOf(Apc)].filter((A) => Y.stateAboard(A) === lz).map((A: any) => A.failureTimer), lights);
  assert.ok(crew[1].heard.every((s: string) => !/the station/i.test(s)), "and it is called a ship");

  // ---- a turncoat ----
  const H = crew[7].mob, was = F.standings.nanotrasen.influence;
  const D: any = TC.turn(H, "turncoat", "nanotrasen");
  assert.ok(D instanceof TC.Turncoat);
  assert.equal(D.objectives.length, 4);
  assert.ok(crew[7].heard.some((s: string) => s.includes("turncoat")));
  const all = (A: any): any[] => A.contents.flatMap((x: any) => [x, ...all(x)]);
  const N = all(H).find((x) => x instanceof TC.TurncoatsNotebook);
  assert.ok(N && D.uplinkItem);
  const consoles = [...lz.S.shuttle.turfs()].flatMap((T: any) => T.contents).filter((x: any) => x.isType("/obj/machinery/computer/ship"));
  const kinds = new Map(consoles.map((x: any) => [x.type, x]));
  assert.ok(kinds.size > TC.COPIES);
  H.doAfter = async () => true;
  const tc = uplinkOf(D.uplinkItem)!.telecrystals;
  for (const C of kinds.values()) N.afterAttack(C, H, true), await run(10);
  assert.equal(N.copied.size, TC.COPIES);
  assert.equal(F.standings.nanotrasen.influence, was + 32);
  assert.equal(uplinkOf(D.uplinkItem)!.telecrystals, tc + 12);
  assert.ok((consoles.find((x: any) => N.copied.has(x.type)) as any).examine(crew[6].mob).join().includes("ink"));
  assert.ok(N.examine(crew[6].mob).join().includes("Nanotrasen"), "and the notebook says whose");
  crew[6].heard.length = 0;
  await run(1900);
  assert.ok(crew[6].heard.some((s: string) => s.includes("with a pen")), "the ship notices in the end");
  assert.ok(D.objectives[1].checkCompletion() && D.objectives[0].checkCompletion());
  assert.ok(D.objectives[3].checkCompletion(), "alive and at large is as good as it gets out here");
});
