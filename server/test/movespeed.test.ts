// What slows people down and speeds them up: limbs, crawling, dragging, the floor, jetpacks that only help in the air;
// and the arm implants, which EMPs retract or blow up
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.VMSTATION_ENV = "testing";

test("movement speed and arm implants", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { gameOptions } = await import("../src/game/gamemodes/game_options");
  const { MovementType } = await import("../src/engine/movable");
  const { ON_FOOT } = await import("../src/game/mobs/living");
  const { insertOrgan } = await import("../src/game/medical/organs");
  const { INDESTRUCTIBLE } = await import("../src/engine/obj");
  const { NODROP } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("speed", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const person = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.movespeedModifiers.clear();
    H.movementType = MovementType.Ground;
    H.species.movementDelay = () => 0;
    return H;
  };
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

  await t.test("walking, running, floors and simple animals", () => {
    assert.ok(gameOptions.runDelay === 100 && gameOptions.walkDelay === 400);
    const H = person(5, 5);
    close(H.movementDelay(), 1);
    H.moveIntent = "walk";
    close(H.movementDelay(), 4);
    H.moveIntent = "run";
    at(5, 5).slowdown = 1.5;
    close(H.movementDelay(), 2.5);
    H.movementType = MovementType.Flying;
    close(H.movementDelay(), 1);
    const C = spawn("/mob/living/simple_animal/cow", 8, 8);
    C.movespeedModifiers.clear();
    close(C.movementDelay(), 1 + 1 + C.speed);
  });

  await t.test("legs, leg cuffs, crawling and dragging", () => {
    const H = person(10, 5), V = person(11, 5);
    H.getNumLegs = () => 1;
    close(H.movementDelay(), 4);
    H.getNumLegs = () => 2;
    const cuffs = spawn("/obj/item/restraints/legcuffs", 10, 5);
    H.equipToSlot(cuffs, "legcuffed", true);
    close(H.movementDelay(), 1 + cuffs.slowdown);
    H.unequip(cuffs, true);
    H.pulling = V;
    V.lying = true;
    close(H.movementDelay(), 2.5);
    H.pulling = null;
    close(V.movementDelay(), 5);
  });

  await t.test("a jetpack only speeds you up while floating, and thrusters don't add to it", () => {
    const H = person(14, 5), J = spawn("/obj/item/tank/jetpack/oxygen", 14, 5), imp = spawn("/obj/item/organ/cyberimp/chest/thrusters", 14, 5);
    J.turnOn(H);
    close(H.movementDelay(), 1);
    H.movementType = MovementType.Ground | MovementType.Floating;
    close(H.movementDelay(), 0.75);
    insertOrgan(H, imp, null);
    H.addMovespeedModifier("test", -0.5, ON_FOOT);
    imp.owner = H;
    at(14, 5).air?.set?.("o2", 100);
    imp.on = true;
    H.addMovespeedModifier("CYBER_THRUSTER", -2, { movetypes: MovementType.Floating, conflict: "JETPACK" });
    close(H.movementDelay(), -1);
    H.movementType = MovementType.Ground;
    close(H.movementDelay(), 0.5);
  });

  await t.test("arm implants", () => {
    const H = person(20, 5), arm = spawn("/obj/item/organ/cyberimp/arm/combat", 20, 5);
    assert.deepEqual(arm.items.map((i: any) => i.type).sort(), ["/obj/item/assembly/flash/armimplant", "/obj/item/borg/stun", "/obj/item/gun/medbeam", "/obj/item/melee/transforming/energy/blade/hardlight"]);
    insertOrgan(H, arm, null);
    const flash = arm.items.find((i: any) => i.type === "/obj/item/assembly/flash/armimplant");
    assert.equal(flash.implant, arm);
    arm.extend(flash);
    assert.ok(H.held[1] === flash && flash.lightRange === 7 && flash.itemFlags & NODROP && flash.resistanceFlags & INDESTRUCTIBLE);
    arm.retract();
    assert.ok(flash.loc === arm && flash.lightRange === 0 && !(flash.itemFlags & NODROP));

    const V = person(24, 5), gun = spawn("/obj/item/organ/cyberimp/arm/gun/laser", 24, 5);
    insertOrgan(V, gun, null);
    for (let i = 0; i < 400 && !gun.failing; i++) gun.empAct(1);
    assert.ok(gun.failing && V.onFire && V.getFireLoss() >= 25);
  });
});
