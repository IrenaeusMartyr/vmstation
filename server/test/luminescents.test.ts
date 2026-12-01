// Luminescents and slime extract activation (jellypeople.dm, xenobiology.dm activate())
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("luminescents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const lm = await import("../src/game/mobs/luminescents");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = stub();
  h.said = [];
  h.toChat = (m: string) => h.said.push(m);
  h.mutantColor = "#ff00ff";
  h.setSpecies("lum");
  assert.equal(h.lightRange, 2, "glowing");
  assert.equal(h.lightColor, "#ff00ff");
  assert.ok(h.faction.includes("slime"), "still a jellyperson");

  // Swallow a metal extract and pulse it
  const x = world.spawn<any>("/obj/item/slime_extract/metal", here);
  h.putInActiveHand(x);
  lm.integrateExtract(h);
  assert.equal(x.loc, h, "extract inside");
  assert.equal(lm.luminescentOf(h)!.extract, x);
  await lm.useExtract(h, 1);
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/stack/sheet/glass")), "spat out glass");
  assert.equal(lm.luminescentOf(h)!.cooldown, world.time + 150, "cooldown from the activation");
  // on cooldown, nothing happens
  const before = here.contents.length + h.held.filter(Boolean).length;
  await lm.useExtract(h, 2);
  assert.equal(here.contents.length + h.held.filter(Boolean).length, before, "cooling down");

  // Yellow: brighter glow
  lm.luminescentOf(h)!.cooldown = -1;
  for (const i of h.held) if (i) h.dropItem(i);
  lm.integrateExtract(h);
  assert.equal(lm.luminescentOf(h)!.extract, null, "ejected");
  for (const i of h.held) if (i) h.dropItem(i);
  const y = world.spawn<any>("/obj/item/slime_extract/yellow", here);
  h.putInActiveHand(y);
  lm.integrateExtract(h);
  await lm.useExtract(h, 1);
  assert.equal(h.lightRange, 5, "brighter");

  // Rainbow: a new colour
  lm.luminescentOf(h)!.cooldown = -1;
  for (const i of h.held) if (i) h.dropItem(i);
  lm.integrateExtract(h);
  for (const i of h.held) if (i) h.dropItem(i);
  const r = world.spawn<any>("/obj/item/slime_extract/rainbow", here);
  h.putInActiveHand(r);
  lm.integrateExtract(h);
  await lm.useExtract(h, 1);
  assert.notEqual(h.mutantColor, "#ff00ff");

  // Losing the species drops the extract and the light
  h.setSpecies("human");
  assert.equal(r.loc, here);
  assert.equal(h.lightRange, 0);
});
