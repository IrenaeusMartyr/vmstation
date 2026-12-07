// twitterize(): Poly's phrases as tweet sized lines, under LOG_TWITTER
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

test("twitterize", async () => {
  const { settings } = await import("../src/config");
  const { twitterize } = await import("../src/game/twitterize");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "twitterize-"));
  const file = path.join(dir, "polytalk.json");

  // Off by default
  twitterize(["Hello there"], dir, "polytalk");
  assert.ok(!fs.existsSync(file));

  settings.game.logTwitter = true;
  twitterize(["...Hello there!!!?", "Visit www.example.com", "mail me@site.org", "Fine.", "Wait...", "Really??", "a", "café", "Fine."], dir, "polytalk");
  const first = JSON.parse(fs.readFileSync(file, "utf8")).data;
  // Leading junk trimmed, punctuation boiled down, links, e-mail, non-ASCII and one letter lines dropped, no repeats
  assert.deepEqual(first, ["Hello there?!", "Fine", "Wait...", "Really?"]);

  // New lines go in front; one heard again moves back to the front; storemax caps it
  twitterize(["Brand new", "Wait..."], dir, "polytalk", 1, 4);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).data, ["Brand new", "Wait...", "Hello there?!", "Fine"]);
  settings.game.logTwitter = false;
});
