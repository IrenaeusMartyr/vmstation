// Girders (girders.dm), false walls (false_walls.dm), lattices (lattice.dm), and what every structure does: smoothing
// and examining its wear (structures.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("girders, false walls and lattices", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { ratvarAct } = await import("../src/game/antag/clockcult");
  const { narsieAct } = await import("../src/game/antag/narsie");
  const { SSiconSmooth } = await import("../src/game/smoothing");
  await bootGame();
  const lvl = world.loadSpaceLevel("walls test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T && T.x < 30) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number, opts?: object) => world.spawn<any>(path, at(x, y), opts as never);
  const find = (x: number, y: number, path: string) => at(x, y).contents.find((c: any) => c.isType(path)) as any;
  const sheets = (name: string, amount: number, x: number, y: number) => spawn(`/obj/item/stack/${name}`, x, y, { amount });
  const smooth = () => SSiconSmooth.flush();
  const states = (A: any) => (smooth(), A.overlays.map((o: any) => o.state).join(" "));
  const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
  const H = spawn("/mob/living/carbon/human", 2, 2);
  H.said = [];
  H.toChat = (m: string) => void H.said.push(m);
  H.doAfter = async () => true;
  const tool = (name: string) => {
    const I = spawn(`/obj/item/${name}`, 2, 2);
    I.useTool = async () => true;
    return I;
  };
  const screwdriver = tool("screwdriver"), wrench = tool("wrench"), cutters = tool("wirecutters"), welder = tool("weldingtool");

  await t.test("a girder is plated, reinforced and unmade", async () => {
    let G = spawn("/obj/structure/girder", 5, 5);
    assert.ok(G.examine(H).some((l: string) => l.includes("<b>wrenched</b>")));
    await G.attackBy(sheets("sheet/metal", 2, 2, 3), H);
    assert.equal(at(5, 5).type, "/turf/closed/wall");

    G = spawn("/obj/structure/girder", 6, 5);
    const plasteel = sheets("sheet/plasteel", 2, 2, 3);
    await G.attackBy(plasteel, H);
    G = find(6, 5, "/obj/structure/girder/reinforced");
    assert.equal(G.state, 2);
    await G.screwdriverAct(H, screwdriver);
    assert.equal(G.state, 1);
    await G.wirecutterAct(H, cutters);
    assert.ok(find(6, 5, "/obj/item/stack/sheet/plasteel"), "the grille comes out");
    G = find(6, 5, "/obj/structure/girder");
    assert.equal(G.type, "/obj/structure/girder");
    await G.wrenchAct(H, wrench);
    G = find(6, 5, "/obj/structure/girder/displaced");
    assert.ok(!G.anchored && G.state === 3 && G.girderpasschance === 25);
    await G.screwdriverAct(H, screwdriver);
    assert.equal(find(6, 5, "/obj/item/stack/sheet/metal")?.amount, 2);
  });

  await t.test("each material makes its own wall", async () => {
    for (const [x, stack, wall] of [[8, "sheet/mineral/gold", "/turf/closed/wall/mineral/gold"], [10, "rods", "/turf/closed/wall/mineral/iron"]] as const) {
      const G = spawn("/obj/structure/girder", x, 5);
      await G.attackBy(sheets(stack, 5, 2, 3), H);
      assert.equal(at(x, 5).type, wall);
    }
    const B = spawn("/obj/structure/girder/bronze", 12, 5);
    await B.attackBy(sheets("tile/bronze", 2, 2, 3), H);
    assert.equal(at(12, 5).type, "/turf/closed/wall/mineral/bronze");
    const short = spawn("/obj/structure/girder", 14, 5);
    await short.attackBy(sheets("sheet/metal", 1, 2, 3), H);
    assert.ok(H.said.at(-1).includes("You need two sheets of metal") && !short.destroyed);
  });

  await t.test("a displaced girder makes a false wall that slides open", async () => {
    const G = spawn("/obj/structure/girder/displaced", 8, 8);
    await G.attackBy(sheets("sheet/metal", 2, 2, 3), H);
    const F = find(8, 8, "/obj/structure/falsewall");
    assert.ok(F?.density && F.opacity);
    F.attackHand(H);
    assert.equal(F.iconState, "fwall_opening");
    F.attackBy(screwdriver, H);
    assert.ok(H.said.at(-1).includes("stopped moving"));
    await sleep(700);
    assert.ok(!F.density && !F.opacity && F.iconState === "fwall_open" && !F.overlays.length);
    F.attackBy(screwdriver, H);
    assert.ok(H.said.at(-1).includes("close it first"));
    const blocker = spawn("/mob/living/simple_animal/mouse", 8, 8);
    F.attackHand(H);
    assert.ok(!F.opening && !F.density, "no shutting on somebody");
    blocker.qdel();
    F.attackHand(H);
    await sleep(700);
    smooth();
    assert.ok(F.density && F.smoothCorners?.length === 4, "joined up again");
    F.attackBy(screwdriver, H);
    assert.ok(F.destroyed && at(8, 8).type === "/turf/closed/wall");
  });

  await t.test("a false wall says nothing, and comes apart", async () => {
    const F = spawn("/obj/structure/falsewall/reinforced", 12, 8);
    F.takeDamage(40);
    assert.ok(!F.examine(H).some((l: string) => /damaged|falling apart/.test(l)));
    assert.ok(H.said.at(-1).includes("outer <b>grille</b>"));
    await F.attackBy(cutters, H);
    assert.ok(F.destroyed && find(12, 8, "/obj/structure/girder/displaced"));
    assert.equal(find(12, 8, "/obj/item/stack/sheet/plasteel")?.amount, 2);
    const iron = spawn("/obj/structure/falsewall/iron", 14, 8);
    await iron.attackBy(welder, H);
    assert.equal(find(14, 8, "/obj/item/stack/rods")?.amount, 5);
  });

  await t.test("lattices join up with each other and the floor", async () => {
    const A = spawn("/obj/structure/lattice", 35, 10), B = spawn("/obj/structure/lattice", 36, 10);
    assert.ok(A.iconState === "" && states(A).includes("2-e") && states(B).includes("1-w"));
    const edge = spawn("/obj/structure/lattice", 30, 10);
    assert.ok(states(edge).includes("1-w") && !states(edge).includes("2-e"), "the floor counts, space doesn't");
    B.attackBy(cutters, H);
    assert.ok(B.destroyed && !states(A).includes("2-e"));
    assert.equal(find(36, 10, "/obj/item/stack/rods")?.amount, 1);
    const newer = spawn("/obj/structure/lattice", 35, 10);
    await sleep(200);
    assert.ok(A.destroyed && !newer.destroyed, "one to a tile");
    await newer.attackBy(sheets("rods", 2, 2, 3), H);
    await sleep(200);
    const cat = find(35, 10, "/obj/structure/lattice/catwalk");
    assert.ok(cat && newer.destroyed);
    const cable = spawn("/obj/structure/cable", 35, 10);
    cat.deconstruct();
    assert.ok(cable.destroyed, "its cables go with it");
    assert.equal(find(35, 10, "/obj/item/stack/rods")?.amount, 2);
  });

  await t.test("the gods have their own", async () => {
    const L = spawn("/obj/structure/lattice", 35, 15);
    ratvarAct(L, true);
    await sleep(200);
    const cog = find(35, 15, "/obj/structure/lattice/clockwork");
    assert.ok(L.destroyed && cog);
    const large = (cog.x + cog.y) % 2 === 1;
    assert.ok(cog.icon.includes("_large") === large && cog.pixelX === (large ? -9 : 0));
    const G = spawn("/obj/structure/girder", 20, 15), D = spawn("/obj/structure/girder/displaced", 22, 15), N = spawn("/obj/structure/girder", 24, 15), F = spawn("/obj/structure/falsewall", 26, 15);
    ratvarAct(G, true);
    assert.equal(find(20, 15, "/obj/structure/destructible/clockwork/wall_gear")?.anchored, true);
    ratvarAct(D, true);
    assert.ok(find(22, 15, "/obj/structure/destructible/clockwork/wall_gear/displaced"));
    narsieAct(N, true);
    const runed = find(24, 15, "/obj/structure/girder/cult");
    narsieAct(runed, true);
    assert.ok(!runed.destroyed);
    ratvarAct(F, true);
    assert.ok(find(26, 15, "/obj/structure/falsewall/brass"));
  });

  await t.test("wear shows", () => {
    const W = spawn("/obj/structure/alien/resin/wall", 10, 20);
    const look = () => W.examine(H).join("\n");
    assert.ok(!/damaged|falling/.test(look()));
    W.objIntegrity = W.maxIntegrity * 0.7;
    assert.ok(look().includes("slightly damaged"));
    W.objIntegrity = W.maxIntegrity * 0.4;
    assert.ok(look().includes("heavily damaged"));
    W.objIntegrity = W.maxIntegrity * 0.1;
    assert.ok(look().includes("falling apart"));
    spawn("/obj/structure/alien/resin/membrane", 11, 20);
    assert.ok(states(W).includes("2-e"), "resin joins up");
  });

  await t.test("a falling wall of resin lets the air back through", () => {
    const W = spawn("/obj/structure/alien/resin/wall", 10, 25), T = at(10, 25), E = at(11, 25);
    assert.ok(!T.atmosAdjacentTurfs?.has?.(E));
    W.qdel();
    assert.ok([...(T.atmosAdjacentTurfs?.keys?.() ?? T.atmosAdjacentTurfs)].includes(E));
  });
});
