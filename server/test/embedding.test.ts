// Embedded objects (embedding_behavior.dm, human_defense.dm hitby, human/life.dm handle_embedded_objects)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("embedding", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const emb = await import("../src/game/mobs/embedding");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  // A throwing star always sticks
  const star = world.spawn<any>("/obj/item/throwing_star", here);
  assert.equal(emb.embeddingOf(star).embed_chance, 100);
  assert.ok(emb.canEmbed(star), "sharp");
  h.hitby(star, false, true, false, { speed: 4 });
  assert.ok(emb.hasEmbeddedObjects(h), "embedded");
  assert.equal(star.loc, h);
  assert.ok(h.getBruteLoss() > 0, "it hurt");
  assert.ok(h.alerts().some((a: any) => a.id === "embeddedobject"), "the alert");
  // Shown on examine with a link
  const lines: string[] = [];
  world.events.emit("examinate", h, h, lines);
  assert.ok(lines.some((l) => l.includes("embedded in your") && l.includes("data-act='rip'")));

  // A slow throw doesn't embed a plain item
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox", here);
  h.hitby(toolbox, false, true, false, { speed: 1 });
  assert.equal(emb.embeddedIn(h).length, 1);

  // Ripping it out by hand
  h.doAfter = async () => true;
  const brute = h.getBruteLoss();
  assert.ok(await emb.ripOut(h, h, star));
  assert.ok(!emb.hasEmbeddedObjects(h), "out");
  assert.ok(h.getBruteLoss() > brute, "that hurt");
  assert.ok(h.held.includes(star), "in your hand");

  // Surgery takes everything out of the limb cleanly
  h.dropItem(star);
  emb.embedInto(h, star);
  const limb = emb.embeddedIn(h)[0].limb;
  assert.equal(emb.removeEmbeddedFromLimb(h, limb), 1);
  assert.ok(!emb.hasEmbeddedObjects(h));
  assert.equal(star.loc, here, "on the floor");
});
