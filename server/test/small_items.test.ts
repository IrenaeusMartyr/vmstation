// Mops, soap, signs, paint, the hot potato, picket signs and the latex balloon
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("small items", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const clear = (T: any) => T && T.isType("/turf/open/floor") && !T.density && !T.contents.some((c: any) => c.density || c.isMob?.());
  const floor: any = world.level(world.stationZ)!.turfs.find((T) => T && T.x > 20 && T.x < 200 && T.y > 20 && T.y < 200 && [0, 1, 2, 3].every((dx) => clear(world.turfAt(T.x + dx, T.y, T.z))));
  const at = (dx: number): any => world.turfAt(floor.x + dx, floor.y, floor.z)!;
  const user = world.spawn<any>("/mob/living/carbon/human", at(0));
  user.doAfter = async () => true;
  const spawn = (type: string, T: any = at(0), vars?: Record<string, unknown>) => world.spawn<any>(type, T, vars);

  await t.test("a mop needs the right reagents to clean", async () => {
    const mop = spawn("/obj/item/mop");
    const dirt = spawn("/obj/effect/decal/cleanable/dirt", at(1));
    assert.equal(mop.reagents.maxVolume, 15);
    await mop.afterAttack(at(1), user, true);
    assert.equal(dirt.destroyed, false, "dry");
    mop.reagents.add("/datum/reagent/consumable/milk", 5);
    await mop.afterAttack(at(1), user, true);
    assert.equal(dirt.destroyed, false, "milk cleans nothing");
    mop.reagents.clear();
    mop.reagents.add("/datum/reagent/water", 5);
    await mop.afterAttack(at(1), user, true);
    assert.equal(dirt.destroyed, true);
    assert.equal(mop.reagents.total, 4);
    const adv = spawn("/obj/item/mop/advanced");
    adv.process();
    assert.equal(adv.reagents.amount("/datum/reagent/water"), 1);
  });

  await t.test("soap wears out", async () => {
    const soap = spawn("/obj/item/soap");
    soap.uses = 2;
    const paint = spawn("/obj/item/paint/red");
    await paint.afterAttack(at(1), user, true);
    assert.equal(at(1).color, "#C73232");
    await soap.afterAttack(at(1), user, true);
    assert.equal(at(1).color, null, "paint washes off");
    assert.match(soap.examine(user).join(), /tiny bit left/);
    const dirt = spawn("/obj/effect/decal/cleanable/dirt", at(1));
    await soap.afterAttack(dirt, user, true);
    assert.ok(dirt.destroyed && soap.destroyed, "the last of it");
  });

  await t.test("signs come off the wall and are rewritten", async () => {
    const sign = spawn("/obj/structure/sign/warning/biohazard", at(1));
    const wrench = spawn("/obj/item/wrench");
    wrench.useTool = async () => true;
    await sign.attackBy(wrench, user);
    assert.ok(sign.destroyed);
    const backing: any = user.getTurf().contents.find((c: any) => c.type === "/obj/item/sign_backing");
    assert.equal(backing.signPath, "/obj/structure/sign/warning/biohazard");
    await backing.afterAttack(at(1), user, true);
    const again: any = at(1).contents.find((c: any) => c.type === "/obj/structure/sign/warning/biohazard");
    assert.ok(again && backing.destroyed);
    again.pixelY = 32;
    const choose = prompts.choose;
    prompts.choose = async () => "Medbay";
    await again.attackBy(spawn("/obj/item/pen"), user);
    prompts.choose = choose;
    const medbay: any = at(1).contents.find((c: any) => c.type === "/obj/structure/sign/departments/medbay/alt");
    assert.equal(medbay.pixelY, 32);
    const poster = spawn("/obj/structure/sign/poster/official/random", at(1));
    assert.ok(poster);
  });

  await t.test("the hot potato sticks, and is forced on", async () => {
    const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
    const potato = spawn("/obj/item/hot_potato/harmless");
    assert.ok(user.putInHands(potato));
    potato.attackSelf(user);
    assert.equal(potato.iconState, "potato_active");
    assert.equal(user.dropItem(potato), false, "stuck to the hand");
    user.stun(100, true);
    potato.process();
    assert.equal(user.reagents.amount("/datum/reagent/medicine/muscle_stimulant"), 5);
    assert.equal(user.color, "#ffff00");
    victim.putInHands(spawn("/obj/item/wrench", at(1)));
    victim.putInHands(spawn("/obj/item/crowbar", at(1)));
    await potato.afterAttack(victim, user, true);
    assert.ok(potato.loc === victim);
    assert.ok(victim.isHolding(potato), "made room for itself");
    assert.equal(user.color, null);
    potato.detonate();
    assert.ok(potato.destroyed);
    victim.qdel();
  });

  await t.test("picket signs, gavels, tasters and balloons", async () => {
    const text = prompts.text;
    prompts.text = async () => "FREE CARGO";
    const sign = spawn("/obj/item/picket_sign");
    await sign.retext(user);
    prompts.text = text;
    assert.equal(sign.name, "FREE CARGO sign");
    const tank = spawn("/obj/item/tank/internals/oxygen");
    const glove = spawn("/obj/item/latexballon");
    glove.attackBy(tank, user);
    assert.equal(glove.iconState, "latexballon_blow");
    glove.attackBy(spawn("/obj/item/pen"), user);
    assert.equal(glove.iconState, "latexballon_bursted");
  });

  await t.test("a hydroponics tray stands 8 pixels up", () => {
    assert.equal(spawn("/obj/machinery/hydroponics", at(2)).appearance().py, 8);
  });
});

test("protocol CRAB-17", async () => {
  const { world } = await import("../src/engine/world");
  const { Account } = await import("../src/game/economy");
  const floor: any = world.level(world.stationZ)!.turfs.find((T) => T && T.isType("/turf/open/floor") && T.x > 20 && T.y > 20 && !T.contents.length);
  const owner = world.spawn<any>("/mob/living/carbon/human", floor);
  const thief = new Account("Thief", "Assistant");
  const victim = new Account("Victim", "Assistant");
  thief.balance = 0;
  victim.balance = 1000;
  owner.getBankAccount = () => thief;
  const machine = world.spawn<any>("/obj/structure/checkoutmachine", floor, { bogdanoff: owner });
  machine.startUp();
  assert.ok(victim.beingDumped && !thief.beingDumped);
  assert.ok(victim.balance <= 950 && victim.balance >= 850);
  assert.ok(thief.balance >= 1000 - victim.balance);
  assert.equal(machine.appearance().py, -8);
  const card = world.spawn<any>("/obj/item/card/id", floor);
  card.account = victim.id;
  owner.doAfter = async () => true;
  await machine.attackBy(card, owner);
  assert.equal(victim.beingDumped, false, "cashed out");
  machine.qdel();
});
