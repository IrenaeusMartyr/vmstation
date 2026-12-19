// Sheets, rods, tiles and shards worked on by hand, the settings a cargo board keeps, and the Timestream Eradication
// Device
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sheets, cargo boards and the chrono eraser", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSobj } = await import("../src/controllers/subsystems");
  const { parseMaskedIcon, maskedIcon } = await import("@vmstation/shared");
  await bootGame();
  const lvl = world.loadSpaceLevel("sheet test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => H.said.push(m);
    H.doAfter = async () => true;
    return H;
  };
  const stack = (path: string, n: number, x: number, y: number) => {
    const S = spawn(path, x, y);
    S.amount = n;
    return S;
  };
  const found = (path: string, x: number, y: number) => at(x, y).contents.find((A: any) => A.isType(path)) as any;
  const welder = (H: any) => {
    const W = spawn("/obj/item/weldingtool", H.x, H.y);
    H.putInHands(W);
    W.attackSelf(H);
    return W;
  };

  await t.test("a rod reinforces a sheet of glass", async () => {
    const H = human(5, 5), glass = stack("/obj/item/stack/sheet/glass", 1, 5, 5), rods = stack("/obj/item/stack/rods", 3, 5, 5);
    H.putInHands(glass);
    H.putInHands(rods);
    H.activeHand = H.held.indexOf(rods);
    assert.equal(await glass.attackBy(rods, H), false);
    assert.ok(glass.destroyed && rods.amount === 2);
    assert.ok(H.held.some((I: any) => I?.isType("/obj/item/stack/sheet/rglass")), "in the glass's old hand");
    assert.equal(rods.iconState, "rods-2");
  });

  await t.test("rods and tiles weld into sheets", async () => {
    const H = human(10, 5), W = welder(H), rods = stack("/obj/item/stack/rods", 2, 10, 5), tiles = stack("/obj/item/stack/tile/plasteel", 4, 10, 5);
    await rods.attackBy(W, H);
    assert.ok(rods.destroyed && found("/obj/item/stack/sheet/metal", 10, 5).amount === 1);
    await tiles.attackBy(W, H);
    assert.ok(tiles.destroyed && found("/obj/item/stack/sheet/metal", 10, 5).amount === 2);
    const few = stack("/obj/item/stack/tile/plasteel", 3, 11, 5);
    await few.attackBy(W, H);
    assert.equal(few.amount, 3);
  });

  await t.test("hide, sandbags, the clown's cardboard and a shard", async () => {
    const H = human(15, 5), hide = stack("/obj/item/stack/sheet/animalhide/human", 2, 15, 5), knife = spawn("/obj/item/kitchen/knife", 15, 5);
    H.putInHands(knife);
    await hide.attackBy(knife, H);
    assert.ok(hide.amount === 1 && found("/obj/item/stack/sheet/hairlesshide", 15, 5));
    const bag = spawn("/obj/item/emptysandbag", 16, 5), sand = stack("/obj/item/stack/ore/glass", 2, 16, 5);
    bag.attackBy(sand, H);
    assert.ok(bag.destroyed && sand.amount === 1 && H.held.some((I: any) => I?.isType("/obj/item/stack/sheet/mineral/sandbags")));
    const card = stack("/obj/item/stack/sheet/cardboard", 2, 17, 5);
    card.attackBy(spawn("/obj/item/stamp/clown", 17, 5), H);
    assert.ok(card.amount === 1 && found("/obj/item/storage/box/clown", 17, 5));
    const V = human(20, 5), shard = spawn("/obj/item/shard", 20, 5);
    V.putInHands(shard);
    shard.afterAttack(human(21, 5), V, true);
    assert.equal(V.getBruteLoss(), shard.force * 0.5);
  });

  await t.test("a cargo board keeps its console's settings", async () => {
    const { boardStateOf } = await import("../src/game/machinery/construction");
    const H = human(5, 10), board = spawn("/obj/item/circuitboard/computer/cargo", 5, 10), tool = spawn("/obj/item/multitool", 5, 10);
    board.multitoolAct(H, tool);
    assert.ok(board.contraband && !board.emagged);
    const C = world.spawn<any>("/obj/machinery/computer/cargo", at(6, 10), { circuitState: board.saveState() });
    assert.ok(C.contraband && !C.emagged);
    C.emagAct(H);
    const back = spawn("/obj/item/circuitboard/computer/cargo", 5, 10);
    back.loadState(boardStateOf(C));
    assert.ok(back.contraband && back.emagged);
    const express = spawn("/obj/item/circuitboard/computer/cargo/express", 5, 10);
    express.emagAct(H);
    assert.ok(express.emagged);
    express.multitoolAct(H, tool);
    assert.ok(!express.emagged);
  });

  await t.test("the chrono eraser", () => {
    const H = human(10, 15), V = human(12, 15), TED = spawn("/obj/item/chrono_eraser", 10, 15);
    TED.uiActionClick(H);
    assert.ok(!TED.PA, "only off the back");
    H.equipToSlot(TED, "back");
    TED.uiActionClick(H);
    const gun = TED.PA;
    assert.ok(gun && H.holds(gun) && gun.TED === TED);

    const beam = () => Object.assign(world.spawn<any>("/obj/item/projectile/energy/chrono_beam", at(11, 15)), { firedFrom: gun, firer: H });
    beam().onHit(V);
    const F = V.loc;
    assert.ok(F.isType("/obj/structure/chrono_field") && F.gun === gun && gun.field === F);
    assert.ok(F.desc.includes(V.name));
    const frame = () => parseMaskedIcon(F.appearance().overlays[0].icon)!.maskFrame;
    assert.equal(frame(), 0);
    for (let i = 0; i < 5; i++) F.process();
    assert.equal(F.tickstokill, 10);
    F.process();
    assert.equal(frame(), Math.ceil((1 - 10 / 15) * 22) - 1);

    // Walking off lets go, and they come back
    H.forceMove(at(10, 16));
    F.process();
    assert.ok(!F.gun && !gun.field && F.tickstokill === 10);
    while (!F.destroyed) F.process();
    assert.ok(V.loc === at(12, 15) && !SSobj.processing.has(F));

    // Standing still erases them
    beam().onHit(V);
    const F2 = V.loc, mind = { name: "Erased" };
    V.mind = mind;
    while (!F2.destroyed) F2.process();
    assert.ok(V.destroyed && TED.erasedMinds[0] === mind);

    TED.uiActionClick(H);
    assert.ok(gun.destroyed && !TED.PA);
    const stray = spawn("/obj/item/gun/energy/chrono_gun", 20, 15);
    assert.ok(stray.destroyed && found("/obj/item/chrono_eraser", 20, 15));
  });

  await t.test("a masked icon of a masked icon", () => {
    const inner = maskedIcon("icons/mob/uniform", "grey", "icons/mob/uniform", "female_full");
    assert.deepEqual(parseMaskedIcon(maskedIcon(inner, "grey", "icons/obj/chronos", "erasing", 7)), { icon: inner, state: "grey", maskIcon: "icons/obj/chronos", maskState: "erasing", maskFrame: 7 });
  });
});
