// The organ harvester (harvester.dm): takes a dead body apart limb by limb
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("the organ harvester", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { organs } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)));
  const user = world.spawn<any>("/mob/living/carbon/human", here.getStep(2) ?? here);
  user.toChat = () => {};
  const hv = world.spawn<any>("/obj/machinery/harvester", here);
  hv.stat = 0;
  hv.poweredEquip = () => true;
  hv.interval = 1;
  const said: string[] = [];
  hv.say = (m: string) => said.push(m);

  const body = world.spawn<any>("/mob/living/carbon/human", here);
  hv.attackHand(user);
  assert.ok(hv.stateOpen, "opened");
  hv.attackHand(user);
  assert.equal(hv.occupant, body, "shut in");

  // Alive: refused
  for (const s of Object.keys(body.slots)) if (body.slots[s]) body.slots[s].qdel?.();
  for (const s of Object.keys(body.slots)) body.slots[s] = null;
  hv.altClick(user);
  assert.ok(said.includes("Subject is still alive."), said.join("|"));
  assert.ok(!hv.harvesting);
  // Clothed: refused
  body.death();
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", body);
  body.slots.shoes = shoes;
  hv.altClick(user);
  assert.ok(said.includes("Subject may not have abiotic items on."));
  body.slots.shoes = null;
  shoes.qdel();

  hv.altClick(user);
  assert.ok(hv.harvesting, "harvesting");
  // A pry bar won't help while it runs, and the occupant can't climb out
  hv.containerResist(body);
  assert.equal(hv.occupant, body);
  await passTime(1500);
  assert.ok(!hv.harvesting, "finished");
  assert.ok(said.includes("Subject has been successfully harvested."));
  const out = here.getStep(4);
  assert.equal(body.missingLimbs.size, 5, "every limb off");
  assert.equal(organs(body).length, 0, "every organ out");
  assert.ok(out.contents.filter((c: any) => c.type.startsWith("/obj/item/bodypart")).length >= 5, "limbs on the next tile");
  assert.ok(out.contents.some((c: any) => c.type.startsWith("/obj/item/organ/heart")), "the heart too");
  assert.ok(hv.stateOpen, "opened at the end");

  // The emag allows living subjects
  hv.emagAct(user);
  assert.ok(hv.allowLiving);
});
