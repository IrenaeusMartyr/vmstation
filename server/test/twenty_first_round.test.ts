// The twenty-first round's list: actions. Calls that nothing answered, handlers that nothing called and verbs that
// weren't there: turning and flipping things, PDAs that know their owner, gibs out of pipes, and the rest
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twenty-first round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NORTH, EAST, SOUTH, WEST } = await import("@vmstation/shared");
  const { BulletAct } = await import("../src/engine/atom");
  const J = await import("../src/game/jobs");
  const { handRotate, Rotation } = await import("../src/game/components/simple_rotation");
  const { VERBS } = await import("../src/game/verb_registry");
  const { hardsetDna } = await import("../src/game/genetics/dna");
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => clear(t) && [1, 2, 4, 8].every((d) => clear(t.getStep(d))));
  const human = () => world.spawn<any>("/mob/living/carbon/human", here);
  const verbsOf = (A: any, user: any) => {
    const verbs: { name: string; label: string }[] = [...(A.contextVerbs?.(user) ?? [])];
    world.events.emit("contextVerbs", A, user, verbs);
    return verbs.map((v) => v.label);
  };

  // ---- rotation ----
  const H = human();
  const chair = world.spawn<any>("/obj/structure/chair", here.getStep(NORTH), { dir: NORTH });
  handRotate(chair, H, Rotation.Clockwise);
  assert.equal(chair.dir, EAST, "clockwise from north is east");
  handRotate(chair, H, Rotation.CounterClockwise);
  assert.equal(chair.dir, NORTH, "and back");
  const emitter = world.spawn<any>("/obj/machinery/power/emitter", here.getStep(EAST), { dir: SOUTH });
  emitter.anchored = false;
  world.events.emit("preAltClick", emitter, H);
  assert.equal(emitter.dir, WEST, "alt-click turns an emitter clockwise");
  emitter.anchored = true;
  world.events.emit("preAltClick", emitter, H);
  assert.equal(emitter.dir, WEST, "but not one that is bolted down");
  emitter.qdel();

  const circulator = world.spawn<any>("/obj/machinery/atmospherics/components/binary/circulator", here.getStep(WEST), { dir: NORTH });
  circulator.anchored = false;
  assert.deepEqual(verbsOf(circulator, H).sort(), ["Flip", "Rotate Clockwise", "Rotate Counter-Clockwise"]);
  circulator.runContextVerb(H, "flip");
  assert.equal(circulator.flipped, true, "a loose circulator flips");
  circulator.anchored = true;
  circulator.runContextVerb(H, "flip");
  assert.equal(circulator.flipped, true, "a fastened one doesn't");
  circulator.qdel();

  // ---- PDAs ----
  const worker = human();
  worker.realName = "Robin Testcase";
  J.equipRank(worker, "Station Engineer", false, null as any);
  const pda: any = Object.values(worker.slots).find((i: any) => i?.isType?.("/obj/item/pda"));
  assert.ok(pda, "an engineer has a PDA");
  assert.equal(pda.owner, "Robin Testcase");
  assert.equal(pda.ownjob, "Station Engineer");
  assert.match(pda.name, /Robin Testcase/, "and it is labelled");

  // ---- verbs ----
  for (const name of ["stop_pulling", "ai_deploy_shell", "resetcolorooc", "monkey_remove_internals"]) assert.ok(VERBS.has(name), name);
  const boots = world.spawn<any>("/obj/item/clothing/shoes/magboots", here);
  assert.ok(!verbsOf(boots, H).includes("Toggle Magboots"), "only for whoever has them");
  H.putInHands(boots);
  assert.ok(verbsOf(boots, H).includes("Toggle Magboots"));
  boots.runContextVerb(H, "toggleMagboots");
  assert.equal(boots.magpulse, 1);

  // ---- projectiles pass through what they should ----
  const shot = world.spawn<any>("/obj/item/projectile/beam", here);
  const revenant = world.spawn<any>("/mob/living/simple_animal/revenant", here);
  revenant.revealed = false;
  assert.equal(revenant.bulletAct(shot), BulletAct.ForcePierce, "a hidden revenant isn't hit");
  revenant.revealed = true;
  revenant.stasis = false;
  assert.notEqual(revenant.bulletAct(shot), BulletAct.ForcePierce, "a revealed one is");

  // ---- slime clones ----
  const clone = human();
  hardsetDna(clone, { newrealName: "Clone", species: world.spawn<any>("/mob/living/carbon/human/species/jelly/slime", here).species.type ?? null } as any);
  assert.match(String(clone.species.type ?? clone.species.id), /slime/, "a clone takes the species it is given");

  // ---- death ----
  const corpse = human();
  corpse.mindInitialize?.();
  if (corpse.mind) {
    corpse.mind.lastDeath = -1;
    corpse.death();
    assert.equal(corpse.mind.lastDeath, world.time, "the mind knows when its body died");
  }

  // ---- gibs out of a pipe ----
  const gibs = world.spawn<any>("/obj/effect/decal/cleanable/blood/gibs", here);
  let streaked: unknown = null;
  gibs.streakFrom = (d: number) => (streaked = d);
  gibs.pipeEject(EAST);
  assert.equal(streaked, EAST, "they streak the way they were thrown");
});
