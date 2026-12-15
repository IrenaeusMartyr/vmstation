// The RSF and cookie synthesizer (RSF.dm), the power-fist (powerfist.dm) and the pneumatic cannons (pneumaticCannon.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("service fabricators, power-fist and pneumatic cannons", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const level = world.level(world.stationZ)!;
  const free = (x: any) => x?.isType("/turf/open/floor") && !x.density && !x.contents.some((c: any) => c.density);
  const here = level.turfs.find((x: any) => [0, 1, 2, 3, 4, 5, 6, 7].every((i) => free(x && world.turfAt(x.x + i, x.y, x.z)))) as any;
  const at = (i: number) => world.turfAt(here.x + i, here.y, here.z) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const heard: string[] = [];
  H.toChat = (m: string) => void heard.push(m);
  const on = (T: any, path: string) => T.contents.find((a: any) => a.isType(path));

  await t.test("the RSF", () => {
    const rsf = world.spawn<any>("/obj/item/rsf", here);
    rsf.afterAttack(at(1), H, true);
    assert.match(heard.pop()!, /enough matter/);
    for (let i = 0; i < 4; i++) rsf.attackBy(world.spawn<any>("/obj/item/rcd_ammo", here), H);
    assert.equal(rsf.matter, 30, "thirty at most");
    rsf.afterAttack(at(1), H, true);
    assert.ok(on(at(1), "/obj/item/reagent_containers/food/drinks/drinkingglass"));
    rsf.attackSelf(H);
    rsf.afterAttack(at(1), H, true);
    assert.ok(on(at(1), "/obj/item/paper"));
    assert.equal(rsf.matter, 28);
  });

  await t.test("the cookie synthesizer", () => {
    const synth = world.spawn<any>("/obj/item/cookiesynth", here);
    synth.emagAct(H);
    synth.attackSelf(H);
    synth.afterAttack(at(2), H, true);
    const cookie = on(at(2), "/obj/item/reagent_containers/food/snacks/cookie");
    assert.ok(cookie.reagents.has("/datum/reagent/toxin/chloralhydrate", 10), "a hacked one drugs its cookies");
    assert.equal(synth.matter, 9);
  });

  await t.test("the power-fist", () => {
    const fist = world.spawn<any>("/obj/item/melee/powerfist", here);
    const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
    fist.attack(victim, H);
    assert.match(heard.pop()!, /source of gas/);
    const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", here);
    H.putInHands(tank);
    fist.attackBy(tank, H);
    assert.equal(fist.tank, tank);
    fist.attackBy(world.spawn<any>("/obj/item/wrench", here), H);
    assert.equal(fist.fistoSetting, 2);
    const before = tank.air.totalMoles();
    fist.attack(victim, H);
    assert.ok(Math.abs(before - tank.air.totalMoles() - 6) < 0.01, "6 moles at the second setting");
    assert.ok(victim.getBruteLoss() >= 40, "twice the force");
    assert.ok(victim.throwing, "and they go flying");
    victim.qdel();
  });

  await t.test("pneumatic cannons", () => {
    const cannon = world.spawn<any>("/obj/item/pneumatic_cannon", here);
    H.putInHands(cannon);
    const wrench = world.spawn<any>("/obj/item/wrench", here);
    cannon.loadItem(wrench, null);
    cannon.afterAttack(at(5), H, false);
    assert.match(heard.pop()!, /source of gas/);
    const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", here);
    H.putInHands(tank);
    cannon.attackBy(tank, H);
    assert.ok(cannon.buildOverlays().some((o: any) => o.state === tank.iconState), "its tank shows");
    cannon.afterAttack(at(5), H, false);
    assert.ok(wrench.throwing && !cannon.loadedItems.length);

    const pies = world.spawn<any>("/obj/item/pneumatic_cannon/pie/selfcharge", here);
    for (let i = 0; i < 30; i++) pies.process();
    assert.equal(pies.loadedItems.length, 20, "twenty pies");
    assert.equal(pies.canItemAutoclick(), 1, "fires for as long as it's held");
    assert.ok(!pies.canLoadItem(world.spawn<any>("/obj/item/pen", here), H));
  });

  await t.test("a held press clicks again and again", async () => {
    const { clientMouseDown, clientMouseUp } = await import("../src/game/click");
    H.unequipEverything();
    const pies = world.spawn<any>("/obj/item/pneumatic_cannon/pie/selfcharge", here);
    for (let i = 0; i < 20; i++) pies.process();
    H.putInHands(pies);
    const clicks: any[] = [];
    H.clickOn = (A: any) => void clicks.push(A);
    const p: any = { mob: H, selectedTarget: null, activeMousedownItem: null };
    clientMouseDown(p, at(3), { px: 16, py: 16 });
    const { Master } = await import("../src/controllers/master");
    for (const until = Date.now() + 20000; Date.now() < until && clicks.length < 3; ) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(clicks.length >= 3);
    clientMouseUp(p, null, {});
    assert.equal(p.selectedTarget, null);
  });
});
