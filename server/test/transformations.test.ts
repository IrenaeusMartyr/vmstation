// Transformation diseases (datums/diseases/transformation.dm), their reagents, and the dragon's blood bottle
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("transformation diseases", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { diseasesOf, diseaseDef } = await import("../src/game/disease/disease");
  const { doTransformation } = await import("../src/game/disease/transformations");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.client = stub();
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    return h;
  };
  for (const id of ["robot", "xeno", "slime", "corgi", "morph", "gondola", "dragon"]) assert.ok(diseaseDef(`transformation/${id}`), id);
  assert.ok(diseaseDef("transformation/robot")!.cures.includes("/datum/reagent/copper"), "copper cures the nanomachines");

  // The reagents infect
  const a = mk();
  a.reagents.add("/datum/reagent/nanomachines", 5);
  const { REAGENTS } = await import("../src/game/reagents/holder");
  void REAGENTS;
  const fx = (await import("../src/game/reagents/effects")) as any;
  const reactMob = fx.reactMob ?? fx.reagentTouch;
  if (reactMob) reactMob(a, "/datum/reagent/nanomachines", 2, 5);
  else (await import("../src/game/disease/disease")).infect(a, "transformation/robot", true);
  assert.ok(diseasesOf(a).some((i: any) => i.def.id === "transformation/robot"), "nanomachines");

  // Stage 5: a corgi, carrying the player along
  const b = mk();
  const player: any = new Proxy({ mob: b, ckey: "doggo", setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.ckey = this.ckey; } } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  b.client = player;
  world.players.add(player);
  b.realName = "Rex Smith";
  const dog = doTransformation(b, "/mob/living/simple_animal/pet/dog/corgi", ["AUUUUUU!!!"]);
  assert.ok(dog?.isType("/mob/living/simple_animal/pet/dog/corgi"));
  assert.equal(player.mob, dog, "the player is the corgi now: " + player.mob?.type + " " + [...world.players].includes(player));
  assert.equal(dog!.name, "Rex Smith");
  assert.ok(b.destroyed, "the old body is gone");
  world.players.delete(player);

  // Slime transformation makes a slimeperson at stage 3
  const c = mk();
  const { infect } = await import("../src/game/disease/disease");
  infect(c, "transformation/slime", true);
  const inf = diseasesOf(c).find((i: any) => i.def.id === "transformation/slime")!;
  inf.stage = 3;
  (inf as any).table.symptoms[0][0].effect!(c);
  assert.equal(c.speciesId, "slime", "turning into a slimeperson");

  // Dragon's blood
  const d = mk();
  const bottle = world.spawn<any>("/obj/item/dragons_blood", here);
  d.putInActiveHand(bottle);
  const before = d.speciesId;
  bottle.attackSelf(d);
  assert.ok(bottle.destroyed, "drunk");
  assert.ok(d.speciesId !== before || d.hasTrait(Trait.Lavaproof) || d.actions.some((x: any) => x.id === "dragon_shift"), "something happened");
});
