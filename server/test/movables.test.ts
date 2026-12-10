// game/atoms_movable.dm: move_force and pull_force, can_be_pulled, force_push and move_crush (with the obj's
// collision damage), ConveyorMove, movement_type, the language procs; and living.dm's Bump: CanPass, MobBump's swap and
// shove rules, PushAM and spreadFire
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("movables", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const mv = await import("../src/engine/movable");
  const { Intent } = await import("../src/engine/mob");
  const { NORTH, EAST, WEST } = await import("@vmstation/shared");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const where = (a: any) => (a?.loc ? `${a.loc.x - here.x},${a.loc.y - here.y}` : "nowhere");
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    for (const x of [...h.held]) if (x) h.dropItem(x);
    return h;
  };

  // The forces come from the typetree; the AI's bolts set its resistance
  const A = human(0);
  assert.equal(A.moveForce, mv.MOVE_FORCE_DEFAULT);
  assert.equal(A.pullForce, mv.PULL_FORCE_DEFAULT);
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(4));
  assert.equal(ai.moveResist, mv.MOVE_FORCE_VERY_STRONG);
  ai.toggleAnchor();
  assert.equal(ai.moveResist, mv.MOVE_FORCE_NORMAL, "unbolted");
  ai.destroy();
  // a_intent and movement_type too
  const syndie = world.spawn<any>("/mob/living/simple_animal/hostile/syndicate", at(4));
  assert.equal(syndie.intent, Intent.Harm);
  syndie.destroy();
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", at(4));
  assert.ok(carp.movementType & mv.MovementType.Flying);
  carp.destroy();

  // can_be_pulled(): not anchored, not off a turf, and only with enough force
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(1));
  assert.equal(crate.canBePulled(A, 0, A.pullForce), true);
  assert.equal(crate.canBePulled(A, 0, crate.moveResist - 1), false);
  crate.anchored = true;
  assert.equal(A.startPulling(crate), false);
  crate.anchored = false;
  A.pullForce = 10;
  assert.equal(A.startPulling(crate), false, "too weak");
  A.pullForce = mv.PULL_FORCE_DEFAULT;
  assert.equal(A.startPulling(crate), true);
  A.stopPulling();
  const sword = world.spawn<any>("/obj/item/twohanded/required/cult_bastard", at(0));
  assert.equal(sword.canBePulled(A, 0, A.pullForce), false, "the bastard sword never");
  sword.destroy();

  // PushAM(): walking into the crate shoves it along, and you follow
  A.intent = Intent.Help;
  A.step(EAST);
  assert.equal(where(crate), "2,0", "pushed");
  assert.equal(where(A), "1,0", "followed");
  // Not with too little force
  A.moveForce = 10;
  A.step(EAST);
  assert.equal(where(crate), "2,0");
  A.moveForce = mv.MOVE_FORCE_DEFAULT;

  // move_crush(): three times the resistance crushes past an obj, battering it by the excess
  const integrity = crate.objIntegrity;
  assert.equal(A.moveCrush(crate, crate.moveResist * mv.MOVE_FORCE_CRUSH_RATIO * 2, EAST, true), true);
  assert.equal(crate.objIntegrity, integrity - 10);
  assert.equal(A.forcePush(crate, A.moveForce, EAST, true), true, "objs give way to a forceful push");
  assert.equal(A.forcePush(human(4), A.moveForce, EAST, true), false, "mobs don't");
  crate.destroy();

  // MobBump(): two people on help intent swap places
  const B = human(2);
  A.intent = Intent.Help;
  B.intent = Intent.Help;
  A.step(EAST);
  assert.equal(where(A), "2,0");
  assert.equal(where(B), "1,0", "swapped");
  assert.equal(A.passFlags & mv.PASSMOB, 0, "PASSMOB is taken back");
  // On harm intent they stand their ground
  B.intent = Intent.Harm;
  A.step(WEST);
  assert.equal(where(A), "2,0");
  assert.equal(where(B), "1,0", "no swap, no shove");
  // Someone standing who can't move gets swapped with regardless
  B.immobilize(100);
  A.step(WEST);
  assert.equal(where(A), "1,0");
  assert.equal(where(B), "2,0");
  B.setLoc(at(3), false);
  // Someone lying down is simply walked over
  B.paralyze(100);
  A.step(EAST);
  A.step(EAST);
  assert.equal(where(A), "3,0");
  assert.equal(where(B), "3,0");
  A.setLoc(at(1), false);

  // spreadFire(): bumping shares the flames
  A.fireStacks = 4;
  A.onFire = true;
  const C = human(4);
  A.spreadFire(C);
  assert.equal(A.fireStacks, 2);
  assert.equal(C.fireStacks, 2);
  assert.ok(C.onFire);

  // CanPass(): a non-dense mover gets past someone standing; a thrown one doesn't, unless they threw it
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  assert.equal(C.canPass(pen, at(4), at(3)), true);
  pen.throwing = { target: at(4), speed: 1, range: 1, thrower: A };
  assert.equal(C.canPass(pen, at(4), at(3)), false);
  pen.throwing.thrower = C;
  assert.equal(C.canPass(pen, at(4), at(3)), true);
  pen.throwing = null;

  // ConveyorMove(): loose things step along; effects and conscious fliers don't
  pen.conveyorMove(NORTH);
  assert.equal(where(pen), "0,1");
  const effect = world.spawn<any>("/obj/effect/decal/cleanable/dirt", at(0));
  effect.conveyorMove(NORTH);
  assert.equal(where(effect), "0,0");
  C.setMovetype(C.movementType | mv.MovementType.Flying);
  C.conveyorMove(NORTH);
  assert.equal(where(C), "4,0", "flying");

  // Language procs on any movable
  assert.deepEqual([...pen.getLanguageHolder().languages], ["galactic_common"]);
  pen.grantLanguage("draconic");
  C.removeAllLanguages();
  assert.equal(C.randomUnderstoodLanguage(), null);
  C.copyKnownLanguagesFrom(pen);
  assert.ok(C.hasLanguage("draconic") && C.hasLanguage("galactic_common"));
  const only = pen.getLanguageHolder().copy(null);
  only.removeLanguage("galactic_common");
  C.copyKnownLanguagesFrom(only, true);
  assert.deepEqual([...C.getLanguageHolder().languages], ["draconic"]);
});
