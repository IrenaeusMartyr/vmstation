// Holobarrier variants (holosign.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("holobarriers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { infect } = await import("../src/game/disease/disease");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);
  const at = here.getStep(4);

  const sec = world.spawn<any>("/obj/structure/holosign/barrier", at);
  h.moveIntent = "run";
  assert.equal(sec.canPass(h, at, here), false, "running: blocked");
  h.moveIntent = "walk";
  assert.equal(sec.canPass(h, at, here), true, "walking: through");
  sec.attackHand(h);
  assert.ok(sec.objIntegrity < sec.maxIntegrity, "punched");

  const wet = world.spawn<any>("/obj/structure/holosign/barrier/wetsign", at);
  const cart = world.spawn<any>("/obj/vehicle/ridden/janicart", here);
  assert.equal(wet.canPass(cart, at, here), true, "the janicart drives through");

  const med = world.spawn<any>("/obj/structure/holosign/barrier/medical", at);
  h.moveIntent = "run";
  assert.equal(med.canPass(h, at, here), true, "healthy");
  assert.ok(infect(h, "gbs", true) || infect(h, "brainrot", true));
  assert.equal(med.canPass(h, at, here), false, "sick: turned away");
  assert.equal(med.iconState, "holo_medical-deny");

  const borg = world.spawn<any>("/obj/structure/holosign/barrier/cyborg", at);
  const before = borg.objIntegrity;
  borg.bulletAct({ damage: 20, isType: (p: string) => p === "/obj/item/projectile/beam/disabler" });
  assert.equal(borg.objIntegrity, before - 4 - 5, "a fifth of the damage, plus five for a disabler");

  const hacked = world.spawn<any>("/obj/structure/holosign/barrier/cyborg/hacked", at);
  let shocked = 0;
  h.electrocuteAct = () => (shocked++, 15);
  hacked.attackHand(h);
  assert.equal(shocked, 1, "it bites");
});
