// The clockwork cult's Application tier, constructs, traps, the Herald's Beacon and the Eminence
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clockwork applications", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const cc = await import("../src/game/antag/clockcult");
  const ap = await import("../src/game/antag/clock_apps");
  const { statusEffects } = await import("../src/game/status_effects");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const fakePlayer = (mob: any, userkey: string) => {
    const base: any = { mob, userkey, setMob(m: any) { base.mob = m; m.client = stub(); m.userkey = userkey; } };
    return new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => null) });
  };
  const s = human(0, "servant");
  cc.addServant(s, true);
  cc.clockState.power = 40000;
  world.spawn("/obj/effect/clockwork/sigil/transmission", at(0));

  // The mania motor: runs on power, and wears down the minds of heretics in view
  const motor = world.spawn<any>("/obj/structure/destructible/clockwork/powered/mania_motor", at(1));
  motor.attackHand(s);
  assert.ok(motor.active, "switched on");
  const victim = human(3, "victim");
  mindOf(victim);
  const power = cc.clockState.power;
  motor.tick();
  assert.ok(cc.clockState.power < power, "it costs power");
  const mania: any = statusEffects(victim).find((x: any) => x.def.id === "maniamotor");
  assert.ok(mania && mania.data.severity > 0, "the whispers begin");
  mania.data.severity = 100;
  victim.adjustToxLoss(95);
  mania.def.tick(mania);
  assert.ok(cc.isServant(victim), "and break them");
  cc.removeServant(victim, true);
  motor.toggle(s);

  // The obelisk broadcasts over the network
  const obelisk = world.spawn<any>("/obj/structure/destructible/clockwork/powered/clockwork_obelisk", at(2));
  assert.ok(obelisk instanceof ap.ClockworkObelisk);
  obelisk.tick();
  assert.ok(!obelisk.active && obelisk.density, "idle without a gateway");

  // Traps: a pressure sensor springs the skewer under it
  const skewer = world.spawn<any>("/obj/structure/destructible/clockwork/trap/brass_skewer", at(4));
  const sensor = world.spawn<any>("/obj/structure/destructible/clockwork/trap/trigger/pressure_sensor", at(4));
  assert.ok(sensor.wiredTo.has(skewer), "linked on placement");
  const walker = human(3, "walker");
  walker.forceMove(at(4));
  assert.ok(skewer.density && walker.buckledTo === skewer, "impaled");
  skewer.userUnbuckleMob(walker, walker);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!walker.buckledTo, "wriggled free");
  // A lever linked by slab
  const vent = world.spawn<any>("/obj/structure/destructible/clockwork/trap/steam_vent", at(5));
  const lever = world.spawn<any>("/obj/structure/destructible/clockwork/trap/trigger/lever", at(3));
  const slab = world.spawn<any>("/obj/item/clockwork/slab", at(0));
  lever.attackBy(slab, s);
  vent.attackBy(slab, s);
  assert.ok(lever.wiredTo.has(vent), "linked with the slab");
  lever.attackHand(s);
  assert.ok(vent.opacity, "steam!");

  // The marauder: a shield against projectiles
  const marauder = world.spawn<any>("/mob/living/simple_animal/hostile/clockwork/marauder", at(1));
  const p = world.spawn<any>("/obj/item/projectile/beam/laser", null);
  assert.equal(marauder.bulletAct(p), "BLOCK");
  assert.equal(marauder.shieldHealth, 2, "deflected");
  // ...and its chassis takes a ghost
  const chassis = world.spawn<any>("/obj/item/clockwork/construct_chassis/clockwork_marauder", at(2));
  const ghost = world.spawn<any>("/mob/dead/observer", at(2));
  const player: any = fakePlayer(ghost, "ghostly");
  (world.players as any).add?.(player);
  chassis.spawnFor(ghost);
  assert.ok(player.mob instanceof ap.Marauder && cc.isServant(player.mob), "a new marauder serves");
  (world.players as any).delete?.(player);

  // A cogscarab builds with the fabricator from its brass toolbox
  const scarab = world.spawn<any>("/mob/living/simple_animal/drone/cogscarab", at(5));
  scarab.userkey = "scarab";
  scarab.client = stub();
  scarab.doAfter = async () => true;
  scarab.doMob = async () => true;
  scarab.possessedBy(fakePlayer(scarab, "scarab"));
  assert.ok(cc.isServant(scarab), "a servant");
  const fabricator = scarab.internalStorage.contents.find((c: any) => c.isType("/obj/item/clockwork/replica_fabricator"));
  scarab.putInActiveHand(fabricator);
  fabricator.preAttack(at(5), scarab);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(at(5).isType("/turf/open/floor/clockwork"), "brass floor");

  // The Herald's Beacon: enough votes and the cult is empowered (and the crew warned)
  const beacon = world.spawn<any>("/obj/structure/destructible/clockwork/heralds_beacon", at(3));
  beacon.available = true;
  beacon.votesNeeded = 1;
  const { prompts } = await import("../src/game/input");
  const alert = prompts.alert;
  prompts.alert = async () => "Cancel";
  await beacon.vote(s);
  assert.ok(!cc.clockState.ratvarApproaches, "thought better of it");
  prompts.alert = async () => "Change Vote";
  await beacon.vote(s);
  prompts.alert = alert;
  assert.ok(cc.clockState.ratvarApproaches, "the Justiciar comes");
  assert.equal(s.speciesId, "clockwork golem servant", "servants become brass");

  // The Eminence: elected from the spire, speaks to the whole cult
  cc.clockState.servantsActive = true;
  const spire = world.spawn<any>("/obj/structure/destructible/clockwork/eminence_spire", at(4));
  const candidate = human(4, "leader");
  cc.addServant(candidate, true);
  const lp: any = fakePlayer(candidate, "leader");
  (world.players as any).add?.(lp);
  spire.nominate(candidate, "self");
  await spire.kingmaker();
  assert.ok(lp.mob instanceof ap.Eminence && cc.clockState.eminence === lp.mob, "the Eminence");
  assert.ok(candidate.destroyed || candidate.stat === Stat.Dead, "the body is gone");
  (world.players as any).delete?.(lp);
});
