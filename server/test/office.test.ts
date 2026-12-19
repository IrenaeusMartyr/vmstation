// Folders, clipboards, toilets, beartraps, electropacks, razors, lipstick, cards
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("office odds and ends", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const give = (p: string) => { h.dropItem(h.getActiveHeld()); const it = world.spawn<any>(p, floor); h.putInHand(it, h.activeHand); return it; };
  // folder
  const folder = world.spawn<any>("/obj/item/folder/blue", floor);
  const paper = give("/obj/item/paper");
  folder.attackBy(paper, h);
  assert.equal(paper.loc, folder);
  assert.equal(folder.buildOverlays().length, 1);
  // Clipboard
  const clip = world.spawn<any>("/obj/item/clipboard", floor);
  const p2 = give("/obj/item/paper");
  clip.attackBy(p2, h);
  assert.equal(clip.toppaper, p2);
  // Its links only work while it's held
  clip.uiAct(h, "topic", { remove: p2.id });
  assert.equal(p2.loc, clip, "not from the floor");
  h.dropItem(h.getActiveHeld());
  h.putInHand(clip, h.activeHand);
  h.swapHand?.();
  clip.uiAct(h, "topic", { remove: p2.id });
  assert.equal(clip.toppaper, null);
  assert.notEqual(p2.loc, clip);
  // Folders: taken out only while held, too
  h.dropItem(clip);
  h.dropItem(h.getActiveHeld());
  h.putInHand(folder, h.activeHand);
  h.swapHand?.();
  folder.uiAct(h, "topic", { remove: paper.id });
  assert.notEqual(paper.loc, folder);
  h.dropItem(folder);
  h.dropItem(h.getActiveHeld());
  // Paper bin: the pen first, then the last sheet put in, then fresh ones
  const bin = world.spawn<any>("/obj/item/paper_bin", floor);
  const pen = give("/obj/item/pen");
  bin.attackBy(pen, h);
  assert.equal(bin.binPen, pen);
  const mine = give("/obj/item/paper");
  mine.info = "mine";
  bin.attackBy(mine, h);
  assert.equal(bin.totalPaper, 31);
  h.dropItem(h.getActiveHeld());
  bin.attackHand(h);
  assert.equal(h.getActiveHeld(), pen, "the pen comes out first");
  h.dropItem(pen);
  bin.attackHand(h);
  assert.equal(h.getActiveHeld(), mine, "then the sheet put back");
  assert.equal(bin.loc, floor, "a click never picks the bin up");
  // Paper cutter: two slips, and the cut sheet stays inside
  const cutter = world.spawn<any>("/obj/item/papercutter", floor);
  assert.equal(cutter.iconState, "papercutter-cutter");
  cutter.attackBy(mine, h);
  assert.equal(cutter.storedpaper, mine);
  const slips = () => floor.contents.filter((a: any) => a.type === "/obj/item/paperslip").length;
  cutter.attackHand(h);
  assert.equal(slips(), 2);
  assert.equal(mine.loc, cutter);
  h.dropItem(h.getActiveHeld());
  // toilet cistern
  const toilet = world.spawn<any>("/obj/structure/toilet", floor);
  toilet.cistern = true;
  const stash = give("/obj/item/toy/crayon/red");
  await toilet.attackBy(stash, h);
  assert.equal(stash.loc, toilet, "hidden in the cistern");
  // Beartrap
  const trap = world.spawn<any>("/obj/item/restraints/legcuffs/beartrap", floor.getStep(4) ?? floor);
  trap.armed = true;
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.forceMove(trap.getTurf());
  assert.equal(victim.slots.legcuffed, trap, "snap");
  assert.ok(victim.getBruteLoss() >= 20);
  // Electropack
  const pack = world.spawn<any>("/obj/item/electropack", floor);
  victim.equipToSlot(pack, "back", true);
  const sig = world.spawn<any>("/obj/item/assembly/signaler", floor);
  sig.setFrequency(pack.frequency); sig.code = pack.code;
  sig.signal(h);
  assert.ok(victim.paralyzedUntil > world.time, "zapped and down");
  // razor
  victim.facialHairStyle = "Full Beard";
  const razor = give("/obj/item/razor");
  h.zoneSelected = "mouth";
  victim.doAfter = async () => true;
  victim.doMob = async () => true;
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.intent = "harm";
  await razor.attack(victim, h);
  h.intent = "help";
  assert.equal(victim.facialHairStyle, "Shaved");
  // Lipstick
  const lip = give("/obj/item/lipstick");
  lip.attackSelf(h);
  await lip.attack(victim, h);
  assert.equal(victim.lipStyle, "lipstick");
  // cards
  const deck = give("/obj/item/toy/cards/deck");
  assert.equal(deck.cards.length, 52);
  deck.attackHand(h);
  assert.equal(deck.cards.length, 51);
});
