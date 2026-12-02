// organs: everyone has them, losing them hurts, and only a brain with someone in it goes in an MMI
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("organs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { organs, getOrgan, removeOrgan } = await import("../src/game/medical/organs");
  const { Stat } = await import("../src/engine/mob");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  assert.equal(organs(h).length, 9, "nine organs");
  removeOrgan(h, getOrgan(h, "heart")!, null);
  const sub = Master.subsystems.find((s: any) => s.name === "Organs") as any;
  for (let i = 0; i < 5; i++) sub.fire();
  assert.ok(h.oxyLoss >= 30, `no heart = suffocating (${h.oxyLoss})`);
  const brain = getOrgan(h, "brain")!;
  removeOrgan(h, brain, null);
  assert.equal(h.stat, Stat.Dead, "no brain = dead");
  assert.ok(brain.name.includes("brain"));
  const mmi = world.spawn<any>("/obj/item/mmi", floor);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.putInHand(brain, doc.activeHand);
  mmi.attackBy(brain, doc);
  // Nobody was playing this body, so its brain is empty and the MMI won't take it (test/brain_mmi covers a full one)
  assert.equal(mmi.brain, null, "an empty brain is refused");
});
