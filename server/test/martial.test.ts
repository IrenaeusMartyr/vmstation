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
  assert.ok(D.paralyzedUntil > Date.now(), "leg sweep knocks them down");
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
  const out = { deflect: false };
  world.events.emit("mobProjectileHit", A, world.spawn<any>("/obj/item/projectile/bullet", null), out);
  assert.ok(out.deflect, "carp deflects bullets");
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
  imp.spellType = "/obj/effect/proc_holder/spell/targeted/smoke";
  imp.implant(D, null, true);
  assert.ok(hasSpell(D, "/obj/effect/proc_holder/spell/targeted/smoke"), "spell implant granted the spell");
  // Krav implant toggles
  const kimp = world.spawn<any>("/obj/item/implant/krav_maga", null);
  kimp.implant(C, null, true);
  kimp.activate();
  assert.ok(M.martialArtOf(C) instanceof M.KravMaga);
  kimp.activate();
  assert.ok(M.martialArtOf(C) instanceof M.CloseQuartersCooking, "back to cooking");
});
