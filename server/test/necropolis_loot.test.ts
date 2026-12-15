// The necropolis chests' loot (necropolis_chests.dm): the Rod of Asclepius's oath, the memento mori, the wisp lantern,
// the warp cubes, the paradox bags, the Book of Babel, the potion of flight, Jacob's ladder, the staff of lava and
// mayhem in a bottle, and the H.E.C.K. suit's spraycan paint
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("necropolis loot", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasStatus, statusEffects } = await import("../src/game/status_effects");
  const { Trait } = await import("../src/engine/traits");
  const { SEE_MOBS } = await import("../src/engine/mob");
  await bootGame();
  const free: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && t.area.isType("/area/hallway") && !t.density && !t.contents.some((c: any) => c.density)) free.push(t);
    if (free.length > 40) break;
  }
  const here = free[0];
  const tick = async () => new Promise((r) => setTimeout(r, 0));
  const spawnHuman = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.msgs = [] as string[];
    h.toChat = (m: string) => void h.msgs.push(m);
    h.doAfter = async () => true;
    return h;
  };

  // The Rod of Asclepius: four lines of the oath, then a pacifist with the rod stuck to the hand
  const doc = spawnHuman();
  const said: string[] = [];
  doc.say = (m: string) => void said.push(m);
  const rod = world.spawn<any>("/obj/item/rod_of_asclepius", here);
  doc.putInActiveHand(rod);
  rod.attackSelf(doc);
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(said.length, 4, "the whole oath is sworn");
  assert.ok(hasStatus(doc, "Hippocratic Oath"));
  assert.ok(doc.hasTrait(Trait.Pacifism));
  assert.ok(rod.activated && rod.iconState === "asclepius_active");
  assert.ok(!rod.canBeDropped?.() || rod.itemFlags & 2, "stuck to the hand");
  const s = statusEffects(doc).find((x) => x.def.id === "Hippocratic Oath")!;
  assert.equal(s.data.hand, doc.activeHand + 1, "the hand that holds it, counted from one");
  // A second rod is refused
  const rod2 = world.spawn<any>("/obj/item/rod_of_asclepius", here);
  doc.held[1 - doc.activeHand] = null;
  doc.putInHand(rod2, 1 - doc.activeHand);
  rod2.attackSelf(doc);
  await tick();
  assert.ok(doc.msgs.some((m: string) => m.includes("more than one rod")));
  // Its tick heals those around and grows the rod back when it's gone
  const hurt = spawnHuman();
  hurt.adjustBruteLoss(20);
  doc.held[doc.activeHand] = null;
  rod.qdel();
  s.def.tick!(s);
  assert.ok(hurt.getBruteLoss() <= 16.5, `healed: ${hurt.getBruteLoss()}`);
  assert.ok(doc.held[doc.activeHand]?.isType("/obj/item/rod_of_asclepius"), "the rod grew back");
  assert.ok(doc.msgs.some((m: string) => m.includes("grows back out of your arm")));

  // The memento mori: bound, no death; taken off, dust
  const mm = spawnHuman();
  const pendant = world.spawn<any>("/obj/item/clothing/neck/necklace/memento_mori", here);
  assert.ok(mm.equipToSlot(pendant, "neck"));
  assert.ok(mm.actions.some((a: any) => a.name === "Memento Mori"), "the neck slot gives the action");
  await pendant.memento(mm);
  assert.ok(mm.hasTrait(Trait.NoDeath));
  assert.equal(pendant.activeOwner, mm);
  assert.equal(pendant.iconState, "memento_mori_active");
  pendant.mori();
  assert.ok(mm.destroyed, "dusted");
  assert.equal(pendant.iconState, "memento_mori");

  // The wisp lantern: freed it orbits and gives the holder SEE_MOBS, returned it goes back in
  const seer = spawnHuman();
  const lantern = world.spawn<any>("/obj/item/wisp_lantern", here);
  assert.ok(lantern.wisp && lantern.wisp.loc === lantern);
  lantern.attackSelf(seer);
  assert.equal(lantern.wisp.orbiting, seer);
  assert.equal(lantern.iconState, "lantern");
  seer.updateSight();
  assert.ok(seer.sight & SEE_MOBS, "the wisp lends its sight");
  assert.ok(seer.msgs.some((m: string) => m.includes("enhances your vision")));
  lantern.attackSelf(seer);
  assert.equal(lantern.wisp.loc, lantern);
  assert.equal(lantern.iconState, "lantern-blue");
  assert.ok(seer.msgs.some((m: string) => m.includes("returns to normal")));

  // Warp cubes: the red makes its blue twin, and using one puts you by the other
  const red = world.spawn<any>("/obj/item/warp_cube/red", here);
  const blue = red.linked;
  assert.ok(blue && blue.linked === red && blue.isType("/obj/item/warp_cube") && !blue.isType("/obj/item/warp_cube/red"));
  blue.forceMove(free[10]);
  const traveller = spawnHuman();
  red.attackSelf(traveller);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(traveller.getTurf(), free[10], "warped to the twin");
  assert.ok(!red.teleporting && !blue.teleporting);
  const lone = world.spawn<any>("/obj/item/warp_cube", here);
  lone.attackSelf(traveller);
  assert.ok(traveller.msgs.some((m: string) => m.includes("fizzles uselessly")));

  // Paradox bags: what goes in one is in the other
  const redBag = world.spawn<any>("/obj/item/shared_storage/red", here);
  const blueBag = here.contents.find((c: any) => c.isType("/obj/item/shared_storage/blue")) as any;
  assert.ok(blueBag, "the red bag makes its blue twin");
  assert.equal(blueBag.storageMaster, redBag);
  const packer = spawnHuman();
  const thing = world.spawn<any>("/obj/item/pen", here);
  packer.putInActiveHand(thing);
  assert.ok(blueBag.storageInsert(thing, packer));
  assert.equal(thing.loc, redBag, "the item lands in the red bag");
  packer.putInActiveHand(blueBag);
  blueBag.openStorage(packer, true);
  assert.deepEqual(packer.storageView().items.map((i: any) => i.id), [thing.id], "and shows in the blue one");
  assert.ok(packer.canReach(thing), "from which it can be taken");
  blueBag.closeStorage(packer);
  blueBag.forceMove(here);
  assert.equal(redBag.storageSlots, 21);
  const orphan = world.spawn<any>("/obj/item/shared_storage/blue", here);
  await tick();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(orphan.destroyed, "a blue bag with no master is deleted");

  // The Book of Babel: every language, and ash
  const reader = spawnHuman();
  let omni = false;
  reader.grantAllLanguages = (o: boolean) => void (omni = o);
  const book = world.spawn<any>("/obj/item/book_of_babel", here);
  book.attackSelf(reader);
  assert.ok(omni && book.destroyed);
  assert.ok(reader.getTurf().contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/ash")));

  // The potion of flight: five units make a plain human an angel; less is a terrible aftertaste
  const potion = world.spawn<any>("/obj/item/reagent_containers/glass/bottle/potion/flight", here);
  assert.equal(potion.iconState, "potionflask");
  assert.ok(potion.reagents.has("/datum/reagent/flightpotion"));
  const { createReagent, ReagentMethod } = await import("../src/game/reagents/reagent");
  const flyer = spawnHuman();
  const R = createReagent("/datum/reagent/flightpotion");
  R.reactionMob(flyer, ReagentMethod.Ingest, 2, true);
  assert.ok(flyer.msgs.some((m: string) => m.includes("terrible aftertaste")));
  R.reactionMob(flyer, ReagentMethod.Ingest, 5, true);
  assert.equal(flyer.species.type, "/datum/species/angel", "wings burst out");
  potion.reagents.clear();
  potion.updateIcon();
  assert.equal(potion.iconState, "potionflask_empty");

  // Jacob's ladder: one on each level that isn't CentCom, reserved, Reebe or away, linked in a chain
  const climber = spawnHuman();
  const jl = world.spawn<any>("/obj/item/jacobs_ladder", here);
  jl.attackSelf(climber);
  const ladders = [...world.atoms.values()].filter((a: any) => a.isType("/obj/structure/ladder/unbreakable/jacob")) as any[];
  assert.ok(ladders.length >= 1 && jl.destroyed);
  for (let i = 1; i < ladders.length; i++) assert.equal(ladders[i].down, ladders[i - 1], "each one down to the last");

  // The staff of lava: floor to lava after the wait, lava back to basalt at once
  const caster = spawnHuman();
  caster.client = new Proxy({ viewRange: 7 } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  const staff = world.spawn<any>("/obj/item/lava_staff", here);
  caster.putInActiveHand(staff);
  const target = free[3];
  staff.afterAttack(target, caster, false);
  for (let i = 0; i < 5; i++) await tick();
  const lava = world.turfAt(target.x, target.y, target.z)!;
  assert.ok(lava.isType("/turf/open/lava/smooth"), `lava: ${lava.type}`);
  assert.ok(caster.msgs.length >= 0);
  staff.timer = 0;
  staff.afterAttack(lava, caster, false);
  for (let i = 0; i < 5; i++) await tick();
  assert.ok(world.turfAt(target.x, target.y, target.z)!.isType("/turf/open/floor/plating/asteroid/basalt"), "and back to basalt");
  assert.ok(staff.timer > world.time);
  // The cooldown holds it
  const before = world.turfAt(free[4].x, free[4].y, free[4].z)!.type;
  staff.afterAttack(free[4], caster, false);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(world.turfAt(free[4].x, free[4].y, free[4].z)!.type, before);

  // Mayhem: a bloodbath on every human in range, and the bottle is gone
  const frenzied = spawnHuman();
  const mayhem = world.spawn<any>("/obj/item/mayhem", here);
  mayhem.attackSelf(frenzied);
  assert.ok(mayhem.destroyed);
  assert.ok(frenzied.msgs.some((m: string) => m.includes("shatter the bottle")));

  // The H.E.C.K. suit takes spraycan paint
  const suit = world.spawn<any>("/obj/item/clothing/suit/space/hostile_environment", here);
  const can = world.spawn<any>("/obj/item/toy/crayon/spraycan", here);
  const painter = spawnHuman();
  can.isCapped = true;
  assert.equal(suit.attackBy(can, painter), true);
  assert.ok(painter.msgs.some((m: string) => m.includes("Take the cap off first")));
  can.isCapped = false;
  can.paintColor = "#00FF00";
  suit.attackBy(can, painter);
  assert.equal(suit.atomColours?.[3], "#00FF00", "painted");
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/space/hostile_environment", here);
  assert.ok(helmet.buildOverlays().some((o: any) => o.state === "hostile_env_glass"));
});
