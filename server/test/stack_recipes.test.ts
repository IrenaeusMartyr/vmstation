// Stacks (stack.dm) and their recipes (stack_recipes.json): the lists with their submenus and separators, building
// with the original checks and multiples, merging on spawn and on contact, splitting off from the other hand, the
// weight classes and sprite variants, and a cyborg's synthesized stacks
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("stack recipes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { newStack } = await import("../src/game/items/items");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isType("/obj/item"));
  const frees: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.area.type.includes("hallway") && free(t) && t.contents.length < 3) frees.push(t);
  const here = frees[0];
  const elsewhere = frees.find((t) => Math.abs(t.x - here.x) + Math.abs(t.y - here.y) > 3);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  h.toChat = (m: string) => said.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const clearHands = () => {
    for (const x of [...h.held]) if (x) h.dropItem(x);
  };
  const index = (list: any[], title: string) => list.findIndex((r: any) => r && r.title === title) + 1;
  const make = async (path: string, amount: number, title: string, multiplier = 1) => {
    clearHands();
    const s = newStack<any>(path, null, amount);
    h.putInActiveHand(s);
    const i = index(s.recipes, title);
    assert.ok(i > 0, `${path} can make a ${title}`);
    await s.make(h, null, i, multiplier);
    return s;
  };

  // Glass makes windows; a second one facing the same way won't fit
  await make("/obj/item/stack/sheet/glass", 10, "directional window");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/window")), "a window");
  const glass = await make("/obj/item/stack/sheet/glass", 10, "directional window");
  assert.equal(glass.amount, 10, "no room for another facing the same way");
  assert.ok(said.includes("<span class='warning'>The directional window won't fit here!</span>"));
  for (const c of [...here.contents]) if (c.isType("/obj/structure/window")) c.qdel();

  // Wood makes a chair; the tiles come out in fours, straight into the hand, and in multiples
  const wood = await make("/obj/item/stack/sheet/mineral/wood", 10, "wooden chair");
  assert.equal(wood.amount, 7, "three planks");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/chair/wood")), "a wooden chair");
  for (const c of [...here.contents]) if (c.isType("/obj/structure/chair")) c.qdel();
  const planks = await make("/obj/item/stack/sheet/mineral/wood", 5, "wood floor tile", 5);
  assert.ok(planks.destroyed, "all five planks used");
  const tiles = h.held.find((c: any) => c?.isType("/obj/item/stack/tile/wood"));
  assert.equal(tiles?.amount, 20, "twenty tiles from five planks, in hand");
  clearHands();
  for (const c of [...here.contents]) if (c.isType("/obj/item")) c.qdel();

  // The menu: the metal list keeps its separators and submenus in the original's order
  const metal = newStack<any>("/obj/item/stack/sheet/metal", elsewhere, 50);
  assert.equal(metal.recipes[4], null, "a separator after the bed");
  assert.deepEqual(metal.recipes[5].recipes.map((r: any) => r.title), ["dark office chair", "light office chair"], "the office chairs submenu");
  clearHands();
  h.putInActiveHand(metal);
  h.forceMove(elsewhere);
  metal.interact(h, 7);
  const sub = metal.uiData(h);
  assert.equal(sub.sublist, 7);
  assert.ok(sub.entries[0].title.startsWith("beige comfy chair (2 metal sheets)"), "the comfy chairs, with the sheets each takes");
  metal.interact(h);
  const rods = metal.uiData(h).entries.find((e: any) => e.title?.startsWith("2x metal rods"));
  assert.deepEqual(rods.multipliers.map((m: any) => m.label), ["10x", "20x", "50x", "60x"], "rods in multiples up to the maximum of sixty");
  // A submenu's recipe, built through the window's Topic
  metal.uiAct(h, "make", { sublist: 6, make: 2, multiplier: 1 });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(elsewhere.contents.some((c: any) => c.isType("/obj/structure/chair/office/light")), "a light office chair from the submenu");
  assert.equal(metal.amount, 45);
  for (const c of [...elsewhere.contents]) if (c.isType("/obj/structure")) c.qdel();
  h.forceMove(here);

  // Adamantine makes servant golem shells
  const adamantine = newStack<any>("/obj/item/stack/sheet/mineral/adamantine", null, 1);
  assert.ok(adamantine.recipes.some((r: any) => r?.result === "/obj/item/golem_shell/servant"));
  await make("/obj/item/stack/rods", 5, "grille");
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/grille")), "a grille");
  for (const c of [...here.contents]) if (c.isType("/obj/structure/grille")) c.qdel();
  clearHands();

  // New stacks merge into one of their kind where they appear, and split past the maximum
  for (const c of [...here.contents]) if (c.isType("/obj/item")) c.qdel();
  const a = newStack<any>("/obj/item/stack/sheet/metal", here, 30);
  const b = newStack<any>("/obj/item/stack/sheet/metal", here, 30);
  assert.equal(a.amount, 50, "the second filled the first");
  assert.equal(b.amount, 10);
  const big = newStack<any>("/obj/item/stack/rods", elsewhere, 130);
  const rodStacks = elsewhere.contents.filter((c: any) => c.isType("/obj/item/stack/rods"));
  assert.deepEqual(rodStacks.map((r: any) => r.amount).sort((x: number, y: number) => x - y), [30, 50, 50], "one hundred and thirty rods are three stacks of at most fifty");
  for (const r of rodStacks) r.qdel();
  void big;
  // Weight: two classes lighter up to a third, one up to two thirds
  assert.equal(a.wClass, a.fullWClass);
  assert.equal(b.wClass, Math.max(1, a.fullWClass - 2));
  // Sprites: a variant past each third, for stacks that have them
  const sprites = newStack<any>("/obj/item/stack/sheet/metal", null, 40);
  assert.equal(sprites.novariants, false);
  assert.equal(sprites.iconState, "sheet-metal_3");
  sprites.use(20);
  assert.equal(sprites.iconState, "sheet-metal_2");

  // From the other hand, one comes off; alt-click takes out as many as asked
  a.qdel();
  b.qdel();
  const held = newStack<any>("/obj/item/stack/sheet/metal", null, 10);
  h.putInHand(held, 1 - h.activeHand);
  held.attackHand(h);
  const one = h.getActiveHeld();
  assert.equal(one?.amount, 1, "one sheet in the active hand");
  assert.equal(held.amount, 9);
  h.dropItem(one);
  one.qdel();
  prompts.num = async () => 4;
  held.altClick(h);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(held.amount, 5, "four taken out");
  assert.ok(said.includes("<span class='notice'>You take 4 sheets out of the stack.</span>"));
  assert.equal(h.getActiveHeld()?.amount, 4);
  // Used on its kind: the clicked stack goes into the one in hand
  const inHand = h.getActiveHeld();
  held.attackBy(inHand, h);
  assert.equal(inHand.amount, 9, "the held stack took the other in");
  assert.ok(held.destroyed);
  clearHands();

  // A cyborg's metal is synthesized: it draws on its module's storage and refills at a charger
  const borg = world.spawn<any>("/mob/living/silicon/robot", elsewhere);
  await borg.module.transformTo("/obj/item/robot_module/engineering");
  const borgMetal = borg.module.modules.find((i: any) => i.isType("/obj/item/stack/sheet/metal"));
  assert.ok(borgMetal?.isCyborg && borgMetal.source?.name === "Metal Synthesizer", "metal from the synthesizer");
  const full = borgMetal.getAmount();
  assert.equal(full, Math.floor(30000 / borgMetal.cost));
  borgMetal.use(10);
  assert.equal(borgMetal.getAmount(), full - 10);
  borg.charge(200, 0);
  assert.equal(borgMetal.getAmount(), full - 10 + Math.floor(1000 / borgMetal.cost), "a charger cycle puts a second's worth back");
  assert.ok(borg.statTabs()[0].lines.some((l: any) => l[0] === "Metal Synthesizer:"), "the synthesizers in the status panel");
});
