// Mimes (spell_types/mime.dm): the vow of silence, breaking it, and the Guide to Dank Mimery routines
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mime", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const mime = world.spawn<any>("/mob/living/carbon/human", floor);
  world.events.emit("jobEquipped", mime, "Mime");
  assert.ok(mime.miming, "under a vow of silence");
  assert.equal(mime.canSpeak(), false, "can't speak");
  // Learn the invisible wall from the book
  const book = world.spawn<any>("/obj/item/book/mimery", floor);
  mime.putInHand(book, mime.activeHand);
  book.uiAct(mime, "learn", { r: "wall" });
  const wallAction = mime.actions.find((a: any) => a.id === "mime_wall");
  assert.ok(wallAction, "learned the routine");
  assert.ok(book.destroyed, "the book vanished");
  wallAction.use(mime);
  assert.ok(floor.contents.some((c: any) => c.type === "/obj/effect/forcefield/mime"), "an invisible wall");
  // Break the vow
  mime.actions.find((a: any) => a.id === "mime_speak").use(mime);
  assert.equal(mime.miming, false);
  assert.equal(mime.canSpeak(), true, "can talk again");
});
