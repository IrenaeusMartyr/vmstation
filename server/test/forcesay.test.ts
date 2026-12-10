// forcesay(): what was in the say box is blurted out with an append when hit
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("forcesay", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("forcesay test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(5, 5, lvl.z));
  const said: string[] = [];
  h.say = (m: string) => said.push(m);
  let box = "";
  let cleared = 0;
  const fake: any = { wingetInputText: async () => box, winsetInputText: () => cleared++ };
  h.client = new Proxy(fake, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  const run = async (text: string) => {
    box = text;
    said.length = 0;
    await h.forcesay(["-OOF"]);
    return said[0];
  };
  assert.equal(await run('Say "hello there'), "hello there-OOF");
  assert.equal(await run('Say ";help me'), "help me-OOF", "the general radio's semicolon goes");
  // copytext(trim_left(temp), 8) keeps the space after the key; say() trims it
  assert.equal(await run('Say ":s security'), " security-OOF", "a department key goes");
  assert.equal(await run('Say "*scream'), undefined, "emotes stay unsaid");
  assert.equal(await run('Me "waves'), undefined, "only the say verb");
  assert.equal(await run('Say "   '), undefined, "nothing but spaces");
  cleared = 0;
  await run('Say "hi');
  assert.equal(cleared, 1, "the box is emptied");
  h.stat = 2;
  assert.equal(await run('Say "hi'), undefined, "not while unconscious");
});
