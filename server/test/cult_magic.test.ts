// Blood magic (blood_magic.dm): preparing spells and the hand auras
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult blood magic", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeCultist } = await import("../src/game/antag/cult");
  const { carveSpell, magicOf, RUNELESS_MAX_BLOODCHARGE, MAX_BLOODCHARGE, BloodHand, corruptAirlock } = await import("../src/game/antag/cult_magic");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const a = world.spawn<any>("/mob/living/carbon/human", here);
  a.client = stub();
  a.doAfter = async () => true;
  makeCultist(a);
  assert.ok(a.actions.some((x: any) => x.name === "Prepare Blood Magic"), "prepare action granted");

  // Without a rune: one spell, and it costs blood
  const blood = a.bloodVolume;
  const stun = await carveSpell(a, "stun");
  assert.ok(stun, "stun prepared");
  assert.equal(a.bloodVolume, blood - 40);
  assert.equal(magicOf(a).spells.length, RUNELESS_MAX_BLOODCHARGE);
  assert.equal(await carveSpell(a, "emp"), null, "runeless limit");

  // An empower rune allows more, for less blood
  const empower = world.spawn<any>("/obj/effect/rune", at(1));
  empower.setup("empower");
  const before = a.bloodVolume;
  const shackles = await carveSpell(a, "shackles");
  assert.ok(shackles && a.bloodVolume === before - 8);
  await carveSpell(a, "veiling");
  await carveSpell(a, "manipulation");
  assert.equal(magicOf(a).spells.length, MAX_BLOODCHARGE);
  assert.equal(await carveSpell(a, "horror"), null, "rune limit");

  // Stun: charges the hand, paralyses and mutes a victim, costs the arm
  const v = world.spawn<any>("/mob/living/carbon/human", at(1));
  v.client = stub();
  stun!.activate();
  const hand = a.held.find((h: any) => h instanceof BloodHand);
  assert.ok(hand && hand.isType("/obj/item/melee/blood_magic/stun"), "stun aura in hand");
  assert.equal(a.dropItem(hand), false, "it won't come off");
  await hand.touch(v, a);
  assert.ok(v.paralyzedUntil > Date.now() && v.silent >= 6, "stunned and muted");
  assert.ok(hand.destroyed && !magicOf(a).spells.includes(stun!), "spent");
  assert.ok(a.getBruteLoss() >= 10, "it hurt");

  // Snuffing the aura saves the charges
  shackles!.activate();
  const cuffHand = a.held.find((h: any) => h instanceof BloodHand);
  shackles!.activate();
  assert.ok(cuffHand.destroyed && shackles!.charges === 4, "saved for later");
  shackles!.activate();
  const cuffHand2 = a.held.find((h: any) => h instanceof BloodHand);
  await cuffHand2.touch(v, a);
  assert.ok(v.handcuffed?.isType("/obj/item/restraints/handcuffs/energy/cult"), "shackled");
  assert.equal(shackles!.charges, 3);
  // They shatter when they come off
  const cuffs = v.handcuffed;
  v.unequip(cuffs);
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 5));
  const { Master } = await import("../src/controllers/master");
  for (let i = 0; i < 20; i++) Master.tick();
  assert.ok(cuffs.destroyed, "shattered");

  // Conceal Presence hides runes and brings them back
  const veil = magicOf(a).spells.find((s: any) => s.def.id === "veiling")!;
  veil.activate();
  assert.ok(empower.invisibility > 0, "hidden");
  veil.activate();
  assert.equal(empower.invisibility, 0, "revealed");
  assert.equal(veil.charges, 8);

  // Blood rites: drain a victim, heal a cultist
  const rites = magicOf(a).spells.find((s: any) => s.def.id === "manipulation")!;
  rites.activate();
  const ritesHand = a.held.find((h: any) => h instanceof BloodHand);
  // The stunned victim's blood is tainted by the stronger magic
  await ritesHand.touch(v, a);
  assert.equal(ritesHand.uses, 5, "tainted blood is no use");
  const donor = world.spawn<any>("/mob/living/carbon/human", at(1));
  donor.client = stub();
  const vb = donor.bloodVolume;
  await ritesHand.touch(donor, a);
  assert.equal(donor.bloodVolume, vb - 100);
  assert.equal(ritesHand.uses, 55, "drained fifty charges");
  const b = world.spawn<any>("/mob/living/carbon/human", at(2));
  b.client = stub();
  makeCultist(b);
  b.adjustBruteLoss(20);
  await ritesHand.touch(b, a);
  assert.equal(b.getBruteLoss(), 0, "healed");
  assert.equal(ritesHand.uses, 35);

  // Twisted construction: plasteel to runed metal, airlocks to cult airlocks
  const plasteel = world.spawn<any>("/obj/item/stack/sheet/plasteel", at(3), { amount: 10 });
  b.doAfter = async () => true;
  const tc = await carveSpell(b, "construction");
  tc!.activate();
  const twist = b.held.find((h: any) => h instanceof BloodHand);
  assert.ok(twist, "twisting aura");
  await twist.touch(plasteel, b);
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/item/stack/sheet/runed_metal") && c.amount === 10), "runed metal");
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(4));
  const cultDoor = corruptAirlock(door);
  assert.ok(cultDoor?.isType("/obj/machinery/door/airlock/cult/weak") && door.destroyed);
  assert.equal(cultDoor!.allowed(b), true, "cultists pass");
  assert.equal(cultDoor!.allowed(v), false, "others don't");
});
