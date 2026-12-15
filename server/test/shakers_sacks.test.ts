// The salt shaker and pepper mill, paper sacks, the corpse flower and stacks of pancakes
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.VMSTATION_ENV = "testing";

test("shakers, paper sacks and the corpse flower", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { returnAir } = await import("../src/game/atmos/air");
  await bootGame();
  const lvl = world.loadSpaceLevel("sacks", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const H = spawn("/mob/living/carbon/human", 5, 5);
  const said: string[] = [];
  H.toChat = (m: string) => said.push(m);

  await t.test("a salt shaker makes piles of salt until it runs short", () => {
    const S = spawn("/obj/item/reagent_containers/food/condiment/saltshaker", 5, 5), T = at(6, 5);
    assert.equal(S.iconState, "saltshakersmall");
    S.afterAttack(T, H, true);
    assert.ok(T.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/food/salt")) && S.reagents.total === 18);
    S.reagents.clear();
    assert.ok(S.iconState === "emptyshaker" && S.name === "salt shaker");
    S.afterAttack(T, H, true);
    assert.match(said.at(-1)!, /don't have enough salt/);
    const P = spawn("/obj/item/reagent_containers/food/condiment/peppermill", 5, 5);
    P.reagents.clear();
    assert.equal(P.iconState, "emptyshaker");
  });

  await t.test("a paper sack is drawn on, filled and cut into a hat", async () => {
    const B = spawn("/obj/item/storage/box/papersack", 5, 5), pen = spawn("/obj/item/pen", 5, 5), knife = spawn("/obj/item/kitchen/knife", 5, 5);
    assert.ok(B.iconState === "paperbag_None" && !B.appearance().overlays?.length);
    (prompts as any).choose = async () => "SmileyFace";
    B.attackBy(pen, H);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(B.iconState === "paperbag_SmileyFace" && /crude smile/.test(B.desc));
    const snack = spawn("/obj/item/coin/silver", 5, 5);
    B.handleItemInsertion(snack, true, null);
    assert.equal(B.iconState, "paperbag_SmileyFace_closed");
    B.attackBy(pen, H);
    assert.match(said.at(-1)!, /items still inside/);
    snack.forceMove(at(5, 5));
    assert.equal(B.iconState, "paperbag_SmileyFace");
    B.attackBy(knife, H);
    assert.ok(B.destroyed && at(5, 5).contents.some((c: any) => c.type === "/obj/item/clothing/head/papersack/smiley"));
  });

  await t.test("a corpse flower stinks once it is nearly in bloom", () => {
    const tray = spawn("/obj/machinery/hydroponics/constructable", 10, 10), seed = spawn("/obj/item/seeds/starthistle/corpse_flower", 5, 5);
    const air = returnAir(at(10, 10));
    air.set("o2", 21.8);
    air.set("n2", 82.1);
    air.temperature = 293.15;
    seed.preAttack(tray, H);
    seed.forceMove(tray);
    tray.myseed = seed;
    tray.age = 1;
    seed.process();
    assert.ok(!returnAir(at(10, 10)).get("miasma"));
    tray.age = seed.maturation;
    seed.process();
    assert.ok(returnAir(at(10, 10)).get("miasma") > 0.5);
  });

  await t.test("pancakes stack, and come off the top", () => {
    const P = spawn("/obj/item/reagent_containers/food/snacks/pancakes", 5, 5);
    for (let i = 0; i < 3; i++) {
      const O = spawn("/obj/item/reagent_containers/food/snacks/pancakes", 5, 5);
      H.putInHands(O);
      P.attackBy(O, H);
    }
    assert.equal(P.contents.length, 3);
    P.attackHand(H);
  });
});
