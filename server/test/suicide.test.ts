// Suicide (client/verbs/suicide.dm): canSuicide's checks, the human verb with nothing in hand and with an item's
// suicide_act (two hundred damage of its type, a shameful failure), the brain remembering it, the tank's valve
// bursting a body over a thousand kilopascals, the jetpack's suffocation, a cyborg powering down with its MMI marked,
// a simple animal falling down, virtual reality refusing, the hand teleporter taking a head through a portal
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("suicide", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat, Intent } = await import("../src/engine/mob");
  const { prompts } = await import("../src/game/input");
  const { suicide } = await import("../src/game/mobs/suicide");
  const { R_IDEAL_GAS_EQUATION, T20C } = await import("../src/game/atmos/gas");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  prompts.alert = async () => "Yes";
  const spawnHuman = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    const said: string[] = [];
    h.toChat = (m: string) => said.push(m);
    h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {}, wingetInputText: async () => null };
    return { h, said };
  };
  const brainOf = (h: any) => h.contents.find((c: any) => c.isType("/obj/item/organ/brain"));

  // Nothing in hand: help intent picks a help message, and two hundred oxygen damage
  const { h: a, said: aSaid } = spawnHuman();
  a.intent = Intent.Help;
  await suicide(a);
  assert.equal(a.stat, Stat.Dead);
  assert.ok(a.suiciding);
  assert.ok(brainOf(a).suicided, "the brain remembers");
  assert.ok(aSaid.some((m) => /hugging|high-fiving|too high on life/.test(m)), "a help message");
  assert.ok(a.getOxyLoss() >= 200);
  // Dead already
  await suicide(a);
  assert.ok(aSaid.includes("<span class='warning'>You're already dead!</span>"));
  // Disarm intent's message is replaced by the last pick (the original's missing else)
  const { h: b, said: bSaid } = spawnHuman();
  b.intent = Intent.Disarm;
  await suicide(b);
  assert.ok(bSaid.some((m) => /bite|jamming|twisting|holding/.test(m)));

  // Unconscious can't
  const { h: c, said: cSaid } = spawnHuman();
  c.unconscious(100);
  c.updateStat?.();
  c.stat = Stat.Unconscious;
  await suicide(c);
  assert.ok(cSaid.includes("<span class='warning'>You need to be conscious to commit suicide!</span>"));
  assert.notEqual(c.stat, Stat.Dead);

  // A burnt-out flash: shame, and no suicide
  const { h: d, said: dSaid } = spawnHuman();
  const flash = world.spawn<any>("/obj/item/assembly/flash/handheld", floor);
  flash.burntOut = true;
  d.putInActiveHand(flash);
  await suicide(d);
  assert.notEqual(d.stat, Stat.Dead);
  assert.ok(!d.suiciding, "set back");
  assert.ok(d.getStaminaLoss() > 0);
  assert.ok(dSaid.some((m) => m.includes("but it's burnt out!")));

  // A low-pressure tank: two hundred brute
  const { h: e } = spawnHuman();
  e.putInActiveHand(world.spawn<any>("/obj/item/tank/internals/oxygen", floor));
  await suicide(e);
  assert.equal(e.stat, Stat.Dead);
  assert.ok(e.getBruteLoss() >= 200 && e.getBruteLoss() < 1000, "brute, no bursting");

  // Over a thousand kilopascals: things scattered, disfigured, and the body bursts
  const { h: f } = spawnHuman();
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", floor);
  f.equipToSlot(shoes, "shoes", true);
  const big = world.spawn<any>("/obj/item/tank/internals/oxygen/empty", floor);
  (await import("../src/controllers/subsystems")).SSobj.processing.delete(big);
  big.air.set("o2", (1100 * big.volume) / (R_IDEAL_GAS_EQUATION * T20C));
  f.putInActiveHand(big);
  await suicide(f);
  assert.ok(shoes.loc?.isTurf?.(), "the shoes scattered");
  assert.ok(f.hasTrait(Trait.Disfigured));
  // The thousand brute mostly lands on limbs that then fly off; what stays is capped on the chest
  assert.ok(f.getBruteLoss() >= 200);
  assert.equal(f.stat, Stat.Dead);
  assert.ok(![...f.bodyparts].some((p: any) => p.bodyZone === "head"), "the head flew off");

  // A jetpack: suffocation
  const { h: g, said: gSaid } = spawnHuman();
  g.putInActiveHand(world.spawn<any>("/obj/item/tank/jetpack/carbondioxide", floor));
  await suicide(g);
  assert.equal(g.stat, Stat.Dead);
  assert.ok(g.getOxyLoss() >= 200);
  assert.ok(gSaid.some((m) => m.includes("didn't read what that jetpack says!")));

  // A cyborg powers down; its MMI's brain and brain mob remember
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  const bSaid2: string[] = [];
  borg.toChat = (m: string) => bSaid2.push(m);
  borg.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {}, wingetInputText: async () => null };
  const mmi = world.spawn<any>("/obj/item/mmi", null);
  mmi.brain = world.spawn<any>("/obj/item/organ/brain", mmi);
  borg.mmi = mmi;
  await suicide(borg);
  assert.equal(borg.stat, Stat.Dead);
  assert.ok(mmi.brain.suicided);
  assert.ok(bSaid2.some((m) => m.includes("is powering down.")));

  // A simple animal
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", floor);
  await suicide(corgi);
  assert.equal(corgi.stat, Stat.Dead);
  assert.ok(corgi.suiciding);

  // Virtual reality refuses
  const vr = world.spawn<any>("/mob/living/carbon/human/virtual_reality", floor);
  vr.realName = vr.name = "Neo Anderson";
  const vrSaid: string[] = [];
  vr.toChat = (m: string) => vrSaid.push(m);
  await suicide(vr);
  assert.ok(vrSaid.includes("<span class='warning'>I'm sorry Neo, I'm afraid you can't do that.</span>"));
  assert.notEqual(vr.stat, Stat.Dead);

  // The hand teleporter takes the head through a weak portal to a random safe level
  const { getBodypart, BODY_ZONE_HEAD } = await import("../src/game/mobs/bodyparts");
  const { h: t } = spawnHuman();
  t.putInActiveHand(world.spawn<any>("/obj/item/hand_tele", floor));
  await suicide(t);
  assert.ok(t.suiciding);
  assert.ok(!getBodypart(t, BODY_ZONE_HEAD), "the head went through the portal");
  assert.equal(t.stat, Stat.Dead);
});
