// The reagent holder's flags (atoms.dm examine, is_refillable/is_drainable/is_injectable/is_drawable, can_see_reagents):
// a beaker shows what's in it to those who can see reagents and only the total to others, a dispenser tank shows how
// much is left, a closed soda can isn't drainable until opened, the barrel's lid swaps refilling for draining
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("reagent flags", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();

  const T = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const H = world.spawn<any>("/mob/living/carbon/human", T);
  H.toChat = () => {};

  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  assert.ok(beaker.isOpenContainer() && beaker.isInjectable() && beaker.isDrawable());
  let l: string[] = beaker.examine(H);
  assert.ok(l.includes("It contains:") && l.includes("Nothing."), "empty");
  beaker.reagents.add("/datum/reagent/water", 10);
  beaker.reagents.add("/datum/reagent/consumable/sugar", 5);
  l = beaker.examine(H);
  assert.ok(l.includes("15 units of various reagents"), "just the total");
  const goggles = world.spawn<any>("/obj/item/clothing/glasses/science", T);
  H.equipToSlot(goggles, "glasses");
  assert.ok(H.canSeeReagents());
  l = beaker.examine(H);
  assert.ok(l.includes("10 units of Water") && l.some((x: string) => x.startsWith("5 units of")), "each reagent");
  H.unequip(goggles);
  assert.ok(!H.canSeeReagents());
  H.stat = Stat.Dead;
  assert.ok(H.canSeeReagents(), "the dead see all");
  H.stat = Stat.Conscious;
  const borg = world.spawn<any>("/mob/living/silicon/robot", T);
  assert.ok(borg.canSeeReagents(), "silicons too");

  // A syringe is transparent but not open
  const syringe = world.spawn<any>("/obj/item/reagent_containers/syringe", T);
  assert.ok(!syringe.isRefillable() && !syringe.isDrainable());

  // A water tank shows the amount left
  const tank = world.spawn<any>("/obj/structure/reagent_dispensers/watertank", T);
  assert.ok(tank.examine(H).some((x: string) => x.includes("It has 1000 units left.")));
  assert.ok(tank.isDrainable() && !tank.isRefillable());

  // The soda can opens
  const can = world.spawn<any>("/obj/item/reagent_containers/food/drinks/soda_cans/cola", T);
  assert.ok(!can.isDrainable());
  can.attackSelf(H);
  assert.ok(can.isDrainable() && can.isRefillable());

  // The barrel's lid
  const barrel = world.spawn<any>("/obj/structure/fermenting_barrel", T);
  assert.ok(barrel.isDrainable() && !barrel.isRefillable());
  barrel.attackHand(H);
  assert.ok(!barrel.isDrainable() && barrel.isRefillable());
  assert.ok(barrel.examine(H).some((x: string) => x.includes("It's empty.")));

  // Mobs: injectable while allowed
  assert.ok(H.isInjectable(null) && !H.isInjectable(null, false));
});
