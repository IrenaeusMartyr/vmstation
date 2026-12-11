// The genetic sequence scanner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sequence scanner", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { getDNA } = await import("../src/game/genetics/dna");
  const { getInitializedMutation, discoveredMutations } = await import("../src/game/genetics/mutation");
  await bootGame();
  const lvl = world.loadSpaceLevel("gene test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  const subject = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  const sc = world.spawn<any>("/obj/item/sequence_scanner", at(5, 5));
  h.putInHands(sc);

  await sc.attack(subject, h);
  const index = getDNA(subject).mutationIndex;
  assert.equal(sc.buffer.size, index.size, "every gene copied");
  const id = [...index.keys()].find((k) => getInitializedMutation(k) && !discoveredMutations.has(k))!;
  assert.equal(sc.getDisplayName(id), getInitializedMutation(id)!.alias, "undiscovered genes show their alias");
  // Syncing with a DNA console teaches it the discovered names
  discoveredMutations.add(id);
  const console_ = world.spawn<any>("/obj/machinery/computer/scan_consolenew", at(5, 6));
  sc.afterAttack(console_, h, true);
  assert.ok(sc.getDisplayName(id).startsWith(getInitializedMutation(id)!.name), "discovered gene named");
  // Reading one out in blocks, then the cooldown
  const { prompts } = await import("../src/game/input");
  let offered: string[] = [];
  prompts.choose = async (_u: any, _t: string, options: string[]) => ((offered = options), sc.getDisplayName(id));
  chat.length = 0;
  await sc.displaySequence(h);
  assert.equal(offered.length, index.size, "every gene offered");
  const shown = chat.find((m) => m.includes("boldnotice"))!;
  assert.ok(shown.includes(index.get(id)!.slice(0, 8) + "-"), `sequence shown in blocks: ${shown}`);
  assert.ok(!sc.ready && sc.iconState === "gene_recharging", "recharging");
  sc.recharge();
  assert.ok(sc.ready && sc.iconState === "gene", "recharged");
});
