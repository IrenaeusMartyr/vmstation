// Reactive armour (items/reactive_armour.ts) and manned turrets (machinery/manned_turret.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("reactive armour and manned turrets", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { TESLA_IGNORE_1 } = await import("../src/engine/atom");
  await bootGame();
  const lvl = world.loadSpaceLevel("reactive test", "space", 60, 60, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => H.said.push(m);
    return H;
  };
  const suit = (kind: string, x: number, y: number) => {
    const A = spawn(`/obj/item/clothing/suit/armor/reactive/${kind}`, x, y);
    A.hitReactionChance = 100;
    return A;
  };
  const hit = (A: any, H: any) => A.hitReaction(H, H, "the toolbox", 0, 10, 0);

  await t.test("an anomaly core decides what the shell becomes", () => {
    const H = human(5, 5);
    for (const [core, kind] of [["grav", "repulse"], ["flux", "tesla"], ["bluespace", "teleport"], ["pyro", "stealth"]]) {
      const shell = spawn("/obj/item/reactive_armour_shell", 5, 6), C = spawn("/obj/item/assembly/signaler/anomaly", 5, 5);
      C.anomalyType = `/obj/effect/anomaly/${core}`;
      shell.attackBy(C, H);
      const made = at(5, 6).contents.find((c: any) => c.isType("/obj/item/clothing/suit/armor/reactive"));
      assert.equal(made?.type, `/obj/item/clothing/suit/armor/reactive/${kind}`);
      assert.ok(shell.destroyed && C.destroyed);
      made.qdel();
    }
  });

  await t.test("it has to be switched on, and an EMP switches it off", () => {
    const H = human(30, 30), A = suit("teleport", 30, 30);
    assert.ok(!hit(A, H) && H.loc === at(30, 30), "off");
    A.attackSelf(H);
    assert.ok(A.active && A.iconState === "reactive");
    assert.ok(hit(A, H) && H.loc !== at(30, 30), "flung clear");
    assert.ok(Math.max(Math.abs(H.x - 30), Math.abs(H.y - 30)) <= 6);
    const where = H.loc;
    assert.ok(!hit(A, H) && H.loc === where, "still recharging");
    A.empAct(1);
    assert.ok(!A.active && A.iconState === "reactiveoff" && A.reactivearmorCooldown === world.time + 20000);
  });

  await t.test("fire, repulse, tesla, table and stealth", () => {
    const H = human(20, 20), V = human(22, 20);
    const fire = suit("fire", 20, 20);
    fire.attackSelf(H);
    assert.ok(hit(fire, H) && V.onFire && !H.onFire);
    V.extinguish();
    const repulse = suit("repulse", 20, 20), thrown: any[] = [];
    repulse.attackSelf(H);
    V.safeThrowAt = (T: any) => thrown.push(T);
    assert.ok(hit(repulse, H) && thrown.length === 1 && thrown[0].x > 22, "pushed away");
    const tesla = suit("tesla", 20, 20);
    tesla.equipped(H, "wear_suit");
    assert.ok(H.flags1 & TESLA_IGNORE_1, "the wearer is left alone");
    tesla.dropped(H);
    assert.ok(!(H.flags1 & TESLA_IGNORE_1));
    const table = suit("table", 20, 20);
    table.attackSelf(H);
    assert.ok(hit(table, H) && H.loc.contents.some((c: any) => c.isType("/obj/structure/table")), "on the table");
    H.setParalyzed?.(0);
    const stealth = suit("stealth", 20, 20);
    stealth.attackSelf(H);
    assert.equal(hit(stealth, H), false, "the blow still lands");
    assert.equal(H.alpha, 0);
    assert.ok([...world.mobs].some((m) => m.isType("/mob/living/simple_animal/hostile/illusion/escape")));
  });

  await t.test("a turret's gunner has both hands full and can't let go", () => {
    const G = spawn("/obj/machinery/manned_turret", 40, 40), H = human(41, 40), pen = spawn("/obj/item/pen", 41, 40);
    H.putInHands(pen);
    assert.ok(G.userBuckleMob(H, H));
    assert.ok(H.loc === G.loc && G.anchored && pen.loc === G.loc && H.held.every((i: any) => i?.isType("/obj/item/gun_control")), "at the controls");
    assert.ok(!H.dropItem(H.held[0]));
    const timers: [() => void, number][] = [];
    G.addTimer = (fn: () => void, ds: number) => timers.push([fn, ds]);
    const V = human(46, 40);
    H.held[0].afterAttack(V, H, false, {});
    assert.equal(G.dir, 4, "it turns to the target");
    assert.ok(H.pixelX === -14 && H.pixelY === 0);
    assert.equal(timers.length, 40, "a volley of forty");
    timers[0][0]();
    assert.ok([...world.atoms.values()].some((a: any) => a.isType("/obj/item/projectile/bullet/manned_turret") && a.firer === H));
    H.held[0].afterAttack(V, H, false, {});
    assert.equal(timers.length, 40, "not until it has cooled down");
    G.unbuckleMob(H, true);
    assert.ok(!G.anchored && H.held.every((i: any) => !i) && H.pixelX === 0);
    G.numberOfShots = 0;
  });
});
