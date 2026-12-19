// Ventcrawling: in through a vent, along the pipes, out of the next vent
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ventcrawling", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleVentcrawl } = await import("../src/game/mobs/ventcrawl");
  await bootGame();
  const lvl = world.loadSpaceLevel("vents", "space", 20, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // vent (facing east) - pipe - pipe - pipe - vent (facing west), along y = 5
  const a = world.spawn<any>("/obj/machinery/atmospherics/components/unary/vent_pump", at(5, 5), { dir: 4 });
  for (let x = 6; x <= 8; x++) world.spawn("/obj/machinery/atmospherics/pipe/simple/supply/visible", at(x, 5), { dir: 4 });
  const b = world.spawn<any>("/obj/machinery/atmospherics/components/unary/vent_pump", at(9, 5), { dir: 8 });
  // setup_template_machinery() runs once the placing is done
  await Promise.resolve();
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", at(5, 6));
  assert.ok(mouse.ventcrawler >= 1, "mice crawl");
  mouse.client = { send() {}, sendSound() {}, playSoundLocal() {}, queueHud() {}, sendFx() {} };
  mouse.doAfter = async () => true;
  mouse.doMob = async () => true;
  mouse.toChat = () => {};
  await handleVentcrawl(mouse, a);
  assert.equal(mouse.loc, a, "in the vent");
  assert.ok(mouse.pipesShown.size >= 4, "pipe vision: the network's pipes and vents");
  for (let i = 0; i < 4; i++) (mouse.loc as any).relaymove(mouse, 4);
  assert.equal(mouse.loc, at(9, 5), "out the other vent");
  assert.equal(mouse.pipesShown.size, 0, "pipe vision gone");
  // A welded vent stays shut
  b.welded = true;
  await handleVentcrawl(mouse, b);
  assert.equal(mouse.loc, at(9, 5), "can't get in a welded vent");
  void b;
});
