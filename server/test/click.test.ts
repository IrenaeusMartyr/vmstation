// _onclick/click.dm: Click() emitting COMSIG_CLICK, the mob's ClickOn() (the next_click throttle, click_intercept,
// COMSIG_MOB_CLICKON, the modified clicks, adjacency and CanReach() through storage, the melee chain against
// RangedAttack and UnarmedAttack), and pointed()
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("click", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { clickOn } = await import("../src/game/click");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const P = (extra: Record<string, unknown> = {}) => ({ button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16, ...extra }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    for (const x of [...h.held]) if (x) h.dropItem(x);
    return h;
  };
  const click = (m: any, A: any, extra: Record<string, unknown> = {}) => {
    m.nextClick = 0;
    m.nextMove = 0;
    clickOn(m, A, P(extra));
  };

  const A = human(0);
  const B = human(1);

  // An empty hand next to someone: UnarmedAttack(), so attack_hand() runs
  let touched = 0;
  const onHand = (t: any, m: any) => { if (t === B && m === A) touched++; };
  world.events.on("preAttackHand", onHand);
  click(A, B);
  assert.equal(touched, 1, "attack_hand");
  assert.ok(A.nextMove > world.time, "the melee cooldown");
  // Inside next_click the click is dropped
  A.nextMove = 0;
  clickOn(A, B, P());
  assert.equal(touched, 1, "throttled");

  // COMSIG_CLICK fires for the atom whatever happens next
  const seen: any[] = [];
  const onClick = (t: any) => seen.push(t);
  world.events.on("atomClick", onClick);
  click(A, B);
  assert.deepEqual(seen, [B]);
  world.events.off("atomClick", onClick);

  // COMSIG_MOB_CANCEL_CLICKON stops it
  const cancel = (_m: any, _a: any, _p: any, c: { cancelled: boolean }) => { c.cancelled = true; };
  world.events.on("mobClickOn", cancel);
  click(A, B);
  assert.equal(touched, 2, "unchanged by the cancelled click");
  world.events.off("mobClickOn", cancel);

  // A click_intercept takes the click
  const taken: any[] = [];
  A.clickIntercept = { interceptClickOn: (_u: any, _p: any, t: any) => (taken.push(t), true) };
  click(A, B);
  assert.deepEqual(taken, [B]);
  assert.equal(touched, 2);
  A.clickIntercept = null;
  world.events.off("preAttackHand", onHand);

  // Shift-click examines; it happens before the incapacitation check
  const pen = world.spawn<any>("/obj/item/pen", at(1));
  let examined = 0;
  const origShift = pen.shiftClick.bind(pen);
  pen.shiftClick = (u: any) => { examined++; return origShift(u); };
  A.paralyze(5000);
  click(A, pen, { shift: true });
  assert.equal(examined, 1, "examined while down");
  // But a plain click does nothing while incapacitated
  click(A, pen);
  assert.ok(!A.isHolding(pen));
  A.paralyzedUntil = 0;
  A.updateMobility();

  // An empty hand on an item in reach picks it up
  click(A, pen);
  assert.ok(A.isHolding(pen), "picked up");

  // The held item on something in reach: the melee chain, attackby() on the target
  const paper = world.spawn<any>("/obj/item/paper", at(1));
  let hitWith: any = null;
  const origBy = paper.attackBy.bind(paper);
  paper.attackBy = (I: any, u: any, p: any) => { hitWith = I; return origBy(I, u, p); };
  click(A, paper);
  assert.equal(hitWith, pen, "attackby with the pen");

  // Out of reach: afterattack(proximity false) with something in hand, RangedAttack without
  const far = world.spawn<any>("/obj/item/paper", at(4));
  let ranged: any = null;
  const onRanged = (m: any, t: any) => { if (m === A) ranged = t; };
  world.events.on("mobAttackRanged", onRanged);
  let after: any = null;
  const origAfter = pen.afterAttack.bind(pen);
  pen.afterAttack = (t: any, u: any, prox: boolean, p: any) => { after = [t, prox]; return origAfter(t, u, prox, p); };
  click(A, far);
  assert.deepEqual(after, [far, false]);
  assert.equal(ranged, null);
  A.dropItem(pen);
  click(A, far);
  assert.equal(ranged, far);
  world.events.off("mobAttackRanged", onRanged);

  // CanReach() into a box in hand: in reach through the storage
  const box = world.spawn<any>("/obj/item/storage/box", at(0));
  A.putInActiveHand(box);
  const inside = world.spawn<any>("/obj/item/pen", box);
  assert.equal(A.canReach(inside), true, "inside the box in hand");
  assert.equal(A.canReach(far), false, "not across the room");

  // pointed(): a pointer appears on the tile, and everyone hears of it
  const before = at(1).contents.filter((c: any) => c.isType("/obj/effect/temp_visual/point")).length;
  assert.equal(A.pointed(B), true);
  assert.equal(at(1).contents.filter((c: any) => c.isType("/obj/effect/temp_visual/point")).length, before + 1);
  // Not while incapacitated
  A.paralyze(5000);
  assert.equal(A.pointed(B), false);
});
