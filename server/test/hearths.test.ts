// Showcases, fireplaces, bonfires and the basketball hoop
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("showcases, fireplaces, bonfires and the hoop", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const h = await import("../src/game/objects/hearths");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "camper";
  u.doAfter = async () => true;
  u.doMob = async () => true;

  // A showcase comes apart with a wrench, a screwdriver and a crowbar
  const sc = world.spawn<any>("/obj/structure/showcase/fakeid", at(1));
  assert.ok(sc instanceof h.Showcase && sc.overlays.length === 2, "the fake console has its screen");
  const wrench = world.spawn<any>("/obj/item/wrench", at(0));
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", at(0));
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(0));
  crowbar.useTool = async () => true;
  await sc.attackBy(wrench, u);
  assert.ok(!sc.anchored, "unwrenched");
  await sc.attackBy(screwdriver, u);
  await sc.attackBy(crowbar, u);
  assert.ok(sc.destroyed && at(1).contents.some((c: any) => c.isType("/obj/item/stack/sheet/metal")), "taken apart");

  // A fireplace needs fuel, then a flame
  const fp = world.spawn<any>("/obj/structure/fireplace", at(2));
  const lighter = world.spawn<any>("/obj/item/weldingtool", at(0));
  lighter.switchedOn(null);
  fp.attackBy(lighter, u);
  assert.ok(!fp.lit, "no fuel");
  const wood = world.spawn<any>("/obj/item/stack/sheet/mineral/wood", at(0), { amount: 5 });
  fp.attackBy(wood, u);
  assert.equal(fp.fuelAdded, 750, "five logs");
  fp.attackBy(lighter, u);
  assert.ok(fp.lit && fp.lightRange === 2 && fp.overlays.some((o: any) => o.state === "fireplace_fire1"), "burning");
  fp.extinguish();
  assert.ok(!fp.lit && fp.fuelAdded > 700, "put out, with the fuel kept");

  // A bonfire burns whoever stands in it, and a grill cooks
  const bf = world.spawn<any>("/obj/structure/bonfire", at(3));
  assert.ok(bf instanceof h.Bonfire);
  bf.checkOxygen = () => true;
  const victim = world.spawn<any>("/mob/living/carbon/human", at(3));
  bf.attackBy(lighter, u);
  assert.ok(bf.burning && bf.iconState === "bonfire_on_fire");
  assert.ok(victim.fireStacks > 0 && victim.onFire, "set alight");
  const rods = world.spawn<any>("/obj/item/stack/rods", at(0), { amount: 2 });
  const { prompts } = await import("../src/game/input");
  prompts.choose = (async () => "Grill") as never;
  await bf.attackBy(rods, u);
  assert.ok(bf.grill, "a grill");
  victim.forceMove(at(4));
  const meat = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/slab", at(3));
  for (let i = 0; i < 60 && !meat.destroyed; i++) bf.cook();
  assert.ok(meat.destroyed && at(3).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/meat/steak")), "a steak");
  bf.extinguish();
  bf.attackHand(u);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(bf.destroyed && at(3).contents.filter((c: any) => c.isType("/obj/item/grown/log")).length === 5, "back to logs");

  // The hoop
  const hoop = world.spawn<any>("/obj/structure/holohoop", at(1));
  const ball = world.spawn<any>("/obj/item/toy/beach_ball/holoball", at(0));
  u.putInHands(ball);
  hoop.attackBy(ball, u);
  assert.equal(ball.loc, at(1), "dunked");
});
