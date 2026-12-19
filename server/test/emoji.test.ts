// modules/emoji/emoji_parse.dm: :name: becomes the emoji in OOC, admin chat, deadchat and admins' PMs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("emoji", async () => {
  const { emojiParse } = await import("../src/game/emoji");
  const { gameOptions } = await import("../src/game/gamemodes/game_options");
  assert.equal(gameOptions.emojis, true, "EMOJIS is on in game_options.txt");

  // The sheet's second icon, one 16 pixel step along
  const parsed = emojiParse("a :WetFloorSign: b");
  assert.ok(parsed.startsWith("a <span class='emoji' title='wetfloorsign'"), parsed);
  assert.ok(parsed.includes("background-position:-16px -0px"));
  assert.ok(parsed.endsWith("</span> b"));
  // Anything that isn't an emoji stays, colons and all, and its closing colon can open the next one
  assert.equal(emojiParse("time 12:30 now"), "time 12:30 now");
  assert.equal(emojiParse(":nothing:toolbox: end").replace(/<span[^>]*><\/span>/, "[T]"), ":nothing[T] end");
  assert.equal(emojiParse("trailing:"), "trailing:");
  assert.equal(emojiParse(":constructor:"), ":constructor:", "only the sheet's own states");
  gameOptions.emojis = false;
  assert.equal(emojiParse(":toolbox:"), ":toolbox:");
  gameOptions.emojis = true;

  // In OOC
  const { Player } = await import("../src/net/player");
  const { world } = await import("../src/engine/world");
  const speech = await import("../src/game/speech");
  const p: any = new Player("emojier", "emojier", "id_e", null, null as any);
  const got: string[] = [];
  p.toChat = (m: string) => got.push(m);
  p.send = () => {};
  Object.defineProperty(p, "connected", { get: () => true });
  world.players.add(p);
  await speech.ooc(p, "hello :toolbox:");
  assert.ok(got.at(-1)!.includes("hello <span class='emoji' title='toolbox'"), got.at(-1));
});
