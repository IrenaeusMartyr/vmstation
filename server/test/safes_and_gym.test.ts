// Safes, the gym and the mop bucket
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("safes, gym equipment and the mop bucket", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sg = await import("../src/game/objects/safes_and_gym");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = stub();
  u.userkey = "safecracker";

  // A safe: locked until both tumblers line up
  const safe = world.spawn<any>("/obj/structure/safe", at(1));
  assert.ok(safe instanceof sg.Safe);
  safe.tumbler1Pos = 10;
  safe.tumbler1Open = 30;
  safe.tumbler2Pos = 0;
  safe.tumbler2Open = 50;
  safe.uiAct(u, "open", {});
  assert.ok(!safe.open, "locked");
  // With a stethoscope you hear the tumblers; turning the dial drags tumbler one along
  const scope = world.spawn<any>("/obj/item/clothing/neck/stethoscope", at(0));
  u.putInHands(scope);
  const heard: string[] = [];
  u.toChat = (m: string) => heard.push(m);
  safe.dial = 5;
  for (let i = 0; i < 25; i++) safe.uiAct(u, "increment", {});
  assert.ok(heard.some((m) => /clack|scrape|clank/.test(m)), "heard the tumbler move");
  assert.notEqual(safe.tumbler1Pos, 10, "tumbler one moved");
  // Line them up the hard way and it opens
  safe.tumbler1Pos = safe.tumbler1Open;
  safe.tumbler2Pos = safe.tumbler2Open;
  safe.uiAct(u, "open", {});
  assert.ok(safe.open && safe.iconState === "safe-open", "opened");
  const cash = world.spawn<any>("/obj/item/stack/spacecash/c100", at(0));
  u.drop?.(scope);
  u.putInHands(cash);
  safe.attackBy(cash, u);
  assert.equal(cash.loc, safe, "stashed");
  // Three big explosions break the lock for good
  const safe2 = world.spawn<any>("/obj/structure/safe", at(2));
  for (let i = 0; i < 3; i++) safe2.exAct(1);
  assert.ok(safe2.checkUnlocked(null, false) && safe2.desc.includes("lock seems to be broken"), "blown open");

  // The punching bag gets you exercised
  const bag = world.spawn<any>("/obj/structure/punching_bag", at(3));
  bag.attackHand(u);
  assert.ok(hasStatus(u, "exercised"), "exercised");

  // The stack lifter takes a while, then you feel stronger
  const lifter = world.spawn<any>("/obj/structure/weightmachine/stacklifter", at(4));
  assert.ok(lifter instanceof sg.WeightMachine);
  lifter.attackHand(u);
  assert.equal(u.getTurf(), at(4), "on the machine");
  assert.ok(lifter.objFlags & 2, "in use");
  for (let i = 0; i < 100 && lifter.objFlags & 2; i++) await passTime(100);
  assert.ok(!(lifter.objFlags & 2) && heard.some((m) => /stronger|world|robust|indestructible/.test(m)), "done");

  // The mop bucket wets a mop
  const bucket = world.spawn<any>("/obj/structure/mopbucket", at(3));
  bucket.reagents.add("/datum/reagent/water", 50);
  const mop = world.spawn<any>("/obj/item/mop", at(3));
  bucket.attackBy(mop, u);
  assert.equal(mop.reagents.total, 5, "wet");
  assert.equal(bucket.reagents.total, 45);
});
