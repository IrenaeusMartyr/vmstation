// The tongues of the Lantern Reach (docs/2026-12-21-frontier.md): what a crew speaks, what somebody who doesn't makes of it,
// and how it is picked up
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the tongues", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { LANGUAGES, comprehend, wordIn } = await import("../src/game/languages");
  const { typeExists } = await import("../src/engine/typetree");
  const MU = await import("../src/game/frontier/muster");
  const T = await import("../src/game/frontier/tongues");
  const SG = await import("../src/game/frontier/signs");
  const DS = await import("../src/game/frontier/discoveries");
  const TR = await import("../src/game/frontier/trade");
  const om = await import("../src/game/overmap/overmap");
  const { speak } = await import("../src/game/speech");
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
  const gus = signOn("gus", "settlers", "surveyor");
  const una = signOn("una", "syndicate", "hand");
  const kes = signOn("kes", "lizard", "hand");
  await SSticker.setupRound();
  const chat: string[] = [];
  gus.toChat = (s: string) => void chat.push(s.replace(/<[^>]+>/g, ""));

  // ---- who has what ----
  assert.ok(bob.mob.hasLanguage("memoranda") && !bob.mob.hasLanguage("furrow"));
  assert.ok(gus.mob.hasLanguage("furrow") && una.mob.hasLanguage("undertone") && kes.mob.hasLanguage("draconic"));
  for (const p of [bob, gus, una, kes]) assert.equal(p.mob.defaultLanguage(), "galactic_common", "everybody speaks Common unless they choose not to");
  assert.ok(bob.mob.canSpeakLanguage("memoranda"), "with an ordinary tongue");
  assert.ok(T.graspOf(una.mob, "memoranda").share > 0.3, "contractors read the company's post");
  const keys = Object.values(LANGUAGES).map((L) => L.key).filter((k) => k && k !== "None");
  assert.equal(new Set(keys).size, keys.length, "no two languages share a key");

  // ---- the same word is the same sound ----
  const line = "We are going to Merrow, and we want the big flag.";
  const heard = comprehend(gus.mob, line, "memoranda");
  assert.equal(heard, comprehend(gus.mob, line, "memoranda"));
  assert.ok(heard.includes("Merrow"), `names are names: ${heard}`);
  assert.ok(!heard.includes("going") && !heard.includes("flag"), heard);
  assert.match(heard, /^\p{Lu}.*, .*\.$/u, "its commas and capitals stay");
  assert.equal(wordIn("flag", "memoranda"), wordIn("Flag", "memoranda").toLowerCase());
  assert.notEqual(wordIn("flag", "memoranda"), wordIn("flag", "furrow"));
  assert.ok(comprehend(bob.mob, "hello", "furrow") !== "hello");

  // ---- picked up by ear ----
  gus.mob.forceMove([...world.turfsInRange(bob.mob.getTurf(), 2)].find((X) => !X.isBlocked())!);
  const say = (p: any, text: string) => {
    p.spamCounter = 0;
    speak(p.mob, text);
  };
  say(bob, ",m bring the flag down to the marker");
  assert.ok(!chat.some((l) => l.includes("flag")), "sounds, the first time");
  const once = T.graspOf(gus.mob, "memoranda").share;
  assert.ok(once > 0, "but it went in");
  say(bob, ",m bring the flag back up from the marker");
  chat.length = 0;
  say(bob, ",m the flag is lost");
  assert.ok(chat.some((l) => l.includes("flag")), `a word heard twice is known: ${chat.join("|")}`);
  const now = T.graspOf(gus.mob, "memoranda").share;
  for (let i = 0; i < 10; i++) say(bob, ",m the flag is lost");
  assert.ok(T.graspOf(gus.mob, "memoranda").share - now < 0.02, "saying one thing over and over teaches nobody anything");

  // ---- phrasebooks ----
  const book: any = world.spawn("/obj/item/phrasebook/memoranda", gus.mob);
  gus.mob.doAfter = async () => true;
  await book.read(gus.mob);
  const half = T.graspOf(gus.mob, "memoranda").share;
  assert.ok(half >= 0.5 && half < 0.6, `a book is good for half (${half})`);
  await book.read(gus.mob);
  assert.equal(T.graspOf(gus.mob, "memoranda").share, half, "and no more");
  T.learn(gus.mob, "memoranda", 0.45);
  assert.ok(gus.mob.hasLanguage("memoranda") && gus.mob.canSpeakLanguage("memoranda"), "enough of it is all of it");
  for (const W of TR.WARES.filter((x) => x.id.startsWith("book_"))) assert.ok(typeExists(W.contains[0][0]), W.name);
  assert.equal(TR.WARES.filter((x) => x.id.startsWith("book_")).length, 4);

  // ---- the Builders ----
  const s = om.sectors.get("carrow")!;
  const D = DS.discoveriesOn(s.levels).find((x) => x.title === SG.SIGNS.carrow.title)!;
  assert.ok(D, "Carrow has its lamp");
  gus.mob.forceMove(D.getTurf());
  chat.length = 0;
  world.time += 1000;
  T.tickTongues();
  assert.ok(chat.some((l) => l.includes("a voice in the stone")), "it talks");
  assert.ok(T.graspOf(gus.mob, T.BUILDERS).share > 0);
  const was = T.graspOf(gus.mob, T.BUILDERS).share;
  SG.readSign("settlers", s, SG.SIGNS.carrow.title);
  assert.ok(T.graspOf(gus.mob, T.BUILDERS).share >= was + 0.12 - 1e-9, "reading the sign teaches some of it");
  assert.ok(!SG.signHooks.speaks(gus.mob));
  gus.mob.grantLanguage(T.BUILDERS);
  assert.ok(SG.signHooks.speaks(gus.mob));
});
