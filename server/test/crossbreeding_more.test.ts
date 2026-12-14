// Slime crossbreeding, part two: regenerative, consuming, stabilized, and the misc items and effects
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("slime crossbreeding, part two", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Trait } = await import("../src/engine/traits");
  const { hasStatus, removeStatus } = await import("../src/game/status_effects");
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

  // Regenerative: a full heal, with the purple's extra regen jelly
  const regen = world.spawn<any>("/obj/item/slimecross/regenerative/purple", at(0));
  u.adjustBruteLoss(50);
  regen.afterAttack(u, u, true);
  assert.equal(u.getBruteLoss(), 0, "healed");
  assert.ok(u.reagents.has("/datum/reagent/medicine/regen_jelly"), "and some jelly");
  assert.ok(regen.destroyed);
  // Metal locks you in a slimy closet
  const metal = world.spawn<any>("/obj/item/slimecross/regenerative/metal", at(1));
  const patient = human(1, "patient");
  metal.afterAttack(patient, u, true);
  assert.ok(patient.loc?.isType?.("/obj/structure/closet") && patient.loc.name === "slimy closet", "encased");

  // Consuming: food in, cookies out
  const cons = world.spawn<any>("/obj/item/slimecross/consuming/purple", at(2));
  cons.lastProduced = -cons.cooldown; // its cooldown runs from world.time 0, as in the original
  for (let i = 0; i < 5 && !at(2).contents.some((c: any) => c.isType("/obj/item/slime_cookie/purple")); i++) {
    const food = world.spawn<any>("/obj/item/reagent_containers/food/snacks/donut", at(2));
    food.reagents?.add("/datum/reagent/consumable/nutriment", 5);
    cons.attackBy(food, u);
  }
  const cookie = at(2).contents.find((c: any) => c.isType("/obj/item/slime_cookie/purple"));
  assert.ok(cookie, "health cookies");
  u.adjustFireLoss(10);
  cookie.attack(u, u);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(u.getFireLoss() <= 5, "a health cookie heals");

  // Stabilized: carried, it gives a buff; dropped, it stops
  const stab = world.spawn<any>("/obj/item/slimecross/stabilized/blue", at(0));
  u.putInHands(stab);
  stab.process();
  assert.ok(hasStatus(u, "stabilizedblue") && u.hasTrait(Trait.NoSlipWater), "no slipping");
  u.unequip(stab, true);
  stab.forceMove(at(0));
  Master.tick();
  for (let i = 0; i < 30 && hasStatus(u, "stabilizedblue"); i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.ok(!hasStatus(u, "stabilizedblue"), "gone once dropped");

  // Rainbow regenerative: godmode for a while
  const rainbow = world.spawn<any>("/obj/item/slimecross/regenerative/rainbow", at(0));
  rainbow.afterAttack(u, u, true);
  assert.ok(u.hasTrait(Trait.Godmode) && u.hasTrait(Trait.Pacifism), "rainbow protection");
  removeStatus(u, "rainbow_protection");
  assert.ok(!u.hasTrait(Trait.Godmode));

  // Frozen stasis: in an ice cube until you resist
  const { applyStatus } = await import("../src/game/status_effects");
  applyStatus(u, "slime_frozen");
  assert.ok(u.loc?.isType?.("/obj/structure/ice_stasis") && u.hasTrait(Trait.Godmode), "frozen");
  const out = { handled: false };
  world.events.emit("resist", u, out);
  assert.ok(!out.handled && u.loc?.isTurf?.() && !u.hasTrait(Trait.Godmode), "broken out, and the resist goes on");

  // A barrier cube grows into a barricade
  const cube = world.spawn<any>("/obj/item/barriercube", at(3));
  u.forceMove(at(3));
  u.putInHands(cube);
  cube.attackSelf(u);
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/structure/barricade/slime")), "a gelatinous barrier");

  // The capture device takes a docile animal
  const cat = world.spawn<any>("/mob/living/simple_animal/pet/cat", at(4));
  const dev = world.spawn<any>("/obj/item/capturedevice", at(3));
  dev.attack(cat, u);
  assert.equal(cat.loc, dev, "captured");
  dev.attackSelf(u);
  assert.ok(cat.loc?.isTurf?.(), "released");

  // The rebreather mask means you don't need to breathe
  const mask = world.spawn<any>("/obj/item/clothing/mask/nobreath", at(3));
  u.equipToSlot(mask, "wear_mask");
  assert.ok(u.hasTrait(Trait.NoBreath) && hasStatus(u, "rebreathing"));
  u.unequip(mask);
  assert.ok(!u.hasTrait(Trait.NoBreath));
});
