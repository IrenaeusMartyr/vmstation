// Table frames, meat spike frames, floodlight frames and floodlights
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("frames", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const fr = await import("../src/game/objects/frames");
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
  u.userkey = "builder";
  u.doAfter = async () => true;
  u.doMob = async () => true;
  const settle = () => new Promise((r) => setTimeout(r, 5));

  // A glass sheet on a metal frame makes a glass table that remembers its frame
  const frame = world.spawn<any>("/obj/structure/table_frame", at(1));
  assert.ok(frame instanceof fr.TableFrame);
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", at(0), { amount: 3 });
  frame.attackBy(glass, u);
  await settle();
  const table = at(1).contents.find((c: any) => c.isType("/obj/structure/table/glass"));
  assert.ok(table && frame.destroyed && glass.amount === 2, "a glass table");
  assert.equal(table.frame, "/obj/structure/table_frame");
  // Carpet on a wooden frame is a poker table
  const wf = world.spawn<any>("/obj/structure/table_frame/wood", at(2));
  const carpet = world.spawn<any>("/obj/item/stack/tile/carpet", at(0), { amount: 2 });
  wf.attackBy(carpet, u);
  await settle();
  assert.ok(at(2).contents.some((c: any) => c.isType("/obj/structure/table/wood/poker")), "a poker table");
  // A wrench takes a frame apart
  const f2 = world.spawn<any>("/obj/structure/table_frame", at(3));
  const wrench = world.spawn<any>("/obj/item/wrench", at(0));
  wrench.useTool = async () => true;
  f2.attackBy(wrench, u);
  await settle();
  assert.ok(f2.destroyed && at(3).contents.some((c: any) => c.isType("/obj/item/stack/rods") && c.amount === 2), "rods back");

  // Meat spike: frame plus four rods, and a crowbar takes the spikes out again
  const sf = world.spawn<any>("/obj/structure/kitchenspike_frame", at(4));
  const rods = world.spawn<any>("/obj/item/stack/rods", at(0), { amount: 6 });
  await sf.attackBy(rods, u);
  const spike = at(4).contents.find((c: any) => c.isType("/obj/structure/kitchenspike"));
  assert.ok(spike && rods.amount === 2, "a spike");
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(0));
  crowbar.useTool = async () => true;
  await spike.toolAct(u, crowbar, "crowbar");
  assert.ok(spike.destroyed && at(4).contents.some((c: any) => c instanceof fr.KitchenSpikeFrame), "back to a frame");

  // Floodlight: wrench, wire, screw, tube
  const ff = world.spawn<any>("/obj/structure/floodlight_frame", at(1));
  ff.attackBy(wrench, u);
  ff.attackBy(world.spawn<any>("/obj/item/stack/cable_coil", at(0), { amount: 10 }), u);
  ff.attackBy(world.spawn<any>("/obj/item/screwdriver", at(0)), u);
  assert.equal(ff.state, 4, "ready for lights");
  const tube = world.spawn<any>("/obj/item/light/tube", at(0));
  u.putInHands(tube);
  ff.attackBy(tube, u);
  const light = at(1).contents.find((c: any) => c instanceof fr.Floodlight);
  assert.ok(light && ff.destroyed, "a floodlight");
  // Without power it won't turn on; with plenty it cycles down from high
  light.avail = () => 0;
  light.attackHand(u);
  assert.equal(light.setting, 1, "no power, stays off");
  light.avail = () => 100;
  light.attackHand(u);
  assert.ok(light.setting === 4 && light.lightRange === 15 && light.iconState === "floodlight_on", "high power");
  light.attackHand(u);
  assert.equal(light.setting, 3);
});
