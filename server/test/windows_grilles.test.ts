// Windows (window.dm), grilles (grille.dm), their brass kind, and attack_obj(): items hit objects on any intent
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("windows and grilles", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NOBLUDGEON } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("windows test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number, opts?: object) => world.spawn<any>(path, at(x, y), opts as never);
  const here = (x: number, y: number) => at(x, y).contents.map((c: any) => c.type) as string[];
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => void H.said.push(m);
    H.doAfter = async (_d: number, _a: unknown, o?: { extraChecks?(): boolean }) => !o?.extraChecks || o.extraChecks();
    return H;
  };
  const tool = (name: string, x: number, y: number) => spawn(`/obj/item/${name}`, x, y);

  await t.test("a reinforced window is unscrewed, pried, unfastened and taken apart", async () => {
    const W = spawn("/obj/structure/window/reinforced/fulltile", 5, 5), H = human(6, 5);
    const driver = tool("screwdriver", 6, 5), bar = tool("crowbar", 6, 5), wrench = tool("wrench", 6, 5);
    assert.ok(W.state === 2 && W.dir === 5 && W.fulltile);
    assert.ok(W.examine(H).some((l: string) => l.includes("<b>screwed</b> to the frame")));
    await W.attackBy(driver, H);
    assert.equal(W.state, 1);
    await W.attackBy(bar, H);
    assert.equal(W.state, 0);
    await W.attackBy(driver, H);
    assert.ok(!W.anchored);
    assert.ok(!W.atmosBlocks(1), "loose, it lets air by");
    await W.attackBy(wrench, H);
    assert.ok(W.destroyed);
    const glass = H.getTurf().contents.find((c: any) => c.isType("/obj/item/stack/sheet/rglass"));
    assert.equal(glass?.amount, 2);
  });

  await t.test("a pane on one edge", () => {
    const W = spawn("/obj/structure/window", 10, 5, { dir: 4, anchored: false }), H = human(10, 5);
    const E = at(11, 5), N = at(10, 6);
    assert.ok(!W.canPass(H, at(10, 5), E) && W.canPass(H, at(10, 5), N));
    assert.ok(!W.checkExit(H, E) && W.checkExit(H, N));
    W.altClick(H);
    assert.ok(W.dir === 2 && W.iniDir === 2, "turned clockwise");
    world.events.emit("runContextVerb", W, H, "rotate_counterclockwise");
    assert.equal(W.dir, 4);
    spawn("/obj/structure/window", 10, 5, { dir: 2 });
    W.altClick(H);
    assert.equal(W.dir, 4, "that edge is taken");
    W.setAnchored(true);
    W.altClick(H);
    assert.ok(H.said.at(-1).includes("fastened to the floor"));
  });

  await t.test("damage, cracks, repairs and debris", async () => {
    const W = spawn("/obj/structure/window/fulltile", 15, 5), H = human(16, 5);
    const crack = () => W.overlays.find((o: any) => String(o.state).startsWith("damage"))?.state;
    assert.equal(crack(), undefined);
    W.takeDamage(W.maxIntegrity * 0.3, "brute", null);
    assert.equal(crack(), "damage75");
    W.takeDamage(W.maxIntegrity * 0.5, "brute", null);
    assert.equal(crack(), "damage25");
    const welder = tool("weldingtool", 16, 5);
    welder.welding = true;
    H.intent = "help";
    await W.attackBy(welder, H);
    assert.ok(W.objIntegrity === W.maxIntegrity && crack() === undefined, "welded whole");
    W.temperatureExpose(null, 273.15 + 700, 2500);
    assert.equal(W.objIntegrity, W.maxIntegrity);
    W.temperatureExpose(null, 273.15 + 900, 500);
    assert.equal(W.objIntegrity, W.maxIntegrity - 5);
    W.takeDamage(1000, "brute", null);
    assert.ok(W.destroyed);
    assert.equal(here(15, 5).filter((p) => p === "/obj/item/shard").length, 2);
    assert.ok(here(15, 5).includes("/obj/effect/decal/cleanable/glass"));
    assert.equal(spawn("/obj/structure/window/fulltile", 15, 6).getExplosionBlock(), 0);
    assert.equal(spawn("/obj/structure/window/reinforced/fulltile", 15, 7).getExplosionBlock(), 1);
  });

  await t.test("the gods", () => {
    const W = spawn("/obj/structure/window", 20, 5, { dir: 8 });
    W.narsieAct();
    assert.equal(W.color, "#7D1919");
    W.ratvarAct(false);
    const brass = at(20, 5).contents.find((c: any) => c.isType("/obj/structure/window/reinforced/clockwork"));
    assert.ok(W.destroyed && brass?.dir === 8);
    assert.ok(here(20, 5).some((p) => p.startsWith("/obj/effect/temp_visual/ratvar/window")));
    brass.takeDamage(20, "brute", null);
    brass.ratvarAct(true);
    assert.equal(brass.objIntegrity, brass.maxIntegrity);
    brass.takeDamage(1000, "brute", null);
    assert.equal(here(20, 5).filter((p) => p.includes("gear_bit")).length, 4);
  });

  await t.test("a paper frame", async () => {
    const P = spawn("/obj/structure/window/paperframe", 25, 5), H = human(26, 5);
    assert.ok(P.opacity && !P.isType("/nothing"));
    H.intent = "harm";
    P.attackHand(H);
    assert.ok(!P.opacity && P.objIntegrity === P.maxIntegrity - 4);
    H.intent = "help";
    const paper = spawn("/obj/item/paper", 26, 5);
    await P.attackBy(paper, H);
    assert.ok(paper.destroyed && P.opacity && P.objIntegrity === P.maxIntegrity, "patched");
  });

  await t.test("a grille breaks, is rebuilt, and holds a window", async () => {
    const G = spawn("/obj/structure/grille", 5, 15), H = human(6, 15);
    assert.ok(!G.canPass(H, at(5, 15), at(6, 15)));
    G.takeDamage(26, "brute", null);
    assert.ok(/^grille50_[0-3]$/.test(G.iconState));
    G.takeDamage(10, "brute", null);
    const stump = at(5, 15).contents.find((c: any) => c.type === "/obj/structure/grille/broken");
    assert.ok(G.destroyed && stump && !stump.density && stump.objIntegrity === 20);
    assert.ok(here(5, 15).includes("/obj/item/stack/rods"), "a rod fell off");
    const rods = spawn("/obj/item/stack/rods", 6, 15, { amount: 5 });
    stump.attackBy(rods, H);
    const fresh = at(5, 15).contents.find((c: any) => c.type === "/obj/structure/grille");
    assert.ok(stump.destroyed && fresh && rods.amount === 4);
    const glass = spawn("/obj/item/stack/sheet/rglass", 6, 15, { amount: 3 });
    await fresh.attackBy(glass, H);
    const W = at(5, 15).contents.find((c: any) => c.isType("/obj/structure/window"));
    assert.ok(W?.type === "/obj/structure/window/reinforced/fulltile" && !W.anchored && W.state === 0 && glass.amount === 1);
    const driver = tool("screwdriver", 6, 15);
    fresh.attackBy(driver, H);
    assert.ok(!fresh.anchored);
    fresh.attackBy(tool("wirecutters", 6, 15), H);
    assert.ok(fresh.destroyed);
  });

  await t.test("items hit objects on any intent", () => {
    const G = spawn("/obj/structure/grille", 30, 15), H = human(31, 15), box = spawn("/obj/item/storage/toolbox", 31, 15);
    H.intent = "help";
    const before = G.objIntegrity;
    assert.equal(G.attackBy(box, H), false, "the click goes on to afterattack()");
    assert.ok(G.objIntegrity < before);
    const card = spawn("/obj/item/card/emag", 31, 15);
    assert.ok(card.itemFlags & NOBLUDGEON);
    const left = G.objIntegrity;
    G.attackBy(card, H);
    assert.equal(G.objIntegrity, left, "nothing bludgeoning");
    const bulb = spawn("/obj/item/light/bulb", 31, 15);
    G.attackBy(bulb, H);
    assert.equal(bulb.status, 2, "a bulb shatters");
    const ext = spawn("/obj/item/extinguisher", 31, 15), tank = spawn("/obj/structure/reagent_dispensers/watertank", 32, 15);
    ext.reagents.clear();
    ext.meleeAttackChain(H, tank);
    assert.ok(ext.reagents.total > 0 && !ext.refilling, "refilled, and not sprayed");
    const geyser = spawn("/obj/structure/geyser", 32, 14);
    geyser.attackBy(spawn("/obj/item/plunger", 31, 15), H);
    assert.ok(H.said.at(-1).includes("isn't strong enough") || H.said.some((s: string) => s.includes("isn't strong enough")));
  });
});
