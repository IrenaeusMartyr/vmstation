// Crate mimics wait until you're next to them; the statue only moves when nobody is watching
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mimics and the statue", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 4 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  const at = (dx: number) => world.turfAt(floor.x + dx, floor.y, floor.z);
  const human = world.spawn<any>("/mob/living/carbon/human", floor);
  // Mimic: ignores you from a distance, wakes when you're adjacent
  const mimic = world.spawn<any>("/mob/living/simple_animal/hostile/mimic/crate", at(3));
  // The original's ListTargets(1) passes an argument ListTargets() doesn't take, so it sees as far as any mob
  assert.equal(mimic.findTarget(), human, "wakes up when it sees you");
  assert.ok(mimic.attemptOpen);
  mimic.death();
  assert.ok(at(3)!.contents.some((c: any) => c.isType("/obj/structure/closet/crate")), "back to being a crate");
  // Statue: frozen while watched by someone with a client
  for (const c of [...at(3)!.contents]) if ((c as any).isType("/obj/structure/closet")) (c as any).qdel();
  human.forceMove(floor);
  const statue = world.spawn<any>("/mob/living/simple_animal/hostile/statue", at(4));
  human.client = {} as any;
  assert.ok(statue.canBeSeen(), "seen");
  assert.equal(statue.step(8), false, "can't move while watched");
  human.eyeBlind = 5;
  assert.equal(statue.canBeSeen(), null, "a blinded watcher doesn't count");
  assert.ok(statue.step(8), "moves when nobody is looking");
  human.client = null;
  // Its powers are real spells
  const S = await import("../src/game/spells/spell");
  const types = S.spellsOf(statue).mob.map((sp: any) => sp.type);
  for (const t of ["aoe_turf/flicker_lights", "aoe_turf/blindness", "targeted/night_vision"]) assert.ok(types.includes(`/obj/effect/proc_holder/spell/${t}`), t);
  statue.qdel();
  // The Space Wizard mob knows fireball, magic missile and blink, without robes
  const wiz = world.spawn<any>("/mob/living/simple_animal/hostile/wizard", at(4));
  const wt = S.spellsOf(wiz).mob.map((sp: any) => sp.type);
  for (const t of ["aimed/fireball", "targeted/projectile/magic_missile", "targeted/turf_teleport/blink"]) assert.ok(wt.includes(`/obj/effect/proc_holder/spell/${t}`), t);
  assert.ok(S.spellsOf(wiz).mob.every((sp: any) => !sp.clothesReq && !sp.playerLock));
  wiz.death();
  assert.ok((at(4) as any).contents.some((c: any) => c.isType("/obj/item/staff")), "drops its staff");
  human.qdel();
});

test("space carp", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const carp = world.spawn<any>("/mob/living/simple_animal/hostile/carp", floor);
  assert.ok(carp.color, "a random colour");
  assert.ok(carp.buildOverlays().some((o: any) => o.state === "base_mouth" && !o.color), "the mouth keeps its own colour");
  const mega = world.spawn<any>("/mob/living/simple_animal/hostile/carp/megacarp", floor);
  assert.ok(mega.maxHealth >= 50, `megacarp health (${mega.maxHealth})`);
  assert.match(mega.name, /^\S+ \S+/, "a megacarp name");
  assert.equal(mega.health, 20, "starts short of its raised maximum");
  // Hurt, it waits six seconds before regenerating
  mega.adjustBruteLoss(5);
  assert.ok(mega.regenCooldown > world.time);
  const hurt = mega.getBruteLoss();
  mega.regenCooldown = -1;
  mega.life(2);
  assert.equal(mega.getBruteLoss(), hurt - 4, "regenerating");
  carp.qdel();
  mega.qdel();
});

test("the regal rat", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  for (const t of world.level(world.stationZ)!.turfs) if (clear(t) && clear(t!.getStep(4))) { floor = t; break; }
  const king = world.spawn<any>("/mob/living/simple_animal/hostile/regalrat", floor);
  const beside = floor.getStep(4);
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", beside);
  const underfoot = world.spawn<any>("/mob/living/simple_animal/mouse", floor);
  assert.ok(king.riot.trigger(), "raises an army");
  assert.ok(mouse.destroyed, "the mouse joined the army");
  assert.ok(!underfoot.destroyed, "oview(): not the one underfoot");
  assert.ok(!king.riot.trigger(), "then waits eight seconds");
  assert.equal(king.actionButtons().find((a: any) => a.name === "Raise Army").maptext, "<b>8</b>", "counting down on its button");
  underfoot.qdel();
  const rat = beside.contents.find((c: any) => c.type === "/mob/living/simple_animal/hostile/rat");
  assert.ok(rat, "now a rat");
  assert.deepEqual(rat.faction, king.faction, "loyal to the king");
  assert.notEqual(rat.findTarget(), king, "doesn't attack its own king");
  king.adjustBruteLoss(30);
  const wedge = world.spawn<any>("/obj/item/reagent_containers/food/snacks/cheesewedge", floor);
  king.unarmedAttack(wedge, true);
  assert.equal(king.getBruteLoss(), 20, "cheese heals the king");
  // Both have the revenant's night vision
  const Sp = await import("../src/game/spells/spell");
  for (const r of [king, rat]) assert.ok(Sp.hasSpell(r, "/obj/effect/proc_holder/spell/targeted/night_vision/revenant"), "night vision");
  rat.adjustBruteLoss(10);
  const wedge2 = world.spawn<any>("/obj/item/reagent_containers/food/snacks/cheesewedge", floor);
  rat.unarmedAttack(wedge2, true);
  assert.ok(wedge2.destroyed, "a rat eats cheese too");
  king.qdel();
  rat.qdel();
});

test("venus human trap", async () => {
  const { world } = await import("../src/engine/world");
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = 0; i <= 3 && ok; i++) { const n = world.turfAt(t.x + i, t.y, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  const trap = world.spawn<any>("/mob/living/simple_animal/hostile/venus_human_trap", world.turfAt(floor.x + 3, floor.y, floor.z));
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  const realRandom = Math.random;
  Math.random = () => 0.1; // passes the 20% grasp and 85% pull rolls (0 would spin some while(prob()) loops forever)
  trap.target = null;
  // One new victim a cycle: nobody else in its reach
  for (const m of world.mobsInView(trap, 4)) if (m !== trap && m !== victim) m.forceMove(null);
  trap.findTarget = () => null; // keep it from simply attacking, to see the grasping
  trap.handleAutomatedAction();
  assert.ok(trap.grasping.has(victim), "entangled");
  trap.handleAutomatedAction();
  Math.random = realRandom;
  assert.equal(victim.getTurf().x, floor.x + 1, "reeled in a step");
  assert.ok(victim.incapacitated(), "can't get away");
  trap.qdel();
});
