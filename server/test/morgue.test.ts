// Morgues and crematoriums with their trays (morgue.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("morgue and crematorium trays", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)) && free(t.getStep(2)) && free(t.getStep(1)));
  const h = world.spawn<any>("/mob/living/carbon/human", here.getStep(1));
  h.toChat = () => {};

  const morgue = world.spawn<any>("/obj/structure/bodycontainer/morgue", here);
  assert.equal(morgue.iconState, "morgue1", "empty");
  assert.ok(morgue.connected && morgue.connected.loc === morgue, "tray inside");
  morgue.attackHand(h);
  const out = here.getStep(morgue.dir);
  assert.equal(morgue.connected.loc, out, "tray slides out");
  assert.equal(morgue.iconState, "morgue0");
  const body = world.spawn<any>("/mob/living/carbon/human", h.getTurf());
  body.death();
  await morgue.connected.mouseDrop(body, h);
  assert.equal(body.getTurf(), out, "body on the tray");
  morgue.connected.attackHand(h);
  assert.equal(body.loc, morgue, "slid in");
  assert.equal(morgue.iconState, "morgue2", "a plain dead body");
  morgue.altClick(h);
  assert.equal(morgue.beeper, false);

  const crema = world.spawn<any>("/obj/structure/bodycontainer/crematorium", here.getStep(2));
  crema.attackHand(h);
  const ctray = crema.connected;
  const victim = world.spawn<any>("/mob/living/carbon/human", ctray.getTurf());
  const hat = world.spawn<any>("/obj/item/clothing/head/that", ctray.getTurf());
  crema.attackHand(h);
  assert.equal(victim.loc, crema);
  assert.equal(crema.iconState, "crema2");
  crema.cremate(h);
  assert.ok(crema.locked && crema.iconState === "crema_active");
  assert.ok(victim.destroyed && hat.destroyed, "burnt");
  assert.ok(crema.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/ash")), "ash");
  crema.attackHand(h);
  assert.equal(crema.connected.loc, crema, "locked while burning");
  await passTime(3300);
  assert.ok(!crema.locked);
});
