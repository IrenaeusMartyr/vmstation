// The wish granters (wishgranter.dm, wildwest.dm), the avatar antagonist and the wish granter's gift
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wish granters", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const wg = await import("../src/game/wishgranter");
  const { getDNA } = await import("../src/game/genetics/dna");
  const { hasStatus, removeStatus } = await import("../src/game/status_effects");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    return h;
  };

  // The cube's granter: touch twice and become its avatar
  const g = world.spawn<any>("/obj/machinery/wish_granter", here);
  const a = mk();
  g.attackHand(a);
  assert.ok(!a.mind?.hasAntagDatum(wg.WishgranterAvatar) && a.said.some((m: string) => m.includes("Are you really sure")));
  g.attackHand(a);
  assert.ok(a.mind?.hasAntagDatum(wg.WishgranterAvatar), "the avatar");
  const dna = getDNA(a);
  for (const m of ["hulk", "thermal/x_ray", "space_adaptation", "telekinesis"]) assert.ok(dna.checkMutation(`/datum/mutation/human/${m}`), m);
  g.attackHand(mk());
  assert.equal(g.charges, 0);

  // The dark one: immortality, at a price
  const dark = world.spawn<any>("/obj/machinery/wish_granter_dark", here);
  const b = mk();
  dark.attackHand(b);
  dark.attackHand(b);
  wg.grantWish(b, dark, "Immortality");
  assert.equal(b.speciesId, "shadow", "the price");
  assert.ok(b.immortal);
  b.death();
  const { applyStatus } = await import("../src/game/status_effects");
  applyStatus(b, "wish_granters_gift");
  assert.ok(hasStatus(b, "wish_granters_gift"));
  removeStatus(b, "wish_granters_gift");
  assert.notEqual(b.stat, Stat.Dead, "back from the dead");

  // Wealth leaves a closet full of everything
  const c = mk();
  wg.grantWish(c, dark, "Wealth");
  const closet: any = here.contents.find((x: any) => x.type === "/obj/structure/closet/syndicate/resources/everything");
  assert.ok(closet && closet.contents.length >= 30, "two stacks of everything");

  // The meat grinder goes off once
  const grinder = world.spawn<any>("/obj/effect/meatgrinder", here);
  const d = mk();
  d.userkey = "victim";
  grinder.crossed(d);
  assert.ok(grinder.destroyed, "triggered");
});
