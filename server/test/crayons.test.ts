// Crayons and spraycans (crayons.dm): drawing, text, taggers, eating, spraying faces and objects
import { test } from "node:test";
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
  const crayon = world.spawn<any>("/obj/item/toy/crayon/red", here);
  user.putInHands(crayon);
  assert.equal(crayon.name, "red crayon");
  assert.equal(crayon.chargesLeft, 30);
  crayon.uiAct(user, "select_stencil", { item: "carp" });
  await crayon.draw(here, user, {});
  const art = here.contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/crayon"));
  assert.ok(art && art.iconState === "carp" && art.name === "drawing");
  assert.equal(crayon.chargesLeft, 29);
  // Text goes a letter at a time
  const { Crayon } = await import("../src/game/items/crayons");
  crayon.textBuffer = Crayon.stripText("Hi There!");
  assert.equal(crayon.textBuffer, "hithere!");
  await crayon.draw(here, user, {});
  assert.equal(crayon.textBuffer, "ithere!");
  // Taggers use half
  user.traits.add("tagger");
  await crayon.draw(here, user, {});
  assert.equal(crayon.chargesLeft, 27.5);
  user.traits.delete("tagger");
  // Eating it
  crayon.attack(user, user);
  assert.equal(crayon.chargesLeft, 22.5);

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
});
