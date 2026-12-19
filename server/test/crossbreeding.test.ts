// Slime crossbreeding, part one (research/xenobiology/crossbreeding)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("slime crossbreeding", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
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
  const u = human(0, "scientist");

  // Ten grey extracts into an adult orange slime make a reproductive orange extract
  const slime = world.spawn<any>("/mob/living/simple_animal/slime", at(1));
  slime.setColour("orange");
  slime.isAdult = true;
  for (let i = 0; i < 10; i++) {
    const x = world.spawn<any>("/obj/item/slime_extract/grey", at(0));
    u.putInHands(x);
    x.attack(slime, u);
    assert.ok(x.destroyed, "fed to the slime");
  }
  assert.ok(slime.destroyed, "the slime is consumed");
  const repro = at(1).contents.find((c: any) => c.isType("/obj/item/slimecross/reproductive"));
  assert.ok(repro && repro.name === "reproductive orange extract", "a reproductive orange extract");
  // Three monkey cubes later, orange extracts
  repro.lastProduce = -repro.cooldown; // its cooldown runs from world.time 0, as in the original
  for (let i = 0; i < 3; i++) repro.attackBy(world.spawn<any>("/obj/item/reagent_containers/food/snacks/monkeycube", at(1)), u);
  assert.ok(at(1).contents.some((c: any) => c.isType("/obj/item/slime_extract/orange")), "orange extracts");

  // Industrial: plasma in, monkey cubes out
  const ind = world.spawn<any>("/obj/item/slimecross/industrial/grey", at(2));
  ind.reagents.add("/datum/reagent/toxin/plasma", 10);
  const cubes = () => at(2).contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/monkeycube")).length;
  for (let i = 0; i < 10 && cubes() === 0; i++) ind.process();
  assert.ok(cubes() >= 5, "five monkey cubes");

  // Recurring: the extract regains its uses
  const rec = world.spawn<any>("/obj/item/slimecross/recurring/grey", at(3));
  const wrapped = rec.extract;
  assert.ok(wrapped && wrapped.recurring && rec.loc === wrapped, "wrapped in an extract");
  wrapped.uses = 1;
  rec.cooldown = 0;
  rec.process();
  assert.equal(wrapped.uses, 2, "a use recharged");

  // Burning: plasma then squeeze; the purple makes a stimulant
  const burn = world.spawn<any>("/obj/item/slimecross/burning/purple", at(0));
  u.putInHands(burn);
  burn.attackSelf(u);
  assert.ok(!burn.destroyed, "nothing without plasma");
  burn.reagents.add("/datum/reagent/toxin/plasma", 10);
  burn.attackSelf(u);
  assert.ok(burn.destroyed && at(0).contents.some((c: any) => c.isType("/obj/item/slimecrossbeaker/autoinjector/slimestimulant")), "a stimulant");
  const stim = at(0).contents.find((c: any) => c.isType("/obj/item/slimecrossbeaker/autoinjector/slimestimulant"));
  assert.ok(stim.reagents.total > 0, "filled with gel");
  stim.attack(u, u);
  assert.equal(stim.reagents.total, 0, "injected");

  // Chilling grey makes barrier cubes; charged metal makes sheets
  const chill = world.spawn<any>("/obj/item/slimecross/chilling/grey", at(0));
  chill.reagents.add("/datum/reagent/toxin/plasma", 10);
  chill.attackSelf(u);
  assert.equal(at(0).contents.filter((c: any) => c.isType("/obj/item/barriercube")).length, 3, "three barrier cubes");
  const charged = world.spawn<any>("/obj/item/slimecross/charged/metal", at(0));
  charged.reagents.add("/datum/reagent/toxin/plasma", 10);
  charged.attackSelf(u);
  assert.ok(at(0).contents.some((c: any) => c.isType("/obj/item/stack/sheet/plasteel")), "plasteel");

  // Chilling bluespace: link someone, then pull them home
  const friend = human(4, "friend");
  const bs = world.spawn<any>("/obj/item/slimecross/chilling/bluespace", at(0));
  u.putInHands(bs);
  bs.afterAttack(friend, u, true);
  bs.reagents.add("/datum/reagent/toxin/plasma", 10);
  bs.attackSelf(u);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(friend.getTurf(), u.getTurf(), "recalled");
  assert.ok(!hasStatus(friend, "slime_recall"));

  // Prismatic paints the floor
  const prism = world.spawn<any>("/obj/item/slimecross/prismatic/red", at(0));
  prism.afterAttack(at(1), u, true);
  assert.equal(at(1).color, "#FF0000");

  // The extract cloner copies an extract
  const cloner = world.spawn<any>("/obj/item/slimepotion/extract_cloner", at(0));
  const ext = world.spawn<any>("/obj/item/slime_extract/gold", at(2));
  cloner.afterAttack(ext, u, true);
  assert.equal(at(2).contents.filter((c: any) => c.isType("/obj/item/slime_extract/gold")).length, 2, "cloned");
  void Master;
});
