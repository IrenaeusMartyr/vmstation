// The photocopier (photocopier.dm) and secret document copies (documents.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("photocopier", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.length) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const pc = world.spawn<any>("/obj/machinery/photocopier", floor);
  pc.addTimer = (fn: () => void) => fn();
  const give = (path: string) => {
    for (const it of h.held) if (it) h.unequip(it, true);
    const it = world.spawn<any>(path, floor);
    h.putInHand(it, h.activeHand);
    return it;
  };
  const count = (path: string) => floor.contents.filter((a: any) => a.type === path).length;

  // Paper: written copies cost a toner each, the original comes back out
  const paper = give("/obj/item/paper");
  paper.info = "# Memo";
  paper.stamps.push({ state: "paper_stamp-cap", x: 1, y: 2, rot: 0 });
  await pc.attackBy(paper, h);
  assert.equal(pc.copy, paper);
  assert.equal(paper.loc, pc);
  await pc.uiAct(h, "add");
  await pc.uiAct(h, "add");
  assert.equal(pc.copies, 3);
  await pc.uiAct(h, "copy");
  const copies = floor.contents.filter((a: any) => a.type === "/obj/item/paper" && a !== paper);
  assert.equal(copies.length, 3);
  assert.equal(copies[0].info, "# Memo");
  assert.equal(copies[0].stamps.length, 1);
  assert.equal(pc.toner, 37);
  await pc.uiAct(h, "remove");
  assert.equal(h.getActiveHeld(), paper);

  // Documents: six toner a copy, and a copy of a copy remembers the original
  const docs = give("/obj/item/documents/syndicate/red");
  await pc.attackBy(docs, h);
  pc.copies = 1;
  await pc.uiAct(h, "copy");
  const dcopy = floor.contents.find((a: any) => a.type === "/obj/item/documents/photocopy");
  assert.equal(dcopy.copyType, "/obj/item/documents/syndicate/red");
  assert.equal(pc.toner, 31);
  // A paper still fits in on top of documents
  const second = give("/obj/item/paper");
  await pc.attackBy(second, h);
  assert.equal(pc.copy, second, "documents don't make the copier full");
  await pc.uiAct(h, "remove");
  await pc.uiAct(h, "remove");
  // Forging the seal
  const crayon = give("/obj/item/toy/crayon/red");
  dcopy.attackBy(crayon, h);
  assert.equal(dcopy.forgedseal, "red");
  assert.equal(dcopy.name, "red secret documents");

  // Photos: greyscale copies, no toner
  const { newPhoto } = await import("../src/game/items/camera");
  const photo = newPhoto(floor, { name: "cat", desc: "a cat", caption: "meow", w: 1, h: 1, atoms: [], mobsSeen: [1], deadSeen: [], hasBlueprints: false });
  for (const it of h.held) if (it) h.unequip(it, true);
  h.putInHand(photo, h.activeHand);
  await pc.attackBy(photo, h);
  const toner = pc.toner;
  await pc.uiAct(h, "copy");
  const pcopy = floor.contents.find((a: any) => a.type === "/obj/item/photo" && a !== photo);
  assert.ok(pcopy.picture.greyscale);
  assert.equal(pcopy.picture.caption, "", "Copy() leaves the caption");
  assert.equal(pcopy.picture.mobsSeen.length, 0);
  assert.equal(pc.toner, toner);
  await pc.uiAct(h, "remove");

  // Climbing on: with clothes it's silly, without it's art
  h.doAfter = async () => true;
  h.doMob = async () => true;
  // Standing on the copier's own tile blocks it (copier_blocked): climb on from next door
  const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => world.turfAt(floor.x + dx, floor.y + dy, floor.z)).find((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.some((a: any) => a.density));
  h.forceMove(next);
  assert.ok(pc.copierBlocked() === false);
  await pc.mouseDrop(h, h);
  assert.equal(pc.ass, h);
  const said: string[] = [];
  const realChat = h.toChat.bind(h);
  h.toChat = (m: string) => { said.push(m); return realChat(m); };
  h.equipToSlot?.(world.spawn("/obj/item/clothing/under/color/grey", floor), "w_uniform");
  if (h.getSlot("w_uniform")) {
    await pc.uiAct(h, "copy");
    assert.ok(said.some((m) => m.includes("copying your ass with your clothes on")));
    h.unequip(h.getSlot("w_uniform"), true);
  }
  const before = count("/obj/item/photo");
  await pc.uiAct(h, "copy");
  assert.equal(count("/obj/item/photo"), before + 1);
  const ass = floor.contents.filter((a: any) => a.type === "/obj/item/photo").at(-1);
  assert.match(ass.picture.image, /^icons\/ass\/ass(male|female)\.png$/);

  // Broken, the toner spills
  pc.toner = 3;
  pc.objBreak();
  assert.equal(pc.toner, 0);
  assert.equal(count("/obj/effect/decal/cleanable/oil"), 1);
});
