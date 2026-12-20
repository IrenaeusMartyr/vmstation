// The butchering and jousting components against butchering.dm and jousting.dm: carving up the dead on harm intent
// with anything sharp, the per-type speeds and yields, the bonus and failure rolls, guaranteed results, organs pulled
// from carbons, the chainsaw and mech drill switching it on and off, and a mounted spear charge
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

test("butchering and jousting", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { getButchering } = await import("../src/game/components/butchering");
  const { getJousting } = await import("../src/game/components/jousting");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z) as any;
  const count = (T: any, p: string) => T.contents.filter((a: any) => a.isType(p) && !a.destroyed).length;
  const clear = () => {
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) for (const a of [...at(dx, dy).contents]) if (!a.isMob?.() || a.stat === 2) a.qdel();
  };
  const r = Math.random;
  const butcher = world.spawn<any>("/mob/living/carbon/human", at(0, 0));
  butcher.doAfter = async () => true;
  butcher.doMob = async () => true;

  // ---- the components each type gets ----
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(0, 0));
  const kb = getButchering(knife)!;
  assert.deepEqual([kb.speed, kb.effectiveness, kb.bonusModifier], [80 - knife.force, 100, knife.force - 10], "the knife's by its force");
  const saw = world.spawn<any>("/obj/item/circular_saw", null);
  assert.deepEqual([getButchering(saw)!.speed, getButchering(saw)!.bonusModifier, getButchering(saw)!.butcherSound], [40 * saw.toolspeed, 5, "sound/weapons/circsawhit.ogg"], "the saw's own");
  const glass = world.spawn<any>("/obj/item/shard", null);
  assert.equal(getButchering(glass)!.effectiveness, 65, "a glass shard is poor at it");
  assert.equal(getButchering(world.spawn<any>("/obj/item/toolbox/mechanical", null)), null, "nothing blunt gets one");
  // The switchblade starts folded, blunt, so it never gets one at all
  const blade = world.spawn<any>("/obj/item/switchblade", null);
  blade.attackSelf(butcher);
  assert.ok(blade.sharpness && !getButchering(blade), "the switchblade never butchers");

  // ---- carving a dead corgi with the knife on harm intent ----
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(1, 0));
  butcher.putInHands(knife);
  butcher.intent = Intent.Help;
  corgi.death();
  Math.random = () => 0;
  knife.attack(corgi, butcher);
  await wait(20);
  assert.ok(!corgi.destroyed, "not on help intent");
  butcher.intent = Intent.Harm;
  knife.attack(corgi, butcher);
  await wait(50);
  Math.random = r;
  assert.ok(corgi.destroyed, "gibbed");
  assert.equal(count(at(1, 0), "/obj/item/reagent_containers/food/snacks/meat/slab/corgi"), 3, "every slab, and only once");
  assert.equal(count(at(1, 0), "/obj/item/stack/sheet/animalhide/corgi"), 1, "the hide");
  assert.equal(count(at(1, 0), "/obj/item/bodypart"), 0, "gibbed without its limbs");
  clear();

  // ---- a living one is just stabbed ----
  const corgi2 = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(1, 0));
  const hp = corgi2.health;
  knife.attack(corgi2, butcher);
  await wait(20);
  assert.ok(!corgi2.destroyed && corgi2.health < hp, "the living are only hurt");
  corgi2.qdel();

  // ---- a monkey and a glass shard: every roll fails, but the body still bursts and keeps its organs ----
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(1, 0));
  monkey.death();
  butcher.dropItem(knife);
  butcher.putInHands(glass);
  Math.random = () => 0.99;
  glass.attack(monkey, butcher);
  await wait(50);
  Math.random = r;
  assert.ok(monkey.destroyed, "gibbed");
  assert.equal(count(at(1, 0), "/obj/item/reagent_containers/food/snacks/meat/slab/monkey"), 0, "it failed to harvest any of the meat");
  clear();

  // A monkey pulls out about half its organs: at zero, all of them come out
  const monkey2 = world.spawn<any>("/mob/living/carbon/monkey", at(1, 0));
  monkey2.death();
  Math.random = () => 0;
  getButchering(glass)!.butcher(butcher, monkey2);
  Math.random = r;
  assert.equal(count(at(1, 0), "/obj/item/reagent_containers/food/snacks/meat/slab/monkey"), 5, "all the meat");
  assert.ok(count(at(1, 0), "/obj/item/organ/heart") >= 1, "its heart pulled out");
  clear();

  // ---- bonus and guaranteed results: a scythe on a dead goliath ----
  const goliath = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/goliath/beast", at(1, 0));
  goliath.death();
  const scythe = world.spawn<any>("/obj/item/scythe", null);
  const sb = getButchering(scythe)!;
  assert.deepEqual([sb.speed, sb.effectiveness], [90, 105], "the scythe's");
  Math.random = () => 0;
  sb.butcher(butcher, goliath);
  Math.random = r;
  // 105% gives a 5% bonus chance, which a zero roll always wins: two of each piece
  assert.equal(count(at(1, 0), "/obj/item/reagent_containers/food/snacks/meat/slab/goliath"), 4, "doubled meat");
  assert.equal(count(at(1, 0), "/obj/item/stack/sheet/animalhide/goliath_hide"), 1, "the guaranteed hide");
  clear();

  // ---- the chainsaw only while it runs ----
  const chainsaw = world.spawn<any>("/obj/item/twohanded/required/chainsaw", null);
  assert.ok(!getButchering(chainsaw)!.butcheringEnabled, "off");
  chainsaw.attackSelf(butcher);
  assert.ok(getButchering(chainsaw)!.butcheringEnabled, "running");
  // ---- the mech drill while attached ----
  const drill = world.spawn<any>("/obj/item/mecha_parts/mecha_equipment/drill", null);
  assert.ok(getButchering(drill) && !getButchering(drill)!.butcheringEnabled && getButchering(drill)!.speed === 5000, "detached, disabled");
  const ripley = world.spawn<any>("/obj/mecha/working/ripley", at(-2, -2));
  drill.attach(ripley);
  assert.ok(getButchering(drill)!.butcheringEnabled, "attached");
  drill.detach();
  assert.ok(!getButchering(drill)!.butcheringEnabled, "detached again");
  ripley.qdel();

  // ---- jousting: three tiles east on a mount, then a lance into someone sitting just ahead ----
  const mount = world.spawn<any>("/mob/living/simple_animal/cow", at(-3, 1));
  const knight = world.spawn<any>("/mob/living/carbon/human", at(-3, 1));
  knight.buckledTo = mount;
  mount.buckledMobs.push(knight);
  const spear = world.spawn<any>("/obj/item/twohanded/spear", null);
  knight.putInHands(spear);
  const joust = getJousting(spear)!;
  assert.equal(joust.currentHolder, knight, "registered on the holder");
  for (let i = 0; i < 3; i++) {
    mount.nextMove = 0;
    mount.lastMove = 0;
    mount.step(4);
  }
  assert.equal(knight.getTurf(), at(0, 1), "rode three tiles");
  assert.equal(joust.currentTileCharge, 3, "three tiles of charge");
  const chair = world.spawn<any>("/obj/structure/chair", at(1, 1));
  const victim = world.spawn<any>("/mob/living/carbon/human", at(1, 1));
  victim.buckledTo = chair;
  chair.buckledMobs.push(victim);
  knight.intent = Intent.Harm;
  knight.zoneSelected = "chest";
  Math.random = () => 0;
  joust.onAttack(victim, knight);
  Math.random = r;
  assert.equal(victim.getBruteLoss(), 6, "two per tile");
  assert.ok(!victim.buckledTo && !chair.buckledMobs.includes(victim), "knocked off the chair");
  assert.ok(victim.paralyzedUntil > world.time, "and down");
  // Turning loses the charge, and dropping it stops the count
  mount.step(1);
  assert.equal(joust.currentTileCharge, 1, "a new direction starts over");
  knight.dropItem(spear);
  assert.equal(joust.currentHolder, null, "dropped");
});
