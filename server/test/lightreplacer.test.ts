// The light replacer (lightreplacer.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("light replacer", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Light, LIGHT_OK, LIGHT_BROKEN } = await import("../src/game/machinery/lights");
  await bootGame();
  const light = [...world.instancesOf(Light)].find((l: any) => l.z === world.stationZ && l.on) as any;
  const t = light.getTurf();
  const jani = world.spawn<any>("/mob/living/carbon/human", t);
  jani.toChat = () => {};
  const lr = world.spawn<any>("/obj/item/lightreplacer", t);
  jani.putInHands(lr);
  light.breakLightTube();
  assert.equal(light.status, LIGHT_BROKEN);
  light.attackBy(lr, jani);
  assert.ok(light.status === LIGHT_OK && light.on, "replaced");
  assert.equal(lr.uses, 9);
  assert.equal(lr.bulbShards, 1, "the broken one went in as a fragment");
  // Glass refills it
  const glass = world.spawn<any>("/obj/item/stack/sheet/glass", t, { amount: 3 });
  lr.attackBy(glass, jani);
  assert.equal(lr.uses, 14);
  // Four fragments make a bulb
  lr.addShards(3, jani);
  assert.ok(lr.uses === 15 && lr.bulbShards === 0);
  // Emagged: it rigs them
  lr.emagAct(jani);
  assert.ok(lr.name.startsWith("shortcircuited"));
  light.breakLightTube();
  light.attackBy(lr, jani);
  assert.ok(light.rigged, "rigged");
});
