// The space dragon: fire stream, tail sweep, devouring corpses, a head of staff to kill
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("space dragon", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SpaceDragonAntag } = await import("../src/game/antag/space_dragon");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  const lvl = world.loadSpaceLevel("dragon test", "space", 40, 40, []);
  for (let x = 2; x <= 38; x++) for (let y = 2; y <= 38; y++) world.changeTurf(world.turfAt(x, y, lvl.z)!, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const d = world.spawn<any>("/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon", at(20, 20));
  d.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {}, isRoleBanned: () => false };
  d.toChat = () => {};
  assert.equal(d.name, "space dragon");
  assert.equal(d.maxHealth, 250);
  const S = await import("../src/game/spells/spell");
  const sweep = S.spellsOf(d).mob.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/aoe_turf/repulse/spacedragon") as any;
  assert.ok(sweep, "Tail Sweep");

  // Fire down a line at a far victim
  const victim = world.spawn<any>("/mob/living/carbon/human", at(20, 26));
  victim.toChat = () => {};
  d.rangedAttack(victim);
  await passTime(2500);
  assert.ok(victim.getFireLoss() > 0, `burned (${victim.getFireLoss()})`);

  // Tail sweep knocks back the adjacent
  const close = world.spawn<any>("/mob/living/carbon/human", at(21, 20));
  close.toChat = () => {};
  sweep.click(d);
  assert.ok(close.paralyzedUntil > world.time, "swept");

  // Devour a corpse to heal
  d.adjustBruteLoss(150);
  d.updateHealth();
  const before = d.health;
  const corpse = world.spawn<any>("/mob/living/carbon/human", at(19, 20));
  corpse.death();
  d.recoveryTime = 0;
  d.recoveryTime = -1;
  d.unarmedAttack(corpse, true);
  assert.ok(corpse.destroyed, "gibbed");
  assert.ok(d.health > before, "healed");

  // The objectives are forged as the datum is gained
  const a = mindOf(d).addAntagDatum(new SpaceDragonAntag(d))!;
  assert.equal(a.objectives.length, 2);
});
