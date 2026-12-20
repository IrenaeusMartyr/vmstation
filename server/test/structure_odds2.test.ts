// Infinite closet, fluff structures, ethereal disco ball
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("infinite closet, fluff, disco ball", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 10);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  h.toChat = () => {};

  const c = world.spawn<any>("/obj/structure/closet/infinite", spots[1]);
  if (c.opened) c.close(null);
  world.spawn("/obj/item/bikehorn", c);
  for (let i = 0; i < 6; i++) c.process();
  assert.equal(c.contents.filter((x: any) => x.isType("/obj/item/bikehorn")).length, 4, "replicates up to four");
  assert.ok(c.open(null));
  c.autoCloseTime = 1;
  assert.ok(c.open(null) || c.opened);

  const f = world.spawn<any>("/obj/structure/fluff/empty_terrarium", spots[2]);
  const w = world.spawn<any>("/obj/item/wrench", spots[2]);
  w.useTool = async () => true;
  await f.attackBy(w, h);
  assert.ok(f.destroyed && spots[2].contents.some((x: any) => x.isType("/obj/item/stack/sheet/metal")), "scrapped");

  const dep = world.spawn<any>("/obj/item/etherealballdeployer", spots[3]);
  h.forceMove(spots[3]);
  dep.attackSelf(h);
  const ball = spots[3].contents.find((x: any) => x.isType("/obj/structure/etherealball"));
  assert.ok(ball, "deployed");
  ball.attackHand(h);
  assert.ok(ball.turnedOn && ball.lightRange === 7);
  const first = ball.currentColor;
  await passTime(700);
  assert.notEqual(ball.currentColor, first, "the colours change");
  ball.attackHand(h);
  assert.ok(!ball.turnedOn && ball.lightRange === 0);
});
