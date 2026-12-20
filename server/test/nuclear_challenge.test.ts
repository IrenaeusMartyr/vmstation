// The Declaration of War and the shuttle console subtypes (nuclear_challenge.dm, syndicate.dm, ferry.dm,
// mine_items.dm): declaring from the base, the bonus split between uplinks, jammed navigation consoles, the shuttle
// held at base and the refuel delay; a moved shuttle forfeiting the challenge; the drop pod one way; the ferry's
// firewall and request; the mining console's warning to head revolutionaries; the syndicate board's state carried through
// a rebuild; the generic console (computer.dm) with no shuttle, the emag and the Close link
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nuclear challenge", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { settings } = await import("../src/config");
  const { SSticker } = await import("../src/game/ticker");
  const { Mind } = await import("../src/game/mind");
  const { NukeOp } = await import("../src/game/antag/nukeops");
  const { spawnUplinkDevice, findSyndicateUplink } = await import("../src/game/uplink/uplink");
  const { syndicateShuttleBoards } = await import("../src/game/shuttle/console");
  const { jamOnWardec } = await import("../src/game/shuttle/docker");
  const { SSblackbox } = await import("../src/game/blackbox");
  await bootGame();

  const base = [...world.getArea("/area/syndicate_mothership").turfs].find((t: any) => !t.density && !t.contents.some((a: any) => a.density))!;
  assert.ok(base, "the syndicate base");
  const said: string[] = [];
  const leader = world.spawn<any>("/mob/living/carbon/human", base);
  leader.realName = "Agent";
  leader.toChat = (m: string) => said.push(m);
  leader.mind = new Mind("agent");
  leader.mind.current = leader;
  leader.mind.addAntagDatum(new NukeOp());
  spawnUplinkDevice("/obj/item/uplink/nuclear", leader, "agent", 25);
  const uplink = findSyndicateUplink(leader.mind)!;
  assert.ok(uplink, "the leader's uplink");
  const tcBefore = uplink.telecrystals;
  const challenge = world.spawn<any>("/obj/item/nuclear_challenge", base);
  const answers = ["Yes", "No"];
  prompts.alert = async () => answers.shift() ?? null;

  // Too few players to bother with
  challenge.attackSelf(leader);
  await new Promise((r) => setImmediate(r));
  assert.equal(said.at(-1), "The enemy crew is too small to be worth declaring war on.");

  // Enough of them: declared, the bonus all to the one uplink, the shuttle held and the refuel delay raised
  Object.defineProperty(world.players, "size", { get: () => 50, configurable: true });
  SSticker.roundStartTime = world.time;
  settings.game.shuttleRefuelDelay = 1200000;
  const board = [...syndicateShuttleBoards()][0];
  assert.ok(board, "a syndicate shuttle console");
  challenge.attackSelf(leader);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.ok(said.at(-1)!.startsWith("You've attracted the attention of powerful forces"), said.at(-1));
  assert.equal(uplink.telecrystals, tcBefore + 280);
  assert.equal(board.challenge, true);
  assert.equal(settings.game.shuttleRefuelDelay, 15000);
  assert.ok(challenge.destroyed);
  assert.equal(SSblackbox.feedbackData("nuclear_challenge_mode"), 1);
  assert.ok([...jamOnWardec].every((D) => D.jammed));

  // The syndicate shuttle stays home for twenty minutes
  const consoles = [...world.instancesOf((await import("../src/game/shuttle/console")).SyndicateShuttleConsole)];
  const syndie = consoles.find((c) => c.type === "/obj/machinery/computer/shuttle/syndicate")!;
  leader.getAccess = () => [150];
  syndie.allowed = () => true;
  syndie.uiAct(leader, "move", { move: "syndicate_ne" });
  assert.ok(said.at(-1)!.startsWith("<span class='warning'>You've issued a combat challenge to the station!"), said.at(-1));
  assert.equal(syndie.board.moved, false);
  syndie.board.challenge = false;
  syndie.uiAct(leader, "move", { move: "syndicate_ne" });
  assert.equal(syndie.board.moved, true);

  // A moved shuttle forfeits any later challenge
  const another = world.spawn<any>("/obj/item/nuclear_challenge", base);
  another.attackSelf(leader);
  await new Promise((r) => setImmediate(r));
  assert.equal(said.at(-1), "The shuttle has already been moved! You have forfeit the right to declare war.");
  delete (world.players as any).size;

  // Silicons outside the Syndicate can't use it
  const borg = world.spawn<any>("/mob/living/silicon/robot", base);
  assert.equal(Object.getPrototypeOf(syndie).allowed.call(syndie, borg), false);

  // The ferry's firewall, and its request reaching the admins once a minute
  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const ferry = world.spawn<any>("/obj/machinery/computer/shuttle/ferry/request", floor);
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const told: string[] = [];
  h.toChat = (m: string) => told.push(m);
  assert.equal(ferry.emagAct(h), false);
  assert.equal(told.at(-1), "<span class='warning'>ferry console's security firewall is far too powerful for you to bypass.</span>");
  // (at world.time 0 the request isn't remembered, so a cooldown needs the clock running)
  world.time = 10000;
  ferry.uiAct(h, "request", {});
  assert.equal(told.at(-1), "<span class='notice'>Your request has been received by CentCom.</span>");
  told.length = 0;
  ferry.uiAct(h, "request", {});
  assert.ok(!told.includes("<span class='notice'>Your request has been received by CentCom.</span>"), "cooling down");

  // The drop pod only leaves from CentCom
  const pod = world.spawn<any>("/obj/machinery/computer/shuttle/syndicate/drop_pod", floor);
  pod.allowed = () => true;
  pod.uiAct(h, "move", { move: "anywhere" });
  assert.equal(told.at(-1), "<span class='warning'>Pods are one way!</span>");

  // The mining console warns a head revolutionary once
  const { HeadRevolutionary } = await import("../src/game/antag/revolution");
  const mining = world.spawn<any>("/obj/machinery/computer/shuttle/mining", floor);
  h.mind = new Mind("rev");
  h.mind.current = h;
  h.mind.addAntagDatum(new HeadRevolutionary());
  mining.attackHand(h);
  assert.equal(told.at(-1), "<span class='warning'>You get a feeling that leaving the station might be a REALLY dumb idea...</span>");
  told.length = 0;
  mining.attackHand(h);
  assert.ok(!told.some((m) => m.includes("REALLY dumb idea")), "only once");

  // The board keeps its state through a rebuild: moved stays moved
  const { deconstructComputer } = await import("../src/game/machinery/construction");
  const syndieTurf = syndie.getTurf()!;
  deconstructComputer(syndie, null);
  syndie.qdel();
  const frame: any = syndieTurf.contents.find((a: any) => a.isType("/obj/structure/frame/computer"))!;
  assert.ok(frame.circuit?.isType("/obj/item/circuitboard/computer/syndicate_shuttle"));
  assert.equal(frame.circuit.board.moved, true, "the loose board remembers");
  assert.ok(syndicateShuttleBoards().has(frame.circuit.board));

  // The generic console: a missing shuttle runtimes in silence, the emag leaves req_one_access, Close closes
  const generic = world.spawn<any>("/obj/machinery/computer/shuttle", floor);
  generic.shuttleId = "no such shuttle";
  told.length = 0;
  generic.uiAct(h, "move", { move: "anywhere" });
  assert.deepEqual(told, [], "nothing said");
  assert.ok(generic.uiData().html.includes("Status: *Missing*"));
  assert.ok(generic.uiData().html.includes("data-act='mach_close'>Close</a>"));
  generic.reqOneAccess = [1];
  generic.emagAct(h);
  assert.deepEqual(generic.reqOneAccess, [1]);
  assert.equal(told.at(-1), "<span class='notice'>You fried the consoles ID checking system.</span>");
});
