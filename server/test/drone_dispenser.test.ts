// Drone shell dispensers (machinery/droneDispenser.dm), and role bans that run out
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("drone dispensers and temporary role bans", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { BROKEN } = await import("../src/game/machinery/machinery");
  const { Player } = await import("../src/net/player");
  await bootGame();
  const T = world.level(world.stationZ)!.turfs.find((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.length)!;

  // Loaded with materials it makes a shell, recharges and stops at three
  const D = world.spawn<any>("/obj/machinery/droneDispenser/preloaded", T);
  D.stat = 0;
  const step = () => {
    D.timer = 0;
    D.process(2);
  };
  assert.equal(D.iconState, "on");
  step();
  assert.equal(D.mode, "production");
  assert.equal(D.iconState, "make");
  step();
  assert.equal(T.contents.filter((c: any) => c.isType("/obj/item/drone_shell")).length, 1, "a shell");
  assert.equal(D.mode, "recharging");
  assert.ok(D.examine(D).some((l: string) => l.includes("recharging")), "it says it's recharging");
  step();
  assert.equal(D.mode, "ready");
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) step();
  assert.equal(T.contents.filter((c: any) => c.isType("/obj/item/drone_shell")).length, 3, "three shells");
  step();
  assert.equal(D.mode, "ready", "and then it waits");

  // Out of materials, it does nothing; a crowbar takes out what's left
  const empty = world.spawn<any>("/obj/machinery/droneDispenser", T);
  empty.stat = 0;
  empty.process(2);
  assert.equal(empty.mode, "ready", "no metal, no shells");
  const user = world.spawn<any>("/mob/living/carbon/human", T);
  await D.attackBy(world.spawn("/obj/item/crowbar", T), user);
  assert.ok(T.contents.some((c: any) => c.isType("/obj/item/stack/sheet/metal")), "sheets come out");

  // Breaking it and welding it back
  D.objBreak();
  assert.ok(D.stat & BROKEN);
  assert.equal(D.iconState, "off");

  // Hivebot fabricators cost nothing, but still need some metal and glass in them to work
  const H = world.spawn<any>("/obj/machinery/droneDispenser/hivebot", T);
  H.stat = 0;
  H.process(2);
  assert.equal(H.mode, "ready", "empty, it does nothing");
  H.matContainer.insertAmountMat(1);
  H.timer = 0;
  H.process(2);
  H.timer = 0;
  H.process(2);
  assert.ok(T.contents.some((c: any) => c.isType("/mob/living/simple_animal/hostile/hivebot")), "a hivebot");

  // A role ban that has run out no longer counts
  const p = Object.create(Player.prototype);
  p.roleBans = new Map([["posibrain", { until: Date.now() - 1000, reason: "" }], ["AI", { until: 0, reason: "" }], ["Cyborg", { until: Date.now() + 60000, reason: "" }]]);
  assert.equal(p.isRoleBanned("posibrain"), false, "expired");
  assert.equal(p.isRoleBanned("AI"), true, "permanent");
  assert.equal(p.isRoleBanned("Cyborg"), true, "still running");
});
