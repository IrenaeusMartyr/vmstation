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
  assert.equal(station.awaygate, away, "linked to the away gate");
  const h = world.spawn<any>("/mob/living/carbon/human", station.getTurf().getStep(2));
  let said = "";
  h.toChat = (m: string) => (said += m);
  station.stat = 0;
  station.attackHand(h);
  assert.ok(said.includes("triangulation"), "still triangulating");
  station.wait = 0;
  station.attackHand(h);
  assert.equal(station.active, 1, "switched on");
  assert.ok(station.linked.every((g: any) => g.active), "the frame lights up");
  station.bumpedBy(h);
  assert.equal(h.z, away.z, "went through");
  assert.equal(h.getTurf(), away.getTurf().getStep(2), "out of the south side");
  // the away gate refuses exiles
  away.attackHand(h);
  assert.equal(away.active, 1);
  world.spawn<any>("/obj/item/implant/exile", null).implant(h, null, true);
  away.bumpedBy(h);
  assert.equal(h.z, away.z, "exile refused");
});
