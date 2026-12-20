// The flamethrower against flamethrower.dm and weldingtool.dm: built from an unsecured welder and a rod, an igniter
// and a screwdriver; a plasma tank fitted, swapped and alt-clicked out; lit only with both; a line of burning plasma
// sprayed at range; a bullet rupturing the tank; and taken apart with a wrench
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("flamethrower", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => {
    let s = t;
    for (let i = 0; i < 5; i++) {
      if (!free(s)) return false;
      s = s.getStep(4);
    }
    return true;
  });
  assert.ok(here, "a corridor");
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  user.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));
  const tool = (behaviour: string) => {
    const t = world.spawn<any>("/obj/item/screwdriver", null);
    t.toolBehaviour = behaviour;
    return t;
  };

  // ---- building one ----
  const welder = world.spawn<any>("/obj/item/weldingtool", null);
  user.putInHands(welder);
  const rods = world.spawn<any>("/obj/item/stack/rods", here);
  welder.attackBy(rods, user);
  assert.ok(!user.held.some((i: any) => i?.isType("/obj/item/flamethrower")), "not while secured");
  welder.attackBy(tool("screwdriver"), user);
  assert.ok(!welder.status && said("can now be attached"), "unsecured");
  welder.attackSelf(user);
  assert.ok(!welder.welding && said("can't be turned on while unsecured"), "won't light open");
  const amount = rods.amount;
  welder.attackBy(rods, user);
  const F = user.held.find((i: any) => i?.isType("/obj/item/flamethrower"));
  assert.ok(F && F.weldtool === welder && welder.loc === F && rods.amount === amount - 1, "the start of a flamethrower");
  const igniter = world.spawn<any>("/obj/item/assembly/igniter", null);
  igniter.secured = false;
  user.putInHands(igniter);
  F.attackBy(igniter, user);
  assert.equal(F.igniter, igniter, "igniter fitted");
  F.attackSelf(user);
  assert.ok(!F.lit && said("Attach a plasma tank first"), "no tank");
  const tank = world.spawn<any>("/obj/item/tank/internals/plasma/full", null);
  user.putInHands(tank);
  F.attackBy(tank, user);
  assert.equal(F.ptank, tank, "tank fitted");
  F.attackSelf(user);
  assert.ok(!F.lit && said("Secure the igniter first"), "unsecured igniter");
  F.attackBy(tool("screwdriver"), user);
  assert.ok(F.status && said("is now secured"), "secured");
  F.attackSelf(user);
  assert.ok(F.lit && F.itemState === "flamethrower_1", "lit");

  // ---- a spray of flame three tiles down the corridor ----
  const target = here.getStep(4).getStep(4).getStep(4);
  const before = tank.air.get("plasma");
  user.activeHand = user.held.indexOf(F);
  F.afterAttack(target, user, false);
  await passTime(600);
  assert.ok(tank.air.get("plasma") < before * 0.9, "plasma spent along the line");
  const step1 = here.getStep(4);
  assert.ok(step1.air?.get?.("plasma") > 0 || step1.contents.some((a: any) => a.isType("/obj/effect/hotspot")), "set alight");

  // ---- alt-click takes the tank, a new one swaps in ----
  F.attackSelf(user);
  assert.ok(!F.lit, "put out");
  user.dropItem(user.held.find((i: any) => i && i !== F) ?? null);
  F.altClick(user);
  assert.ok(!F.ptank && user.isHolding(tank) && said("You remove the plasma tank"), "tank out");
  F.attackBy(tank, user);
  const tank2 = world.spawn<any>("/obj/item/tank/internals/plasma", null);
  user.putInHands(tank2);
  F.attackBy(tank2, user);
  assert.ok(F.ptank === tank2 && tank.loc === here && said("You swap the plasma tank"), "swapped");

  // ---- a bullet ruptures it ----
  const bullet = world.spawn<any>("/obj/item/projectile/bullet", null);
  const r = Math.random;
  Math.random = () => 0;
  assert.ok(F.hitReaction(user, bullet, "the bullet", 0, 20, "projectile"), "it took the hit");
  Math.random = r;
  assert.ok(!F.ptank && tank2.destroyed, "the tank is gone");

  // ---- a wrench takes it apart once the igniter is loose ----
  F.attackBy(tool("wrench"), user);
  assert.ok(!F.destroyed, "not while secured");
  F.attackBy(tool("screwdriver"), user);
  F.attackBy(tool("wrench"), user);
  assert.ok(F.destroyed && welder.loc === here && igniter.loc === here, "taken apart");
  assert.ok(here.contents.some((a: any) => a.isType("/obj/item/stack/rods") && a !== rods), "its rod back");

  // ---- the prebuilt ones ----
  const full = world.spawn<any>("/obj/item/flamethrower/full/tank", null);
  assert.ok(full.weldtool && full.igniter && full.ptank && full.status, "ready to go");
  full.attackSelf(user);
  assert.ok(full.lit, "lights at once");
});
