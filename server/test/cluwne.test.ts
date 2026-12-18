// Cluwne bans: everything said comes out as honks, a clown's name, no leaving the body, horn hands that still open
// airlocks, and the clumsiness can't be cured
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("cluwne ban", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleSay } = await import("../src/game/speech");
  const { cluwnify, cluwneBanned } = await import("../src/game/cluwne");
  const { getDNA } = await import("../src/game/genetics/dna");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const msgs: string[] = [];
  const said: string[] = [];
  const base: any = { cluwneUntil: Date.now() + 60_000, mob: h, inPanel: false, muted: 0, prefs: { actionButtonsScreenLocs: {} }, queueHud() {}, send() {}, sendSound() {}, playSoundLocal() {}, openWindow() {}, notify() {}, userkey: "honk", key: "honk", isAdmin: () => false, toChat: (m: string) => msgs.push(m) };
  const p: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => ((o[k] = v), true) });
  h.client = p;
  h.say = (m: string) => said.push(m);
  assert.ok(cluwneBanned(h));
  cluwnify(h, p);
  const { namesFile } = await import("../src/game/strings");
  assert.ok(namesFile("clown").includes(h.realName), `a clown's name: ${h.realName}`);
  const HONK = /^(HONK|HOOOONK|HONK!|HOOOOOOONK!!)( (HONK|HOOOONK|HONK!|HOOOOOOONK!!))*$/;
  handleSay(p, "help me admins", "adminhelp");
  assert.ok(msgs.some((m) => m.includes("cluwne banned")), "adminhelp blocked");
  handleSay(p, "; help on radio", "say");
  assert.equal(said.length, 1);
  assert.match(said[0], HONK, "radio prefix stripped, honked aloud instead");
  assert.equal(said[0].split(" ").length, 3, "a honk a word");
  // OOC and LOOC are refused: a cluwne only honks in the game's chat
  const { recent } = await import("../src/log");
  const before = recent.length;
  msgs.length = 0;
  handleSay(p, "this game sucks", "ooc");
  handleSay(p, "this game sucks", "looc");
  assert.ok(!recent.slice(before).some((l) => l.category === "OOC" || l.category === "LOOC"), "nothing is said out of character");
  assert.ok(msgs.some((m) => m.includes("cannot use ooc")) && msgs.some((m) => m.includes("cannot use looc")), "both are refused");
  // So is a cluwne made by a smite, with no ban
  const { ooc, looc } = await import("../src/game/speech");
  const smitten: any = world.spawn("/mob/living/carbon/human", t);
  const smittenMsgs: string[] = [];
  const q: any = { ...base, cluwneUntil: 0, mob: smitten, toChat: (m: string) => smittenMsgs.push(m) };
  smitten.client = q;
  cluwnify(smitten, null);
  await ooc(q, "hello");
  looc(q, "hello");
  assert.equal(smittenMsgs.filter((m) => m.includes("You are a cluwne and cannot use")).length, 2, "OOC and LOOC refused to a smitten cluwne");
  // No leaving the body: ghosting and suicide are refused
  const { runVerb } = await import("../src/game/verbs");
  msgs.length = 0;
  await runVerb(p, "ghost", {});
  assert.equal(p.mob, h, "still in the body");
  assert.ok(msgs.some((m) => m.includes("ghosting")));
  // The horn hands push open a public airlock
  const door = world.spawn<any>("/obj/machinery/door/airlock", t.getStep(4) ?? t);
  door.stat = 0;
  const horn = h.getActiveHeld();
  assert.ok(horn && horn.name === "cursed airhorn hand");
  horn.meleeAttackChain(h, door, {});
  await passTime(0.5);
  assert.ok(!door.density || door.operating, "the airlock opens");
  // Genetics can't cure it
  getDNA(h).addMutation("/datum/mutation/human/clumsy");
  assert.equal(getDNA(h).removeMutation("/datum/mutation/human/clumsy"), true, "mutation stays");
  h.traits.delete(Trait.Clumsy);
  world.events.emit("lifeEnvironment", h, 2);
  assert.ok(h.hasTrait(Trait.Clumsy), "clumsiness comes back");
});
