// The cyborg endoskeleton (robot_parts.dm): the chest needs wiring and a cell, the head two flashes, the MMI goes in
// last, an empty positronic brain is refused, the boot debug settings apply, and taking the cyborg apart gives the
// frame back with its parts
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cyborg assembly", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  await bootGame();
  const lvl = world.loadSpaceLevel("borg frame test", "space", 20, 20, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 2; x <= 15; x++) for (let y = 2; y <= 10; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  const floor = at(5, 5);
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const suit = world.spawn<any>("/obj/item/robot_suit", floor);
  const give = async (i: any, to: any = suit) => {
    for (const x of [...h.held]) if (x && x !== i) h.unequip(x, true);
    h.putInHands(i);
    await to.attackBy(i, h);
    if (h.holds(i)) h.unequip(i, true);
    return i;
  };
  const make = (p: string) => world.spawn<any>(p, at(5, 6));
  for (const l of ["l_arm", "r_arm", "l_leg", "r_leg"]) await give(make(`/obj/item/bodypart/${l}/robot`));
  // The chest wants wiring and a cell first
  const chest = make("/obj/item/bodypart/chest/robot");
  await give(chest);
  assert.ok(said.some((m) => m.includes("You need to attach wires to it first!")) && !suit.chest);
  await give(world.spawn<any>("/obj/item/stack/cable_coil", at(5, 6), { amount: 5 }), chest);
  await give(make("/obj/item/stock_parts/cell/high"), chest);
  await give(chest);
  assert.equal(suit.chest, chest, "the chest is on");
  // The head wants two flashes
  const head = make("/obj/item/bodypart/head/robot");
  await give(make("/obj/item/assembly/flash/handheld"), head);
  await give(head);
  assert.ok(!suit.head, "one flash isn't enough");
  await give(make("/obj/item/assembly/flash/handheld"), head);
  await give(head);
  assert.ok(suit.checkCompletion(), "a complete frame");

  // An empty positronic brain is refused
  const posi = make("/obj/item/mmi/posibrain");
  await give(posi);
  assert.ok(!posi.destroyed && posi.loc !== suit, "inactive brain refused");

  // The boot debug: a designation, and the panel left unlocked
  const mt = make("/obj/item/multitool");
  h.putInHands(mt);
  const { prompts } = await import("../src/game/input");
  const orig = prompts.text;
  prompts.text = async () => "Tinker";
  await suit.uiAct(h, "name");
  prompts.text = orig;
  await suit.uiAct(h, "panel");
  assert.equal(suit.createdName, "Tinker");
  assert.equal(suit.panelLocked, false);

  // A player's brain in an MMI boots the cyborg
  const p = new Player("borgkey", "borgkey", "id_borgkey", null, null) as any;
  p.send = () => {};
  p.openWindow = () => {};
  p.toChat = () => {};
  p.inLobby = false;
  const mmi = make("/obj/item/mmi");
  const B = world.spawn<any>("/mob/living/brain", mmi);
  B.name = B.realName = "Pat";
  mmi.brainmob = B;
  B.container = mmi;
  mmi.brain = world.spawn<any>("/obj/item/organ/brain", mmi);
  B.stat = 0;
  p.setMob(B);
  await give(mmi);
  const borg = p.mob;
  assert.ok(borg?.isType("/mob/living/silicon/robot"), "the person is a cyborg now");
  assert.equal(borg.name, "Tinker", "named from the frame");
  assert.equal(borg.mmi, mmi, "with their MMI inside");
  assert.equal(borg.locked, false, "panel unlocked as set");
  assert.equal(borg.cell?.isType("/obj/item/stock_parts/cell/high"), true, "the chest's cell powers it");
  assert.equal(borg.robotSuit, suit);

  // Taking it apart gives the frame and parts back, and the brain comes out with its person
  borg.deconstructBorg();
  assert.ok(floor.contents.some((c: any) => c === suit), "the frame is back");
  assert.ok(floor.contents.some((c: any) => c === chest), "and its chest");
  assert.equal(p.mob, B, "the person is back in their brain");
});
