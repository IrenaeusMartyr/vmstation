// The crews' wireless in the Lantern Reach (docs/2026-12-21-frontier.md): how far a channel goes and what of it arrives,
// what passes it on, the keys and the cipher, and listening to somebody else's
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the wireless", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const om = await import("../src/game/overmap/overmap");
  const F = await import("../src/game/frontier/factions");
  const Y = await import("../src/game/frontier/systems");
  const MU = await import("../src/game/frontier/muster");
  const MK = await import("../src/game/frontier/markers");
  const WK = await import("../src/game/frontier/works");
  const W = await import("../src/game/frontier/wireless");
  const AC = await import("../src/game/frontier/accords");
  const { speak } = await import("../src/game/speech");
  const { cells } = (await import("../src/game/frontier/hazards")) as any;
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();

  const signOn = (name: string, faction: string, post: string) => {
    const p: any = new Player(name, name, `id_${name}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    p.send = () => {};
    p.toChat = () => {};
    world.players.add(p);
    MU.musterAction(p, "muster", { faction, post });
    return p;
  };
  const bob = signOn("bob", "nanotrasen", "captain");
  const ann = signOn("ann", "nanotrasen", "hand");
  const gus = signOn("gus", "syndicate", "surveyor");
  await SSticker.setupRound();
  const chat = new Map<any, string[]>();
  for (const p of [bob, ann, gus]) {
    chat.set(p, []);
    p.toChat = (s: string) => void chat.get(p)!.push(s.replace(/<[^>]+>/g, ""));
  }
  const last = (p: any, about: string) => chat.get(p)!.filter((l) => l.includes(about)).pop();
  const say = (p: any, text: string) => {
    for (const l of chat.values()) l.length = 0;
    p.spamCounter = 0;
    speak(p.mob, text);
  };
  const nt = Y.states.get("perihelion")!;
  const sy = Y.states.get("compound_interest")!;
  const put = (st: any, x: number, y: number) => Object.assign(st.S, { x, y, vx: 0, vy: 0 });
  // Nothing in the way out there
  cells?.clear();

  // ---- who has what ----
  for (const st of Y.states.values()) if (st.spec.flagship) assert.ok(Y.machinesOf(st, W.SignalRack).length, `${st.spec.name} has a rack`);
  const rack = Y.machinesOf(nt, W.SignalRack)[0];
  const theirs = Y.machinesOf(sy, W.SignalRack)[0];
  assert.ok(Y.working(rack) && Y.working(theirs), "and they work");
  assert.ok("Survey Board" in bob.mob.slots.ears.channels, "a captain has the officers' channel");
  assert.ok(!("Survey Board" in ann.mob.slots.ears.channels), "a hand hasn't");

  // ---- across the ship, and by channel ----
  say(bob, ":h the kettle is on");
  assert.match(last(ann, "kettle") ?? "", /\[Survey\].*the kettle is on/i);
  say(bob, ":s the kettle is ashore");
  assert.match(last(ann, "kettle") ?? "", /\[Survey Field\]/);
  say(bob, ":c the kettle is a secret");
  assert.match(last(bob, "[Survey Board]") ?? "", /kettle is a secret/);
  assert.ok(!last(ann, "[Survey Board]"), "officers only");
  assert.ok(!last(gus, "kettle"), "and nobody else's crew");

  // ---- the ship goes away and leaves somebody behind ----
  const verd = om.sectors.get("verdance")!;
  const M = MK.allMarkers().find((m) => verd.levels.includes(m.z))!;
  ann.mob.forceMove(M.getTurf());
  Object.assign(verd, { x: 10, y: 10 });
  put(sy, 28, 28);
  const cutter = Y.shipsOfFaction("nanotrasen").find((s) => !s.spec.flagship)!;
  put(cutter, 28, 2);
  put(nt, 10, 14);
  assert.equal(W.lost("nanotrasen", W.chartedAt(ann.mob), W.chartedAt(bob.mob)), 0, "four sectors off is clear");
  put(nt, 10, 19);
  const some = W.lost("nanotrasen", W.chartedAt(ann.mob), W.chartedAt(bob.mob));
  assert.ok(some > 0.2 && some < 1, `nine is broken up (${some})`);
  const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen";
  say(bob, `:h ${words}`);
  assert.ok(last(ann, "[Survey]")?.includes("\u2026"), `words are missing: ${last(ann, "[Survey]")}`);
  put(nt, 10, 24);
  say(ann, ":h can anybody hear me");
  assert.ok(!last(bob, "hear me"), "fourteen is nothing");
  assert.ok(last(ann, "out of reach"), "and she is told so");
  say(ann, ";can anybody at all hear me");
  assert.ok(last(bob, "hear me") && last(gus, "hear me"), "but the open channel is the whole Reach's");

  // ---- a mast passes it on, and so does the cutter ----
  M.holder = "nanotrasen";
  const mast = WK.raise(M, "mast", "nanotrasen")!;
  assert.ok(mast?.live, "a mast by the marker");
  put(nt, 10, 17.5);
  assert.equal(W.lost("nanotrasen", W.chartedAt(ann.mob), W.chartedAt(bob.mob)), 0, "a mast makes the edge clear");
  mast.qdel();
  assert.ok(W.lost("nanotrasen", W.chartedAt(ann.mob), W.chartedAt(bob.mob)) > 0);
  put(cutter, 10, 11);
  assert.equal(W.lost("nanotrasen", W.chartedAt(ann.mob), W.chartedAt(bob.mob)), 0, "and so does a cutter overhead");
  put(cutter, 28, 2);

  // ---- a friend's rack ----
  put(nt, 10, 28);
  const lz = Y.states.get("ninth_noon")!;
  put(lz, 10, 20);
  assert.equal(W.bars("nanotrasen", ann.mob), 0);
  AC.seal("nanotrasen", "lizard");
  assert.ok(W.bars("nanotrasen", ann.mob) > 0, "an accord lends each the other's rack");
  AC.clearAccords();

  // ---- broken, and silent ----
  put(nt, 10, 14);
  rack.stat |= 1;
  assert.equal(W.bars("nanotrasen", ann.mob), 0, "a broken rack carries nothing");
  rack.stat &= ~1;
  nt.silent = true;
  assert.equal(W.bars("nanotrasen", ann.mob), 0, "nor does a silent ship");
  nt.silent = false;
  assert.equal(W.bars("nanotrasen", ann.mob), 4);

  // ---- listening in ----
  put(sy, 12, 14);
  gus.mob.forceMove([...world.turfsInRange(theirs, 1)].find((T) => !T.isBlocked())!);
  theirs.dial = W.netOf("nanotrasen").at;
  say(bob, ":h we are going to Merrow");
  assert.match(last(gus, "Merrow") ?? "", /\[Survey\].*going to Merrow/i, "somebody at the next ship's rack hears it");
  assert.equal(theirs.heard[0].text.toLowerCase().includes("merrow"), true);
  await rack.uiAct(bob.mob, "cipher", {});
  assert.ok(W.netOf("nanotrasen").cipher, "the cipher is on");
  say(bob, `:h ${words}`);
  assert.ok(theirs.heard[0].text.includes("\u2026"), "in cipher it is mostly nonsense, even to them");
  await rack.uiAct(bob.mob, "cipher", {});
  theirs.dial = (W.netOf("nanotrasen").at + 30) % W.DIAL;
  const n = theirs.heard.length;
  say(bob, ":h we are going to Gloam");
  assert.equal(theirs.heard.length, n, "off the dial there is nothing");
  W.chatter(nt, "Somebody", "hello");
  const ui: any = rack.uiData(bob.mob);
  assert.equal(ui.crew.length, 2);
  assert.equal(ui.band.length, W.DIAL);
  assert.ok(ui.relays.some((r: any) => r.kind === "rack"));

  // ---- a headset in the wrong ear, and new keys ----
  const stolen: any = world.spawn("/obj/item/radio/headset/crew/nanotrasen", null);
  gus.mob.slots.ears.qdel();
  gus.mob.slots.ears = null;
  assert.ok(gus.mob.equipToSlot?.(stolen, "ears") !== false);
  if (gus.mob.slots.ears !== stolen) {
    stolen.forceMove(gus.mob);
    gus.mob.slots.ears = stolen;
  }
  say(bob, ":h the safe is behind the picture");
  assert.ok(last(gus, "behind the picture"), "a stolen headset hears everything");
  await rack.uiAct(bob.mob, "rekey", {});
  assert.equal(W.netOf("nanotrasen").keys, 1);
  say(bob, ":h the safe has moved");
  assert.ok(last(ann, "has moved"), "ours have the new keys");
  assert.ok(!last(gus, "has moved"), "theirs hasn't");
  say(gus, ":h hello?");
  assert.ok(last(gus, "changed the keys"));
  // Whoever signs on later has them too, and an old one can be cut again
  const spare: any = world.spawn("/obj/item/radio/headset/crew/nanotrasen", null);
  assert.equal(spare.keyslot.issue ?? 1, 1);
  await rack.attackBy(stolen, gus.mob);
  assert.equal(stolen.keyslot.issue, 0, "not for them");
  await rack.attackBy(stolen, bob.mob);
  assert.equal(stolen.keyslot.issue, 1);

  // ---- all hands ----
  for (const l of chat.values()) l.length = 0;
  rack.callAll(bob.mob, "Everybody back aboard");
  assert.ok(last(ann, "Everybody back aboard") && !last(gus, "Everybody back aboard"));
  void F;
});
