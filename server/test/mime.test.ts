// Mimes (spell_types/mime.dm): the vow of silence and the Speech spell, the Guide to Dank Mimery's routines (an
// invisible wall, chair and box), and the advanced mimery books' Invisible Blockade
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
const SPELL = "/obj/effect/proc_holder/spell";

test("mime", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/spells/spell");
  await bootGame();
  world.time = 10000000;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const mime = world.spawn<any>("/mob/living/carbon/human", floor);
  mime.doAfter = async () => true;
  mime.doMob = async () => true;
  (await import("../src/game/jobs")).equipRank(mime, "Mime", false, null);
  // the job's equipping may seat them at its spawn point
  mime.buckledTo?.unbuckleMob(mime);
  mime.forceMove(floor);
  assert.ok(mime.miming, "under a vow of silence");
  assert.equal(mime.canSpeak(), false, "can't speak");
  const spell = (p: string) => S.spellsOf(mime).mind.find((sp: any) => sp.type === `${SPELL}/${p}`) as any;
  assert.ok(spell("targeted/mime/speak"), "the Speech spell");

  // The Guide to Dank Mimery teaches one routine
  const book = world.spawn<any>("/obj/item/book/mimery", floor);
  mime.putInHand(book, mime.activeHand);
  book.uiAct(mime, "learn", { r: "invisible_wall" });
  const wall = spell("aoe_turf/conjure/mime_wall");
  assert.ok(wall, "learned the wall");
  assert.ok(book.destroyed, "the book vanished");
  wall.click(mime);
  const ff = floor.contents.find((c: any) => c.type === "/obj/effect/forcefield/mime");
  assert.ok(ff, "an invisible wall");
  assert.equal(ff.canPass(mime), false, "it blocks even the mime");
  ff.qdel();

  // The chair: conjured and sat in
  S.mindAddSpell(mime, S.createSpell(`${SPELL}/aoe_turf/conjure/mime_chair`));
  spell("aoe_turf/conjure/mime_chair").click(mime);
  await passTime(50);
  assert.ok(mime.buckledTo?.isType("/obj/structure/chair/mime"), "sitting on nothing");
  mime.buckledTo.unbuckleMob(mime);

  // The box: into the hand, visible to the mime
  for (const h of [...mime.held]) if (h) mime.dropItem(h);
  S.mindAddSpell(mime, S.createSpell(`${SPELL}/aoe_turf/conjure/mime_box`));
  spell("aoe_turf/conjure/mime_box").click(mime);
  const box = mime.held.find((h: any) => h?.isType("/obj/item/storage/box/mime"));
  assert.ok(box, "an invisible box in hand");
  assert.equal(box.alpha, 255);

  // Breaking the vow: no more routines
  spell("targeted/mime/speak").click(mime);
  assert.equal(mime.miming, false);
  assert.equal(mime.canSpeak(), true, "can talk again");
  const chat: string[] = [];
  mime.toChat = (m: string) => chat.push(m);
  wall.chargeCounter = wall.chargeMax;
  wall.click(mime);
  assert.ok(chat.some((m) => m.includes("dedicate yourself to silence")), "no vow, no wall");

  // The advanced mimery book also teaches Speech
  const traitor = world.spawn<any>("/mob/living/carbon/human", floor);
  traitor.doAfter = async () => true;
  traitor.doMob = async () => true;
  const vol1 = world.spawn<any>("/obj/item/book/granter/spell/mimery_blockade", floor);
  traitor.putInHand(vol1, traitor.activeHand);
  await vol1.attackSelf(traitor);
  const known = S.spellsOf(traitor).mind.map((sp: any) => sp.type);
  assert.ok(known.includes(`${SPELL}/targeted/forcewall/mime`), "Invisible Blockade");
  assert.ok(known.includes(`${SPELL}/targeted/mime/speak`), "and Speech");
});
