// Head pike, sacrificial altar, healing fountain, loom, signpost, spirit board, life candle
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("small structures", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 60);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  // head pike
  const pike = world.spawn<any>("/obj/structure/headpike", spots[1]);
  const head = world.spawn<any>("/obj/item/bodypart/head", pike);
  head.name = "Bob's head";
  const spear = world.spawn<any>("/obj/item/twohanded/spear", pike);
  pike.checkParts([head, spear]);
  assert.equal(pike.name, "Bob's head on a spear");
  pike.attackHand(h);
  assert.ok(pike.destroyed && head.loc === spots[1] && spear.loc === spots[1], "taken down");

  // healing fountain
  const f = world.spawn<any>("/obj/structure/healingfountain", spots[2]);
  f.lastProcess = -10000;
  f.attackHand(h);
  assert.ok(h.reagents.get("/datum/reagent/medicine/omnizine/godblood"), "god's blood");
  assert.equal(f.iconState, "fountain");
  said.length = 0;
  f.attackHand(h);
  assert.ok(said.some((m) => m.includes("appears to be empty")));

  // loom
  const loom = world.spawn<any>("/obj/structure/loom", spots[3]);
  const cotton = world.spawn<any>("/obj/item/stack/sheet/cotton", spots[3], { amount: 5 });
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.putInActiveHand(cotton);
  await loom.attackBy(cotton, h);
  assert.equal(cotton.amount, 1);
  assert.ok(spots[3].contents.some((c: any) => c.isType("/obj/item/stack/sheet/cloth")), "cloth woven");
  h.dropItem(cotton);

  // signpost
  const post = world.spawn<any>("/obj/structure/signpost", h.getTurf().getStep(4) ?? spots[4]);
  if (post.getTurf() !== h.getTurf()) {
    post.travel(h);
    assert.ok(h.getTurf() !== post.getTurf(), "sent somewhere safe");
  }

  // spirit board: too few people
  const board = world.spawn<any>("/obj/structure/spirit_board", spots[5]);
  board.examine(h);
  assert.ok(board.desc.includes('"A"'));
  said.length = 0;
  assert.equal(board.checks(h), false);

  // sacrificial altar
  const altar = world.spawn<any>("/obj/structure/sacrificealtar", spots[6]);
  const victim = world.spawn<any>("/mob/living/carbon/human", spots[6]);
  altar.buckleMob(victim, false, false);
  altar.attackHand(h);
  assert.ok(victim.destroyed || victim.stat === 2, "sacrificed");

  // life candle
  const candle = world.spawn<any>("/obj/structure/life_candle", spots[7]);
  h.userkey = "candletest";
  candle.attackHand(h);
  assert.ok(candle.linked.has("candletest"));
  assert.equal(candle.iconState, "candle1_lit");
  h.death();
  candle.process();
  await passTime(5600);
  assert.equal(h.stat, 0, "brought back");
  assert.equal(h.getTurf(), candle.getTurf());
  candle.attackHand(h);
  assert.equal(candle.linked.size, 0);
});
