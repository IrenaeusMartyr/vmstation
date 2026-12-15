// The engine: radiation waves and contamination, the supermatter's gas reaction, emitters, collectors, anomalies
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("supermatter engine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { radiationPulse, SSradiation } = await import("../src/game/radiation");
  const { airOf } = await import("../src/game/atmos/air");
  const { Supermatter } = await import("../src/game/power/supermatter");
  await bootGame();
  const lvl = world.loadSpaceLevel("engine test", "space", 40, 40, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = () => {};
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const waves = () => { for (let i = 0; i < 12; i++) for (const w of [...SSradiation.processing]) if ((w as any).moveDir) (w as any).process(); };

  // A pulse reaches people in the open; a reinforced wall in the way cuts it down
  const open = human(10, 13);
  const shielded = human(20, 13);
  for (let x = 19; x <= 21; x++) world.changeTurf(at(x, 12), "/turf/closed/wall/r_wall");
  radiationPulse(at(10, 10), 2000, 1, false, false);
  radiationPulse(at(20, 10), 2000, 1, false, false);
  waves();
  assert.ok(open.radiation > 0, `irradiated (${open.radiation})`);
  assert.ok(shielded.radiation < open.radiation, `the wall helped (${shielded.radiation} < ${open.radiation})`);
  // Strong waves contaminate things
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(30, 31));
  radiationPulse(at(30, 30), 20000);
  waves();
  assert.ok(crowbar.radioactive && crowbar.radioactiveStrength > 0, "contaminated");
  // Radiation turns CO2 and oxygen into pluoxium
  const air = airOf(at(5, 35))!;
  air.set("co2", 10);
  air.set("o2", 20);
  at(5, 35).radAct(1000);
  assert.ok(air.get("pluox") > 0, "pluoxium");

  // Collectors: radiation over 80 is stored, then fed into the grid
  const col = world.spawn<any>("/obj/machinery/power/rad_collector/anchored", at(5, 5));
  const tank = world.spawn<any>("/obj/item/tank/internals/plasma", at(5, 5));
  const eng = human(5, 4);
  eng.putInHands(tank);
  await col.attackBy(tank, eng);
  assert.equal(col.loadedTank, tank, "loaded");
  col.attackHand(eng);
  assert.ok(col.active);
  col.radAct(1080);
  assert.equal(col.storedEnergy, 100000);
  col.process();
  assert.ok(col.storedEnergy < 100000 && tank.air.get("tritium") > 0, "outputs, turning plasma into tritium");

  // Emitters: wrench, weld, fire
  const em = world.spawn<any>("/obj/machinery/power/emitter", at(8, 20), { dir: 4 });
  const wrench = world.spawn<any>("/obj/item/wrench", at(8, 19));
  wrench.useTool = async () => true;
  await em.wrenchAct(eng, wrench);
  assert.ok(em.anchored && em.state === 1, "wrenched");
  const welder = world.spawn<any>("/obj/item/weldingtool", at(8, 19));
  welder.isOn = () => true;
  welder.useTool = async () => true;
  await em.welderAct(eng, welder);
  assert.equal(em.state, 2, "welded");
  assert.ok(em.fireBeam(), "a beam");

  // The crystal: emitter shots power it; it reacts with the air, giving off plasma and oxygen
  const sm = world.spawn<any>("/obj/machinery/power/supermatter_crystal/shard", at(20, 25));
  const proj = world.spawn<any>("/obj/item/projectile/beam/emitter", null);
  sm.bulletAct(proj);
  assert.equal(sm.power, proj.damage * 2, "charged by the beam");
  const smAir = airOf(at(20, 25))!;
  smAir.set("o2", 22);
  smAir.set("n2", 82);
  smAir.temperature = 293.15;
  const plasmaBefore = smAir.get("plasma");
  sm.processAtmos();
  assert.ok(smAir.get("plasma") > plasmaBefore, "plasma released");
  assert.equal(sm.damage, 0, "room temperature air keeps it healthy");
  // Hot air hurts it
  smAir.temperature = 3000;
  sm.processAtmos();
  assert.ok(sm.damage > 0, `heat damage (${sm.damage})`);
  assert.ok(sm.getStatus() >= 1);
  // Things touching it are consumed
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(20, 24));
  const before = sm.matterPower;
  sm.bumpedBy(toolbox);
  assert.ok(toolbox.destroyed && sm.matterPower === before + 200, "consumed");
  // Anomalies near it: flux ones from the crystal don't explode
  sm.anomaly("flux", 3);
  const flux = [...world.instancesOf((await import("../src/game/effects/anomalies")).FluxAnomaly)].find((a: any) => a.z === lvl.z) as any;
  assert.ok(flux && flux.explosive === false, "a harmless flux anomaly");
  // Its core signal neutralizes it
  const core = flux.aSignal;
  const remote = world.spawn<any>("/obj/item/assembly/signaler", at(1, 1));
  remote.setFrequency(core.frequency);
  remote.code = core.code;
  remote.signal(null);
  assert.ok(flux.destroyed && core.loc?.isTurf(), "neutralized, the core left behind");
  // The final countdown stops if the damage comes back down
  sm.damage = sm.explosionPoint + 1;
  const counting = sm.countdownToCollapse();
  assert.ok(sm.finalCountdown && sm.causalityField);
  sm.damage = 0;
  await counting;
  assert.ok(!sm.finalCountdown && !sm.destroyed, "failsafe disengaged");
  void Supermatter;

  // Shocks: insulated gloves stop them
  const zapped = human(30, 5);
  const dealt = zapped.electrocuteAct(20, "test");
  assert.ok(dealt > 0 && zapped.getFireLoss() > 0, "shocked");
  const gloved = human(32, 5);
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/yellow", at(32, 5));
  gloved.equipToSlot(gloves, "gloves", true);
  assert.equal(gloved.electrocuteAct(20, "test"), false, "insulated");
});
