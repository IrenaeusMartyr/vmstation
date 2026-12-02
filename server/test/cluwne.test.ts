// Cluwne bans: in-world speech only, and the clumsiness can't be cured
import { test } from "node:test";
import assert from "node:assert";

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
  const p: any = { cluwneUntil: Date.now() + 60_000, mob: h, muted: 0, queueHud() {}, send() {}, sendSound() {}, openWindow() {}, notify() {}, ckey: "honk", key: "honk", isAdmin: () => false, toChat: (m: string) => msgs.push(m) };
  h.client = p;
  h.say = (m: string) => said.push(m);
  assert.ok(cluwneBanned(h));
  cluwnify(h, p);
  handleSay(p, "hello ooc", "ooc");
  assert.ok(msgs.some((m) => m.includes("cluwne banned")), "ooc blocked");
  handleSay(p, "; help on radio", "say");
  assert.deepEqual(said, ["help on radio"], "radio prefix stripped, spoken aloud instead");
  // Genetics can't cure it
  getDNA(h).addMutation("/datum/mutation/human/clumsy");
  assert.equal(getDNA(h).removeMutation("/datum/mutation/human/clumsy"), true, "mutation stays");
  h.traits.delete(Trait.Clumsy);
  world.events.emit("lifeEnvironment", h, 2);
  assert.ok(h.hasTrait(Trait.Clumsy), "clumsiness comes back");
});
