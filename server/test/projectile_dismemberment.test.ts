// check_projectile_dismemberment() against living_defense.dm and carbon_defense.dm: a round with a dismemberment bonus
// takes off the limb it hits once that limb's damage is within the bonus of its limit, and not before
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("projectile dismemberment", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = () => {};
  // the .50 round's bonus is a whole arm's worth: any arm it hits comes off
  const sniper = world.spawn<any>("/obj/item/projectile/bullet/p50", null);
  sniper.damage = 1;
  sniper.defZone = "r_arm";
  H.bulletAct(sniper, sniper.defZone);
  assert.ok(!H.getBodypart("r_arm"), "the sniper round takes the arm");
  const shoot = (zone: string) => {
    const P = world.spawn<any>("/obj/item/projectile/plasma", null);
    assert.equal(P.dismemberment, 20, "the plasma cutter's bonus");
    P.damage = 1;
    P.defZone = zone;
    H.bulletAct(P, P.defZone);
  };
  // a fresh arm stays on
  shoot("l_arm");
  assert.ok(H.getBodypart("l_arm"), "too healthy to lose");
  // an arm within twenty of its limit comes off
  const arm = H.getBodypart("l_arm");
  arm.receiveDamage(arm.maxDamage - 20, 0);
  shoot("l_arm");
  assert.ok(!H.getBodypart("l_arm"), "shot off");
  // an ordinary bullet never dismembers
  const leg = H.getBodypart("r_leg");
  leg.receiveDamage(leg.maxDamage - 1, 0);
  const B = world.spawn<any>("/obj/item/projectile/bullet", null);
  B.damage = 1;
  B.defZone = "r_leg";
  H.bulletAct(B, B.defZone);
  assert.ok(H.getBodypart("r_leg"), "no bonus, no dismemberment");
});
