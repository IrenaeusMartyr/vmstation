// Space vines: growth and spread, mutations, entangling, cutting and burning, plant-b-gone, kudzu seeds
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("spacevines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const SV = await import("../src/game/events/spacevines");
  await bootGame();
  const lvl = world.loadSpaceLevel("vines test", "space", 30, 30, []);
  for (let x = 3; x <= 27; x++) for (let y = 3; y <= 27; y++) world.changeTurf(world.turfAt(x, y, lvl.z)!, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const vinesHere = () => [...world.atoms.values()].filter((a: any) => a.isType("/obj/structure/spacevine") && !a.destroyed && a.z === lvl.z) as any[];

  const c = new SV.VineController(at(15, 15));
  for (let i = 0; i < 60; i++) c.process();
  assert.ok(vinesHere().length > 5, `spread to ${vinesHere().length} tiles`);
  assert.ok(vinesHere().some((v) => v.energy > 0), "some grew");

  // Fully grown vines entangle people standing in them
  const h = world.spawn<any>("/mob/living/carbon/human", at(15, 15));
  h.toChat = () => {};
  const v0 = at(15, 15).contents.find((x: any) => x.isType("/obj/structure/spacevine"));
  v0.energy = 2;
  v0.entangle(h);
  assert.equal(h.buckledTo, v0, "entangled");
  assert.ok(!h.canMove(), "can't walk away");
  v0.attackHand(h);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(h.buckledTo, null, "pulled free");

  // Sharp things cut them down fast
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(15, 15));
  h.putInHands(knife);
  h.intent = "harm";
  h.changeNextMove = () => {};
  const target = vinesHere().find((v) => v !== v0)!;
  for (let i = 0; i < 5 && !target.destroyed; i++) target.attackBy(knife, h);
  assert.ok(target.destroyed, "cut down");

  // Fire kills ordinary vines, the fire proof mutation shrugs it off
  const plain = vinesHere().find((v) => !v.mutations.length && v !== v0)!;
  plain.temperatureExpose(null, 1000, 10);
  assert.ok(plain.destroyed, "burnt");
  const fp = c.spawnPiece(at(4, 4), null, [SV.mutationByName("fire proof")!]);
  fp.temperatureExpose(null, 1000, 10);
  assert.ok(!fp.destroyed, "fire proof");

  // Plant-b-gone sprayed on vines
  const { Reagents } = await import("../src/game/reagents/holder");
  const r = new Reagents(100);
  r.add("/datum/reagent/toxin/plantbgone", 50);
  let killed = 0;
  for (const v of vinesHere().slice(0, 20)) {
    world.events.emit("reagentTouchObj", v, "/datum/reagent/toxin/plantbgone", 10, 3);
    if (v.destroyed) killed++;
  }
  assert.ok(killed > 0, "plant-b-gone works");

  // Killing the whole cluster leaves kudzu seeds that carry its mutations
  for (const v of [...c.vines]) v.qdel();
  const seeds = [...world.atoms.values()].filter((a: any) => a.isType("/obj/item/seeds/kudzu") && a.z === lvl.z) as any[];
  assert.equal(seeds.length, 1, "kudzu left behind");
  assert.ok(seeds[0].mutations.some((m: any) => m.name === "fire proof"));

  // Planting the seeds starts a new cluster
  h.forceMove(at(20, 20));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.putInHands(seeds[0]);
  await seeds[0].attackSelf(h);
  assert.ok(at(20, 20).contents.some((x: any) => x.isType("/obj/structure/spacevine")), "planted");
});
