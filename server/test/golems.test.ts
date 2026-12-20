// Golems (species_types/golems.dm), golem shells and spawners, and species traits being applied
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("golems", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const golems = await import("../src/game/mobs/golems");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };

  // Species traits now reach the mob (a plasmaman doesn't get hungry)
  const pm = human(0);
  pm.setSpecies("plasmaman");
  assert.ok(pm.hasTrait(Trait.NoHunger), "plasmaman traits applied");
  pm.setSpecies("human");
  assert.ok(!pm.hasTrait(Trait.NoHunger), "and removed again");

  // A golem: armoured, breathless, no clothes
  const g = human(0);
  g.setSpecies("iron golem");
  assert.ok(golems.isGolem(g) && g.hasTrait(Trait.NoBreath) && g.hasTrait(Trait.ChunkyFingers));
  assert.ok(g.getArmor("chest", "melee") >= 55, "stone skin");
  const jumpsuit = world.spawn<any>("/obj/item/clothing/under/color/grey", at(0));
  assert.equal(g.equipToSlot(jumpsuit, "w_uniform"), false, "no clothes");
  assert.ok(g.species.randomName("male").startsWith("Iron "), "named for the metal");
  // Chunky fingers don't fit a trigger guard
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", at(0));
  g.putInHands(gun);
  const charge = gun.cell.charge;
  gun.afterAttack(at(3), g, false);
  assert.equal(gun.cell.charge, charge, "can't pull the trigger");

  // Glass reflects lasers, sand swallows bullets
  const glass = human(1);
  glass.setSpecies("glass golem");
  const { fireProjectile } = await import("../src/game/combat/weapons");
  const laser = fireProjectile("/obj/item/projectile/beam/laser", at(3), glass, null) as any;
  assert.ok(laser, "fired");
  const before = glass.getFireLoss();
  laser.processHit(glass.getTurf(), glass);
  assert.ok(!laser.destroyed && laser.firer === glass && glass.getFireLoss() === before, "reflected");
  // Glass shatters on death
  glass.death();
  assert.ok(glass.destroyed && at(1).contents.some((c: any) => c.isType("/obj/item/shard")), "shattered");

  // Shells: ten sheets of a mineral finish one, and it waits for a ghost
  const shell = world.spawn<any>("/obj/item/golem_shell/servant", at(2));
  const silver = world.spawn<any>("/obj/item/stack/sheet/mineral/silver", at(2), { amount: 12 });
  const maker = human(2);
  shell.attackBy(silver, maker);
  assert.ok(shell.destroyed && silver.amount === 2, "used ten sheets");
  const spawner = at(2).contents.find((c: any) => c.isType("/obj/effect/mob_spawn/human/golem"));
  assert.ok(spawner && spawner.mobSpecies === "/datum/species/golem/silver" && spawner.owner === maker, "a servant silver golem shell");
  const { mindOf } = await import("../src/game/mind");
  const player: any = { mob: null, setMob(m: any) { this.mob = m; m.mind = mindOf(m); }, toChat() {} };
  const { SSticker } = await import("../src/game/ticker");
  SSticker.phase = "playing" as any;
  spawner.create(player);
  assert.ok(player.mob && player.mob.speciesId === "silver golem" && player.mob.hasTrait(Trait.Holy), "a silver golem rises");
  assert.equal(player.mob.mind.assignedRole, "Servant Golem");

  // Cloth golems fall into a pile and rise again
  const cloth = human(3);
  cloth.setSpecies("cloth golem");
  cloth.extinguish?.();
  cloth.fireStacks = 0;
  cloth.onFire = false;
  cloth.death();
  const pile = at(3).contents.find((c: any) => c.isType("/obj/structure/cloth_pile"));
  assert.ok(pile && cloth.loc === pile, "a pile of bandages");
  pile.revive();
  // sleep(20) before it steps out
  await passTime(2100);
  assert.ok(cloth.stat !== Stat.Dead && cloth.loc === at(3), "reformed");
});
