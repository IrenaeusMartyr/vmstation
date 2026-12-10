// Giant spiders (giant_spider.dm, effects/spiders.dm): venomous bites, webs that snag non-spiders, nurses
// cocooning and feeding on the fallen, egg clusters hatching spiderlings that grow into spiders
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("giant spiders", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);

  // Venom
  const hunter = world.spawn<any>("/mob/living/simple_animal/hostile/poison/giant_spider/hunter", floor);
  hunter.attackTarget(victim);
  assert.ok(victim.reagents.get("/datum/reagent/toxin")?.volume > 0, "poisoned");
  hunter.qdel();

  // Webs
  const web = world.spawn<any>("/obj/structure/spider/stickyweb", floor);
  const realRandom = Math.random;
  Math.random = () => 0;
  assert.equal(web.canPass(victim, floor, null), false, "stuck in the web");
  const spider = world.spawn<any>("/mob/living/simple_animal/hostile/poison/giant_spider", floor);
  assert.equal(web.canPass(spider, floor, null), true, "spiders pass");
  Math.random = realRandom;
  spider.qdel();
  web.qdel();

  // A nurse cocoons the unconscious and feeds
  const nurse = world.spawn<any>("/mob/living/simple_animal/hostile/poison/giant_spider/nurse", floor);
  nurse.doAfter = async () => true;
  nurse.doMob = async () => true;
  victim.unconscious(6000);
  victim.updateStat();
  nurse.cocoonTarget = victim;
  await nurse.cocoon();
  assert.equal(nurse.fed, 1, "fed");
  assert.equal(victim.stat, Stat.Dead);
  assert.ok(victim.loc?.isType("/obj/structure/spider/cocoon"), "wrapped up");

  // Eggs -> spiderlings -> spiders
  await nurse.layEggs();
  const eggs = floor.contents.find((c: any) => c.isType("/obj/structure/spider/eggcluster"));
  assert.ok(eggs, "laid eggs");
  assert.equal(nurse.fed, 0);
  eggs.amountGrown = 100;
  eggs.process();
  const lings = floor.contents.filter((c: any) => c.isType("/obj/structure/spider/spiderling"));
  assert.ok(lings.length >= 3, `hatched ${lings.length}`);
  const ling = lings[0];
  if (ling.loc !== floor) ling.forceMove(floor);
  ling.amountGrown = 100;
  Math.random = () => 0.99;
  ling.process();
  Math.random = realRandom;
  assert.ok(ling.destroyed, "grew up");

  // The infestation: five to eight spiderlings out of vents on big networks, announced much later
  {
    const { SSevents, eventsRunning } = await import("../src/game/events/events");
    const before = [...world.atoms.values()].filter((a: any) => a.isType("/obj/structure/spider/spiderling")).length;
    SSevents.trigger("spider_infestation");
    const ev = eventsRunning().at(-1) as any;
    assert.ok(ev.announceWhen >= 400 && ev.announceWhen <= 450, "announced a while later");
    const lings = [...world.atoms.values()].filter((a: any) => a.isType("/obj/structure/spider/spiderling")).length - before;
    assert.ok(lings >= 5 && lings <= 8, `spiderlings (${lings})`);
    const { stopTimedEvents } = await import("../src/game/events/round_event");
    stopTimedEvents();
  }
});
