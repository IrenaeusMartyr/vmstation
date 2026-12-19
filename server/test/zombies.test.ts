// Zombies (modules/zombie, species_types/zombies.dm), romerol, necrotic revival and dissection
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("zombies", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const z = await import("../src/game/mobs/zombies");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.toChat = () => {};
    return h;
  };

  // Romerol: a silent tumour
  const a = mk();
  a.reagents.add("/datum/reagent/romerol", 1);
  z.zombieInfect(a, true);
  const tumour: any = getOrgan(a, "zombie_infection");
  assert.ok(tumour instanceof z.ZombieInfection, String(tumour?.constructor?.name) + " " + tumour?.type);
  assert.equal(tumour.causesDamage, false, "romerol's doesn't hurt");

  // Death, then up they get as an infectious zombie
  a.death();
  tumour.zombify();
  assert.equal(a.speciesId, "memezombies", "an infectious zombie");
  assert.notEqual(a.stat, Stat.Dead, "risen");
  assert.equal(a.held.filter((i: any) => i instanceof z.ZombieHand).length, 2, "claws");
  // Claws infect people
  const b = mk();
  const claw = a.held.find((i: any) => i instanceof z.ZombieHand);
  claw.afterAttack(b, a, true);
  assert.ok(getOrgan(b, "zombie_infection"), "infected");
  // Pulling the tumour out turns a zombie back
  const { removeOrgan } = await import("../src/game/medical/organs");
  removeOrgan(a, tumour, null);
  assert.equal(a.speciesId, "human", "cured");

});
