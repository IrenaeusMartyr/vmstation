// The resist verb against living.dm and carbon.dm: worked out of handcuffs over their breakout time and dropped, not
// twice at once; stop, drop and roll; unbuckling yourself while restrained taking the cuffs' time; the straightjacket
// that resisting never actually gets you out of (clear_cuffs only takes cuffs); a hulk breaking them; an alien
// breaking them at once; and user_unbuckle_mob's messages
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("resist", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const seen = H.visibleMessage.bind(H);
  H.visibleMessage = (msg: string, self?: string, ...rest: any[]) => {
    chat.push(msg);
    if (self) chat.push(self);
    return seen(msg, self, ...rest);
  };
  const said = (s: string) => chat.some((m) => m.includes(s));
  const ready = () => {
    H.nextMove = 0;
    H.lastSpecial = 0;
  };

  // ---- out of handcuffs ----
  const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  H.equipToSlot(cuffs, "handcuffed", true);
  let release!: (ok: boolean) => void;
  H.doAfter = () => new Promise<boolean>((r) => (release = r));
  ready();
  H.resist();
  assert.ok(said("attempts to remove") && said("1 minute"), "a minute's work");
  assert.ok(H.lastSpecial > world.time, "the breakout cooldown");
  ready();
  H.resist();
  assert.ok(said("already attempting to remove"), "not twice at once");
  release(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!H.handcuffed && cuffs.loc === here && said("manages to remove"), "off and on the floor");

  // ---- stop, drop and roll ----
  H.fireStacks = 4;
  H.onFire = true;
  ready();
  H.resist();
  assert.ok(H.fireStacks <= 0 && H.paralyzedUntil > world.time && said("stop, drop, and roll"), "rolling");
  await passTime(3100);
  assert.ok(!H.onFire && said("successfully extinguished"), "out");
  H.setParalyzed?.(0);
  H.paralyzedUntil = 0;
  H.updateMobility?.();

  // ---- buckled and cuffed ----
  const chair = world.spawn<any>("/obj/structure/chair", here);
  chair.buckleMob(H, false, false);
  assert.equal(H.buckledTo, chair, "buckled");
  const cuffs2 = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  H.equipToSlot(cuffs2, "handcuffed", true);
  H.doAfter = async () => true;
  H.doMob = async () => true;
  chat.length = 0;
  ready();
  H.resist();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(said("attempts to unbuckle") && !H.buckledTo && said("You unbuckle yourself from"), "unbuckled the slow way");

  // ---- the straightjacket: the struggle, but it stays on ----
  H.uncuff();
  const jacket = world.spawn<any>("/obj/item/clothing/suit/straight_jacket", null);
  H.equipToSlot(jacket, "wear_suit", true);
  chat.length = 0;
  ready();
  H.resist();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(said(`attempts to remove ${jacket.name}`) && H.slots.wear_suit === jacket, "clear_cuffs only takes cuffs");
  H.unequip(jacket, true);

  // ---- a hulk breaks them ----
  H.hasMutation = (t: string) => t.endsWith("/hulk");
  const cuffs3 = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  H.equipToSlot(cuffs3, "handcuffed", true);
  chat.length = 0;
  ready();
  H.resist();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(said("is trying to break") && cuffs3.destroyed && !H.handcuffed, "broken");

  // ---- an alien breaks them at once ----
  const A = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", here.getStep(4));
  A.toChat = () => {};
  const cuffs4 = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  A.equipToSlot?.(cuffs4, "handcuffed", true) || (A.handcuffed = cuffs4, cuffs4.forceMove(A));
  await A.cuffResist(cuffs4);
  assert.ok(cuffs4.destroyed && !A.handcuffed, "snapped");
});
