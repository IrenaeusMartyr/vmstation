// Radial menus (_onclick/hud/radial.dm): eight slices to a page with a Next Page slice, picks and the close button
// coming back from the client, and the callers: the abductor console's vest disguises and an arm implant's tools
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("radial menus", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { S2C } = await import("@vmstation/shared");
  const { handleUIAction } = await import("../src/game/ui");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const H = world.spawn<any>("/mob/living/carbon/human", floor);
  const sent: any[] = [];
  const client: any = new Proxy({ prefs: { actionButtonsScreenLocs: {} }, mob: H, send: (k: string, p: any) => k === S2C.radial && sent.push(p) } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  H.client = client;
  const tick = () => new Promise((r) => setTimeout(r, 60));

  // Ten choices: two pages, the eighth slice turning the page
  const choices = Array.from({ length: 10 }, (_, i) => ({ key: `opt${i}` }));
  const pending = prompts.radial(H, H, choices);
  await tick();
  const first = sent.at(-1);
  assert.equal(first.elements.length, 8);
  assert.ok(first.elements[7].next, "Next Page");
  assert.deepEqual([first.elements[0].px, first.elements[0].py], [0, 32], "the first slice straight up");
  await handleUIAction(client, "radial", "choose", { menu: first.id, choice: "__next__" });
  const second = sent.at(-1);
  assert.deepEqual(second.elements.map((e: any) => e.name), ["opt7", "opt8", "opt9", "Next Page"]);
  await handleUIAction(client, "radial", "choose", { menu: first.id, choice: second.elements[1].id });
  assert.equal(await pending, "opt8");
  assert.ok(sent.at(-1).close, "hidden");
  // The middle closes it with nothing
  const closed = prompts.radial(H, H, choices);
  await tick();
  await handleUIAction(client, "radial", "close", { menu: sent.at(-1).id });
  assert.equal(await closed, null);

  // The abductor console: the scanned specimens, the pick worn by the linked vest
  const consoleObj = world.spawn<any>("/obj/machinery/abductor/console", floor);
  const vest = world.spawn<any>("/obj/item/clothing/suit/armor/abductor/vest", floor);
  consoleObj.addVest(vest);
  const specimen = world.spawn<any>("/mob/living/carbon/human", floor);
  specimen.name = "Test Subject";
  consoleObj.addSnapshot(specimen);
  const picking = consoleObj.selectDisguise(H);
  await tick();
  const menu = sent.at(-1);
  assert.ok(menu.elements[0].name === "Test Subject" && menu.elements[0].image.length > 0, "a specimen's look");
  await handleUIAction(client, "radial", "choose", { menu: menu.id, choice: menu.elements[0].id });
  await picking;
  assert.equal(vest.disguise?.name, "Test Subject");

  // An arm implant with several tools: a ring of them around its owner
  const imp = world.spawn<any>("/obj/item/organ/cyberimp/arm/toolset", null);
  imp.insert(H);
  const extending = imp.uiActionClick();
  await tick();
  const tools = sent.at(-1);
  assert.equal(tools.anchor, H.id);
  assert.equal(tools.elements.length, imp.items.length);
  await handleUIAction(client, "radial", "choose", { menu: tools.id, choice: tools.elements[0].id });
  await extending;
  assert.ok(imp.extended && H.isHolding(imp.extended), "extended into the hand");
});
