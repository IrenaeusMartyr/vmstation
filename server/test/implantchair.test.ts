// The implant chairs (implantchair.dm): mindshield implanter, genetic purifier and neural imprinter
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the implant chairs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t)).slice(0, 40);
  const op = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  op.toChat = () => {};

  // The mindshield implanter
  const chair = world.spawn<any>("/obj/machinery/implantchair", spots[1]);
  assert.ok(chair.stateOpen, "starts open");
  const p = world.spawn<any>("/mob/living/carbon/human", spots[1]);
  p.toChat = () => {};
  chair.uiAct(op, "door", {});
  assert.equal(chair.occupant, p);
  assert.equal(chair.iconState, "implantchair_occupied");
  await chair.implant(chair.occupant, op);
  assert.ok(p.hasTrait(Trait.Mindshield), "mindshielded");
  assert.equal(chair.readyImplants, 4);
  assert.ok(!chair.ready && chair.replenishing, "cooling down and replenishing");
  await chair.implant(chair.occupant, op);
  assert.equal(chair.readyImplants, 4, "not ready yet");
  chair.setReady();
  chair.replenish();
  assert.equal(chair.readyImplants, 5);
  assert.ok(!chair.replenishing, "full again");
  // from inside, the door won't budge
  const said: string[] = [];
  p.toChat = (m: string) => said.push(m);
  chair.relaymove(p);
  assert.ok(said.some((m) => m.includes("won't budge")));
  assert.equal(chair.uiAct(p, "door", {}), false, "can't work it from inside");

  // The genetic purifier
  const purge = world.spawn<any>("/obj/machinery/implantchair/genepurge", spots[2]);
  const liz = world.spawn<any>("/mob/living/carbon/human", spots[2]);
  liz.toChat = () => {};
  liz.setSpecies("lizard");
  await purge.mouseDrop(liz, op).catch(() => {});
  if (purge.occupant !== liz) purge.closeMachine(liz);
  await purge.implant(purge.occupant, op);
  assert.equal(liz.speciesId, "human", "lizards go home");
  assert.ok(purge.ready, "no injection cooldown");

  // The neural imprinter: needs a mind, refuses a mindshield
  const bw = world.spawn<any>("/obj/machinery/implantchair/brainwash", spots[3]);
  const v = world.spawn<any>("/mob/living/carbon/human", spots[3]);
  const vs: string[] = [];
  v.toChat = (m: string) => vs.push(m);
  bw.closeMachine(v);
  assert.equal(await bw.implantAction(v, op), false, "no mind");
  v.userkey = "testvictim";
  (await import("../src/game/mind")).mindOf(v);
  assert.equal(await bw.implantAction(v, op), true);
  const { Brainwashed } = await import("../src/game/antag/brainwashing");
  assert.equal(v.mind.hasAntagDatum(Brainwashed).objectives[0].explanationText, "Obey the law. Praise Nanotrasen.");
  assert.ok(vs.some((m) => m.includes("Follow the Directives, at any cost!")));
  v.traits.add(Trait.Mindshield);
  assert.equal(await bw.implantAction(v, op), false, "the mindshield protects");
});
