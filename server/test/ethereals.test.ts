// Ethereals (species_types/ethereal.dm, stomach/ethereal): the glow, the battery and its charge sources
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ethereals", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const eth = await import("../src/game/mobs/ethereal");
  const { getOrgan } = await import("../src/game/medical/organs");
  const { getSpecies } = await import("../src/game/mobs/species");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = stub();
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  h.features.ethcolor = "3399ff";
  h.setSpecies("ethereal");
  assert.ok(getSpecies("ethereal"), "the species exists");
  assert.ok(h.hasTrait(Trait.NoHunger), "no hunger");
  const st = getOrgan(h, "stomach");
  assert.ok(st instanceof eth.EtherealStomach, "battery instead of a stomach");
  assert.equal(st.crystalCharge, 100);
  assert.ok(h.lightRange > 2.9 && h.lightColor === "#3399ff", "healthy: bright in their own colour");

  // Hurt: dimmer, and drifting toward the hurt colour
  h.adjustFireLoss(50);
  h.updateHealth();
  assert.ok(h.lightRange < 2.5 && h.lightColor !== "#3399ff", "the glow follows health");
  h.adjustFireLoss(-50);
  assert.equal(h.species.fixedMutColor, "3399ff", "the body takes the colour of the glow");

  // Charge drains, and low charge means weakness and the alert
  st.crystalCharge = 40;
  h.species.specLife(h);
  assert.equal(h.species.brutemod, 1.5);
  assert.ok(h.thrownAlerts().some((a: any) => a.state === "etherealcharge1"), "low charge alert");
  st.crystalCharge = 10;
  const tox = h.toxLoss;
  h.species.specLife(h);
  assert.equal(h.species.brutemod, 1.75);
  assert.ok(h.toxLoss > tox, "starving on toxins");

  // Charging: recharge station, shocks, liquid electricity
  world.events.emit("borgChargerOccupant", h, 200, 0);
  assert.ok(Math.abs(st.crystalCharge - (10 + 200 / 70)) < 0.01, "recharge station");
  const before = st.crystalCharge;
  h.electrocuteAct(10, "test", 1);
  assert.ok(st.crystalCharge >= before + 9.9, "shock absorbed (at half the siemens)");
  assert.ok(said.some((m) => m.includes("absorb some of the shock")));
  st.crystalCharge = 10;
  const { REAGENTS } = await import("../src/game/reagents/holder");
  void REAGENTS;
  h.reagents.add("/datum/reagent/consumable/liquidelectricity", 10);
  h.reagents.reactionMob?.(h, 2);

  // EMP: dark until it wears off
  h.empAct(2);
  assert.equal(h.lightRange, 0, "EMP puts the light out");
  assert.ok(said.some((m) => m.includes("light of your body leave you")));

  // A random name like "Aten Q"
  const n = h.species.randomName("plural");
  assert.match(n, /^\S+ [A-Z]{1,2}$/);

  // Back to human: a normal stomach again
  h.setSpecies("human");
  assert.ok(!(getOrgan(h, "stomach") instanceof eth.EtherealStomach));
  assert.equal(h.lightRange, 0);
});
