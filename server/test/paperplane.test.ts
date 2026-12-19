// Paper planes (paperplane.dm) and the Art of Origami
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("paper planes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.length) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const paper = world.spawn<any>("/obj/item/paper", floor);
  paper.info = "hello";
  h.putInHands(paper);
  assert.ok(paper.examine(h).some((l: string) => l.includes("fold it into a paper plane")));
  paper.altClick(h);
  const plane = h.getActiveHeld();
  assert.equal(plane?.type, "/obj/item/paperplane");
  assert.equal(plane.internalPaper, paper);
  assert.equal(paper.loc, plane);
  // A pen won't write on it
  const pen = world.spawn<any>("/obj/item/pen", floor);
  const said: string[] = [];
  const realChat = h.toChat.bind(h);
  h.toChat = (m: string) => { said.push(m); return realChat(m); };
  plane.attackBy(pen, h);
  assert.ok(said.some((m) => m.includes("unfold")));
  // Unfolded, it's the same paper again
  plane.attackSelf(h);
  assert.ok(plane.destroyed);
  assert.equal(h.getActiveHeld(), paper);
  assert.equal(paper.info, "hello");

  // The origami master folds syndicate planes, which always find the eye
  const book = world.spawn<any>("/obj/item/book/granter/action/origami", floor);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.unequip(paper, true);
  h.putInHands(book);
  await book.attackSelf(h);
  const { actionsOf } = await import("../src/game/action");
  const { OrigamiAction } = await import("../src/game/items/paperplane");
  const origami: any = actionsOf(h).find((A) => A instanceof OrigamiAction);
  assert.ok(origami, "learned origami");
  origami.trigger();
  assert.ok(origami.active);
  h.unequip(book, true);
  h.putInHands(paper);
  paper.altClick(h);
  const syndie = h.getActiveHeld();
  assert.equal(syndie.type, "/obj/item/paperplane/syndicate");
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  h.unequip(syndie, true);
  syndie.forceMove(floor);
  syndie.throwImpact(victim, null);
  assert.ok(victim.eyeBlurry >= 6, "hit in the eye");
});
