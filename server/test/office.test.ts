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
  assert.equal(clip.top, p2);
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
  assert.ok(victim.paralyzedUntil > Date.now(), "zapped and down");
  // razor
  victim.facialHairStyle = "Full Beard";
  const razor = give("/obj/item/razor");
  h.zoneSelected = "mouth";
  victim.doAfter = async () => true;
  h.doAfter = async () => true;
  await razor.attack(victim, h);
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
