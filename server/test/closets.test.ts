// Lockers, crates and body bags (objects/closets.ts, crates.ts, body_bags.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("lockers and crates", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { ORGAN_FROZEN } = await import("../src/game/medical/organs");
  await bootGame();
  const lvl = world.loadSpaceLevel("closets test", "space", 60, 60, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const on = (x: number, y: number, path: string) => at(x, y).contents.find((c: any) => c.isType(path));
  const states = (o: any) => o.buildOverlays().map((v: any) => v.state);
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => void H.said.push(m);
    H.doAfter = async () => true;
    H.doMob = async () => true;
    return H;
  };
  let x = 2;
  const column = () => (x += 3);

  await t.test("things go in when it shuts and come out when it opens", () => {
    const X = column(), L = spawn("/obj/structure/closet", X, 5), H = human(X + 1, 5);
    assert.deepEqual(states(L), ["generic_door"]);
    L.attackHand(H);
    assert.ok(L.opened && !L.density && L.climbTime === 10 && L.layer < 3, "open");
    assert.deepEqual(states(L), ["generic_open"]);
    const pen = spawn("/obj/item/pen", X, 5), table = spawn("/obj/structure/rack", X, 5), body = human(X, 5);
    L.attackHand(H);
    assert.ok(!L.opened && pen.loc === L && body.loc === L && table.loc === at(X, 5) && L.climbTime === 20, "shut on what fits");
    L.attackHand(H);
    assert.ok(pen.loc === at(X, 5) && body.loc === at(X, 5));
    const other = spawn("/obj/structure/closet", X, 5);
    assert.ok(!L.close(H) && L.opened, "not with another closet on the tile");
    other.qdel();
  });

  await t.test("coloured doors keep the plain inside", () => {
    const X = column(), L = spawn("/obj/structure/closet/wardrobe/red", X, 5);
    assert.deepEqual(states(L), ["red_door"]);
    L.open();
    assert.deepEqual(states(L), ["generic_open"]);
  });

  await t.test("locks, emags and EMPs", async () => {
    const X = column(), L = spawn("/obj/structure/closet/secure_closet", X, 5), H = human(X + 1, 5);
    assert.deepEqual(states(L), ["secure_door", "locked"]);
    L.allowed = () => false;
    L.attackHand(H);
    assert.ok(!L.opened && L.locked && H.said.some((m: string) => m.includes("Access Denied")));
    L.allowed = () => true;
    L.attackHand(H);
    assert.ok(!L.opened && !L.locked, "a hand turns the lock first");
    L.altClick(H);
    assert.ok(L.locked);
    assert.equal(L.runObjArmor(19, "brute", "melee"), 0, "weak blows do nothing");
    assert.ok(L.runObjArmor(30, "brute", "melee") > 0);
    L.emagAct(H);
    assert.ok(L.broken && !L.locked);
    assert.deepEqual(states(L), ["secure_door"], "no light on a broken lock");
    const M = spawn("/obj/structure/closet/secure_closet", X, 8);
    M.objBreak();
    assert.ok(M.opened && M.broken, "worn down, it gives way");
  });

  await t.test("tools", async () => {
    const X = column(), L = spawn("/obj/structure/closet", X, 5), H = human(X + 1, 5);
    const welder = spawn("/obj/item/weldingtool", X + 1, 5), wrench = spawn("/obj/item/wrench", X + 1, 5), pen = spawn("/obj/item/pen", X + 1, 5);
    welder.useTool = async () => true;
    welder.toolStartCheck = () => true;
    assert.ok(await L.attackBy(wrench, H));
    assert.ok(L.anchored && L.examine(H).some((l: string) => l.includes("bolted")));
    assert.ok(await L.attackBy(welder, H));
    assert.ok(L.welded && states(L).includes("welded") && !L.open(H), "welded shut");
    await L.attackBy(welder, H);
    L.open(H);
    H.putInHands(pen);
    assert.ok((await L.attackBy(pen, H)) && pen.loc === at(X, 5), "put inside");
    await L.attackBy(welder, H);
    assert.ok(L.destroyed && on(X, 5, "/obj/item/stack/sheet/metal")?.amount === 2, "cut apart");
  });

  await t.test("stuffing, diving in and getting out", async () => {
    const X = column(), L = spawn("/obj/structure/closet", X, 5), H = human(X + 1, 5), V = human(X + 1, 6);
    L.open(H);
    await L.mouseDrop(V, H);
    assert.ok(V.loc === L && !L.opened, "stuffed in");
    L.welded = true;
    await L.containerResist(V);
    assert.ok(V.loc === at(X, 5) && L.broken && !L.welded, "broke out");
    V.forceMove(at(X + 1, 6));
    H.traits.add("skittish");
    L.close();
    L.ctrlShiftClick(H);
    assert.ok(H.loc === L || !H.hasTrait("skittish"), "dived in");
    L.relaymove(H, 4);
    assert.ok(L.opened && H.loc === at(X, 5), "walking opens an unlocked one");
  });

  await t.test("organs keep in the cold", () => {
    const X = column(), F = spawn("/obj/structure/closet/crate/freezer", X, 5);
    F.open();
    const heart = spawn("/obj/item/organ/heart", X, 5), box = spawn("/obj/item/storage/box", X, 5), eyes = world.spawn<any>("/obj/item/organ/eyes", box);
    F.close();
    assert.ok(heart.loc === F && heart.organFlags & ORGAN_FROZEN && eyes.organFlags & ORGAN_FROZEN);
    F.open();
    assert.ok(!(heart.organFlags & ORGAN_FROZEN) && !(eyes.organFlags & ORGAN_FROZEN));
    const L = spawn("/obj/structure/closet/secure_closet/freezer", X, 8), kidney = spawn("/obj/item/organ/liver", X, 8);
    L.locked = false;
    L.open();
    L.close();
    assert.ok(kidney.loc === L && kidney.organFlags & ORGAN_FROZEN);
    const before = L.objIntegrity;
    L.exAct(1);
    assert.ok(!L.destroyed && L.objIntegrity === before, "the first explosion does nothing");
    L.qdel();
    assert.ok(kidney.loc === at(X, 8) && !(kidney.organFlags & ORGAN_FROZEN));
  });

  await t.test("crates", async () => {
    const X = column(), C = spawn("/obj/structure/closet/crate", X, 5), H = human(X + 1, 5);
    assert.ok(C.climbable && C.climbTime === 10);
    C.manifest = spawn("/obj/item/paper", X + 1, 8);
    C.updateIcon();
    assert.deepEqual(states(C), ["manifest"]);
    const top = human(X, 5);
    assert.ok(!C.open(H) && H.said.some((m: string) => m.includes("something large on top")));
    top.qdel();
    C.attackHand(H);
    assert.ok(C.opened && C.density && C.iconState === "crateopen" && !C.manifest && on(X, 5, "/obj/item/paper"), "open, still solid");
    C.close();
    assert.equal(C.iconState, "crate");
    const big = spawn("/obj/structure/closet/crate/large", X, 10), crowbar = spawn("/obj/item/crowbar", X + 1, 10), inside = world.spawn<any>("/obj/item/pen", big);
    big.attackHand(H);
    assert.ok(!big.opened && H.said.some((m: string) => m.includes("need a crowbar")));
    H.forceMove(at(X + 1, 10));
    await big.attackBy(crowbar, H);
    assert.ok(big.destroyed && inside.loc === at(X, 10) && on(X, 10, "/obj/item/stack/sheet/mineral/wood")?.amount === 4);
    const bin = spawn("/obj/structure/closet/crate/bin", X, 14), bag = spawn("/obj/item/storage/bag/trash", X + 1, 14);
    assert.deepEqual(states(bin), ["largebing"]);
    const junk = world.spawn<any>("/obj/item/trash/raisins", bin);
    assert.deepEqual(states(bin), ["largebino"]);
    await bin.attackBy(bag, H);
    assert.ok(junk.loc === bag, "emptied into the bag");
  });

  await t.test("a box with legs", async () => {
    const X = column(), B = spawn("/obj/structure/closet/cardboard", X, 5), H = human(X, 6), cutters = spawn("/obj/item/wirecutters", X, 6);
    H.forceMove(B);
    const watcher = human(X + 1, 9);
    const { hasGravity } = await import("../src/game/power/gravity");
    (B.loc.area as any).hasGravity = 1;
    if (hasGravity(B.loc)) {
      B.relaymove(H, 1);
      assert.ok(B.loc === at(X, 6) && B.walking && H.loc === B, "it walks");
      B.relaymove(H, 1);
      assert.ok(B.loc === at(X, 6), "no faster than that");
    }
    (B as any).egged = -1; // the round's clock still reads 0
    let alerted = 0;
    watcher.doAlertAnimation = () => alerted++;
    B.open();
    assert.ok(H.loc === B.loc && alerted === 1, "!");
    const T = B.loc;
    await B.attackBy(cutters, H);
    assert.ok(B.destroyed && T.contents.some((c: any) => c.isType("/obj/item/stack/sheet/cardboard")));
  });

  await t.test("a bluespace body bag folds up with people in it", () => {
    const X = column(), H = human(X + 1, 5), V = human(X, 5), folded = spawn("/obj/item/bodybag/bluespace", X + 1, 5);
    H.putInHands(folded);
    folded.afterAttack(at(X, 5), H, true);
    const bag = on(X, 5, "/obj/structure/closet/body_bag/bluespace");
    assert.ok(bag.opened && !folded.loc);
    assert.deepEqual(states(bag), ["bluebodybag_open"]);
    bag.close();
    assert.ok(!bag.density && V.loc === bag);
    bag.mouseDragTo(H, H);
    assert.ok(bag.destroyed && H.held.includes(folded) && V.loc === folded);
    folded.qdel();
    assert.ok(V.loc?.isTurf(), "torn open");
  });
});
