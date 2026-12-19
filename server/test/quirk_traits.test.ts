// food likes (checkLiked + food quirks) and quirk trait consumers
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("food likes and quirk traits", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const Q = await import("../src/game/quirks");
  const { moodOf } = await import("../src/game/mood");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  // humans like junk food and fried food, dislike gross and raw (species/human)
  assert.ok(h.likedFood & 8 && h.dislikedFood & 1024);
  Q.addQuirk(h, "Vegetarian", false);
  assert.ok(h.dislikedFood & 1 && !(h.likedFood & 1), "vegetarians dislike meat");
  const meat = world.spawn<any>("/obj/item/reagent_containers/food/snacks/meat/slab", t);
  meat.foodtype = 1;
  meat.checkLiked(0.5, h);
  assert.ok(chat.some((m) => m.includes("didn't taste very good")));
  assert.ok(moodOf(h)!.events.has("gross_food"));
  // changing species keeps the quirk on top
  h.setSpecies("lizard");
  assert.ok(h.dislikedFood & 1, "still vegetarian as a lizard");

  // prosopagnosia hides names on examine, self-aware gives numbers
  const viewer = world.spawn<any>("/mob/living/carbon/human", t);
  Q.addQuirk(viewer, "Prosopagnosia", false);
  assert.match(h.examine(viewer)[0], /Unknown/);
  Q.addQuirk(h, "Self-Aware", false);
  h.adjustBruteLoss(20);
  chat.length = 0;
  h.checkSelfForInjuries();
  assert.ok(chat.some((m) => /has [1-9][\d.]* brute damage and 0 burn damage/.test(m)), "exact numbers per limb");

  // skittish: ctrl-shift-click dives into a closet
  const closet = world.spawn<any>("/obj/structure/closet", world.turfAt(t.x + 1, t.y, t.z) ?? t);
  const sk = world.spawn<any>("/mob/living/carbon/human", t);
  Q.addQuirk(sk, "Skittish", false);
  if (sk.adjacent(closet) && closet.getTurf() !== t && !closet.getTurf().isBlocked?.()) {
    world.events.emit("ctrlShiftClick", sk, closet);
    assert.equal(sk.loc, closet, "dove into the closet");
  }
});
