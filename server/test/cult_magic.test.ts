// Blood magic (blood_magic.dm): preparing spells as action datums, and the hand auras
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult blood magic", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { prompts } = await import("../src/game/input");
  const { actionsOf } = await import("../src/game/action");
  const { makeCultist } = await import("../src/game/antag/cult");
  const { narsieAct } = await import("../src/game/antag/narsie");
  const M = await import("../src/game/antag/cult_magic");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k === "clickIntercept" ? null : k in t ? t[k] : () => {}) }) as any;
  const a = world.spawn<any>("/mob/living/carbon/human", here);
  a.client = stub();
  a.doAfter = async () => true;
  a.doMob = async () => true;
  const said: string[] = [];
  a.toChat = (m: string) => said.push(m);
  const heard = (text: string) => said.some((m) => m.includes(text));
  makeCultist(a);
  const bm = actionsOf(a).find((x) => x instanceof M.BloodMagic) as InstanceType<typeof M.BloodMagic>;
  assert.ok(bm, "Prepare Blood Magic");
  let pick: string | null = null;
  prompts.choose = async (_u, _t, options) => (pick !== null && options.includes(pick) ? pick : null);
  const prepare = async (name: string) => {
    pick = name;
    return bm.prepare();
  };
  const handOf = (m: any) => m.held.find((h: any) => h instanceof M.BloodHand);

  // Without a rune: one spell, and it costs blood
  const blood = a.bloodVolume;
  const stun = (await prepare("Stun"))!;
  assert.ok(stun instanceof M.StunSpell && actionsOf(a).includes(stun), "a Stun button");
  assert.equal(a.bloodVolume, blood - 40);
  assert.ok(heard("Your wounds glow with power, you have prepared a Stun invocation!"));
  assert.equal(stun.desc, "Empowers your hand to stun and mute a victim on contact.<br>Deals <u>10 damage</u> to your arm per use.<br><b><u>Has 1 use remaining</u></b>.");
  assert.equal(await prepare("Electromagnetic Pulse"), null, "runeless limit");
  assert.ok(heard(`You cannot store more than ${M.RUNELESS_MAX_BLOODCHARGE} spells without an empowering rune! Pick a spell to remove.`));

  // An empower rune allows more, for less blood
  const empower = world.spawn<any>("/obj/effect/rune/empower", at(1));
  const before = a.bloodVolume;
  const shackles = (await prepare("Shadow Shackles"))!;
  assert.ok(shackles && a.bloodVolume === before - 8);
  const veil = (await prepare("Conceal Presence"))!;
  const rites = (await prepare("Blood Rites"))!;
  assert.equal(bm.spells.length, M.MAX_BLOODCHARGE);
  assert.equal(await prepare("Hallucinations"), null, "rune limit");

  // Stun: charges the hand, paralyses and mutes a victim, costs the arm
  const v = world.spawn<any>("/mob/living/carbon/human", at(1));
  v.client = stub();
  stun.trigger();
  const hand = handOf(a);
  assert.ok(hand?.isType("/obj/item/melee/blood_magic/stun"), "stun aura in hand");
  assert.ok(heard("Your wounds glow as you invoke the Stun."));
  assert.equal(a.dropItem(hand), false, "it won't come off");
  hand.preAttack(v, a);
  assert.ok(v.paralyzedUntil > Date.now() && v.silent >= 6 && v.cultslurring >= 15, "stunned, muted and slurring");
  assert.ok(hand.destroyed && !bm.spells.includes(stun) && !actionsOf(a).includes(stun), "spent");
  assert.ok(a.getBruteLoss() >= 10, "it hurt");

  // Snuffing the aura saves the charges
  shackles.trigger();
  const cuffHand = handOf(a);
  shackles.trigger();
  assert.ok(cuffHand.destroyed && shackles.charges === 4 && heard("You snuff out the spell, saving it for later."));
  shackles.trigger();
  await handOf(a).afterAttack(v, a, true);
  assert.ok(v.handcuffed?.isType("/obj/item/restraints/handcuffs/energy/cult"), "shackled");
  assert.equal(shackles.charges, 4, "the hand keeps the count");
  assert.equal(handOf(a).uses, 3);
  assert.ok(shackles.desc!.endsWith("<b><u>Has 3 uses remaining</u></b>."));
  shackles.trigger();
  assert.equal(shackles.charges, 3, "and gives it back");

  // Conceal Presence hides runes and brings them back
  veil.trigger();
  assert.ok(empower.invisibility > 0 && veil.name === "Reveal Runes", "hidden");
  veil.trigger();
  assert.ok(empower.invisibility === 0 && (veil as any).name === "Conceal Runes", "revealed");
  assert.equal(veil.charges, 8);

  // Blood rites: drain a victim, heal a cultist
  rites.trigger();
  const ritesHand = handOf(a);
  // The stunned victim's blood is tainted by the stronger magic
  ritesHand.afterAttack(v, a, true);
  assert.equal(ritesHand.uses, 5, "tainted blood is no use");
  const donor = world.spawn<any>("/mob/living/carbon/human", at(1));
  donor.client = stub();
  const vb = donor.bloodVolume;
  ritesHand.afterAttack(donor, a, true);
  assert.equal(donor.bloodVolume, vb - 100);
  assert.equal(ritesHand.uses, 55, "drained fifty charges");
  const b = world.spawn<any>("/mob/living/carbon/human", at(2));
  b.client = stub();
  b.doAfter = async () => true;
  b.doMob = async () => true;
  makeCultist(b);
  b.adjustBruteLoss(20);
  ritesHand.afterAttack(b, a, true);
  assert.equal(b.getBruteLoss(), 0, "healed");
  assert.equal(ritesHand.uses, 35);

  // Hallucinations: the next click curses a crewman, and the cult sees them sparkle
  const bm2 = actionsOf(b).find((x) => x instanceof M.BloodMagic) as InstanceType<typeof M.BloodMagic>;
  pick = "Hallucinations";
  const horror = (await bm2.prepare())!;
  horror.trigger();
  (b.nextClick = 0, b.clickOn(v, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  assert.ok(v.hallucination >= 120, "nightmares");
  assert.equal(horror.charges, 3);
  const sparkles = (viewer: any) => (game.viewerAppearance(viewer, v, v.appearance()).overlays ?? []).some((o: any) => o.state === "bloodsparkles");
  assert.ok(sparkles(a) && !sparkles(donor), "for the cult's eyes");
  horror.destroy();

  // Summon Equipment: a ritual dagger
  pick = "Summon Equipment";
  const equip = (await bm2.prepare()) as InstanceType<typeof M.EquipmentSpell>;
  pick = "Ritual Dagger";
  b.dropAllHeld();
  await equip.choose();
  assert.ok(b.held.some((h: any) => h?.isType("/obj/item/melee/cultblade/dagger")), "a dagger in hand");
  assert.ok(!actionsOf(b).includes(equip), "spent");

  // Twisted construction: plasteel to runed metal
  pick = "Twisted Construction";
  const tc = (await bm2.prepare())!;
  b.dropAllHeld();
  tc.trigger();
  const plasteel = world.spawn<any>("/obj/item/stack/sheet/plasteel", at(3), { amount: 10 });
  await handOf(b).afterAttack(plasteel, b, true);
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/item/stack/sheet/runed_metal") && c.amount === 10), "runed metal");

  // An airlock's narsie_act: a brittle cult airlock while the Geometer is away
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(4));
  narsieAct(door);
  const cultDoor = at(4).contents.find((c: any) => c.isType("/obj/machinery/door/airlock/cult/weak"));
  assert.ok(cultDoor && door.destroyed);
  assert.equal(cultDoor.allowed(b), true, "cultists pass");
  assert.equal(cultDoor.allowed(v), false, "others don't");

  // Holy water scours the prepared spells
  bm2.spells.length || (pick = "Stun", await bm2.prepare());
  b.reagents.add("/datum/reagent/water/holywater", 30);
  for (let i = 0; i < 3; i++) b.reagents.metabolize(b, false, false);
  assert.ok(!actionsOf(b).some((x) => x instanceof M.BloodSpell), "the blood rites falter");
});
