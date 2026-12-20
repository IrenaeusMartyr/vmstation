// xenobiology: slime processor, monkey recycler, potions, extract reactions
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("xenobiology", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Slime } = await import("../src/game/mobs/slime");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", t);
  u.toChat = () => {};
  const count = (type: string) => t.contents.filter((a: any) => a.isType(type)).length;

  // the processor turns a dead slime into its cores
  const proc = world.spawn<any>("/obj/machinery/processor/slime", t);
  proc.stat = 0;
  const s = world.spawn<any>("/mob/living/simple_animal/slime", t, { colour: "metal" });
  s.cores = 2;
  s.death();
  s.forceMove(proc);
  proc.attackHand(u);
  await passTime(5200);
  assert.ok(count("/obj/item/slime_extract/metal") >= 2, "two metal cores");

  // potions
  const baby = world.spawn<any>("/mob/living/simple_animal/slime", t);
  const steroid = world.spawn<any>("/obj/item/slimepotion/slime/steroid", t);
  steroid.attack(baby, u);
  assert.equal(baby.cores, 2);
  const mut = world.spawn<any>("/obj/item/slimepotion/slime/mutator", t);
  mut.attack(baby, u);
  assert.equal(baby.mutationChance, 42);
  const doc = world.spawn<any>("/obj/item/slimepotion/slime/docility", t);
  doc.attack(baby, u);
  assert.ok(baby.docile);

  // extract reactions: grey + plasma makes a slime, metal + water makes glass, uses run out
  const grey = world.spawn<any>("/obj/item/slime_extract/grey", t);
  const slimesBefore = [...world.mobs].filter((m: any) => m instanceof Slime).length;
  grey.reagents.add("/datum/reagent/toxin/plasma", 1);
  assert.equal([...world.mobs].filter((m: any) => m instanceof Slime).length, slimesBefore + 1, "a baby slime emerged");
  assert.ok(grey.destroyed || grey.uses === 0, "single-use extract is used up");
  const metal = world.spawn<any>("/obj/item/slime_extract/metal", t);
  const enh = world.spawn<any>("/obj/item/slimepotion/enhancer", t);
  metal.attackBy(enh, u);
  assert.equal(metal.uses, 2, "enhancer adds a use");
  metal.reagents.add("/datum/reagent/water", 1);
  assert.ok(count("/obj/item/stack/sheet/glass") >= 1);
  assert.equal(metal.uses, 1);
  assert.ok(!metal.destroyed);

  // the monkey recycler
  const rec = world.spawn<any>("/obj/machinery/monkey_recycler", t);
  rec.stat = 0;
  for (let i = 0; i < 5; i++) {
    const m = world.spawn<any>("/mob/living/carbon/monkey", t);
    m.stat = 3;
    await rec.mouseDrop(m, u);
  }
  assert.equal(rec.storedMatter.toFixed(1), "1.0", "a fifth of a cube a monkey with the stock parts");
  const cubes = count("/obj/item/reagent_containers/food/snacks/monkeycube");
  rec.attackHand(u);
  assert.equal(count("/obj/item/reagent_containers/food/snacks/monkeycube"), cubes + 1, "a cube from five monkeys");
  const live = world.spawn<any>("/mob/living/carbon/monkey", t);
  await rec.mouseDrop(live, u);
  assert.ok(!live.destroyed, "a conscious monkey struggles too much");
  const mt = world.spawn<any>("/obj/item/multitool", t);
  assert.ok(rec.multitoolAct(u, mt));
  assert.equal(mt.buffer, rec);
  const holder = { connectedRecycler: rec };
  rec.connected.add(holder);
  rec.qdel();
  assert.equal(holder.connectedRecycler, null, "consoles unlinked when it's destroyed");

  // the cerulean prints are spent on the first area edit, cancelled or not, and colour the area
  const prints = world.spawn<any>("/obj/item/areaeditor/blueprints/slime", t);
  assert.equal(prints.name, "cerulean prints");
  assert.equal(await prints.editArea(u), false, "no name given");
  assert.ok(prints.destroyed);
  assert.ok(t.area.xenobiologyCompatible);
  assert.equal(t.color, "#2956B2");
});
