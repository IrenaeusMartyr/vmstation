// The clockwork cult's Script tier (clock_scriptures/scripture_scripts.dm and what it makes)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clockwork scripts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const cc = await import("../src/game/antag/clockcult");
  const sc = await import("../src/game/antag/clock_scripts");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number, dy = 0) => world.turfAt(here.x + dx, here.y + dy, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const tick = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      if (i % 10 === 0) await new Promise((r) => setTimeout(r, 2));
    }
  };
  const s = human(0, "servant");
  cc.addServant(s, true);
  cc.clockState.power = 40000;

  // The fabricator: brass from power, floors to brass, and metal back to power
  const fab = world.spawn<any>("/obj/item/clockwork/replica_fabricator", at(0));
  s.putInHands(fab);
  fab.attackSelf(s);
  assert.ok(at(0).contents.some((c: any) => c.isType("/obj/item/stack/tile/brass")), "five brass sheets");
  assert.equal(cc.clockState.power, 40000 - cc.POWER_WALL_TOTAL);
  assert.ok(await fab.fabricate(at(1), s, false, true), "fabricated a floor");
  assert.ok(at(1).isType("/turf/open/floor/clockwork"), "clockwork floor");
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", at(2), { amount: 10 });
  const before = cc.clockState.power;
  assert.ok(await fab.fabricate(metal, s, false, true));
  assert.ok(metal.destroyed && cc.clockState.power === before + 10 * cc.POWER_METAL, "metal consumed for power");
  // A wall on a clockwork floor
  assert.ok(await fab.fabricate(at(1), s, false, true));
  assert.ok(at(1).isType("/turf/closed/wall/clockwork"), "a clockwork wall");
  // fabricate()'s result is whether it may go on a table: false once something was fabricated
  const rods = world.spawn<any>("/obj/item/stack/rods", at(2), { amount: 2 });
  assert.equal(await fab.fabricate(rods, s), false);
  assert.ok(rods.destroyed, "rods consumed");
  // A lattice is replaced but left in place, and a reinforced girder is worth its plasteel
  const lattice = world.spawn<any>("/obj/structure/lattice", at(2));
  const vals = sc.fabricationVals(lattice, s, fab, false) as any;
  assert.equal(vals.noTargetDeletion, true);
  const girder = world.spawn<any>("/obj/structure/girder", at(2));
  const plain = (sc.fabricationVals(girder, s, fab, false) as any).powerCost;
  girder.state = 2;
  assert.equal((sc.fabricationVals(girder, s, fab, false) as any).powerCost, plain - cc.POWER_PLASTEEL);
  lattice.qdel();
  girder.qdel();
  // Non-servants get nothing
  const crew = human(4, "crew");
  assert.equal(fab.preAttack(at(2), crew), true);

  // Clockwork floors mend servants' toxins
  const floor = at(3);
  floor.changeTurf("/turf/open/floor/clockwork");
  s.forceMove(at(3));
  s.adjustToxLoss(20);
  // the floor processes while anything living stands on it
  (at(3) as any).process(2);
  assert.ok(s.toxLoss < 20, "healed on brass");

  // A pinion airlock opens only for servants
  const door = world.spawn<any>("/obj/machinery/door/airlock/clockwork", at(5));
  assert.ok(door instanceof sc.ClockworkAirlock);
  assert.ok(door.allowed(s) && !door.allowed(crew), "servants only");

  // The ocular warden burns the crew who look at it
  const warden = world.spawn<any>("/obj/structure/destructible/clockwork/ocular_warden", at(2));
  const { SSfastprocess } = await import("../src/controllers/subsystems");
  assert.ok(SSfastprocess.processing.has(warden), "on the fast subsystem, five times a second");
  crew.forceMove(at(4));
  crew.mind = null;
  warden.tick();
  assert.equal(warden.target, null, "not someone without a mind");
  (await import("../src/game/mind")).mindInitialize(crew);
  const burn = crew.getFireLoss();
  warden.tick();
  assert.equal(warden.target, crew, "it sees them");
  warden.tick();
  assert.ok(crew.getFireLoss() > burn, "and burns them");
  // ...but never a servant
  assert.ok(!warden.validTargets().includes(s));
  warden.qdel();

  // Armaments: the armor won't go on a heretic, but goes on a servant
  const { actionsOf } = await import("../src/game/action");
  new sc.CallSpearAction().grant(s);
  new sc.ClockworkArmamentsAction().grant(s);
  const armour = actionsOf(s).find((a: any) => a instanceof sc.ClockworkArmamentsAction)!;
  armour.trigger();
  assert.ok(s.slots.wear_suit.ratvarAct && s.slots.head.ratvarAct, "brass armor");
  const cuirass = world.spawn<any>("/obj/item/clothing/suit/armor/clockwork", at(4));
  assert.equal(cuirass.mobCanEquip(crew, "wear_suit"), false, "not for heretics");
  // The spear: called to hand, and dismissed
  for (const x of [...s.held]) if (x) { s.unequip(x, true); x.forceMove(s.getTurf()); }
  const binding = actionsOf(s).find((a: any) => a instanceof sc.CallSpearAction) as InstanceType<typeof sc.CallSpearAction>;
  binding.trigger();
  const spear = s.held.find((x: any) => x instanceof sc.RatvarianSpear);
  assert.ok(spear, "the spear appears");
  const vit = cc.clockState.vitality;
  crew.forceMove(at(4));
  s.forceMove(at(3));
  s.intent = "harm";
  spear.attack(crew, s);
  s.intent = "help";
  assert.ok(cc.clockState.vitality > vit, "vitality from the blow");
  spear.throwImpact(crew);
  assert.ok(spear.destroyed && binding.cooldown > Date.now(), "thrown and broken, reforming");

  // The judicial visor's marker: belligerent now, a blast later
  const victim = human(4, "victim");
  victim.forceMove(at(4));
  const marker = world.spawn<any>("/obj/effect/clockwork/judicial_marker", at(4));
  marker.caster = s;
  await tick(3);
  assert.ok(hasStatus(victim, "belligerent"), "belligerent");
  const brute = victim.getBruteLoss();
  marker.explode();
  assert.ok(victim.getBruteLoss() >= brute + 20, "judged");

  // A spatial gateway to another servant
  const friend = human(5, "friend");
  friend.forceMove(world.turfAt(here.x + 5, here.y + 5, here.z) ?? at(5));
  cc.addServant(friend, true);
  const a = world.spawn<any>("/obj/effect/clockwork/spatial_gateway", at(2));
  const b = world.spawn<any>("/obj/effect/clockwork/spatial_gateway", friend.getTurf());
  a.setup(b, 100, 2);
  const traveller = human(2, "traveller");
  traveller.forceMove(at(1, 1) ?? at(2));
  a.pass(traveller);
  assert.equal(traveller.getTurf(), b.getTurf(), "through the gateway");
  assert.equal(a.uses, 1);
  assert.equal(b.pass(traveller), false, "it only goes one way");
});
