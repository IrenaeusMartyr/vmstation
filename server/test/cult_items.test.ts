// The cult's gear (cult_items.dm), bolas, enchanted rifles and whetstones
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult items", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { typeExists } = await import("../src/engine/typetree");
  const { makeCultist } = await import("../src/game/antag/cult");
  const { Illusion } = await import("../src/game/antag/cult_items");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };
  const cultist = human(0);
  makeCultist(cultist);
  const crew = human(1);

  // The longsword throws off the unfaithful
  const blade = world.spawn<any>("/obj/item/melee/cultblade", at(1));
  crew.putInHands(blade);
  blade.attack(cultist, crew);
  assert.ok(!crew.isHolding(blade) && crew.paralyzedUntil > world.time, "shoved away");
  assert.ok(crew.getBruteLoss() > 0, "and cut");
  crew.paralyzedUntil = 0;

  // The ritual dagger is one of the cult's blades too
  const dagger = world.spawn<any>("/obj/item/melee/cultblade/dagger", at(0));
  assert.equal(typeof dagger.attackSelf, "function");
  assert.ok(dagger.isType("/obj/item/melee/cultblade"));

  // The cult bola ensnares a non-believer who picks it up, and they can wriggle free
  const bola = world.spawn<any>("/obj/item/restraints/legcuffs/bola/cult", at(1));
  crew.putInHands(bola);
  assert.equal(crew.legcuffed, bola, "ensnared");
  crew.doAfter = async () => true;
  crew.doMob = async () => true;
  crew.changeNextMove(0);
  crew.nextMove = 0;
  await crew.cuffResist(bola);
  assert.equal(crew.legcuffed, null, "free again");
  // A thrown bola passes through cultists
  const bola2 = world.spawn<any>("/obj/item/restraints/legcuffs/bola/cult", at(0));
  bola2.throwImpact(cultist, crew);
  assert.equal(cultist.legcuffed, null);
  bola2.throwImpact(crew, cultist);
  assert.equal(crew.legcuffed, bola2);

  // Empowered armour turns aside three blows
  const armour = world.spawn<any>("/obj/item/clothing/suit/hooded/cultrobes/cult_shield", at(0));
  cultist.equipToSlot(armour, "wear_suit", true);
  for (let i = 0; i < 3; i++) assert.ok(cultist.checkShields(crew, 10, "the punch", "melee"), `blocked ${i + 1}`);
  assert.equal(cultist.checkShields(crew, 10, "the punch", "melee"), false, "the shield is spent");

  // Unholy water mends the faithful and burns everyone else
  cultist.adjustBruteLoss(20);
  cultist.reagents.add("/datum/reagent/fuel/unholywater", 10);
  const crewBefore = crew.getBruteLoss();
  crew.reagents.add("/datum/reagent/fuel/unholywater", 10);
  const { Master } = await import("../src/controllers/master");
  const cb = cultist.getBruteLoss();
  for (let i = 0; i < 5; i++) {
    cultist.reagents.metabolize?.(cultist);
    crew.reagents.metabolize?.(crew);
  }
  if (cultist.getBruteLoss() === cb) for (let i = 0; i < 60; i++) Master.tick();
  assert.ok(cultist.getBruteLoss() < cb, "the cultist mends");
  assert.ok(crew.getBruteLoss() > crewBefore, "the crew burns");

  // The veil shifter hops you forward
  const shifter = world.spawn<any>("/obj/item/cult_shift", at(0));
  cultist.putInHands(shifter);
  const dest = shifter.destination(cultist);
  if (dest) {
    const start = cultist.getTurf();
    shifter.attackSelf(cultist);
    assert.notEqual(cultist.getTurf(), start, "shifted");
    assert.equal(shifter.uses, 3);
    cultist.forceMove(at(0));
  }

  // The blood halberd shatters on an unbeliever and is caught by the faithful (into an empty active hand)
  cultist.dropItem(shifter);
  const spear = world.spawn<any>("/obj/item/twohanded/cult_spear", at(0));
  world.events.emit("cultSpearBound", spear, cultist);
  const bond = spear.spearAct;
  assert.ok(bond && cultist.actions.some((a: any) => a.name === "Bloody Bond"), "Bloody Bond");
  spear.throwImpact(cultist, null);
  assert.ok(cultist.isHolding(spear), "caught");
  cultist.unequip(spear, true);
  spear.forceMove(at(1));
  spear.throwImpact(crew, cultist);
  assert.ok(spear.destroyed && crew.paralyzedUntil > world.time, "shattered and stunned");
  assert.ok(!cultist.actions.some((a: any) => a.name === "Bloody Bond") && !bond.owner, "the bond is gone");
  crew.paralyzedUntil = 0;

  // Enchanted rifles: the wizard's spells spawn real guns now
  assert.ok(typeExists("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage"));
  const barrage = world.spawn<any>("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage/blood", at(0));
  cultist.dropAllHeld();
  cultist.putInHands(barrage);
  barrage.processFire(world.turfAt(here.x, here.y + 3, here.z), cultist);
  assert.ok(barrage.destroyed, "spent");
  const next = cultist.held.find((h: any) => h?.isType("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage/blood"));
  assert.ok(next && next.gunsLeft === barrage.gunsLeft - 1, "and replaced");

  // Blood bolts heal cultists instead of hurting them
  const { fireProjectile } = await import("../src/game/combat/weapons");
  const bolt = fireProjectile("/obj/item/projectile/magic/arcane_barrage/blood", at(2), cultist, crew) as any;
  if (bolt) {
    const before = cultist.getBruteLoss();
    bolt.bump(cultist);
    assert.ok(cultist.getBruteLoss() <= before, "no harm done");
    assert.ok(cultist.reagents.get("/datum/reagent/fuel/unholywater"), "a dose of unholy water");
  }

  // The mirror shield conjures illusions when it blocks
  const mirror = world.spawn<any>("/obj/item/shield/mirror", at(0));
  cultist.dropAllHeld();
  cultist.putInHands(mirror);
  const r = Math.random;
  Math.random = () => 0;
  const blocked = cultist.checkShields(crew, 10, "the punch", "melee");
  Math.random = r;
  assert.ok(blocked, "blocked");
  assert.ok([...world.atoms.values()].some((a) => a instanceof Illusion && !a.destroyed), "an illusion appears");
  assert.equal(mirror.illusions, 1);

  // Whetstones sharpen once
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(0));
  const stone = world.spawn<any>("/obj/item/sharpener/cult", at(0));
  const f = knife.force;
  stone.attackBy(knife, cultist);
  assert.equal(knife.force, f + 5);
  assert.ok(knife.name.startsWith("darkened"));
  assert.equal(stone.used, 1);
  assert.equal(stone.iconState, "cult_sharpener_used");

  assert.equal(Stat.Dead, 3);
});
