// Fields (modules/fields): the chronofield, the peacekeeper's dampening field and the gravity field
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fields", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("field test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const { isTurfInField, FieldPart } = await import("../src/game/fields");

  // The chronofield: frozen in inverted colours, let go on taking a step, and the colour comes back
  const victim = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const stop = world.spawn<any>("/obj/effect/timestop", at(6, 5));
  await new Promise((r) => setImmediate(r));
  assert.ok(stop.chronofield, "the field is up");
  assert.ok(victim.stunnedUntil > Date.now(), "frozen in time");
  assert.ok(String(victim.color).startsWith("matrix:"), "into the negative zone");
  assert.equal(isTurfInField(at(4, 4), stop.chronofield), FieldPart.Turf, "no edge turfs on a chronofield");
  assert.equal(isTurfInField(at(6, 5), stop.chronofield), FieldPart.Turf);
  assert.equal(isTurfInField(at(9, 5), stop.chronofield), FieldPart.None);
  const walker = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  walker.forceMove(at(7, 6));
  assert.ok(walker.stunnedUntil > Date.now(), "walking in freezes you too");
  stop.qdel();
  assert.equal(victim.color, null, "colour back in your cheeks");
  assert.ok(!stop.chronofield.fieldTurfs.size, "the field turfs are cleaned up");

  // The peacekeeper's dampener: projectiles coming in are halved and slowed, and restored on the way out
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(15, 15));
  borg.toChat = () => {};
  await borg.module.transformTo("/obj/item/robot_module/peacekeeper");
  const projector = borg.module.modules.find((i: any) => i.isType("/obj/item/borg/projectile_dampen"));
  assert.ok(projector, "the peacekeeper has a projector");
  projector.attackSelf(borg);
  assert.ok(projector.active && projector.dampeningField, "on");
  assert.equal(borg.module.allowRiding, false, "no riding while it's on");
  const edge = projector.dampeningField.edgeTurfs.get(at(18, 15));
  assert.equal(edge.iconState, "projectile_dampen_east", "the edge shows");
  const P = world.spawn<any>("/obj/item/projectile/beam/laser", at(19, 15));
  const damage = P.damage, speed = P.speed;
  P.setLoc(at(18, 15), true);
  assert.equal(P.damage, damage / 2, "weakened");
  assert.equal(P.speed, speed * 1.5, "slowed");
  const energy = projector.energy;
  projector.process();
  assert.ok(projector.energy < energy, "it costs energy");
  P.setLoc(at(17, 15), true);
  P.setLoc(at(18, 15), true);
  P.setLoc(at(19, 15), true);
  assert.equal(P.damage, damage, "restored on leaving");
  // The field follows the cyborg
  borg.forceMove(at(20, 15));
  projector.process();
  assert.notEqual(isTurfInField(at(23, 15), projector.dampeningField), FieldPart.None, "moved along");
  assert.equal(isTurfInField(at(15, 15), projector.dampeningField), FieldPart.None);
  projector.cycleDelay = 0;
  projector.attackSelf(borg);
  assert.ok(!projector.active && borg.module.allowRiding === true, "off again");

  // The high gravity anomaly: a field of forced gravity
  const { gravityLevel } = await import("../src/game/power/gravity");
  const grav = world.spawn<any>("/obj/effect/anomaly/grav/high", at(5, 22));
  const value = grav.gravField.gravityValue;
  assert.equal(gravityLevel(at(9, 25)), value, "forced in the field");
  grav.qdel();

  // The anti-breach projector: broken rather than destroyed, and only from a clean state
  const gen = world.spawn<any>("/obj/machinery/shieldgen", at(25, 25));
  gen.stat = 0;
  gen.deconstruct(false);
  assert.ok(!gen.destroyed && gen.stat, "broken, not gone");
  // Cult shields shrug off an EMP; emergency shields don't
  const sanguine = world.spawn<any>("/obj/structure/emergency_shield/sanguine", at(26, 26));
  sanguine.empAct(1);
  assert.ok(!sanguine.destroyed);
  const shield = world.spawn<any>("/obj/structure/emergency_shield", at(27, 26));
  shield.empAct(1);
  assert.ok(shield.destroyed);
});
