// Matches, cigarettes, pipes, lighters and rolling papers against cigs_lighters.dm: striking and burning out, lighting
// smokes through ignition_effect, plasma going off, the drag dosing the smoker, butts and ash, dipping, packing a pipe,
// the zippo's flourish and the cheap lighter's burnt thumb, lighting someone else's cigarette, and rolling a rollie
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

/** An open floor with clear floor `n` tiles all around it */
function clearSquare(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -n; dx <= n && ok; dx++) {
      for (let dy = -n; dy <= n && ok; dy++) {
        const c = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
      }
    }
    if (ok) return t;
  }
  return null;
}

test("smoking", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const centre = clearSquare(world, 2);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z) as any;
  const r = Math.random;
  const h = world.spawn<any>("/mob/living/carbon/human", at(0, 0));
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const seen = h.visibleMessage.bind(h);
  h.visibleMessage = (msg: string, selfMsg?: string, ...rest: any[]) => {
    chat.push(selfMsg ?? msg);
    return seen(msg, selfMsg, ...rest);
  };
  const free = () => {
    for (const i of h.held) if (i) h.dropItem(i);
  };

  // ---- matches ----
  const box = world.spawn<any>("/obj/item/storage/box/matches", at(0, 0));
  const match = world.spawn<any>("/obj/item/match", at(0, 0));
  box.attackBy(match, h);
  assert.ok(match.lit && match.name === "lit match" && match.isHot() === 1000 && match.force === 3, "struck on the box");
  for (let i = 0; i < 4; i++) match.process();
  assert.ok(match.lit, "still burning");
  match.process();
  assert.ok(!match.lit && match.burnt && match.name === "burnt match", "burnt out after ten seconds");
  box.attackBy(match, h);
  assert.ok(!match.lit, "a burnt match won't light again");
  const brand = world.spawn<any>("/obj/item/match/firebrand", at(0, 0));
  assert.ok(brand.lit && brand.smoketime === 20, "firebrands come lit");
  const match2 = world.spawn<any>("/obj/item/match", at(0, 0));
  h.putInHands(match2);
  match2.matchignite();
  h.dropItem(match2);
  assert.ok(match2.burnt, "dropping it puts it out");

  // ---- a cigarette lit with a zippo ----
  const zippo = world.spawn<any>("/obj/item/lighter", at(0, 0));
  assert.ok(zippo.overlayState && ["plain", "dame", "thirteen", "snake"].includes(zippo.overlayState), "a zippo design");
  h.putInHands(zippo);
  zippo.attackSelf(h);
  assert.ok(zippo.lit && zippo.iconState === "zippo-on" && zippo.force === 5 && zippo.lightRange === 1.4, "flipped open and lit, its light brought up to MINIMUM_USEFUL_LIGHT_RANGE");
  const cig = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(0, 0));
  assert.equal(cig.reagents.amount("/datum/reagent/drug/nicotine"), 15, "its nicotine");
  assert.ok(cig.reagents.noReact, "nothing reacts until it's lit");
  cig.attackBy(zippo, h);
  assert.ok(cig.lit && cig.name === "lit cigarette" && cig.force === 4 && cig.iconState === "cigon" && !cig.reagents.noReact, "lit");
  assert.equal(cig.lightRange, 0, "a cigarette gives no light");
  // In the mouth, a drag every ten seconds
  h.equipToSlot(cig, "wear_mask");
  cig.nextdragtime = 0;
  cig.process();
  assert.ok(h.reagents.amount("/datum/reagent/drug/nicotine") > 0, "a drag of nicotine");
  assert.equal(cig.nextdragtime, world.time + 10000, "the next drag in ten seconds");
  // Burnt down to a butt
  cig.smoketime = 1;
  cig.process();
  assert.ok(cig.destroyed && at(0, 0).contents.some((a: any) => a.isType("/obj/item/cigbutt")), "a butt left");
  // Trodden on
  const cig2 = world.spawn<any>("/obj/item/clothing/mask/cigarette/robust", at(0, 0));
  cig2.light();
  free();
  h.putInHands(cig2);
  cig2.attackSelf(h);
  assert.ok(cig2.destroyed && at(0, 0).contents.some((a: any) => a.isType("/obj/effect/decal/cleanable/ash")), "trodden out");
  // Plasma dipped in goes off
  const cig3 = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(1, 0));
  cig3.reagents.add("/datum/reagent/toxin/plasma", 5);
  cig3.light();
  assert.ok(cig3.destroyed, "it went off");

  // ---- dipping in a beaker ----
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", at(0, 0));
  const cig4 = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(0, 0));
  cig4.afterAttack(beaker, h, true);
  assert.ok(chat.some((m) => m.includes("is empty!")), "an empty beaker");
  beaker.reagents.add("/datum/reagent/water", 20);
  cig4.afterAttack(beaker, h, true);
  assert.equal(cig4.reagents.amount("/datum/reagent/water"), 15, "filled to its thirty units");
  assert.ok(chat.some((m) => m.includes("You dip")), "dipped");

  // ---- lighting someone else's cigarette on help intent ----
  const friend = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  const cig5 = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(1, 0));
  friend.equipToSlot(cig5, "wear_mask");
  h.intent = Intent.Help;
  zippo.attack(friend, h);
  assert.ok(cig5.lit, "lit for them");
  assert.equal(friend.getBruteLoss() + friend.getFireLoss(), 0, "and not hit");

  // ---- a pipe, packed with dried tobacco ----
  const pipe = world.spawn<any>("/obj/item/clothing/mask/cigarette/pipe", at(0, 0));
  assert.equal(pipe.name, "empty smoking pipe");
  pipe.attackBy(zippo, h);
  assert.ok(!pipe.lit && chat.some((m) => m.includes("nothing to smoke")), "nothing in it");
  const leaf = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/tobacco", at(0, 0));
  pipe.attackBy(leaf, h);
  assert.ok(chat.some((m) => m.includes("dried first")), "fresh leaves won't do");
  leaf.dry = true;
  pipe.attackBy(leaf, h);
  assert.ok(pipe.packeditem && pipe.smoketime === 400 && pipe.name.endsWith("-packed smoking pipe") && leaf.destroyed, "packed");
  pipe.attackBy(zippo, h);
  assert.ok(pipe.lit, "lit");
  pipe.attackSelf(h);
  assert.ok(!pipe.lit && pipe.name.startsWith("lit "), "put out, still named lit, as in the original");
  pipe.attackSelf(h);
  assert.ok(pipe.smoketime === 0 && pipe.name === "empty smoking pipe", "emptied out");

  // ---- the cheap lighter can burn a gloved but unprotected thumb ----
  free();
  const cheap = world.spawn<any>("/obj/item/lighter/greyscale", at(0, 0));
  assert.ok(cheap.lighterColor && cheap.buildOverlays()[0].color === cheap.lighterColor, "a coloured body");
  h.putInHands(cheap);
  Math.random = () => 0.99;
  cheap.attackSelf(h);
  assert.ok(cheap.lit && chat.some((m) => m.includes("After a few attempts, you manage")), "bare hands are fine");
  cheap.attackSelf(h);
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/fingerless", at(0, 0));
  h.equipToSlot(gloves, "gloves");
  cheap.attackSelf(h);
  Math.random = r;
  assert.ok(h.getFireLoss() > 0 && chat.some((m) => m.includes("You burn yourself")), "a burnt thumb");
  assert.ok(cheap.ignitionEffect(cig4, h).includes("After some fiddling"), "fiddly to light things with");

  // ---- rolling paper ----
  free();
  const paper = world.spawn<any>("/obj/item/rollingpaper", at(0, 0));
  h.putInHands(paper);
  const weed = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/cannabis", at(0, 0));
  weed.dry = true;
  const had = weed.reagents.total;
  paper.afterAttack(weed, h, true);
  const rollie = h.held.find((i: any) => i?.isType("/obj/item/clothing/mask/cigarette/rollie"));
  assert.ok(rollie && paper.destroyed && weed.destroyed, "rolled");
  assert.equal(rollie.reagents.total, Math.min(had, 50), "with the plant's reagents");
  assert.ok(rollie.desc.startsWith("Dried "), "described");
});
