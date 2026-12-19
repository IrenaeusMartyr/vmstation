// Voice analyzer, health sensor, infrared tripwire, mousetrap
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("more assemblies", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  // a long open corridor-ish spot
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    let ok = true;
    for (let i = 1; i <= 3; i++) { const n = world.turfAt(t.x, t.y - i, t.z) as any; if (!n || n.density || n.isBlocked()) ok = false; }
    if (ok) { floor = t; break; }
  }
  const pulses: any[] = [];
  world.events.on("assemblyPulse", (a: any) => pulses.push(a));
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  // Voice: record "banana", then hear it
  const v = world.spawn<any>("/obj/item/assembly/voice", floor);
  v.attackSelf(h);
  assert.equal(v.listening, true);
  world.events.emit("hear", h, "banana", "galactic_common", "say", 7, h);
  assert.equal(v.recorded, "banana");
  v.addTimer = (fn: () => void) => fn();
  world.events.emit("hear", h, "i love a good BANANA split", "galactic_common", "say", 7, h);
  assert.ok(pulses.includes(v), "voice analyzer pulsed");
  // Health sensor in a pocket of someone in crit
  const hs = world.spawn<any>("/obj/item/assembly/health", h);
  hs.toggleScan();
  hs.nextActivate = 0;
  hs.process();
  assert.ok(!pulses.includes(hs), "healthy, no pulse");
  h.adjustBruteLoss(150);
  hs.process();
  assert.ok(pulses.includes(hs), "health sensor pulsed on crit");
  h.adjustBruteLoss(-150);
  // Infrared: beam south, someone walks through
  const ir = world.spawn<any>("/obj/item/assembly/infra", floor);
  ir.dir = 2;
  ir.on = true;
  ir.refreshBeam();
  assert.ok(ir.beams.length >= 3, `beam drawn (${ir.beams.length})`);
  const walker = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y - 2, floor.z) ?? floor);
  ir.beams[1].crossed(walker, null);
  assert.ok(pulses.includes(ir), "tripwire pulsed");
  ir.on = false;
  ir.process();
  assert.equal(ir.beams.length, 0, "beam cleared when off");
  // Mousetrap: walking is safe, running is not
  const mt = world.spawn<any>("/obj/item/assembly/mousetrap/armed", floor);
  assert.equal(mt.armed, true);
  h.moveIntent = "walk";
  mt.crossed(h, null);
  assert.equal(mt.armed, true, "careful walker is fine");
  h.moveIntent = "run";
  h.slots.shoes && h.unequip(h.slots.shoes, true);
  mt.crossed(h, null);
  assert.equal(mt.armed, false, "snap");
  assert.ok(pulses.includes(mt));
});
