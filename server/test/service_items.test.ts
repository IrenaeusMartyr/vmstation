// Service and miscellaneous items: soda cans, cream pies, the laser pointer, door remotes and binoculars
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("service items and misc tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("service test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = (m: string) => chat.push(m);
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const a = human(5, 5);

  // A soda can has to be opened before you can drink from it
  const can = world.spawn<any>("/obj/item/reagent_containers/food/drinks/soda_cans/cola", at(5, 5));
  a.putInHands(can);
  const vol = can.reagents.total;
  assert.ok(vol > 0, "can is full");
  await can.attack(a, a);
  assert.equal(can.reagents.total, vol, "a closed can can't be drunk");
  assert.ok(chat.some((m) => m.includes("lid hasn't been opened")), "told the lid is shut");
  can.attackSelf(a);
  assert.ok(can.isDrainable(), "opened");
  await can.attack(a, a);
  assert.ok(can.reagents.total < vol, "drank from the opened can");
  // Crushed on the forehead once it's empty
  can.reagents.clear?.() ?? can.reagents.removeAll?.(can.reagents.total);
  a.intent = "harm";
  a.zoneSelected = "head";
  await can.attack(a, a);
  assert.ok(can.destroyed, "can crushed");
  assert.ok(at(5, 5).contents.some((o: any) => o.isType("/obj/item/trash/can")), "left a crushed can");

  // A thrown cream pie splats on its target, who stays creamed until washed
  const b = human(8, 5);
  const pie = world.spawn<any>("/obj/item/reagent_containers/food/snacks/pie/cream", at(8, 5));
  pie.throwImpact(b);
  assert.ok(pie.destroyed, "pie splatted");
  assert.ok(b.creamed, "target creamed");
  assert.ok(at(8, 5).contents.some((o: any) => o.isType("/obj/effect/decal/cleanable/food/pie_smudge")), "smudge left");
  assert.ok(b.paralyzedUntil > Date.now(), "knocked off their feet");
  world.events.emit("cleanAct", b, 3);
  assert.ok(!b.creamed, "washed off");

  // Laser pointers run out of energy and lock until they recharge
  const lp = world.spawn<any>("/obj/item/laser_pointer", at(5, 5));
  a.putInHands(lp);
  const wall = at(10, 10);
  for (let i = 0; i < 5; i++) lp.laserAct(wall, a);
  assert.ok(lp.rechargeLocked, "overused");
  chat.length = 0;
  lp.laserAct(wall, a);
  assert.ok(chat.some((m) => m.includes("still charging")), "won't fire while charging");

  // Door remotes: bolts then opening, given access
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(12, 12));
  door.hasPower = () => true;
  const remote = world.spawn<any>("/obj/item/door_remote/omni", at(5, 5));
  remote.attackSelf(a);
  assert.equal(remote.mode, "Toggle Bolts");
  remote.afterAttack(door);
  assert.ok(door.locked, "bolted by remote");
  remote.afterAttack(door);
  assert.ok(!door.locked, "unbolted by remote");

  // Binoculars: wielded, the view widens and is pushed ten tiles the way you face; a step lowers them
  const watcher = human(20, 20);
  const view: { range: number } = { range: 7 };
  // a stand-in client: what the binoculars set, and nothing for the rest
  const fake: any = { setViewRange: (n: number) => (view.range = n), pixelX: 0, pixelY: 0 };
  watcher.client = new Proxy(fake, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  watcher.dir = 4;
  const bino = world.spawn<any>("/obj/item/twohanded/binoculars", at(20, 20));
  watcher.putInHand(bino, watcher.activeHand);
  bino.attackSelf(watcher);
  assert.ok(bino.wielded, "held up");
  assert.equal(view.range, 13);
  assert.equal(watcher.client.pixelX, 320);
  assert.equal(watcher.client.pixelY, 0);
  assert.equal(bino.itemState, "binoculars_wielded");
  assert.ok(chat.some((m) => m.includes("You hold binoculars (Wielded) up to your eyes.")), chat.slice(-3).join("|"));
  watcher.step(1);
  assert.ok(!bino.wielded, "lowered on moving");
  assert.equal(view.range, 7);
  assert.equal(watcher.client.pixelX, 0);
  assert.equal(bino.itemState, "binoculars");
});
