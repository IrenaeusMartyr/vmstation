// the orion trail: play until something happens
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("orion trail", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { OrionTrail } = await import("../src/game/machinery/orion");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const o = world.spawn<any>("/obj/machinery/computer/arcade/orion_trail", floor);
  o.stat = 0;
  assert.ok(o instanceof OrionTrail);
  assert.equal(o.uiData(h).title, "The Orion Trail");
  o.uiAct(h, "newgame", {});
  assert.equal(o.settlers.length, 4);
  assert.ok(o.settlers.includes(h.name), "you're on the crew");
  assert.equal(o.uiData(h).title, "Pluto");
  // play: always pick the first sensible button until the game ends or we hit orion
  let steps = 0;
  while (steps++ < 200 && o.status !== 1 && o.status !== 3) {
    const d = o.uiData(h);
    const b = d.buttons.find((x: any) => !["killcrew", "raid", "sellcrew"].includes(x.act)) ?? d.buttons[0];
    o.uiAct(h, b.act, b.params ?? {});
  }
  console.log("ended after", steps, "steps, status", o.status, "turns", o.turns, "food", o.food, "fuel", o.fuel);
  assert.ok(o.status === 1 || o.status === 3, "the trail ends one way or another");
});
