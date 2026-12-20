// Melee weapons against twohanded.dm, weaponry.dm, melee/misc.dm and candle.dm: hit_reaction and check_shields, energy
// bolts reflected back down the line, the fire axe, the double-bladed energy sword, spears and explosive lances, the
// supermatter sword and roasting stick, the wired rod, switchblade, baseball bat and flyswatter, and ignition_effect
// lighting candles, fireplaces and the Cabin's contrary firepit
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

/** An open floor with clear floor `n` tiles all around it */
function clearSquare(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -n; dx <= n && ok; dx++) {
      for (let dy = -n; dy <= n && ok; dy++) {
        const c = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
      }
    }
    if (ok) return t;
  }
  return null;
}

test("melee weapons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { fireProjectile, SSprojectiles } = await import("../src/game/combat/weapons");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z) as any;
  const human = (dx: number, dy: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx, dy));
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const r = Math.random;

  // ---- reflection: a laser at someone holding a lit double-bladed sword comes back as theirs ----
  const jedi = human(2, 0);
  const shooter = human(-2, 0);
  const saber = world.spawn<any>("/obj/item/twohanded/dualsaber/red", at(2, 0));
  jedi.putInHands(saber);
  assert.ok(!jedi.checkReflect("chest"), "unlit, no reflection");
  saber.attackSelf(jedi);
  assert.ok(saber.wielded && saber.iconState === "dualsaberred1" && saber.lightRange === 6, "wielded and lit");
  assert.ok(jedi.checkReflect("chest"), "lit, it reflects");
  const laser = fireProjectile("/obj/item/projectile/beam/laser", at(-1, 0), jedi, shooter) as any;
  for (let i = 0; i < 6 && !laser.destroyed; i++) laser.pixelMove(1);
  SSprojectiles.processing.delete(laser);
  assert.equal(jedi.getFireLoss(), 0, "not burnt");
  assert.equal(laser.firer, jedi, "now it's the jedi's shot");
  // Unwielded, it doesn't even block
  Math.random = () => 0;
  assert.ok(jedi.checkShields(shooter, 0, "the punch", "melee"), "wielded, it blocks");
  saber.attackSelf(jedi);
  assert.ok(!saber.wielded && !jedi.checkShields(shooter, 0, "the punch", "melee"), "unwielded, no blocking");
  Math.random = r;
  // A multitool makes it a rainbow
  const multitool = world.spawn<any>("/obj/item/multitool", at(2, 0));
  saber.attackBy(multitool, jedi);
  assert.ok(saber.hacked && saber.itemColor === "rainbow");

  // ---- the reflector vest only covers the chest and groin ----
  const vest = world.spawn<any>("/obj/item/clothing/suit/armor/laserproof", at(-2, 0));
  shooter.equipToSlot(vest, "wear_suit");
  vest.hitReflectChance = 100;
  assert.ok(shooter.checkReflect("chest") && shooter.checkReflect("groin") && !shooter.checkReflect("head"));

  // ---- sabres and energy swords: no parrying bullets, no blocking unlit ----
  Math.random = () => 0;
  const sabre = world.spawn<any>("/obj/item/melee/sabre", at(-2, 0));
  shooter.putInHands(sabre);
  const bullet = world.spawn<any>("/obj/item/projectile/bullet", null);
  assert.ok(shooter.checkShields(jedi, 0, "the punch", "melee"), "parries a blow");
  assert.ok(!shooter.checkShields(bullet, 0, "the bullet", "projectile"), "but not a bullet");
  shooter.dropItem(sabre);
  const esword = world.spawn<any>("/obj/item/melee/transforming/energy/sword", at(-2, 0));
  shooter.putInHands(esword);
  assert.ok(!shooter.checkShields(jedi, 0, "the punch", "melee"), "unlit, no block");
  esword.attackSelf(shooter);
  assert.ok(shooter.checkShields(jedi, 0, "the punch", "melee"), "lit, it blocks");
  Math.random = r;

  // ---- the fire axe wielded takes a window down in one ----
  const axeman = human(0, 2);
  const axe = world.spawn<any>("/obj/item/twohanded/fireaxe", at(0, 2));
  axeman.putInHands(axe);
  axe.attackSelf(axeman);
  assert.ok(axe.wielded && axe.force === 24 && axe.iconState === "fireaxe1");
  const window = world.spawn<any>("/obj/structure/window", at(1, 2));
  axe.afterAttack(window, axeman, true);
  assert.ok(window.destroyed, "smashed");
  axe.attackSelf(axeman);
  axeman.dropItem(axe);

  // ---- spears: a plasma glass tip, and a grenade for an explosive lance ----
  const smith = human(0, -2);
  const rod = world.spawn<any>("/obj/item/wirerod", at(0, -2));
  smith.putInHands(rod);
  const shard = world.spawn<any>("/obj/item/shard/plasma", at(0, -2));
  smith.putInHands(shard);
  rod.attackBy(shard, smith);
  const spear = smith.held.find((i: any) => i?.type === "/obj/item/twohanded/spear");
  assert.ok(spear && rod.destroyed && shard.destroyed, "a spear in hand");
  assert.ok(spear.forceWielded === 19 && spear.iconPrefix === "spearplasma" && spear.iconState === "spearplasma0", "plasma tipped");
  const lanceBase = world.spawn<any>("/obj/item/twohanded/spear", at(0, -2));
  const grenade = world.spawn<any>("/obj/item/grenade/chem_grenade", at(0, -2));
  lanceBase.checkParts([grenade]);
  const lance = at(0, -2).contents.find((c: any) => c.type === "/obj/item/twohanded/spear/explosive") as any;
  assert.ok(lance && lanceBase.destroyed && lance.explosive === grenade && grenade.loc === lance, "an explosive lance with the grenade on");
  assert.ok(lance.desc.includes(grenade.name));
  lance.qdel();
  smith.dropItem(spear);
  spear.qdel();

  // ---- the switchblade ----
  const blade = world.spawn<any>("/obj/item/switchblade", at(0, -2));
  blade.attackSelf(smith);
  assert.ok(blade.extended && blade.force === 20 && blade.sharpness === 1 && blade.iconState === "switchblade_ext");
  blade.attackSelf(smith);
  assert.ok(!blade.extended && blade.force === 3 && blade.sharpness === 0);

  // ---- the baseball bat knocks them back ----
  const batter = human(-1, 0);
  batter.dir = 4;
  const bat = world.spawn<any>("/obj/item/melee/baseball_bat", at(-1, 0));
  batter.putInHands(bat);
  const pitcher = human(0, 0);
  const before = pitcher.x;
  bat.attack(pitcher, batter);
  await wait(400);
  assert.ok(pitcher.x > before, "knocked back");
  // The metal one reflects
  const metal = world.spawn<any>("/obj/item/melee/baseball_bat/ablative", at(-1, 0));
  batter.dropItem(bat);
  batter.putInHands(metal);
  assert.ok(batter.checkReflect("head"));

  // ---- the flyswatter splats a cockroach ----
  const roach = world.spawn<any>("/mob/living/simple_animal/cockroach", at(-1, 1));
  const swatter = world.spawn<any>("/obj/item/melee/flyswatter", at(-1, 0));
  swatter.afterAttack(roach, batter, true);
  assert.ok((roach.stat === 2 || roach.destroyed) && at(-1, 1).contents.some((c: any) => c.type === "/obj/effect/decal/cleanable/insectguts"), "splat");

  // ---- the supermatter sword: harmless balanced, ravenous once handled ----
  const sword = world.spawn<any>("/obj/item/melee/supermatter_sword", at(1, -1));
  assert.ok(sword.shard && sword.balanced && !sword.shard.countdown, "a shard without a countdown");
  const floor = at(1, -1);
  sword.process();
  assert.ok(floor.isType("/turf/open/floor") && floor.contents.includes(sword), "balanced, it waits");
  const victim = world.spawn<any>("/mob/living/carbon/human", at(1, 0));
  sword.pickup(victim);
  assert.ok(!sword.balanced);
  const oldType = floor.type;
  sword.process();
  const newFloor = world.turfAt(floor.x, floor.y, floor.z) as any;
  assert.notEqual(newFloor.type, oldType, "it ate through the floor");
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(1, 1));
  sword.consumeEverything(crate);
  assert.ok(crate.destroyed, "dusted");
  sword.qdel();

  // ---- the roasting stick ----
  const cook = human(-3, -3);
  const stick = world.spawn<any>("/obj/item/melee/roastingstick", at(-3, -3));
  cook.putInHands(stick);
  stick.attackSelf(cook);
  assert.ok(stick.on && stick.iconState === "roastingstick_1" && stick.wClass === 4, "extended");
  const sausage = world.spawn<any>("/obj/item/reagent_containers/food/snacks/sausage", at(-3, -3));
  cook.putInHands(sausage);
  stick.attackBy(sausage, cook);
  assert.equal(stick.heldSausage, sausage, "on the stick");
  stick.attackSelf(cook);
  assert.ok(!stick.on && stick.iconState === "roastingstick_1", "it won't collapse with a sausage on, but thinks it's off");
  stick.attackSelf(cook);
  const bonfire = world.spawn<any>("/obj/structure/bonfire", at(-2, -3));
  stick.afterAttack(bonfire, cook, true);
  await wait(10);
  assert.ok(sausage.name.startsWith("bonfire-roasted") && sausage.desc.includes("cooked to perfection on a bonfire"), "roasted");

  // ---- ignition: a lit welder lights a candle, a fireplace wants fuel first ----
  const welder = world.spawn<any>("/obj/item/weldingtool", at(-3, -3));
  cook.dropItem(stick);
  cook.putInHands(welder);
  const candle = world.spawn<any>("/obj/item/candle", at(-3, -3));
  candle.attackBy(welder, cook);
  assert.ok(!candle.lit, "an unlit welder lights nothing");
  welder.attackSelf(cook);
  const fuel = welder.getFuel();
  candle.attackBy(welder, cook);
  assert.ok(candle.lit && candle.iconState === "candle1_lit" && welder.getFuel() < fuel, "lit, for a unit of fuel");
  candle.wax = 1;
  candle.process();
  assert.ok(candle.destroyed && at(-3, -3).contents.some((c: any) => c.type === "/obj/item/trash/candle"), "burnt down");
  const fireplace = world.spawn<any>("/obj/structure/fireplace", at(-3, -2));
  const said: string[] = [];
  cook.toChat = (m: string) => said.push(m);
  fireplace.attackBy(welder, cook);
  assert.ok(!fireplace.lit && said.some((m) => m.includes("needs some fuel")));
  fireplace.fuelAdded = 300;
  fireplace.attackBy(welder, cook);
  assert.ok(fireplace.lit, "lit");

  // ---- the Cabin's firepit does the opposite of what it's told ----
  const pit = world.spawn<any>("/obj/structure/firepit", at(-2, -2));
  assert.ok(!pit.active && pit.iconState === "firepit", "starts out dark");
  pit.attackBy(welder, cook);
  assert.ok(!pit.active, "lighting it leaves it dark");
  pit.extinguish();
  assert.ok(!pit.active, "nothing to put out");
  pit.active = true;
  pit.extinguish();
  assert.ok(pit.active && pit.iconState === "firepit-active", "putting it out lights it");

  // ---- an energy gun's laser lights a cigarette; a disabler only embarrasses ----
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", at(-3, -3));
  const cig = world.spawn<any>("/obj/item/clothing/mask/cigarette", at(-3, -3));
  const charge = gun.cell.charge;
  assert.ok(gun.ignitionEffect(cig, cook).includes("casually lights"), "a laser lights it");
  assert.ok(gun.cell.charge < charge, "for a shot's charge");
  const disabler = world.spawn<any>("/obj/item/gun/energy/disabler", at(-3, -3));
  assert.equal(disabler.ignitionEffect(cig, cook), "", "a disabler doesn't");
});
