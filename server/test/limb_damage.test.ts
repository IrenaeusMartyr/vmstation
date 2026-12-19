// Per-limb damage and disabled limbs (bodyparts.dm update_disabled), and the frail quirk
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("limb damage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { limbDamage, isLimbDisabled } = await import("../src/game/mobs/limbs");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) { here = t; break; }
  }
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const tool = world.spawn<any>("/obj/item/crowbar", here);
  h.putInHand(tool, 0);
  h.applyDamage(30, "brute", "l_hand");
  assert.equal(Math.round(limbDamage(h, "l_arm").brute), 30, "aimed at the arm");
  assert.ok(!isLimbDisabled(h, "l_arm"));
  h.applyDamage(25, "brute", "l_arm");
  assert.ok(isLimbDisabled(h, "l_arm"), "past 50: limp");
  assert.equal(tool.loc, here, "dropped what it held");
  assert.ok(!h.putInHand(tool, 0), "can't hold anything with it");
  // Healing brings it back once it's under half
  h.adjustBruteLoss(-20);
  h.applyDamage(0.1, "brute", "chest");
  assert.ok(isLimbDisabled(h, "l_arm"), "inertia");
  h.adjustBruteLoss(-30);
  h.applyDamage(0.1, "brute", "chest");
  assert.ok(!isLimbDisabled(h, "l_arm"), "usable again");

  // Frail: 60% is enough
  const f = world.spawn<any>("/mob/living/carbon/human", here);
  f.traits.add(Trait.EasyLimbDisable);
  f.applyDamage(31, "brute", "r_leg");
  assert.ok(isLimbDisabled(f, "r_leg"), "frail bones give out at 30");
  const lines: string[] = [];
  const { healthScan } = await import("../src/game/medical/medical");
  healthScan({ toChat: (s: string) => lines.push(s) } as any, f);
  assert.ok(lines.some((l) => l.includes("Right leg: <font color='red'>31</font>")), lines.join("\n"));
});
