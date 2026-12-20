// Martial arts: krav gloves, carp scroll + deflect, CQC combo, boxing, the cook, the spell implant
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("martial arts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const M = await import("../src/game/combat/martial");
  const { Intent } = await import("../src/engine/mob");
  const { hasSpell } = await import("../src/game/spells/spell");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && t.getStep(4) && !t.getStep(4)!.isBlocked()) { floor = t; break; }
  }
  const A = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(A);
  const D = world.spawn<any>("/mob/living/carbon/human", floor.getStep(4));
  mindOf(D);
  A.doAfter = async () => true;
  A.doMob = async () => true;
  const fresh = () => { D.revive?.(true); D.bruteLoss = D.fireLoss = D.oxyLoss = D.staminaLoss = 0; D.paralyzedUntil = D.stunnedUntil = D.knockdownUntil = D.unconsciousUntil = 0; D.updateHealth?.(); };

  // Krav maga gloves teach while worn
  A.equipToSlot(world.spawn<any>("/obj/item/clothing/gloves/krav_maga/sec", floor), "gloves", true);
  world.events.emit("equipChanged", A);
  assert.ok(M.martialArtOf(A) instanceof M.KravMaga, "gloves taught krav maga");
  assert.ok(A.actions?.some?.((a: any) => a.id === "martial_neck_chop") ?? true);
  const art = M.martialArtOf(A)!;
  art.streak = "leg_sweep";
  A.intent = Intent.Harm;
  D.attackHand(A);
  assert.ok(D.paralyzedUntil > world.time, "leg sweep knocks them down");
  fresh();
  D.attackHand(A);
  assert.ok(D.getBruteLoss() >= 10, `krav punch hurts (${D.getBruteLoss()})`);
  const gloves = A.slots.gloves;
  A.unequip(gloves, true);
  world.events.emit("equipChanged", A);
  assert.equal(M.martialArtOf(A)!.id, "", "gloves off, krav forgotten: back to the default art");

  // The carp scroll
  const scroll = world.spawn<any>("/obj/item/book/granter/martial/carp", floor);
  A.putInHand(scroll, A.activeHand);
  await scroll.attackSelf(A);
  assert.ok(M.martialArtOf(A) instanceof M.SleepingCarp, "scroll taught sleeping carp");
  assert.equal(scroll.name, "empty scroll");
  // Carp won't be overridden by temporary arts
  assert.equal(new M.KravMaga().teach(A, true), false);
  // deflect
  const shot = world.spawn<any>("/obj/item/projectile/bullet", null);
  const before = A.getBruteLoss();
  assert.equal(A.bulletAct(shot, "chest"), "PIERCE", "carp deflects bullets");
  assert.ok(shot.firer === A && A.getBruteLoss() === before, "turned back, unhurt");
  // Wrist wrench: disarm disarm
  fresh();
  const knife = world.spawn<any>("/obj/item/kitchen/knife", floor);
  D.putInHand(knife, D.activeHand);
  A.intent = Intent.Disarm;
  D.attackHand(A);
  D.attackHand(A);
  assert.ok(!D.held.includes(knife), "wrist wrench made them drop it");

  // CQC block: throw mode + 75%
  const B = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(B);
  new M.CQC().teach(B);
  B.throwMode = true;
  let blocked = 0;
  for (let i = 0; i < 20; i++) { const o = { handled: false }; const hp = B.getBruteLoss(); world.events.emit("martialAttack", D, B, Intent.Harm, o); if (o.handled && B.getBruteLoss() === hp) blocked++; }
  assert.ok(blocked > 5, `cqc blocks punches in throw mode (${blocked}/20)`);

  // Boxing is stamina only
  const C = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(C);
  new M.Boxing().teach(C);
  fresh();
  C.intent = Intent.Harm;
  D.attackHand(C);
  assert.ok(D.getStaminaLoss() > 0 && D.getBruteLoss() === 0, "boxing does stamina damage");

  // The cook
  (await import("../src/game/jobs")).equipRank(C, "Cook", false, null);
  assert.ok(M.martialArtOf(C) instanceof M.CloseQuartersCooking, "the cook knows CQC");
  assert.equal(M.martialArtOf(C)!.canUse(C), !!C.getTurf().area.isType("/area/crew_quarters/kitchen"));

  // Spell implant (robeless)
  const imp = world.spawn<any>("/obj/item/implant/spell", null);
  imp.spell = (await import("../src/game/spells/spell")).createSpell("/obj/effect/proc_holder/spell/targeted/smoke");
  imp.implant(D, null, true);
  assert.ok(hasSpell(D, "/obj/effect/proc_holder/spell/targeted/smoke"), "spell implant granted the spell");
  // Krav implant toggles
  const kimp = world.spawn<any>("/obj/item/implant/krav_maga", null);
  kimp.implant(C, null, true);
  kimp.activate();
  assert.ok(M.martialArtOf(C) instanceof M.KravMaga);
  kimp.activate();
  assert.ok(M.martialArtOf(C) instanceof M.CloseQuartersCooking, "back to cooking");

  // The help verbs: CQC's own, the carp's, and wrestling's (a departure: the original gives its verb to nobody)
  const { runVerb } = await import("../src/game/verbs");
  const heard: string[] = [];
  const asPlayer = (mob: any) => ({ mob, toChat: (m: string) => heard.push(m), isMentor: () => false, checkRights: () => false }) as any;
  runVerb(asPlayer(C), "CQC_help", {});
  assert.equal(heard[0], "<b><i>You try to remember some of the basics of CQC.</i></b>", "the cook remembers the basics");
  heard.length = 0;
  runVerb(asPlayer(C), "sleeping_carp_help", {});
  assert.equal(heard.length, 0, "the cook knows no carp");
  runVerb(asPlayer(A), "sleeping_carp_help", {});
  assert.ok(heard[0].includes("teachings of the Sleeping Carp"), "the carp student recalls the teachings");
  heard.length = 0;
  runVerb(asPlayer(A), "wrestling_help", {});
  assert.equal(heard.length, 0, "no wrestling for the carp student");

  // basic_hit: a zero roll misses, a roll at the stun threshold knocks down
  const E = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(E);
  const pf = new M.PlasmaFist();
  pf.teach(E);
  fresh();
  const sp = E.species;
  const [lo, hi, thr] = [sp.punchdamagelow, sp.punchdamagehigh, sp.punchstunthreshold];
  sp.punchdamagelow = sp.punchdamagehigh = 0;
  assert.equal(pf.basicHit(E, D), false, "a zero roll misses");
  assert.equal(D.getBruteLoss(), 0);
  sp.punchdamagelow = sp.punchdamagehigh = thr;
  assert.equal(pf.basicHit(E, D), true);
  assert.ok(D.getBruteLoss() > 0 && D.knockdownUntil > world.time, "a hit at the threshold knocks them down");
  [sp.punchdamagelow, sp.punchdamagehigh] = [lo, hi];

  // The carp's grab is aggressive at once, dropping what they hold
  fresh();
  A.stopPulling();
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", floor);
  D.putInHand(toolbox, D.activeHand);
  A.intent = Intent.Grab;
  M.martialArtOf(A)!.resetStreak(null);
  D.attackHand(A);
  assert.equal(A.pulling, D);
  assert.equal(A.grabState, 1, "carp grab is aggressive");
  assert.ok(!D.held.includes(toolbox), "they dropped the toolbox");
  A.stopPulling();

  // A pacifist won't harm with an art either
  const { Trait } = await import("../src/engine/traits");
  fresh();
  E.traits.add(Trait.Pacifism, "test");
  E.intent = Intent.Harm;
  D.attackHand(E);
  assert.equal(D.getBruteLoss(), 0, "pacifist plasma fist does nothing");
  E.traits.delete(Trait.Pacifism, "test");

  // check_block: a braced CQC user blocks a weapon outright
  const blocker = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(blocker);
  new M.CQC().teach(blocker);
  blocker.throwMode = true;
  M.martialArtOf(blocker)!.blockChance = 100;
  const blade = world.spawn<any>("/obj/item/kitchen/knife", floor);
  blocker.attackedBy(blade, D);
  assert.equal(blocker.getBruteLoss(), 0, "the knife was blocked");

  // Wrestling: the buttons only set the next move, with their own words
  const W = world.spawn<any>("/mob/living/carbon/human", floor);
  mindOf(W);
  const wr = new M.Wrestling();
  wr.teach(W);
  const said: string[] = [];
  W.toChat = (m: string) => said.push(m);
  W.visibleMessage = (_o: string, self: string) => said.push(self);
  wr.stance(W, "slam");
  wr.stance(W, "slam");
  assert.equal(wr.streak, "slam", "pressing again doesn't clear it");
  assert.ok(said.includes("<b><i>Your next attack will be a BODY SLAM.</i></b>"));
  // A slam needs a cinch
  wr.streak = "slam";
  W.intent = Intent.Harm;
  fresh();
  D.attackHand(W);
  assert.ok(said.some((m) => m.includes("in a cinch!")), "no cinch, no slam");
});
