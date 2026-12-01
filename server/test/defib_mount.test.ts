// The defibrillator mount (defibrillator_mount.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the defibrillator mount", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { security } = await import("../src/game/announce");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && [1, 2, 4, 8].every((d) => free(t.getStep(d))));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const mount = world.spawn<any>("/obj/machinery/defibrillator_mount", here);

  mount.attackHand(h);
  assert.ok(said.some((m) => m.includes("no defibrillator unit loaded")));
  const defib = world.spawn<any>("/obj/item/defibrillator/loaded", here);
  h.putInActiveHand(defib);
  await mount.attackBy(defib, h);
  assert.equal(mount.defib, defib);
  assert.equal(defib.loc, mount);

  // Recharging from the wall
  defib.cell.charge = 0;
  mount.isOperational = () => true;
  mount.process(2);
  assert.equal(defib.cell.charge, 180);

  // Grabbing the paddles, and walking off with them
  mount.attackHand(h);
  assert.ok(h.held.includes(defib.paddles), "paddles in hand");
  h.forceMove(here.getStep(4).getStep(4));
  mount.process(2);
  assert.equal(defib.paddles.loc, defib, "snapped back");
  h.forceMove(here);

  // The clamps: a card without access is refused, red alert lets any card through
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.access = [];
  await mount.attackBy(card, h);
  assert.ok(!mount.clampsLocked);
  assert.ok(said.some((m) => m.includes("Insufficient access")));
  security.level = "red";
  await mount.attackBy(card, h);
  assert.ok(mount.clampsLocked, "red alert");
  security.level = "green";
  mount.altClick(h);
  assert.equal(mount.defib, defib, "clamped in");

  // A medical card unlocks it, and it comes out
  card.access = [5];
  await mount.attackBy(card, h);
  assert.ok(!mount.clampsLocked);
  h.dropItem?.(card);
  for (const i of [...h.held]) if (i) h.dropItem(i);
  mount.altClick(h);
  assert.equal(mount.defib, null);
  assert.ok(h.held.includes(defib), "unhooked into your hand");
});
