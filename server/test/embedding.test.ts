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
  // It's in one of the limbs, any of them
  const L = h.bodyparts.find((B: any) => B.embeddedObjects.includes(star));
  assert.ok(L, "embedded in a limb");
  assert.ok(h.hasEmbeddedObjects());
  assert.equal(star.loc, h);
  assert.ok(L.bruteDam > 0, "it hurt that limb");
  assert.ok(h.alerts().some((a: any) => a.id === "embeddedobject"), "the alert");
  // Examining shows it; checking yourself gives the link to pull it out
  assert.ok(h.examine(h).some((l: string) => l.includes(`embedded in their ${L.name}`) || l.includes(`embedded in his ${L.name}`) || l.includes(`embedded in her ${L.name}`)));
  said.length = 0;
  h.checkSelfForInjuries();
  assert.ok(said.some((l) => l.includes(`There is a throwing star embedded in your ${L.name}!`) && l.includes(`data-limb='${L.id}'`)));

  // A slow throw doesn't embed a plain item
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox", here);
  h.hitby(toolbox, false, true, false, { speed: 1 });
  assert.equal(h.bodyparts.reduce((n: number, B: any) => n + B.embeddedObjects.length, 0), 1);

  // Ripping it out by hand, through the link
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const brute = L.bruteDam;
  const { handleUIAction } = await import("../src/game/ui");
  const p: any = { mob: h, checkRights: () => false };
  await handleUIAction(p, "embedded", "rip", { mob: h.id, limb: L.id, item: star.id });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!h.hasEmbeddedObjects(), "out");
  assert.ok(L.bruteDam > brute, "that hurt");
  assert.ok(h.held.includes(star), "in your hand");

  // Surgery takes everything out of the limb cleanly
  h.dropItem(star);
  L.embeddedObjects.push(star);
  star.forceMove(h);
  assert.equal(emb.removeEmbeddedFromLimb(h, L), 1);
  assert.ok(!h.hasEmbeddedObjects());
  assert.equal(star.loc, here, "on the floor");

  // A limb that comes off takes what's stuck in it
  const arm = h.getBodypart("l_arm");
  arm.embeddedObjects.push(star);
  star.forceMove(h);
  arm.dropLimb();
  assert.equal(star.loc, arm, "inside the lost arm");
  assert.ok(!h.hasEmbeddedObjects());
});
