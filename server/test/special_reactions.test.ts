// The on_reaction() effects: whole-number reaction multipliers, foam that spreads and dissolves, metal foam leaving
// foamed metal, small and large reagent explosions, temperature reactions, vortexes and item-making reactions.
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("special chemical reactions", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Foam } = await import("../src/game/effects/foam");
  const { goonchemVortex } = await import("../src/game/reagents/special");
  await bootGame();

  // An open floor with open floor all around it
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.contents.length) continue;
    const ok = [...world.turfsInRange(t, 3)].every((n: any) => n.isType("/turf/open/floor") && !n.density && !n.contents.some((c: any) => c.density));
    if (ok && (t.atmosAdjacentTurfs?.size ?? 0) === 4) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "found an open area");
  const beaker = () => world.spawn<any>("/obj/item/reagent_containers/glass/beaker/large", floor);

  // Dough: 10 water and 15 flour per dough, a whole number of times
  {
    const B = beaker();
    B.reagents.add("/datum/reagent/consumable/flour", 40);
    B.reagents.add("/datum/reagent/water", 25);
    const dough = floor.contents.filter((c: any) => c.type === "/obj/item/reagent_containers/food/snacks/dough");
    assert.equal(dough.length, 2, "two doughs");
    assert.equal(Math.round(B.reagents.amount("/datum/reagent/consumable/flour")), 10, "the leftover flour stays");
    assert.equal(Math.round(B.reagents.amount("/datum/reagent/water")), 5, "the leftover water stays");
    for (const d of dough) d.qdel();
    B.qdel();
  }

  // Cryostylane cools the mix right down
  {
    const B = beaker();
    B.reagents.add("/datum/reagent/water", 5);
    B.reagents.add("/datum/reagent/stable_plasma", 5);
    B.reagents.add("/datum/reagent/nitrogen", 5);
    assert.ok(B.reagents.has("/datum/reagent/cryostylane"), "cryostylane formed");
    assert.equal(B.reagents.temperature, 20, "and cooled the mix");
    B.qdel();
  }

  // A tiny potassium explosion only sparks
  {
    const B = beaker();
    B.reagents.add("/datum/reagent/water", 3);
    B.reagents.add("/datum/reagent/potassium", 3);
    assert.equal(B.reagents.total, 0, "the explosion clears the beaker");
    assert.ok(!B.destroyed, "too small to destroy anything");
    B.qdel();
  }

  // Foam: spreads to the neighbouring tiles, then dissolves
  {
    const B = beaker();
    B.reagents.add("/datum/reagent/water", 10);
    B.reagents.add("/datum/reagent/fluorosurfactant", 10);
    assert.equal(B.reagents.total, 0, "the foam took the whole mix");
    const F = floor.contents.find((c: any) => c instanceof Foam);
    assert.ok(F, "foam appeared");
    // set_up(created_volume * 2): round(sqrt(20 / 2)) = 3
    assert.equal(F.amount, 3);
    F.process();
    const spread = [...floor.atmosAdjacentTurfs].filter((n: any) => n.contents.some((c: any) => c instanceof Foam));
    assert.equal(spread.length, 4, "it spread to all four neighbours");
    const all = () => [...world.turfsInRange(floor, 5)].flatMap((n: any) => n.contents.filter((c: any) => c instanceof Foam && !c.destroyed));
    for (const f of all()) f.lifetime = 1;
    for (const f of all()) f.process();
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(all().length, 0, "the foam dissolved");
    B.qdel();
  }

  // Metal foam leaves foamed metal behind
  {
    const B = beaker();
    B.reagents.add("/datum/reagent/aluminium", 3);
    B.reagents.add("/datum/reagent/foaming_agent", 1);
    B.reagents.add("/datum/reagent/toxin/acid/fluacid", 1);
    const F = floor.contents.find((c: any) => c.type === "/obj/effect/particle_effect/foam/metal");
    assert.ok(F, "metal foam appeared");
    assert.equal(F.metal, 1);
    F.lifetime = 1;
    F.process();
    const M = floor.contents.find((c: any) => c.type === "/obj/structure/foamedmetal");
    assert.ok(M && M.density, "a foamed metal wall formed");
    await new Promise((r) => setTimeout(r, 700));
    for (const n of world.turfsInRange(floor, 5)) for (const c of [...n.contents]) if (c.isType("/obj/structure/foamedmetal") || c instanceof Foam) c.qdel();
    B.qdel();
  }

  // Sorium pushes loose things away; anchored ones stay put
  {
    const east = world.turfAt(floor.x + 1, floor.y, floor.z)!;
    const I = world.spawn<any>("/obj/item/crowbar", east);
    goonchemVortex(floor, 1, 2);
    assert.ok(I.x > east.x || I.loc !== east, "the crowbar was pushed away");
    I.qdel();
  }

  // Fifty units each of potassium and water: a five-power explosion hurts whoever stands there
  {
    const victim = world.spawn<any>("/mob/living/carbon/human", floor);
    const bomb = beaker();
    bomb.reagents.add("/datum/reagent/potassium", 50);
    bomb.reagents.add("/datum/reagent/water", 50);
    // The explosion goes off a tick later
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(victim.getBruteLoss() > 0 || victim.destroyed, "the explosion hurt someone");
  }
});
