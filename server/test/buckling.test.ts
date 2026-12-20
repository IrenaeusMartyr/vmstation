// Buckling (buckling.dm) and what people are buckled to: chairs, beds, people, cyborgs, the meat spike, nests, the
// guillotine, the bonfire's stake, the prototype emitter and the target stake
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("buckling", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dragDrop } = await import("../src/game/click");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("buckling test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number, opts?: object) => world.spawn<any>(path, at(x, y), opts as never);
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.toChat = (m: string) => void (H.said ??= []).push(m);
    H.doAfter = async () => true;
    return H;
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const state = (A: any, s: string) => A.overlays.find((o: any) => o.state === s);

  await t.test("only on the same tile, by someone next to both", () => {
    const chair = spawn("/obj/structure/chair", 5, 5), H = human(6, 5), far = human(10, 10);
    dragDrop(H, H, chair);
    assert.ok(H.buckledTo === null, "from the next tile");
    H.forceMove(at(5, 5));
    chair.mouseDrop(H, far);
    assert.ok(H.buckledTo === null, "by someone far away");
    chair.dir = 4;
    dragDrop(H, H, chair);
    assert.ok(H.buckledTo === chair && chair.buckledMobs[0] === H);
    assert.equal(H.dir, 4, "faces as the chair does");
    assert.equal(H.lying, 0, "sitting up");
    chair.dir = 1;
    assert.equal(H.dir, 1, "turns with it");
    assert.ok(chair.layer > H.layer, "its back in front");
    const second = human(5, 5);
    chair.mouseDrop(second, second);
    assert.ok(second.buckledTo === null, "one at a time");
    chair.attackHand(second);
    assert.ok(H.buckledTo === null && !chair.buckledMobs.length, "a hand lets them go");
    chair.buckleMob(H);
    H.resist();
    assert.ok(H.buckledTo === null, "resisting too");
    chair.buckleMob(H);
    chair.qdel();
    assert.ok(H.buckledTo === null, "and the end of the chair");
  });

  await t.test("the chair in hand", () => {
    const chair = spawn("/obj/structure/chair", 8, 5), H = human(8, 5);
    chair.mouseDragTo(H, H);
    const item = H.getActiveHeld();
    assert.equal(item?.type, "/obj/item/chair");
    assert.ok(chair.destroyed);
    H.forceMove(at(9, 5));
    item.attackSelf(H);
    assert.ok(item.destroyed && at(9, 5).contents.some((c: any) => c.type === "/obj/structure/chair"), "set down again");
  });

  await t.test("beds lie down", () => {
    const bed = spawn("/obj/structure/bed", 12, 5), H = human(12, 5);
    const pen = spawn("/obj/item/pen", 12, 5);
    H.putInHands(pen);
    bed.buckleMob(H);
    assert.equal(H.lying, 90);
    assert.ok(!H.density);
    assert.ok(!H.held.includes(pen), "what they held fell with them");
    assert.ok(H.putInHands(pen) && H.held.includes(pen), "still able to hold things");
    bed.unbuckleMob(H);
    assert.equal(H.lying, 0);
    const roller = spawn("/obj/structure/bed/roller", 13, 5);
    H.forceMove(at(13, 5));
    roller.buckleMob(H);
    assert.ok(roller.density && roller.iconState === "up");
    roller.mouseDragTo(H, H);
    assert.ok(!roller.destroyed, "not folded with someone on it");
    roller.unbuckleMob(H);
    assert.ok(!roller.density && roller.iconState === "down");
    const dock = spawn("/obj/item/roller/robo", 13, 5);
    dock.deployRoller(H, at(13, 6));
    roller.attackBy(dock, H);
    assert.ok(dock.loaded === roller && roller.loc === dock, "docked");
  });

  await t.test("burning furniture burns whoever sits in it", () => {
    const { ON_FIRE } = { ON_FIRE: 8 };
    const chair = spawn("/obj/structure/chair/wood", 15, 5), H = human(15, 5);
    chair.resistanceFlags |= ON_FIRE;
    chair.buckleMob(H);
    assert.ok(H.onFire);
    H.extinguish();
    chair.qdel();
  });

  await t.test("animals never lie down", () => {
    const cow = spawn("/mob/living/simple_animal/cow", 18, 5);
    const turn = cow.turn;
    cow.knockdown(5000);
    cow.updateMobility();
    assert.equal(cow.lying, 0);
    assert.equal(cow.turn, turn);
  });

  await t.test("piggyback and fireman's carry", async () => {
    const big = human(5, 10), small = human(6, 10);
    small.client = { setViewRange() {}, resetView() {}, onScreen: () => false } as any;
    small.client = null;
    const speed = big.movementDelay();
    big.startPulling(small);
    dragDrop(small, small, big);
    await settle();
    assert.ok(small.buckledTo === null, "not from a loose grip");
    big.grabState = 1;
    dragDrop(small, small, big);
    await settle();
    assert.ok(small.buckledTo === big, "up they go");
    assert.ok(big.pulling === null);
    const arms = () => [...big.held, ...small.held].filter((i: any) => i?.type === "/obj/item/riding_offhand").length;
    assert.equal(arms(), 2, "both arms round them");
    assert.ok(Math.abs(big.movementDelay() - speed - 0.35) < 1e-6, "heavy");
    assert.ok(big.step(4));
    assert.ok(small.getTurf() === big.getTurf());
    assert.deepEqual([small.pixelX, small.pixelY, small.dir], [-6, 4, 4]);
    assert.ok(big.layer < small.layer);
    small.dropItem(small.held[0]);
    assert.ok(small.buckledTo === null && arms() === 0, "letting go");
    assert.deepEqual([small.pixelX, small.pixelY, big.layer], [0, 0, 4]);

    small.forceMove(big.getTurf());
    small.setResting(true, true);
    big.startPulling(small);
    big.grabState = 1;
    dragDrop(big, small, big);
    await settle();
    assert.ok(small.buckledTo === big && small.lying === 90, "over the shoulder");
    assert.equal(arms(), 1);
    big.intent = "disarm";
    big.unarmedAttack(small, true);
    assert.ok(small.buckledTo === null && small.paralyzedUntil > world.time, "shoved off");
    assert.equal(arms(), 0);
  });

  await t.test("riding a cyborg", () => {
    const borg = spawn("/mob/living/silicon/robot", 10, 10), H = human(10, 10), dog = spawn("/mob/living/simple_animal/pet/dog/corgi", 10, 10);
    borg.mouseDrop(dog, H);
    assert.ok(dog.buckledTo === null, "people only");
    borg.mouseDrop(H, H);
    assert.ok(H.buckledTo === borg);
    assert.equal(H.held.filter((i: any) => i?.type === "/obj/item/riding_offhand").length, 1);
    assert.ok(borg.step(4));
    assert.deepEqual([H.pixelX, H.pixelY], [-6, 3]);
    borg.emote("spin");
    assert.ok(H.buckledTo === null && H.paralyzedUntil > world.time, "thrown clear");
    assert.ok(!H.held.some((i: any) => i));
  });

  await t.test("the meat spike", async () => {
    const spike = spawn("/obj/structure/kitchenspike", 14, 10), victim = human(14, 10), cook = human(15, 10);
    spike.mouseDrop(victim, cook);
    assert.ok(victim.buckledTo === null, "nobody is put on it by hand");
    spike.buckleMob(victim, true);
    spike.attackHand(cook);
    await settle();
    assert.ok(victim.buckledTo === null && victim.getBruteLoss() >= 30, "pulled free");
  });

  await t.test("an alien nest", async () => {
    const nest = spawn("/obj/structure/bed/nest", 18, 10), prey = human(18, 10);
    nest.mouseDrop(prey, human(19, 10));
    assert.ok(prey.buckledTo === null, "aliens only");
    const drone = spawn("/mob/living/carbon/alien/humanoid/drone", 19, 11);
    nest.mouseDrop(prey, drone);
    assert.ok(prey.buckledTo === nest);
    assert.equal(prey.pixelX, 2);
    assert.ok(state(nest, "nestoverlay")?.over > prey.layer, "the resin over them");
    prey.resist();
    await settle();
    assert.ok(prey.buckledTo === null && !state(nest, "nestoverlay"));
  });

  await t.test("the guillotine shows only the head", () => {
    const G = spawn("/obj/structure/guillotine", 22, 10), H = human(23, 10);
    G.mouseDrop(H, H);
    assert.ok(H.buckledTo === G, "from the next tile");
    assert.ok(H.getTurf() === G.getTurf() && H.headOnly);
    const zones = H.overlays.map((o: any) => String(o.state));
    assert.ok(zones.some((z: string) => z.includes("head")) && !zones.some((z: string) => z.includes("chest") || z.includes("leg")), zones.join());
    G.unbuckleMob(H);
    assert.ok(!H.headOnly && H.overlays.some((o: any) => String(o.state).includes("chest")));
  });

  await t.test("a bonfire's stake", () => {
    const fire = spawn("/obj/structure/bonfire", 26, 10), H = human(26, 10), judge = human(27, 10);
    fire.mouseDrop(H, judge);
    assert.ok(H.buckledTo === null, "no stake");
    fire.canBuckle = fire.buckleRequiresRestraints = true;
    fire.mouseDrop(H, judge);
    assert.ok(H.buckledTo === null, "not unrestrained");
    const cuffs = spawn("/obj/item/restraints/handcuffs", 26, 10);
    H.handcuffed = cuffs;
    H.equipToSlot?.(cuffs, "handcuffed");
    H.handcuffed = cuffs;
    fire.mouseDrop(H, judge);
    assert.ok(H.buckledTo === fire);
    assert.equal(H.pixelY, 13);
    H.uncuffed();
    assert.ok(H.buckledTo === null && H.pixelY === 0, "uncuffed, they climb down");
  });

  await t.test("the prototype emitter's seat", () => {
    const E = spawn("/obj/machinery/power/emitter/prototype", 30, 10), H = human(31, 10);
    E.mouseDrop(H, H);
    assert.ok(H.buckledTo === E && H.getTurf() === E.getTurf());
    assert.equal(H.pixelY, 14);
    E.attackHand(H);
    assert.ok(H.buckledTo === E, "its controls come first: it isn't even bolted down");
    H.resist();
    assert.ok(H.buckledTo === null && H.pixelY === 0);
  });

  await t.test("a target stake", () => {
    const stake = spawn("/obj/structure/target_stake", 5, 15), H = human(5, 15), target = spawn("/obj/item/target", 5, 15);
    stake.mouseDrop(H, H);
    assert.ok(stake.density && H.buckledTo === stake);
    stake.unbuckleMob(H);
    assert.ok(!stake.density);
    H.putInHands(target);
    stake.attackBy(target, H);
    assert.ok(stake.target === target && target.density && stake.density);
    stake.step(4);
    assert.ok(target.getTurf() === at(6, 15), "carried along");
    stake.attackHand(H);
    assert.ok(H.held.includes(target) && !stake.density && !target.density);
  });

  await t.test("slimes feed from on top", () => {
    const slime = spawn("/mob/living/simple_animal/slime", 10, 15), H = human(10, 15);
    slime.feedOn(H);
    assert.ok(slime.buckledTo === H && H.buckledMobs.includes(slime));
    assert.equal(H.stat, Stat.Conscious);
    slime.feedstop();
    assert.ok(slime.buckledTo === null && !H.buckledMobs.length);
  });
});
