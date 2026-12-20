// Pipe cleaners (pipecleaners.dm) and the rapid pipe cleaner layer (RCL.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("pipe cleaners", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const clear = (T: any) => T && T.isType("/turf/open/floor") && !T.density && !T.contents.some((c: any) => c.density || c.isMob?.());
  const floor: any = world.level(world.stationZ)!.turfs.find((T) => T && T.x > 20 && T.x < 200 && T.y > 20 && T.y < 200 && [0, 1, 2, 3, 4].every((dx) => clear(world.turfAt(T.x + dx, T.y, T.z))));
  const at = (dx: number) => world.turfAt(floor.x + dx, floor.y, floor.z)!;
  const pieces = (T: any) => T.contents.filter((c: any) => c.type === "/obj/structure/pipe_cleaner").map((c: any) => c.iconState).sort();
  for (let dx = 0; dx < 5; dx++) (at(dx) as any).intact = false;
  const user = world.spawn<any>("/mob/living/carbon/human", at(0));

  await t.test("a coil lays stubs and joins them", async () => {
    const coil = world.spawn<any>("/obj/item/stack/pipe_cleaner_coil", at(0), { amount: 10, itemColor: "blue" });
    assert.equal(coil.color, "#1919c8");
    user.dir = 4;
    await at(0).attackBy(coil, user);
    assert.deepEqual(pieces(at(0)), ["0-4"]);
    assert.equal(coil.amount, 9);
    // Used on a tile away from them, towards them; then the stub made a length by one the other way
    await at(1).attackBy(coil, user);
    assert.deepEqual(pieces(at(1)), ["0-8"]);
    const stub: any = at(1).contents.find((c) => c.type === "/obj/structure/pipe_cleaner");
    coil.join(stub, user, true, 4);
    assert.deepEqual(pieces(at(1)), ["4-8"]);
    assert.equal(stub.stored.amount, 2);
    assert.equal(stub.color, "#1919c8");
    const half = coil.changeStack(null, 3);
    assert.equal(half.color, "#1919c8", "one taken off keeps the colour");
    const cutters = world.spawn<any>("/obj/item/wirecutters", at(0));
    await stub.attackBy(cutters, user);
    assert.deepEqual(pieces(at(1)), []);
    const back: any = at(1).contents.find((c) => c.isType("/obj/item/stack/pipe_cleaner_coil"));
    assert.equal(back.amount, 2);
    assert.equal(back.iconState, "pipecleaner2");
    assert.equal(back.name, "pipe cleaner piece");
    for (const c of [...at(0).contents, ...at(1).contents]) if (c !== user) c.qdel();
  });

  await t.test("the layer trails behind its holder", async () => {
    const rcl = world.spawn<any>("/obj/item/twohanded/rcl/pre_loaded", at(0));
    assert.equal(rcl.iconState, "rcl-30");
    assert.equal(rcl.loaded.amount, 90);
    assert.ok(user.putInHands(rcl));
    rcl.attackSelf(user);
    assert.ok(rcl.active);
    for (let i = 0; i < 3; i++) {
      user.step(4);
      await passTime(400);
    }
    assert.equal(user.getTurf(), at(3));
    assert.deepEqual([1, 2, 3].map((i) => pieces(at(i))), [["4-8"], ["4-8"], ["0-8"]]);
    assert.equal(rcl.loaded.amount, 85);
    rcl.attackSelf(user);
    assert.equal(rcl.active, false);

    const action = (path: string) => rcl.uiActionClick(user, { actionType: `/datum/action/item_action/${path}` });
    action("rcl_gui");
    assert.ok(rcl.menu, "its wiring menu opens");
    assert.equal(rcl.menuChoices(user).find((c: any) => c.key === "8").image[0].state, "cable_invalid");
    rcl.menu.elementChosen("1");
    assert.deepEqual(pieces(at(3)), ["1-8"], "the stub underfoot is finished that way");
    action("rcl_col");
    rcl.menu.elementChosen("2");
    assert.deepEqual(pieces(at(3)), ["0-2", "1-8"]);
    action("rcl_gui");
    assert.ok(rcl.menu === null);

    const driver = world.spawn<any>("/obj/item/screwdriver", at(3));
    await rcl.attackBy(driver, user);
    assert.ok(rcl.loaded === null);
    assert.equal(rcl.iconState, "rcl-0");
    const coils = [...at(3).contents, ...user.contents].filter((c: any) => c.isType("/obj/item/stack/pipe_cleaner_coil")).map((c: any) => c.amount).sort();
    assert.equal(coils.reduce((a: number, b: number) => a + b, 0), 83);
  });
});
