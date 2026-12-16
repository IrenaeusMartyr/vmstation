// Station goals: goal generation and cargo unlocks, meteor shield satellites, the BSA build and shot, the DNA vault
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("station goals", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const goals = await import("../src/game/station_goals/goals");
  const { BluespaceCannonGoal } = await import("../src/game/station_goals/bsa");
  const { DnaVaultGoal } = await import("../src/game/station_goals/dna_vault");
  const cargo = await import("../src/game/cargo/packs");
  await bootGame();
  const lvl = world.loadSpaceLevel("goals test", "space", 40, 30, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  for (let x = 2; x <= 30; x++) for (let y = 2; y <= 12; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };

  // One goal a round, and its crates become orderable
  const { pickMode } = await import("../src/game/gamemodes/game_mode");
  pickMode("secret_extended").generateStationGoals();
  assert.equal(goals.stationGoals.length, 1);
  const g = goals.stationGoals[0];
  const special = cargo.supplyPackMap().get(g.packs[0]);
  assert.ok(special && special.special && !special.specialEnabled, "locked before the report");
  g.onReport();
  assert.ok(special!.specialEnabled, "unlocked by the report");

  // Meteor shield: a satellite in space shoots down a meteor in sight, and counts towards coverage
  const sat = world.spawn<any>("/obj/machinery/satellite/meteor_shield", at(5, 20));
  sat.toggle(h);
  assert.ok(!sat.active || sat.getTurf().isType("/turf/open/space"));
  assert.ok(sat.active, "activated in space");
  const { meteors } = await import("../src/game/gamemodes/meteors");
  const m = world.spawn<any>("/obj/effect/meteor", at(10, 22));
  meteors.add(m);
  sat.tick();
  assert.ok(m.destroyed, "meteor shot down");
  let spaceTile: any = null;
  for (let x = 20; x < 80 && !spaceTile; x++) for (let y = 20; y < 80 && !spaceTile; y++) {
    const t = world.turfAt(x, y, world.stationZ) as any;
    if (t?.isType("/turf/open/space")) spaceTile = t;
  }
  const stationSat = world.spawn<any>("/obj/machinery/satellite/meteor_shield", spaceTile);
  stationSat.toggle(null);
  assert.ok(goals.shieldCoverage() > 0, "coverage counts on the station level");
  stationSat.qdel();
  const onFloor = world.spawn<any>("/obj/machinery/satellite/meteor_shield", at(6, 6));
  onFloor.toggle(h);
  assert.ok(!onFloor.active, "only works in space");

  // BSA: link the parts, deploy and fire
  const back = world.spawn<any>("/obj/machinery/bsa/back", at(12, 7));
  const mid = world.spawn<any>("/obj/machinery/bsa/middle", at(15, 7));
  const front = world.spawn<any>("/obj/machinery/bsa/front", at(18, 7));
  const tool = world.spawn<any>("/obj/item/multitool", at(5, 5));
  h.putInHands(tool);
  back.attackBy(tool, h);
  mid.attackBy(tool, h);
  front.attackBy(tool, h);
  mid.attackBy(tool, h);
  assert.equal(mid.back, back);
  assert.equal(mid.front, front);
  assert.equal(mid.checkCompletion(), null, "aligned with room");
  const bsaConsole = world.spawn<any>("/obj/machinery/computer/bsa_control", at(15, 10));
  bsaConsole.uiAct(h, "build", {});
  assert.ok(bsaConsole.cannon, `deployed (${bsaConsole.notice})`);
  assert.ok(mid.destroyed && back.destroyed && front.destroyed);
  assert.equal(bsaConsole.cannon.dir, 4, "faces east");
  const gb = new BluespaceCannonGoal();
  assert.ok(!gb.checkCompletion(), "an unpowered cannon doesn't count");
  bsaConsole.cannon.stat = 0;
  assert.ok(gb.checkCompletion(), "goal complete with a working cannon");
  const gps = world.spawn<any>("/obj/item/gps", at(25, 11));
  bsaConsole.target = gps;
  bsaConsole.cannon.ready = true;
  bsaConsole.cannon.stat = 0;
  bsaConsole.uiAct(h, "fire", {});
  assert.ok(!bsaConsole.cannon.ready, "reloading after the shot");

  // DNA vault: probe things, upload, unlock the gene therapy
  const vault = world.spawn<any>("/obj/machinery/dna_vault", at(25, 6));
  vault.animalsMax = 1;
  vault.plantsMax = 0;
  vault.dnaMax = 1;
  const probe = world.spawn<any>("/obj/item/dna_probe", at(5, 5));
  const pet = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(5, 6));
  probe.afterAttack(pet, h, true);
  probe.afterAttack(h, h, true);
  assert.equal(probe.animals.size, 1);
  assert.equal(probe.dna.size, 1);
  vault.attackBy(probe, h);
  assert.ok(vault.completed, "vault complete");
  vault.rollPowers(h);
  const choice = vault.powerLottery.get(h)[0];
  vault.uiAct(h, "gene", { choice });
  assert.deepEqual(vault.powerLottery.get(h), [], "one upgrade each");
  const gd = new DnaVaultGoal();
  assert.ok(gd.humanCount >= 1);
});
