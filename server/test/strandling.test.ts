// The durathread strand against debuffs.dm strandling, golems.dm, human_defense.dm and wirecutters.dm: a durathread
// golem's punch wraps it around the target's neck so they can't breathe (TRAIT_MAGIC_CHOKE, losebreath); it comes
// off through the alert or checking yourself over (3.5 seconds), or someone else's wirecutters (1.5), which then
// don't hit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("strandling", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasStatus, applyStatus } = await import("../src/game/status_effects");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const golem = world.spawn<any>("/mob/living/carbon/human", here);
  golem.setSpecies("durathread golem");
  const H = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const delays: number[] = [];
  const fast = async (d: number) => (delays.push(d), true);
  H.doAfter = fast;

  // a punch that lands
  golem.species.specUnarmedattacked(golem, H);
  assert.ok(hasStatus(H, "strandling") && H.hasTrait(Trait.MagicChoke), "choking");
  const { Human } = await import("../src/game/mobs/human");
  const alert = Human.statusAlerts!(H).find((a) => a.id === "status_strandling");
  assert.equal(alert?.name, "Choking strand", "the alert");

  // checking yourself over takes it off instead
  H.helpShakeAct(H);
  await new Promise((r) => setImmediate(r));
  assert.ok(!hasStatus(H, "strandling") && !H.hasTrait(Trait.MagicChoke), "taken off");
  assert.deepEqual(delays, [35]);
  assert.ok(chat.some((m) => m.includes("You succesfuly remove the durathread strand.")));

  // the alert
  applyStatus(H, "strandling");
  world.events.emit("alertClicked", H, "status_strandling");
  await new Promise((r) => setImmediate(r));
  assert.ok(!hasStatus(H, "strandling"), "clicked off");

  // someone else's wirecutters, which don't hit
  applyStatus(H, "strandling");
  const cutter = world.spawn<any>("/mob/living/carbon/human", here);
  cutter.doAfter = fast;
  const wc = world.spawn<any>("/obj/item/wirecutters", null);
  cutter.putInHands(wc);
  const brute = H.getBruteLoss();
  wc.attack(H, cutter);
  await new Promise((r) => setImmediate(r));
  assert.ok(!hasStatus(H, "strandling") && H.getBruteLoss() === brute, "cut, not stabbed");
  assert.equal(delays.at(-1), 15);
});
