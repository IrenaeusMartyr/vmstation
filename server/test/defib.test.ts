// Defibrillators (defib.dm) and the twohanded wield they use (twohanded.dm): the paddles out from a unit on the back,
// wielded with an offhand, a revive back to halfway between crit and dead, the buzzes that say why not, the suit in
// the way, the cooldown, the unpowered unit, the safety and what's under it, and the paddles snapping back
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("defibrillators", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent, Stat } = await import("../src/engine/mob");
  const { Offhand } = await import("../src/game/items/gear");
  const { Defibrillator } = await import("../src/game/medical/defib");
  const { setHeartattack, undergoingCardiacArrest } = await import("../src/game/medical/internal_organs/heart");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && free(t) && [1, 2, 4, 8].every((d) => free(t.getStep(d))));
  const doc = world.spawn<any>("/mob/living/carbon/human", here);
  doc.name = "Doc";
  const chat: string[] = [];
  doc.toChat = (m: string) => chat.push(m);
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  const seen: string[] = [];
  const watch = (m: any) => (m.visibleMessage = (msg: string) => seen.push(msg));
  watch(doc);
  const defib = world.spawn<any>("/obj/item/defibrillator/loaded", here);
  assert.ok(defib instanceof Defibrillator && defib.cell && defib.powered);
  assert.ok(defib.buildOverlays().some((o: any) => o.state === "defibunit-paddles"), "paddles on the unit");

  // In the hand, a hand on it says to wear it; on the back, the paddles come out and the button's there
  doc.putInHands(defib);
  defib.attackHand(doc);
  assert.ok(chat.at(-1)!.includes("Put the defibrillator on your back first!"));
  doc.dropItem(defib);
  doc.equipToSlot(defib, "back", true);
  assert.ok(doc.actions.some((a: any) => a.name === "Toggle Paddles"));
  defib.attackHand(doc);
  const paddles = defib.paddles!;
  assert.ok(doc.isHolding(paddles) && defib.on);

  // Unwielded, they won't; wielded, the other hand's taken
  const patient = world.spawn<any>("/mob/living/carbon/human", here);
  patient.name = "Patient";
  doc.zoneSelected = "chest";
  doc.intent = Intent.Help;
  await paddles.attack(patient, doc);
  assert.ok(chat.at(-1)!.includes("You need to wield the paddles in both hands"));
  paddles.attackSelf(doc);
  assert.ok(paddles.wielded && paddles.name === "defibrillator paddles (Wielded)");
  assert.ok(doc.getInactiveHeld() instanceof Offhand);

  // A living patient whose heart beats: nothing to do
  watch(patient);
  await paddles.attack(patient, doc);
  assert.ok(seen.at(-1)!.includes("buzzes: Patient is not in a valid state. Operation aborted."));

  // Dead: brought back, to halfway between crit and dead, and the unit recharges
  patient.adjustBruteLoss(60);
  patient.adjustOxyLoss(100);
  patient.death();
  assert.equal(patient.stat, Stat.Dead);
  const charge = defib.cell.charge;
  await paddles.attack(patient, doc);
  assert.ok(seen.some((m) => m.includes("pings: Resuscitation successful.")), seen.join("|"));
  assert.notEqual(patient.stat, Stat.Dead);
  assert.equal(Math.round(patient.health), -50);
  assert.equal(defib.cell.charge, charge - 1000);
  assert.ok(paddles.cooldown);
  await paddles.attack(patient, doc);
  assert.ok(chat.at(-1)!.includes("defibrillator is recharging!"));
  defib.finishCharging();
  assert.ok(!paddles.cooldown);

  // Too long dead, and a space suit in the way
  patient.death();
  patient.timeOfDeath = Date.now() - 901 * 1000;
  seen.length = 0;
  await paddles.attack(patient, doc);
  assert.ok(seen.some((m) => m.includes("Resuscitation failed - Body has decayed for too long.")));
  defib.finishCharging();
  const suit = world.spawn<any>("/obj/item/clothing/suit/space", here);
  patient.equipToSlot(suit, "wear_suit", true);
  const said: string[] = [];
  doc.audibleMessage = (m: string) => said.push(m);
  await paddles.attack(patient, doc);
  assert.ok(said.some((m) => m.includes("Patient's chest is obscured. Operation aborted.")));

  // A heart attack, restarted
  const living = world.spawn<any>("/mob/living/carbon/human", here);
  watch(living);
  setHeartattack(living, true);
  assert.ok(undergoingCardiacArrest(living));
  seen.length = 0;
  await paddles.attack(living, doc);
  assert.ok(seen.some((m) => m.includes("pings: Patient's heart is now beating again.")));
  assert.ok(!undergoingCardiacArrest(living));
  defib.finishCharging();

  // The safety: disarm intent does nothing until it's off, then stuns
  doc.intent = Intent.Disarm;
  await paddles.attack(living, doc);
  assert.equal(living.getStaminaLoss(), 0);
  defib.emagAct(doc);
  assert.ok(!defib.safety);
  await paddles.attack(living, doc);
  assert.ok(living.getStaminaLoss() > 0 && living.paralyzedUntil > 0, "stunned");
  defib.finishCharging();

  // Harm intent stops the heart
  doc.intent = Intent.Harm;
  await paddles.attack(living, doc);
  assert.ok(undergoingCardiacArrest(living), "a heart attack");
  defib.finishCharging();

  // Out of charge
  defib.cell.charge = 500;
  defib.updateIcon();
  assert.ok(!defib.powered);
  await paddles.attack(living, doc);
  assert.ok(seen.at(-1)!.includes("beeps: Unit is unpowered."));

  // Let go of, they snap back; the offhand goes with the grip
  doc.dropItem(paddles);
  assert.equal(paddles.loc, defib);
  assert.ok(!defib.on && !paddles.wielded);
  assert.ok(!doc.held.some((i: any) => i instanceof Offhand));
  assert.ok(chat.includes("<span class='notice'>The paddles snap back into the main unit.</span>"));

  // Walking off from a unit on the floor: out of the hands and back in
  doc.unequip(defib);
  defib.forceMove(here);
  doc.putInHands(paddles);
  doc.forceMove(here.getStep(4).getStep(4));
  assert.equal(paddles.loc, defib, "overextended");
  assert.ok(chat.some((m) => m.includes("paddles overextend and come out of your hands!")));

  // The screwdriver takes the cell out
  doc.forceMove(here);
  defib.attackBy(world.spawn<any>("/obj/item/screwdriver", here), doc);
  assert.equal(defib.cell, null);
  assert.ok(defib.buildOverlays().some((o: any) => o.state === "defibunit-nocell"));
});
