// Every ship holds her air (docs/2026-12-21-frontier.md): no floor with air on it is open to one without
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_NO_RUINS = "1";
process.env.VMSTATION_NO_AWAY = "1";
process.env.VMSTATION_NO_LAVALAND = "1";
process.env.VMSTATION_NO_STATION = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("hulls", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireTimers } = await import("../src/engine/datum");
  await bootGame();
  for (let i = 0; i < 30; i++) { world.time += 10; fireTimers(world.time); await null; }
  const Y = await import("../src/game/frontier/systems");
  assert.ok(Y.states.size >= 9);
  const amount = (T: any) => T.air?.totalMoles?.() ?? 0;
  const leaks: string[] = [];
  for (const st of Y.states.values()) {
    for (const T of st.S.shuttle.turfs()) {
      // An open deck has no air of its own to lose, and a lander's stands in a hangar. A heater keeps the air off its nozzle
      if (T.contents.some((A) => A.isType("/obj/structure/shuttle/engine")) || T.density || T.type.includes("airless") || amount(T) < 1) continue;
      for (const U of (T as any).atmosAdjacentTurfs ?? []) if (amount(U) < 1 && (U.isType("/turf/open/space") || Y.stateAboard(U) === st)) leaks.push(`${st.spec.id} ${T.area?.name} ${T.x},${T.y} -> ${U.type} ${U.x},${U.y}`);
    }
  }
  if (process.env.HULLS) console.log(leaks.map((l) => `LEAK ${l}`).join("\n"));
  assert.deepEqual(leaks.slice(0, 20), [], `${leaks.length} places open to space`);
});
