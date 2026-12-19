// What clothes do: gloves cut fingerless and the North Star's punches, beer goggles, blindfolds, the detective's hat,
// bandanas, torn suits, the cardborg disguise, and what never comes off
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.VMSTATION_ENV = "testing";

test("clothing behaviour", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { NODROP, Intent } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const { pocketOf } = await import("../src/game/items/pockets");
  const { earProtectionSlots } = await import("../src/game/components/earprotection");
  await bootGame();
  const lvl = world.loadSpaceLevel("clothes", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const C = "/obj/item/clothing";
  const person = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => H.said.push(m);
    return H;
  };

  await t.test("gloves", () => {
    const H = person(5, 5), black = spawn(`${C}/gloves/color/black`, 5, 5), cutters = spawn("/obj/item/wirecutters", 5, 5);
    black.attackBy(cutters, H);
    assert.ok(black.destroyed && at(5, 5).contents.some((c: any) => c.type === `${C}/gloves/fingerless`));
    const captains = spawn(`${C}/gloves/color/black/hos`, 5, 5);
    captains.iconState = "red";
    captains.attackBy(cutters, H);
    assert.ok(!captains.destroyed, "dyed gloves aren't cut");
    assert.ok([0, 0.5, 0.75, 1.5].includes(spawn(`${C}/gloves/color/fyellow`, 5, 5).siemensCoefficient));
    const star = spawn(`${C}/gloves/rapid`, 5, 5), V = person(6, 5);
    const cries: string[] = [];
    H.say = (m: string) => cries.push(m);
    H.equipToSlot(star, "gloves");
    H.intent = Intent.Harm;
    H.nextMove = 0;
    H.unarmedAttack(V, true);
    assert.ok(cries.includes("AT"));
    H.qdel();
  });

  await t.test("goggles, blindfolds and the monocle", () => {
    const H = person(8, 5), beer = spawn(`${C}/glasses/sunglasses/reagent`, 8, 5);
    H.equipToSlot(beer, "glasses");
    assert.ok(H.hasTrait(Trait.BoozeSlider));
    H.dropItemToGround(beer, true);
    assert.ok(!H.hasTrait(Trait.BoozeSlider));
    const fold = spawn(`${C}/glasses/blindfold/white`, 8, 5);
    H.eyeColor = "#336699";
    H.equipToSlot(fold, "glasses");
    assert.ok(H.hasTrait(Trait.Blind) && String(fold.color).toLowerCase() === "#336699");
    H.dropItemToGround(fold, true);
    assert.ok(!H.hasTrait(Trait.Blind));
    H.gender = "male";
    assert.match(spawn(`${C}/glasses/thermal/monocle`, 8, 5).examine(H).join(), /gentlemanly/);
  });

  await t.test("the detective's hat", () => {
    const H = person(11, 5), hat = spawn(`${C}/head/fedora/det_hat`, 11, 5);
    assert.ok(pocketOf(hat)!.contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/drinks/flask/det")));
    hat.candyCooldown = -1;
    H.equipToSlot(hat, "head");
    hat.altClick(H);
    assert.ok(H.held.some((i: any) => i?.isType("/obj/item/reagent_containers/food/snacks/candy_corn")));
    hat.altClick(H);
    assert.match(H.said.at(-1), /just took a candy corn/);
  });

  await t.test("a bandana folds up for the head and ties into a neckerchief", () => {
    const H = person(14, 5), band = spawn(`${C}/mask/bandana/red`, 14, 5);
    H.putInHands(band);
    const { slotFlags, flagsInv } = band;
    band.attackSelf(H);
    assert.ok(band.iconState === "bandred_up" && band.slotFlags === 64 && band.flagsInv === 0);
    band.altClick(H);
    assert.match(H.said.at(-1), /must undo/);
    band.attackSelf(H);
    assert.ok(band.slotFlags === slotFlags && band.flagsInv === flagsInv);
    band.altClick(H);
    const nk = H.held.find((i: any) => i?.isType(`${C}/neck/neckerchief`));
    assert.ok(nk && nk.name === "red bandana neckerchief");
    nk.altClick(H);
    assert.ok(H.held.some((i: any) => i?.type === `${C}/mask/bandana/red`));
  });

  await t.test("a cardborg is a robot to robots", () => {
    const H = person(17, 5), R = spawn("/mob/living/silicon/robot", 18, 5), other = person(19, 5);
    H.equipToSlot(spawn(`${C}/suit/cardborg`, 17, 5), "wear_suit");
    const seen = (by: any) => game.viewerAppearance(by, H, H.appearance());
    assert.notEqual(seen(R).icon, "icons/mob/robots");
    H.equipToSlot(spawn(`${C}/head/cardborg`, 17, 5), "head");
    assert.ok(seen(R).icon === "icons/mob/robots" && seen(H).state === "robot" && seen(other).icon !== "icons/mob/robots");
    R.qdel();
  });

  await t.test("suits and jumpsuits", () => {
    const H = person(22, 5), suit = spawn(`${C}/suit/space/fragile`, 22, 5);
    const sealed = suit.clothingFlags & 2;
    for (let i = 0; i < 40 && !suit.torn; i++) suit.hitReaction(H);
    assert.ok(sealed && suit.torn && !(suit.clothingFlags & 2));
    for (const t of ["head/sombrero/shamebrero", "suit/poncho/ponchoshame", "under/color/black/ghost"]) assert.ok(spawn(`${C}/${t}`, 22, 5).itemFlags & NODROP, t);
    assert.ok(spawn(`${C}/under/costume/maid`, 22, 5).attachedAccessory?.isType(`${C}/accessory/maidapron`));
    const medal = spawn(`${C}/accessory/medal/plasma`, 24, 8);
    medal.temperatureExpose(null, 290, 1);
    assert.ok(!medal.destroyed);
    medal.temperatureExpose(null, 400, 1);
    assert.ok(medal.destroyed);
    assert.equal(earProtectionSlots(spawn(`${C}/head/helmet/knight`, 22, 5)), null);
    spawn(`${C}/under/color/random`, 30, 30);
    const left = at(30, 30).contents.filter((c: any) => c.isType(`${C}/under/color`));
    assert.ok(left.length === 1 && left[0].type !== `${C}/under/color/random`);
  });
});
