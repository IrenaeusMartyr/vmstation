// The welding tool against weldingtool.dm and reagent_dispenser.dm: fuel as reagents, switching on and off, a unit
// burnt every thirteen ticks lit and one per job, the fuel gauge overlay, opening it with a screwdriver to refill or
// empty it, refilling at a fuel tank (and what a lit one does to it), a rigged welder going off, and the experimental
// welder making its own fuel
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("welding tool", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)));
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  user.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));
  const FUEL = "/datum/reagent/fuel";

  const W = world.spawn<any>("/obj/item/weldingtool", null);
  user.putInHands(W);
  assert.equal(W.getFuel(), 20, "a full tank of fuel");
  assert.ok(W.overlays.some((o: any) => o.state === "welder100"), "the gauge reads full");
  assert.equal(W.isHot(), 0, "cold while off");

  // ---- on, burning a unit every thirteen ticks ----
  W.attackSelf(user);
  assert.ok(W.welding && said("You switch") && W.force === 15 && W.isHot() === 3800, "lit");
  assert.ok(W.lightRange === 2 && W.overlays.some((o: any) => o.state === "welder-on"), "glowing");
  for (let i = 0; i < 12; i++) W.process();
  assert.equal(W.getFuel(), 20, "nothing burnt yet");
  W.process();
  assert.equal(W.getFuel(), 19, "a unit after thirteen ticks");
  // a job takes its fuel and restarts the count
  assert.ok(W.use(4) && W.getFuel() === 15 && W.burnedFuelFor === 0, "a job's fuel");
  assert.ok(!W.use(16), "not more than it has");
  W.reagents.remove(FUEL, 15);
  assert.ok(!W.use(0) && !W.welding, "out of fuel, it goes out");

  // ---- the screwdriver opens it, and it won't light open ----
  W.reagents.add(FUEL, 5);
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", null);
  W.attackBy(screwdriver, user);
  assert.ok(!W.status && W.isRefillable() && said("can now be attached"), "opened");
  W.attackSelf(user);
  assert.ok(!W.welding && said("can't be turned on while unsecured"), "won't light");
  // emptied into a beaker
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", here);
  W.afterAttack(beaker, user, true);
  assert.ok(beaker.reagents.amount(FUEL) === 5 && W.getFuel() === 0 && said("You empty"), "emptied");
  W.attackBy(screwdriver, user);
  assert.ok(W.status && !W.acceptsReagents && said("You resecure"), "closed");

  // ---- refilled at a fuel tank ----
  const tank = world.spawn<any>("/obj/structure/reagent_dispensers/fueltank", here.getStep(4));
  tank.attackBy(W, user);
  assert.equal(W.getFuel(), 20, "refilled");
  tank.attackBy(W, user);
  assert.ok(said("is already full"), "already full");

  // ---- a rigged welder goes off as it's lit ----
  const rigged = world.spawn<any>("/obj/item/weldingtool", here.getStep(8));
  rigged.reagents.remove(FUEL, 10);
  rigged.reagents.add("/datum/reagent/toxin/plasma", 10);
  rigged.attackSelf(user);
  assert.ok(rigged.destroyed, "boom");

  // ---- a lit welder at the fuel tank ----
  W.attackSelf(user);
  assert.ok(W.welding);
  tank.attackBy(W, user);
  assert.ok(tank.destroyed, "that was stupid");

  // ---- the experimental welder makes its own fuel, even off ----
  const ex = world.spawn<any>("/obj/item/weldingtool/experimental", null);
  ex.reagents.remove(FUEL, 10);
  const before = ex.getFuel();
  ex.nextrefueltick = world.time - 100;
  ex.process();
  assert.equal(ex.getFuel(), before + 1, "a unit of fuel");
  assert.ok(ex.canOffProcess, "it keeps processing off");

  // ---- a cyborg's integrated welder goes out when the module is put away ----
  const borg = world.spawn<any>("/mob/living/silicon/robot", here);
  borg.toChat = () => {};
  const bw = world.spawn<any>("/obj/item/weldingtool/largetank/cyborg", borg);
  borg.held[0] = bw;
  bw.attackSelf(borg);
  assert.ok(bw.welding, "lit");
  borg.dropItem(bw);
  assert.ok(!bw.welding, "out when stored");

  // ---- the large and emergency welders can't be opened ----
  const mini = world.spawn<any>("/obj/item/weldingtool/mini", null);
  mini.attackBy(screwdriver, user);
  assert.ok(mini.status, "still secured");
  assert.equal(mini.getFuel(), 10, "its own tank size");
});
