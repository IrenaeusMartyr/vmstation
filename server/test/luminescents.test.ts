// Luminescents and slime extract activation (jellypeople.dm, xenobiology.dm activate())
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("luminescents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = stub();
  h.said = [];
  h.toChat = (m: string) => h.said.push(m);
  h.features.mcolor = "ff00ff";
  h.setSpecies("lum");
  const sp = h.species;
  const glow = () => h.contents.find((c: any) => c.type === "/obj/effect/dummy/luminescent_glow");
  assert.equal(glow().lightRange, 2, "glowing");
  assert.equal(glow().lightColor, "#ff00ff");
  assert.ok(h.faction.includes("slime"), "still a jellyperson");

  // Swallow a metal extract and pulse it
  const x = world.spawn<any>("/obj/item/slime_extract/metal", here);
  h.putInActiveHand(x);
  sp.integrateExtract.activate();
  assert.equal(x.loc, h, "extract inside");
  assert.equal(sp.currentExtract, x);
  await sp.extractMinor.pulse();
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/stack/sheet/glass")), "spat out glass");
  assert.equal(sp.extractCooldown, world.time + 15000, "cooldown from the activation");
  // on cooldown, nothing happens
  const before = here.contents.length + h.held.filter(Boolean).length;
  sp.extractMajor.isAvailable() && (await sp.extractMajor.pulse());
  assert.equal(here.contents.length + h.held.filter(Boolean).length, before, "cooling down");

  // Yellow: brighter glow
  sp.extractCooldown = -1;
  for (const i of h.held) if (i) h.dropItem(i);
  sp.integrateExtract.activate();
  assert.equal(sp.currentExtract, null, "ejected");
  for (const i of h.held) if (i) h.dropItem(i);
  const y = world.spawn<any>("/obj/item/slime_extract/yellow", here);
  h.putInActiveHand(y);
  sp.integrateExtract.activate();
  await sp.extractMinor.pulse();
  assert.equal(glow().lightRange, 5, "brighter");

  // Rainbow: a new colour
  sp.extractCooldown = -1;
  for (const i of h.held) if (i) h.dropItem(i);
  sp.integrateExtract.activate();
  for (const i of h.held) if (i) h.dropItem(i);
  const r = world.spawn<any>("/obj/item/slime_extract/rainbow", here);
  h.putInActiveHand(r);
  sp.integrateExtract.activate();
  await sp.extractMinor.pulse();
  assert.notEqual(h.features.mcolor, "ff00ff");
  assert.equal(glow().lightColor, "#" + h.features.mcolor);

  // Losing the species drops the extract and the light
  h.setSpecies("human");
  assert.equal(r.loc, here);
  assert.ok(!glow(), "the glow is gone");
});
