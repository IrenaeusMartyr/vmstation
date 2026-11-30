// Gateway: every away mission loads, and walking into an active gateway takes you there
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";
process.env.VMSTATION_NO_AWAY = "1";

test("gateway + away missions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  await bootGame();
  for (const m of settings.game.awayMissions) {
    const levels = world.loadMap(m, "away");
    assert.ok(levels.length, m);
  }
  const station = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/gateway/centerstation") as any;
  const away = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/gateway/centeraway") as any;
  assert.ok(station && away, "both gateways exist");
  station.setOn(true);
  const h = world.spawn<any>("/mob/living/carbon/human", station.getTurf().getStep(2));
  station.bumpedBy(h);
  assert.equal(h.z, away.z, "went through");
});
