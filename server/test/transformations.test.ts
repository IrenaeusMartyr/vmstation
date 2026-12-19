// Transformation diseases (datums/diseases/transformation.dm), their reagents, and the dragon's blood bottle
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("transformation diseases", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { diseasesOf, makeDisease, forceContractDisease } = await import("../src/game/disease/disease");
  const T = await import("../src/game/disease/transformations");
  const { ReagentMethod: { Inject: INJECT } } = await import("../src/game/reagents/reagent");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.client = stub();
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    return h;
  };
  for (const id of ["robot", "xeno", "slime", "corgi", "morph", "gondola", "dragon", "jungle_fever"]) assert.ok(makeDisease(`/datum/disease/transformation/${id}`) instanceof T.TransformationDisease, id);
  const robot = makeDisease("/datum/disease/transformation/robot") as any;
  assert.ok(robot.cures.includes("/datum/reagent/copper"), "copper cures the nanomachines");
  assert.equal(robot.newForm, "/mob/living/silicon/robot");

  // The reagents infect when injected
  const a = mk();
  const syringe = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", here);
  syringe.reagents.add("/datum/reagent/nanomachines", 5);
  syringe.reagents.reaction(a, INJECT);
  assert.ok(diseasesOf(a).some((D: any) => D instanceof T.RobotTransformation), "nanomachines");

  // Stage 5: a corgi, carrying the player along
  const b = mk();
  const player: any = new Proxy({ mob: b, userkey: "doggo", roleBans: new Map(), setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.userkey = this.userkey; } } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  b.client = player;
  b.userkey = "doggo";
  world.players.add(player);
  b.realName = "Rex Smith";
  forceContractDisease(b, makeDisease("/datum/disease/transformation/corgi"), false);
  const corgi = diseasesOf(b)[0] as any;
  corgi.stage = 5;
  corgi.stageAct();
  const dog = player.mob;
  assert.ok(dog?.isType("/mob/living/simple_animal/pet/dog/corgi"), "the player is the corgi now");
  assert.equal(dog.name, "Rex Smith");
  assert.ok(b.destroyed, "the old body is gone");
  world.players.delete(player);

  // Slime transformation makes a slimeperson at stage 3
  const c = mk();
  forceContractDisease(c, makeDisease("/datum/disease/transformation/slime"), false);
  const slime = diseasesOf(c)[0] as any;
  slime.stage = 3;
  slime.stageProb = 0;
  slime.stageAct();
  assert.equal(c.speciesId, "slime", "turning into a slimeperson");

  // Dragon's blood
  const d = mk();
  const bottle = world.spawn<any>("/obj/item/dragons_blood", here);
  d.putInActiveHand(bottle);
  const before = d.speciesId;
  const told: string[] = [];
  d.toChat = (m: string) => told.push(m);
  bottle.attackSelf(d);
  assert.ok(bottle.destroyed, "drunk");
  assert.ok(d.speciesId !== before || d.hasTrait(Trait.Lavaproof) || told.some((m) => m.includes("shift your form at will")), "something happened");
});
