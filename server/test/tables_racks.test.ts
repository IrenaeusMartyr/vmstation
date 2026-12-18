// Tables, racks and rack parts (tables_racks.dm) and table frames (table_frames.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("tables and racks", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("tables test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number, opts?: object) => world.spawn<any>(path, at(x, y), opts as never);
  const find = (x: number, y: number, path: string) => at(x, y).contents.find((c: any) => c.type === path);
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => void H.said.push(m);
    H.doAfter = async () => true;
    return H;
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));

  await t.test("things are put on it where it was clicked", () => {
    const table = spawn("/obj/structure/table", 5, 5), H = human(6, 5);
    const pen = spawn("/obj/item/pen", 6, 5);
    H.putInHands(pen);
    assert.ok(table.attackBy(pen, H, { px: 4, py: 30 }));
    assert.ok(pen.getTurf() === at(5, 5) && pen.pixelX === -12 && pen.pixelY === 14);
    const tray = spawn("/obj/item/storage/bag/tray", 6, 5);
    const cups = [1, 2].map(() => world.spawn<any>("/obj/item/reagent_containers/food/drinks/drinkingglass", tray));
    table.attackBy(tray, H);
    assert.ok(cups.every((c) => c.getTurf() === at(5, 5)) && tray.getTurf() === at(6, 5), "a tray is emptied onto it");
    const wrench = spawn("/obj/item/wrench", 6, 5);
    H.putInHands(wrench);
    H.intent = "help";
    table.attackBy(wrench, H);
    assert.ok(!table.destroyed && wrench.getTurf() === at(5, 5), "and a wrench is put down when helping");
  });

  await t.test("taken apart", async () => {
    const H = human(6, 10), driver = spawn("/obj/item/screwdriver", 6, 10), wrench = spawn("/obj/item/wrench", 6, 10), welder = spawn("/obj/item/weldingtool", 6, 10);
    H.intent = "disarm";
    const a = spawn("/obj/structure/table", 5, 10);
    await a.attackBy(driver, H);
    assert.ok(a.destroyed && find(5, 10, "/obj/structure/table_frame") && find(5, 10, "/obj/item/stack/sheet/metal"));
    const r = spawn("/obj/structure/table/reinforced", 5, 11);
    await r.attackBy(driver, H);
    assert.ok(!r.destroyed, "its top is welded on");
    H.intent = "disarm";
    welder.welding = true;
    await r.attackBy(welder, H);
    assert.ok(r.examine(H).some((l: string) => l.includes("welded</i> loose")));
    await r.attackBy(wrench, H);
    assert.ok(r.destroyed && find(5, 11, "/obj/item/stack/sheet/plasteel"), "plasteel back");
    assert.equal(find(5, 11, "/obj/item/stack/rods")?.amount, 2);
  });

  await t.test("slammed and laid on it", async () => {
    const table = spawn("/obj/structure/table", 10, 5), H = human(11, 5), V = human(12, 5);
    V.forceMove(at(11, 5));
    H.startPulling(V);
    H.intent = "grab";
    table.attackHand(H);
    assert.ok(V.getTurf() === at(11, 5), "not without a better grip");
    H.grabState = 1;
    table.attackHand(H);
    assert.ok(V.getTurf() === at(10, 5) && V.paralyzedUntil > world.time && !H.pulling);
    const op = spawn("/obj/structure/table/optable", 10, 10), S = human(11, 10), P = human(11, 11);
    S.startPulling(P);
    S.intent = "help";
    op.attackHand(S);
    await settle();
    assert.ok(P.getTurf() === at(10, 10) && P.resting && !S.pulling);
  });

  await t.test("a glass table gives way", () => {
    const table = spawn("/obj/structure/table/glass", 15, 5), H = human(16, 5);
    spawn("/mob/living/simple_animal/mouse", 16, 6).forceMove(at(15, 5));
    assert.ok(!table.destroyed, "a mouse is fine");
    H.forceMove(at(15, 5));
    assert.ok(table.destroyed && H.paralyzedUntil > world.time);
    assert.ok(find(15, 5, "/obj/structure/table_frame"));
  });

  await t.test("the gods", () => {
    spawn("/obj/structure/table", 20, 5).narsieAct();
    assert.ok(find(20, 5, "/obj/structure/table/wood"));
    const wood = find(20, 5, "/obj/structure/table/wood");
    wood.narsieAct();
    assert.ok(!wood.destroyed);
    wood.ratvarAct(false);
    const brass = find(20, 5, "/obj/structure/table/reinforced/brass");
    assert.ok(wood.destroyed && brass);
    brass.narsieAct();
    assert.ok(brass.objIntegrity < brass.maxIntegrity);
    brass.ratvarAct(false);
    assert.equal(brass.objIntegrity, brass.maxIntegrity);
  });

  await t.test("a frame takes a top", async () => {
    const F = spawn("/obj/structure/table_frame/wood", 25, 5), H = human(26, 5);
    const metal = spawn("/obj/item/stack/sheet/metal", 26, 5, { amount: 3 });
    await F.attackBy(metal, H);
    const T = find(25, 5, "/obj/structure/table");
    assert.ok(T && metal.amount === 2 && T.frame === "/obj/structure/table_frame/wood");
    T.deconstruct(true, true);
    assert.equal(find(25, 5, "/obj/item/stack/sheet/mineral/wood")?.amount, 2);
  });

  await t.test("racks", async () => {
    const R = spawn("/obj/structure/rack", 30, 5), H = human(31, 5), mug = spawn("/obj/item/reagent_containers/food/drinks/mug", 31, 5);
    H.putInHands(mug);
    assert.ok(R.attackBy(mug, H) && mug.getTurf() === at(30, 5));
    R.attackHand(H);
    assert.ok(R.objIntegrity <= 16 && R.objIntegrity >= 12, "kicked");
    H.intent = "disarm";
    R.attackBy(spawn("/obj/item/wrench", 31, 5), H);
    const parts = find(30, 5, "/obj/item/rack_parts");
    assert.ok(R.destroyed && parts);
    H.putInHands(parts);
    parts.attackSelf(H);
    await settle();
    assert.ok(parts.destroyed && find(31, 5, "/obj/structure/rack"));
  });
});
