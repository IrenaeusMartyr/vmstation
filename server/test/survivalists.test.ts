// Summon guns and magic: everyone gets something, and some of them become survivalists
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("survivalists", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { rightAndWrong, Survivalist } = await import("../src/game/antag/wizard");
  await bootGame();
  const lvl = world.loadSpaceLevel("summons test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(5, 5, lvl.z));
  const p: any = { mob: h, userkey: "summoned", isRoleBanned: () => false, toChat: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, openWindow: () => {}, setViewRange: () => {}, eyeTurf: () => h.getTurf(), sendFx: () => {}, isAdmin: () => false, connected: true, inLobby: false };
  h.client = p;
  h.userkey = "summoned";
  h.toChat = () => {};
  const players = world.players as any;
  players.add?.(p) ?? players.push?.(p);
  rightAndWrong("guns", null, 100);
  assert.ok(h.allItems().some((i: any) => i.isType("/obj/item/gun") || i.isType("/obj/item/pneumatic_cannon")) || world.turfAt(5, 5, lvl.z)!.contents.some((c: any) => c.isType("/obj/item/gun")), "got a gun");
  assert.ok(h.mind?.hasAntagDatum(Survivalist), "trusts no one");
  players.delete?.(p);
});
