// Giant spiders (hostile/giant_spider.dm, effects/spiders.dm)
process.env.VMSTATION_ENV = "testing";
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { passTime } from "./helpers/game_time";

const SPIDER = "/mob/living/simple_animal/hostile/poison/giant_spider";
let world: any, level: any;
const at = (x: number, y: number) => world.turfAt(x, y, level.z);
const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
const button = (M: any, name: string) => M.actions.find((a: any) => a.name === name);

before(async () => {
  const { bootGame } = await import("../src/game/index");
  await bootGame();
  ({ world } = await import("../src/engine/world"));
  level = world.loadSpaceLevel("spiders test", "space", 40, 40, []);
  for (let x = 2; x <= 30; x++) for (let y = 2; y <= 30; y++) at(x, y).changeTurf("/turf/open/floor/plasteel");
});

test("each caste has its own buttons", () => {
  const names = (M: any) => M.actions.map((a: any) => a.name);
  assert.deepEqual(names(world.spawn(SPIDER, at(4, 4))), ["Spin Web"]);
  const nurse = world.spawn(`${SPIDER}/nurse`, at(5, 4));
  assert.deepEqual(names(nurse), ["Spin Web", "Wrap", "Lay Eggs", "Set Directive"]);
  assert.equal(button(nurse, "Lay Eggs").isAvailable(nurse), false, "hungry");
  nurse.fed = 1;
  assert.equal(button(nurse, "Lay Eggs").isAvailable(nurse), true);
  assert.ok(names(world.spawn(`${SPIDER}/nurse/midwife`, at(6, 4))).includes("Command"));
});

test("a nurse wraps what she clicks, feeds on it once, and it comes out when the cocoon goes", async () => {
  const nurse = world.spawn(`${SPIDER}/nurse`, at(10, 10));
  const prey = world.spawn("/mob/living/carbon/human", at(11, 10));
  nurse.doAfter = async () => true;
  nurse.cocoonTarget = prey;
  await nurse.cocoon();
  assert.equal(nurse.fed, 1);
  assert.equal(prey.stat, 3);
  const cocoon = prey.loc;
  assert.ok(cocoon.isType("/obj/structure/spider/cocoon"));
  assert.match(cocoon.iconState, /^cocoon_large/);
  cocoon.qdel();
  assert.equal(prey.loc, at(11, 10));
  nurse.cocoonTarget = prey;
  await nurse.cocoon();
  assert.equal(nurse.fed, 1, "already eaten");
});

test("eggs remember the mother's orders, and hatch", () => {
  const eggs = world.spawn("/obj/structure/spider/eggcluster", at(15, 15));
  eggs.directive = "Eat the clown";
  eggs.amountGrown = 100;
  eggs.process();
  assert.ok(eggs.destroyed);
  const young = at(15, 15).contents.filter((c: any) => c.isType("/obj/structure/spider/spiderling"));
  assert.ok(young.length >= 3 && young.length <= 12);
  assert.ok(young.every((s: any) => s.directive === "Eat the clown"));
  const s = young[0];
  s.growAs = `${SPIDER}/hunter`;
  s.amountGrown = 100;
  s.process();
  const grown = [...world.mobs].find((m: any) => m.type === `${SPIDER}/hunter` && m.directive === "Eat the clown");
  assert.ok(grown, "grew up");
});

test("a squashed spiderling leaves a snack; webs shrug off blows and burn", () => {
  const s = world.spawn("/obj/structure/spider/spiderling", at(20, 20));
  s.qdel();
  assert.ok(at(20, 20).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/spiderling")));
  const web = world.spawn("/obj/structure/spider/stickyweb", at(21, 20));
  web.takeDamage(10, "brute", "melee");
  assert.equal(web.objIntegrity, web.maxIntegrity - 2.5);
  web.temperatureExpose(null, 400, 100);
  assert.equal(web.objIntegrity, web.maxIntegrity - 7.5);
});

test("webs slow tarantulas, and let spiders through", () => {
  const T = world.spawn(`${SPIDER}/tarantula`, at(24, 24));
  const base = T.movementDelay();
  const web = world.spawn("/obj/structure/spider/stickyweb", at(25, 24));
  T.forceMove(at(25, 24));
  assert.equal(T.movementDelay(), base + 3);
  for (let i = 0; i < 20; i++) assert.ok(web.canPass(T));
  T.forceMove(at(26, 24));
  assert.equal(T.movementDelay(), base);
});

test("a ghost is asked before it becomes a spider", async () => {
  const { prompts } = await import("../src/game/input");
  const { Observer } = await import("../src/game/mobs/observer");
  const S = world.spawn(`${SPIDER}/hunter`, at(28, 28));
  S.playableSpider = true;
  const ghost = world.spawn("/mob/dead/observer", at(28, 28));
  assert.ok(ghost instanceof Observer);
  let asked = "";
  (prompts as any).alert = async (_u: any, text: string) => ((asked = text), "No");
  assert.equal(S.attackGhost(ghost), true);
  await wait(5);
  assert.equal(asked, "Become a spider?");
  S.playableSpider = false;
  assert.equal(S.attackGhost(ghost), false);
});
