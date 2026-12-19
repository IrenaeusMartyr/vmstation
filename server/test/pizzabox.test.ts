// Pizza boxes against pizzabox.dm: open and close, the pizza out with the other hand, a pen tag, stacking, and the
// pizza bomb armed from the other hand, beeping down from the next opening, with its wires (the disarm wire defuses,
// a dud blows it)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pizza box", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const W = await import("../src/game/wires");
  await bootGame();
  const lvl = world.loadSpaceLevel("pizza", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const here = world.turfAt(5, 5, lvl.z) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => void chat.push(m);

  // A margherita: tagged, closed, the pizza inside
  const box = world.spawn<any>("/obj/item/pizzabox/margherita", here);
  assert.equal(box.boxtag, "Margherita Deluxe");
  assert.ok(box.pizza?.isType("/obj/item/reagent_containers/food/snacks/pizza/margherita"));
  H.putInHands(box);
  box.attackSelf(H);
  assert.ok(box.open && box.iconState === "pizzabox_messy");
  assert.ok(box.desc.includes("Use your other hand to take it out."));
  // the other hand takes the pizza out
  H.swapHand?.();
  assert.equal(H.getInactiveHeld(), box);
  box.attackHand(H);
  assert.ok(!box.pizza && H.getActiveHeld()?.isType("/obj/item/reagent_containers/food/snacks/pizza/margherita"), "pizza in hand");
  assert.equal(box.iconState, "pizzabox_open");

  // Stacking: two closed boxes
  H.dropItem(H.getActiveHeld());
  box.attackSelf(H);
  const other = world.spawn<any>("/obj/item/pizzabox", here);
  H.putInHands(other);
  box.attackBy(other, H);
  assert.equal(box.boxes.length, 1);
  assert.ok(box.desc.includes("There appear to be 2 boxes in the pile."));
  box.attackSelf(H);
  assert.ok(!box.open, "a pile doesn't open");
  box.attackHand(H);
  assert.equal(H.getActiveHeld(), other, "the top box comes off into the hand");

  // The bomb box: armed from the other hand, it goes off when opened
  const bomb = world.spawn<any>("/obj/item/pizzabox/bomb", here);
  assert.ok(bomb.bomb && bomb.pizza && bomb.wires);
  assert.equal(bomb.wires.colors.size, 4, "disarm and three duds");
  H.dropItem(H.getActiveHeld());
  H.dropItem(H.getInactiveHeld());
  H.putInHands(bomb);
  bomb.attackSelf(H);
  assert.ok(bomb.open && !bomb.bombActive, "defused to start with");
  H.swapHand?.();
  bomb.attackHand(H); // the pizza first
  H.dropItem(H.getActiveHeld());
  const origNum = prompts.num;
  prompts.num = async () => 7;
  bomb.attackHand(H);
  await new Promise((r) => setImmediate(r));
  prompts.num = origNum;
  assert.equal(bomb.bombTimer, 4, "ceil(7 / 2)");
  assert.ok(!bomb.bombDefused);
  // the status lights
  assert.deepEqual(bomb.wires.getStatus(), ["The red light is off.", "The green light is off."]);
  // close it and open it again: beeping
  bomb.attackSelf(H);
  bomb.attackSelf(H);
  assert.ok(bomb.bombActive, "armed on opening");
  // pulsing the disarm wire toggles the defusal
  const color = bomb.wires.getColorOfWire(W.WIRE_DISARM);
  bomb.wires.pulseColor(color, H);
  assert.ok(bomb.bombDefused);
  bomb.process();
  assert.ok(!bomb.bombActive && bomb.wires === null, "defused and stopped processing, the wires gone");

  // a second bomb box: a dud wire blows it
  const b2 = world.spawn<any>("/obj/item/pizzabox/bomb", here);
  b2.open = true;
  b2.bombDefused = false;
  let boom = 0;
  b2.bomb.detonate = () => void boom++;
  const dud = [...b2.wires.colors.entries()].find(([, w]: any) => w !== W.WIRE_DISARM)![0];
  b2.wires.cutColor(dud, H);
  assert.equal(boom, 1, "a cut dud detonates");
  // cut the disarm wire and the rest are safe
  b2.wires.cutColor(b2.wires.getColorOfWire(W.WIRE_DISARM), H);
  assert.ok(b2.bombDefused);
  for (const [c, w] of [...b2.wires.colors.entries()]) if (w !== W.WIRE_DISARM && !b2.wires.isColorCut(c)) b2.wires.cutColor(c, H);
  assert.equal(boom, 1, "defused duds are safe to cut");
  assert.ok(b2.wires.isAllCut());
  // and with every wire cut and the bomb defused, the other hand takes it out
  H.dropItem(H.getActiveHeld());
  H.dropItem(H.getInactiveHeld());
  H.putInHands(b2);
  H.swapHand?.();
  b2.pizza = null;
  b2.attackHand(H);
  assert.ok(H.getActiveHeld()?.isType("/obj/item/bombcore/miniature/pizza"), "bomb removed");

  // The bomb's own ranges come from its type
  assert.equal(b2.bomb, null);
  const core = world.spawn<any>("/obj/item/bombcore/miniature/pizza", here);
  assert.deepEqual([core.rangeHeavy, core.rangeMedium, core.rangeLight, core.rangeFlame], [1, 2, 4, 2]);
});
