// Interface conveniences from the original: bags in the other hand, dragging bags, the turf listing, the right click menu
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("interface conveniences", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hudAction } = await import("../src/game/hud");
  const { dragDrop, clickOn } = await import("../src/game/click");
  const { runVerb } = await import("../src/game/verbs");
  const { game } = await import("../src/game/hooks");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const sent: [string, any][] = [];
  const client: any = new Proxy({ statTick: 0, clickIntercept: null, send: (k: string, d: any) => sent.push([k, d]), isAdmin: () => false, checkRights: () => false }, { get: (o: any, k) => (k in o ? o[k] : () => {}) });
  const u = world.spawn<any>("/mob/living/carbon/human", at(0));
  u.client = client;
  client.mob = u;
  u.userkey = "user";
  u.doAfter = async () => true;
  u.doMob = async () => true;

  // A bag in the other hand opens with an empty active hand
  const box = world.spawn<any>("/obj/item/storage/box", at(0));
  u.putInHand(box, 1);
  u.activeHand = 0;
  hudAction(client, { action: "slot", slot: "r_hand", button: "left" });
  assert.equal(u.viewingStorage, box, "opened from the other hand");
  // Anything else in the other hand moves across instead
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  u.dropItem(box);
  u.putInHand(pen, 1);
  // A click goes through ClickOn(), which takes one a decisecond
  u.nextClick = 0;
  hudAction(client, { action: "slot", slot: "r_hand", button: "left" });
  assert.equal(u.held[0], pen, "moved to the active hand");

  // Dragging a bag onto yourself opens it, onto the floor empties it, onto another bag moves things across
  u.viewingStorage = null;
  const crayon = world.spawn<any>("/obj/item/toy/crayon/red", at(0));
  box.storageInsert(crayon, null, true);
  dragDrop(u, box, u);
  assert.equal(u.viewingStorage, box, "dragged onto yourself");
  const other = world.spawn<any>("/obj/item/storage/box", at(1));
  dragDrop(u, box, other);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(crayon.loc, other, "into the other box");
  // the floor takes two seconds of tipping out (turf/storage_contents_dump_act's do_after)
  dragDrop(u, other, at(1));
  for (let i = 0; i < 40 && crayon.loc !== at(1); i++) await passTime(1);
  assert.equal(crayon.loc, at(1), "dumped on the floor");

  // Alt-click a turf next to you to list it (AltClick(): clicking it again lists it again)
  clickOn(u, at(1), { button: "left", shift: false, ctrl: false, alt: true, px: 16, py: 16 } as any);
  assert.equal(u.listedTurf, at(1));
  const tabs = game.statTabs(client);
  const listed = tabs.find((t: any) => t.atoms);
  assert.ok(listed && listed.atoms!.some((a: any) => a.id === crayon.id), "the crayon is listed");
  // past the click cooldown
  u.nextClick = 0;
  clickOn(u, at(1), { button: "left", shift: false, ctrl: false, alt: true, px: 16, py: 16 } as any);
  assert.equal(u.listedTurf, at(1), "still listed");

  // Right click lists everything on the tile
  runVerb(client, "context", { id: crayon.id });
  const ctx = sent.reverse().find(([k]) => k === "context")![1];
  assert.ok(ctx.atoms.length >= 3 && ctx.atoms[0].id === crayon.id, "the crayon first, then the box and the floor");
  assert.ok(ctx.atoms.some((a: any) => a.id === other.id) && ctx.atoms.some((a: any) => a.id === at(1).id));
  // Each with its picture, as this viewer sees it
  assert.deepEqual([ctx.atoms[0].look.icon, ctx.atoms[0].look.state], [crayon.icon, crayon.iconState]);
  assert.ok(ctx.atoms.every((a: any) => a.look.icon && a.look.state !== undefined));
  // What is there for somebody else only isn't listed
  (other as any).visibleTo = () => false;
  runVerb(client, "context", { id: crayon.id });
  assert.ok(!sent.reverse().find(([k]) => k === "context")![1].atoms.some((a: any) => a.id === other.id));
});
