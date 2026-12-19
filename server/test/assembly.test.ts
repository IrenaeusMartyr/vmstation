// Signalers, timers, door pranks and tank bombs. Nobody try this at home
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("assemblies, door wires, transfer valves", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const A = await import("../src/game/items/assembly");
  const { TransferValve } = await import("../src/game/atmos/bombs");
  const { Airlock } = await import("../src/game/machinery/airlock");
  await bootGame();
  const z = world.stationZ;
  let floor = null as any;
  for (const t of world.level(z)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);

  // Two signalers on the same freq/code talk to each other
  const s1 = world.spawn<any>("/obj/item/assembly/signaler", floor);
  const s2 = world.spawn<any>("/obj/item/assembly/signaler", floor);
  assert.ok(s1 instanceof A.Signaler);
  let pulsed = 0;
  world.events.on("assemblyPulse", (a: any) => { if (a === s2) pulsed++; });
  s1.signal(h);
  assert.equal(pulsed, 1, "same code heard");
  s2.code = 31;
  s1.signal(h);
  assert.equal(pulsed, 1, "different code ignored");
  s2.code = 30;

  // Clip it onto a door's bolt wire and signal it
  const door = [...world.atoms.values()].find((a: any) => a instanceof Airlock && a.hasPower() && !a.locked) as any;
  assert.ok(door, "found a powered airlock");
  door.panelOpen = true;
  const dt = door.getTurf();
  h.forceMove(world.neighbours(dt).find((n: any) => !n.density) ?? dt);
  h.putInHand(s2, h.activeHand);
  const bolts = door.wires.getColorOfWire("Bolts");
  door.wires.uiAct(h, "attach", { color: bolts });
  assert.equal(s2.loc, door, "signaler on the wire");
  s1.signal(h);
  assert.ok(door.locked, "bolted remotely");

  // Timer + signaler holder: the timer going off sends the signal
  const tm = world.spawn<any>("/obj/item/assembly/timer", h.getTurf());
  const s3 = world.spawn<any>("/obj/item/assembly/signaler", h.getTurf());
  tm.secured = false; s3.secured = false;
  h.putInHand(tm, h.activeHand);
  tm.attackBy(s3, h);
  const holder = tm.pair;
  holder.forceMove(h.getTurf()); // Used to leave a phantom in your hand
  assert.ok(holder instanceof A.AssemblyHolder, "holder made");
  tm.uiAct(h, "time", { value: 1 });
  tm.uiAct(h, "toggle", {});
  s3.nextActivate = 0;
  tm.process();
  // The other side of the holder is activated asynchronously (INVOKE_ASYNC)
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!door.locked, "timer pulsed the signaler which pulsed the bolts again");

  // ttv: hot plasma + oxygen, signaler on the valve
  const ttv = world.spawn<any>("/obj/item/transfer_valve", h.getTurf());
  assert.ok(ttv instanceof TransferValve);
  const p = world.spawn<any>("/obj/item/tank/internals/plasma", h.getTurf());
  const o = world.spawn<any>("/obj/item/tank/internals/oxygen", h.getTurf());
  p.air.gases = { plasma: 20 }; p.air.temperature = 2000;
  o.air.gases = { o2: 40 }; o.air.temperature = 100;
  for (const t of [p, o]) { h.putInHand(t, h.activeHand); ttv.attackBy(t, h); }
  const s4 = world.spawn<any>("/obj/item/assembly/signaler", h.getTurf());
  s4.secured = false;
  h.putInHand(s4, h.activeHand);
  ttv.attackBy(s4, h);
  assert.ok(ttv.attachedDevice === s4, "device attached");
  s4.code = 77; s1.code = 77;
  s1.nextActivate = 0;
  s1.signal(h);
  assert.ok(ttv.valveOpen, "valve opened by signal");
  let boomed = false;
  for (let i = 0; i < 30 && !boomed; i++) { o.process(); boomed = o.destroyed; }
  assert.ok(boomed, "tank went boom");
  assert.ok(ttv.destroyed, "valve went with it");
});
