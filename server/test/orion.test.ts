// arcade.dm: the Orion Trail played to an end through its browse links, the Kobayashi Maru, Space Villain and the
// emagged Cuban Pete, and the random arcade picking a game
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

/** The page's links, as act and params */
function links(html: string) {
  return [...html.matchAll(/data-act='([^']+)' data-p='([^']*)'/g)].map((m) => ({ act: m[1], params: JSON.parse(m[2].replaceAll("&quot;", '"')) }));
}

test("arcade machines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { OrionTrail, BattleArcade } = await import("../src/game/machinery/arcade");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);

  // The Orion Trail
  const o = world.spawn<any>("/obj/machinery/computer/arcade/orion_trail", floor);
  o.stat = 0;
  assert.ok(o instanceof OrionTrail);
  assert.equal(o.uiTitle(), "The Orion Trail");
  assert.match(o.uiData(h).html, /Experience the journey of your ancestors!/);
  await o.uiAct(h, "newgame", {});
  assert.equal(o.settlers.length, 4);
  assert.ok(o.settlers.includes(h.name), "you're on the crew");
  assert.match(o.uiData(h).html, /<h1>Pluto<\/h1>/);
  // killcrew only ever keeps the emag bit: on an unemagged machine it clears every flag
  let steps = 0;
  while (steps++ < 300 && o.gameStatus !== 1 && o.gameStatus !== 3) {
    const ls = links(o.uiData(h).html).filter((l) => !["killcrew", "raid_spaceport", "sellcrew", "close", "holedeath"].includes(l.act));
    const b = ls.find((l) => l.act === "leave_spaceport") ?? ls[0] ?? { act: "holedeath", params: {} };
    await o.uiAct(h, b.act, b.params);
  }
  console.log("ended after", steps, "steps, status", o.gameStatus, "turns", o.turns, "food", o.food, "fuel", o.fuel);
  o.uiData(h);
  assert.ok(o.gameStatus === 1 || o.gameStatus === 3, "the trail ends one way or another");
  // remove_crewmember never removes a specific crewmember, and leaving one out takes them off the crew
  o.settlers = ["A", "B", "C"];
  o.alive = 3;
  assert.equal(o.removeCrewmember("A"), "");
  assert.equal(o.removeCrewmember("", "C").length, 1);
  assert.ok(!o.settlers.includes("C"), "dont_remove is spliced from the settlers themselves");

  // Kobayashi Maru
  const k = world.spawn<any>("/obj/machinery/computer/arcade/orion_trail/kobayashi", floor);
  assert.deepEqual(k.settlers, ["Kirk", "Worf", "Gene"]);
  assert.ok(!("Changelings?" in k.events));

  // Space Villain
  const b = world.spawn<any>("/obj/machinery/computer/arcade/battle", floor);
  b.stat = 0;
  assert.ok(b instanceof BattleArcade);
  assert.equal(b.enemyName, b.name.replace(/^\S+ /, "").replaceAll("the ", ""));
  b.enemyHp = 1;
  const before = floor.contents.length;
  await b.uiAct(h, "attack", {});
  assert.ok(b.gameover, "won");
  assert.ok(floor.contents.length > before, "prize dispensed");
  // newgame resets
  await b.uiAct(h, "newgame", {});
  assert.equal(b.enemyHp, 45);
  // Cuban Pete
  b.emagAct(h);
  assert.equal(b.name, "Outbomb Cuban Pete");
  assert.match(b.uiData(h).html, /If you die in the game, you die for real!/);

  // The random arcade replaces itself with a game
  const r = world.spawn<any>("/obj/machinery/computer/arcade", floor);
  assert.ok(r.destroyed, "the generic arcade deletes itself");
  assert.ok(floor.contents.some((c: any) => c !== o && c !== k && c !== b && c.isType("/obj/machinery/computer/arcade")), "a game took its place");
});
