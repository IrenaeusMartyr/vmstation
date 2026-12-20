// Tanks (tanks.dm, tank_types.dm, jetpack.dm) and the single tank bomb (bomb.dm): each kind's gas, the internals
// button and valve, the release pressure window and remove_air_volume, leaking and rupturing under pressure, a tank
// and an igniter assembly made a bomb, and the jetpacks' gas and buttons
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("tanks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/items/tanks");
  const { ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T20C } = await import("../src/game/atmos/gas");
  const { SSobj } = await import("../src/controllers/subsystems");
  await bootGame();
  // Keeps a tank out of SSobj, so only the test runs its checks
  const SSobjOff = (tank: any) => SSobj.processing.delete(tank);
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.5, `${what}: ${a} vs ${b}`);

  // Each kind's gas at room temperature
  const o2 = world.spawn<any>("/obj/item/tank/internals/oxygen", floor);
  near(o2.air.pressure(), 6 * ONE_ATMOSPHERE, "oxygen tank at six atmospheres");
  assert.equal(o2.distributePressure, T.TANK_DEFAULT_RELEASE_PRESSURE);
  const emergency = world.spawn<any>("/obj/item/tank/internals/emergency_oxygen", floor);
  assert.equal(emergency.air.volume, 1);
  near(emergency.air.pressure(), 10 * ONE_ATMOSPHERE, "emergency tank at ten");
  const air = world.spawn<any>("/obj/item/tank/internals/air", floor);
  assert.ok(air.air.get("o2") > 0 && air.air.get("n2") > air.air.get("o2"), "air is mostly nitrogen");
  const belt = world.spawn<any>("/obj/item/tank/internals/plasmaman/belt/full", floor);
  near(belt.air.pressure(), 10 * ONE_ATMOSPHERE, "full belt plasma tank");
  assert.equal(world.spawn<any>("/obj/item/tank/internals/oxygen/empty", floor).air.totalMoles(), 0);
  const jet = world.spawn<any>("/obj/item/tank/jetpack/oxygen", floor);
  near(jet.air.pressure(), 6 * ONE_ATMOSPHERE, "an oxygen jetpack is full");
  assert.ok(world.spawn<any>("/obj/item/tank/jetpack/carbondioxide", floor).air.get("co2") > 0, "carbon dioxide jetpack");
  assert.equal(world.spawn<any>("/obj/item/tank/jetpack/improvised", floor).air.totalMoles(), 0, "the improvised one starts empty");

  // The internals button comes with holding it; it needs a mask that takes internals
  h.putInActiveHand(o2);
  assert.ok(h.actions.some((a: any) => a.name === "Set Internals"), "the button");
  o2.actions[0].trigger();
  assert.ok(said.includes("<span class='warning'>You need a mask!</span>"));
  h.equipToSlot(world.spawn<any>("/obj/item/clothing/mask/breath", floor), "wear_mask", true);
  o2.actions[0].trigger();
  assert.equal(h.internal, o2);
  assert.ok(said.includes(`<span class='notice'>You open ${o2.name} valve.</span>`));
  o2.actions[0].trigger();
  assert.equal(h.internal, null);
  assert.ok(said.includes(`<span class='notice'>You close ${o2.name} valve.</span>`));

  // The release pressure, and a breath's worth of gas at it
  o2.uiAct(h, "pressure", { pressure: "max" });
  near(o2.distributePressure, Math.floor(T.TANK_MAX_RELEASE_PRESSURE), "max");
  o2.uiAct(h, "pressure", { pressure: "input", value: "50" });
  assert.equal(o2.distributePressure, 50);
  o2.uiAct(h, "pressure", { pressure: "reset" });
  assert.equal(o2.distributePressure, 16);
  const before = o2.air.totalMoles();
  const breath = o2.removeAirVolume(0.5);
  near(breath.totalMoles() * 1000, ((16 * 0.5) / (R_IDEAL_GAS_EQUATION * T20C)) * 1000, "a half-litre breath at 16 kPa");
  near((before - o2.air.totalMoles()) * 1000, breath.totalMoles() * 1000, "taken from the tank");
  assert.ok(o2.uiData(h).html.includes("Release Pressure"));

  // Over thirty atmospheres the tank weakens, then leaks a quarter at a time; over thirty-five it bursts
  const leaky = world.spawn<any>("/obj/item/tank/internals/oxygen/empty", floor);
  leaky.air.set("o2", (32 * ONE_ATMOSPHERE * leaky.volume) / (R_IDEAL_GAS_EQUATION * T20C));
  SSobjOff(leaky);
  for (let i = 0; i < 3; i++) leaky.checkStatus();
  assert.equal(leaky.integrity, 0);
  const full = leaky.air.totalMoles();
  leaky.checkStatus();
  near(leaky.air.totalMoles(), full * 0.75, "a quarter leaked");
  const burst = world.spawn<any>("/obj/item/tank/internals/oxygen/empty", floor);
  SSobjOff(burst);
  burst.air.set("o2", (36 * ONE_ATMOSPHERE * burst.volume) / (R_IDEAL_GAS_EQUATION * T20C));
  burst.integrity = 0;
  burst.checkStatus();
  assert.ok(burst.destroyed, "burst");
  // Under the leak pressure it mends
  leaky.air.set("o2", 1);
  leaky.checkStatus();
  assert.equal(leaky.integrity, 1);

  // An igniter assembly makes a tank a bomb; unwelded it only lets the gas out
  const plasma = world.spawn<any>("/obj/item/tank/internals/plasma", floor);
  SSobjOff(plasma);
  const holder = world.spawn<any>("/obj/item/assembly_holder", floor);
  holder.assemble(world.spawn<any>("/obj/item/assembly/igniter", floor), world.spawn<any>("/obj/item/assembly/signaler", floor), null);
  h.dropItem(o2);
  h.putInActiveHand(plasma);
  plasma.attackBy(holder, h);
  const bomb = plasma.loc;
  assert.ok(bomb instanceof T.OneTankBomb, "a single tank bomb");
  assert.equal(bomb.bombtank, plasma);
  assert.equal(bomb.bombassembly, holder);
  assert.ok(h.held.includes(bomb), "in hand");
  assert.equal(bomb.iconState, plasma.iconState);
  bomb.assemblyPulsed(holder, holder.left);
  await passTime(1200);
  assert.equal(plasma.air.totalMoles(), 0, "the gas spat out");
  assert.ok(!plasma.destroyed);
  // The wrench takes it apart
  const wrench = world.spawn<any>("/obj/item/wrench", floor);
  await bomb.attackBy(wrench, h);
  assert.ok(bomb.destroyed);
  assert.equal(plasma.loc, h.getTurf());
  assert.equal(plasma.master, null);

  // A jetpack's buttons, and its gas used up by thrust
  h.dropItem(bomb);
  h.equipToSlot(jet, "back", true);
  assert.deepEqual(jet.actions.map((a: any) => a.name), ["Set Internals", "Toggle Jetpack", "Toggle Jetpack Stabilization"]);
  jet.actions[1].trigger();
  assert.ok(jet.on && jet.iconState === "jetpack-on");
  const moles = jet.air.totalMoles();
  assert.ok(jet.allowThrust(0.01, h));
  near(moles - jet.air.totalMoles(), 0.01, "a little gas per move");
  jet.actions[2].trigger();
  assert.ok(jet.stabilizers);
  jet.actions[1].trigger();
  assert.ok(!jet.on && !jet.stabilizers && jet.iconState === "jetpack");
});

