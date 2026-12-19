// Golem spells (species_types/golems.dm): the runic golem's Nar'Sie powers come and go with the species, and the
// capitalist and soviet golems get their hats and Knock
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
const SPELL = "/obj/effect/proc_holder/spell";

test("golem spells", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/spells/spell");
  await bootGame();
  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked()) as any;
  const g = world.spawn<any>("/mob/living/carbon/human", floor);
  g.setSpecies("runic golem");
  const types = () => S.spellsOf(g).mob.map((sp: any) => sp.type);
  for (const p of ["targeted/ethereal_jaunt/shift/golem", "targeted/abyssal_gaze", "targeted/dominate"]) assert.ok(types().includes(`${SPELL}/${p}`), p);
  assert.ok(S.spellsOf(g).mob.every((sp: any) => sp.chargeCounter === 0), "they start uncharged");
  assert.ok(g.faction.includes("cult"), "one of the cult");
  g.setSpecies("human");
  assert.ok(!types().some((t: string) => t.includes("abyssal_gaze")), "gone with the species");
  assert.ok(!g.faction.includes("cult"));

  const c = world.spawn<any>("/mob/living/carbon/human", floor);
  c.setSpecies("capitalist golem");
  assert.ok(c.slots.head?.isType("/obj/item/clothing/head/that"), "a top hat");
  assert.ok(S.hasSpell(c, `${SPELL}/aoe_turf/knock`), "Knock");
});
