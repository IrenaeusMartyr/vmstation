// The ships' minds and their units (docs/2026-12-21-frontier.md): the station's AI and cyborgs, aboard ship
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

test("the ships' minds", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { fireTimers } = await import("../src/engine/datum");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { AI, Cyborg } = await import("../src/game/mobs/silicon");
  const Y = await import("../src/game/frontier/systems");
  const F = await import("../src/game/frontier/factions");
  const MU = await import("../src/game/frontier/muster");
  const MD = await import("../src/game/frontier/minds");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const run = async (ds: number) => { for (let i = 0; i < ds; i += 10) { world.time += 10; fireTimers(world.time); await null; } };
  const join = (key: string, faction: string, post: string) => {
    const p: any = new Player(key, key, `id_${key}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    p.heard = [];
    p.toChat = (s: string) => void p.heard.push(s);
    p.send = () => {};
    p.sendSound = () => {};
    world.players.add(p);
    MU.musterAction(p, "muster", { faction, post });
    assert.deepEqual(MU.signedAs(p), { faction, post }, p.heard.join());
    return p;
  };
  const all: any[] = [];
  for (const f of F.FACTION_IDS) all.push(join(`mind_${f}`, f, "mind"), join(`unit_${f}`, f, "unit"), join(`cap_${f}`, f, "captain"));
  assert.ok(MU.refusal(all[2], "nanotrasen", "mind"), "one mind to a ship");
  await SSticker.setupRound();
  await run(50);
  assert.equal(SSticker.phase, "playing");
  const of = (key: string): any => all.find((p) => p.userkey === key)!.mob;
  for (const f of F.FACTION_IDS) {
    const A = of(`mind_${f}`), B = of(`unit_${f}`);
    assert.ok(A instanceof AI, `${f}: ${A?.type}`);
    assert.ok(B instanceof Cyborg, `${f}: ${B?.type}`);
    const st = Y.stateAboard(A);
    assert.equal(st?.faction, f, "at home");
    assert.equal(Y.stateAboard(B)?.faction, f);
    assert.equal(F.factionOfMob(A), f);
    assert.equal(B.connectedAi, A, `${f}'s unit answers to ${f}'s mind`);
    assert.equal(A.laws.id, `frontier_${f}`);
    assert.deepEqual(B.laws.inherent, A.laws.inherent, "and has its laws");
    const channel = F.FACTIONS[f].channel;
    assert.ok(Object.keys(A.radio!.channels).includes(channel) && Object.keys(B.radio!.channels).includes(channel), `${f}: ${Object.keys(A.radio!.channels)}`);
    assert.ok(!Object.keys(A.radio!.channels).includes("Security"), "and none of the station's");
  }
  // ---- what it can see and work ----
  const A = of("mind_nanotrasen"), B = of("unit_nanotrasen");
  const nt = Y.stateAboard(A)!, sy = Y.shipsOfFaction("syndicate").find((s) => s.spec.flagship)!;
  const thing = (st: any, type: string): any => [...st.S.shuttle.turfs()].flatMap((T: any) => T.contents).find((x: any) => x.isType(type));
  const ours = thing(nt, "/obj/machinery/computer/ship/sensors"), other = thing(sy, "/obj/machinery/computer/ship/sensors");
  assert.ok(ours && other);
  assert.ok(A.getCameraList().size > 5, `cameras in every room (${A.getCameraList().size})`);
  assert.ok([...A.getCameraList().values()].every((C: any) => Y.stateAboard(C)?.faction === "nanotrasen"), "and only ours");
  A.aiEye.setEyeLoc(ours.getTurf());
  assert.equal(A.aiEye.getTurf(), ours.getTurf(), "it looks round the ship");
  A.aiEye.setEyeLoc(other.getTurf());
  assert.equal(A.aiEye.getTurf(), ours.getTurf(), "and not round theirs");
  assert.ok(A.canInteractWith(ours));
  assert.ok(!A.canInteractWith(other));
  assert.ok(ours.allowed(A) && ours.allowed(B) && !other.allowed(A) && !other.allowed(B), "consoles know whose they are");
  const cutter = Y.cutterOf("nanotrasen")!;
  const far = thing(cutter, "/obj/machinery/computer/ship");
  A.aiEye.setEyeLoc(far.getTurf());
  assert.ok(A.canInteractWith(far) && far.allowed(A), "the cutter is hers too, wherever she is");
  // ---- ashore with a unit ----
  const { sectors } = await import("../src/game/overmap/overmap");
  const z = sectors.get("verdance")!.levels[0];
  const field = [...world.level(z)!.turfs].find((T) => T && !T.density && T.x > 40 && T.y > 40 && !T.isType("/turf/open/water"))!;
  A.aiEye.setEyeLoc(field);
  assert.notEqual(A.aiEye.getTurf(), field, "there is nothing of ours there");
  B.forceMove(field);
  A.aiEye.setEyeLoc(field);
  assert.equal(A.aiEye.getTurf(), field, "it sees by its unit");
  // ---- one that is built serves whoever its brain did ----
  const C: any = world.spawn("/mob/living/silicon/robot", field);
  const cap = of("cap_nanotrasen");
  cap.mind.transferTo(C);
  await run(20);
  assert.equal(C.connectedAi, A);
  assert.ok(!other.allowed(C) && ours.allowed(C));
  A.death?.();
  await run(20);
  assert.ok(all.some((p) => p.heard.some((s: string) => s.includes("stopped answering"))), "everybody hears when she goes quiet");
  void MD;
});
