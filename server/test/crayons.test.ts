// Crayons and spraycans (crayons.dm): drawing, text, taggers, eating, spraying faces and objects
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("crayons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density) { here = t; break; }
  }
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  user.doAfter = async () => true;
  user.doMob = async () => true;
  const crayon = world.spawn<any>("/obj/item/toy/crayon/red", here);
  user.putInHands(crayon);
  assert.equal(crayon.name, "red crayon");
  assert.equal(crayon.chargesLeft, 30);
  // The graffiti are the original's, less the one that spelled a name: the menu offers exactly these
  const graffitiRow = (crayon.uiData().html as string).split("<b>Graffiti</b><br>")[1].split("<br><br>")[0];
  const offered = [...graffitiRow.matchAll(/>([^<>]+)<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(offered, ["amyjon", "face", "revolution", "engie", "guy", "end", "dwarf", "uboa", "body", "cyka", "star", "poseur tag", "prolizard", "antilizard"]);
  crayon.uiAct(user, "select_stencil", { item: "carp" });
  await crayon.crayonAfterAttack(here, user, true, {});
  const art = here.contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/crayon"));
  assert.ok(art && art.iconState === "carp" && art.name === "drawing");
  assert.equal(crayon.chargesLeft, 29);
  // Text goes a letter at a time
  const { Crayon } = await import("../src/game/items/crayons");
  crayon.textBuffer = Crayon.crayonTextStrip("Hi There!");
  assert.equal(crayon.textBuffer, "hithere!");
  await crayon.crayonAfterAttack(here, user, true, {});
  assert.equal(crayon.textBuffer, "ithere!");
  // A last letter is never used up
  crayon.textBuffer = "x";
  await crayon.crayonAfterAttack(here, user, true, {});
  assert.equal(crayon.textBuffer, "x");
  crayon.chargesLeft += 1;
  // Taggers use half
  user.traits.add(Trait.Tagger);
  await crayon.crayonAfterAttack(here, user, true, {});
  assert.equal(crayon.chargesLeft, 27.5);
  user.traits.delete(Trait.Tagger);
  // Eating it
  crayon.attack(user, user);
  assert.equal(crayon.chargesLeft, 22.5);

  // Clicking yourself after a bite costs nothing more: you hold the crayon
  const before = crayon.chargesLeft;
  assert.equal(await crayon.crayonAfterAttack(user, user, true, {}), 0);
  assert.equal(crayon.chargesLeft, before);
  // Even the rainbow crayon's starting stencil is rolled over
  const rainbow = world.spawn<any>("/obj/item/toy/crayon/rainbow", here);
  assert.notEqual(rainbow.drawtype, "Random Anything");
  // The box takes crayons, but not the sad or the powerful ones
  const crayonBox = world.spawn<any>("/obj/item/storage/crayons", here);
  assert.equal(crayonBox.contents.length, 7);
  const mime = world.spawn<any>("/obj/item/toy/crayon/mime", here);
  user.putInHands(mime);
  assert.equal(crayonBox.attackBy(mime, user), true);
  assert.notEqual(mime.loc, crayonBox);

  // Spraycan: capped, then sprays a face
  const can = world.spawn<any>("/obj/item/toy/crayon/spraycan", here);
  const victim = world.spawn<any>("/mob/living/carbon/human", here);
  can.afterAttack(victim, user, true);
  assert.equal(victim.lipStyle, null, "cap on");
  can.altClick(user);
  can.afterAttack(victim, user, true);
  assert.equal(victim.lipStyle, "spray_face");
  assert.equal(victim.lipColor, can.paintColor);
  const box = world.spawn<any>("/obj/structure/closet", here);
  can.afterAttack(box, user, true);
  assert.equal(box.color, can.paintColor, "objects get coated");
  // The cyborg's can only works for cyborgs
  const borgCan = world.spawn<any>("/obj/item/toy/crayon/spraycan/borg", here);
  borgCan.isCapped = false;
  await borgCan.crayonAfterAttack(here, user, true, {});
  assert.ok(borgCan.destroyed, "how did you get this?");
});
