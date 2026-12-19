// Changelings (modules/antagonists/changeling): profiles, absorbing, the cellular emporium, transforming, stings,
// the hivemind, chemical regeneration, mutations, stasis and objectives
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("changeling", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const { prompts } = await import("../src/game/input");
  const { GRAB_KILL } = await import("../src/game/mobs/living");
  const L = await import("../src/game/antag/changeling");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density || t.contents.some((c: any) => c.density)) continue;
    const east = world.turfAt(t.x + 1, t.y, t.z);
    if (east && east.isType("/turf/open/floor") && !east.density && !east.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const human = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));
  const power = (ling: any, name: string) => ling.purchasedPowers.find((p: any) => p.name === name);

  // Becoming a changeling: an identity of their own, the free powers, and the emporium button
  const user = human("Alice Ling");
  const ling = L.makeChangeling(user)!;
  assert.ok(ling instanceof L.Changeling);
  assert.equal(L.lingOf(user), ling);
  assert.equal(ling.storedProfiles.length, 1, "the original identity");
  assert.equal(ling.firstProf?.name, "Alice Ling");
  assert.ok(power(ling, "Absorb DNA") && power(ling, "Transform") && power(ling, "Reviving Stasis"), "free powers");
  assert.ok(user.actions.some((a: any) => a.id === "cellular_emporium"), "emporium button");
  assert.ok(user.actions.some((a: any) => a.name === "Absorb DNA"), "power buttons");

  // Chemicals regenerate with Life()
  ling.chemCharges = 0;
  ling.regenerate(4);
  assert.equal(ling.chemCharges, 4);
  ling.chemCharges = 1000;
  ling.regenerate(1);
  assert.equal(ling.chemCharges, ling.chemStorage, "capped by storage");

  // Absorbing needs a kill grab
  const victim = human("Bob Victim");
  mindOf(victim);
  victim.sayLog = ["hello there", "the password is swordfish"];
  const absorb = power(ling, "Absorb DNA");
  await absorb.tryToSting(user, null);
  assert.ok(said(user, "We must be grabbing a creature"), "absorbing needs a grab");
  user.startPulling(victim);
  user.grabState = 1;
  await absorb.tryToSting(user, null);
  assert.ok(said(user, "tighter grip"), "absorbing needs a tighter grip");
  user.grabState = GRAB_KILL;
  const charges = ling.chemCharges;
  await absorb.tryToSting(user, null);
  assert.equal(ling.storedProfiles.length, 2, "the victim's identity");
  assert.equal(ling.trueAbsorbs, 1);
  assert.equal(ling.absorbedCount, 2);
  assert.ok(ling.canRespec, "absorbing allows readapting");
  assert.equal(victim.stat, Stat.Dead, "the victim dies");
  assert.ok(victim.hasTrait(Trait.Husk) && victim.hasTrait(Trait.BadDna), "and is drained");
  assert.ok(ling.antagMemory.includes("swordfish"), "their speech is remembered");
  assert.equal(ling.chemCharges, Math.min(charges + 10, ling.chemStorage) - absorb.chemicalCost);
  assert.ok(!ling.canAbsorbDna(victim, false), "a husk can't be absorbed again");
  user.stopPulling?.();

  // The emporium: evolving, refusing what can't be afforded, and readapting
  const points = ling.geneticPoints;
  ling.purchasePower("Arm Blade");
  assert.ok(power(ling, "Arm Blade"), "bought the arm blade");
  assert.equal(ling.geneticPoints, points - power(ling, "Arm Blade").dnaCost);
  ling.purchasePower("Arm Blade");
  assert.ok(said(user, "We have already evolved this ability"));
  ling.geneticPoints = 0;
  ling.purchasePower("Mute Sting");
  assert.ok(said(user, "capacity for abilities"), "no points left");
  assert.ok(!power(ling, "Mute Sting"));
  assert.ok(ling.readapt(), "readapted");
  assert.ok(!power(ling, "Arm Blade"), "the evolutions are gone");
  assert.ok(power(ling, "Absorb DNA"), "the free powers stay");
  assert.equal(ling.geneticPoints, 10, "the points are refunded");
  assert.ok(!ling.canRespec && !ling.readapt(), "only once per absorption");

  // The arm blade grows and goes back
  ling.purchasePower("Arm Blade");
  const armBlade = power(ling, "Arm Blade");
  ling.chemCharges = 100;
  await armBlade.tryToSting(user, null);
  const blade = user.getActiveHeld();
  assert.ok(blade?.isType("/obj/item/melee/arm_blade"), "an arm blade in hand");
  assert.ok(!user.dropItem(blade) || blade.destroyed, "it can't be dropped");
  await armBlade.tryToSting(user, null);
  assert.ok(blade.destroyed, "retracted");

  // Transforming into the absorbed identity
  const origChoose = prompts.choose;
  prompts.choose = (async (_m: any, _t: string, options: string[]) => options.find((o) => o === "Bob Victim") ?? null) as any;
  ling.chemCharges = 100;
  await power(ling, "Transform").tryToSting(user, null);
  assert.equal(user.realName, "Bob Victim", "transformed");
  assert.ok(L.sameDna(L.dnaOf(user), ling.getDna("Bob Victim")!.dna), "with their DNA");
  prompts.choose = origChoose;

  // Stings: prepared with the button, delivered by clicking someone nearby
  ling.geneticPoints = 10;
  ling.purchasePower("Mute Sting");
  const mute = power(ling, "Mute Sting");
  const target = human("Carol Target");
  target.forceMove(world.turfAt(floor.x + 1, floor.y, floor.z));
  mute.use(user);
  assert.equal(ling.chosenSting, mute, "prepared");
  ling.chemCharges = 100;
  user.altClickOn(target);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(target.silent >= 30, "muted");
  assert.equal(ling.chemCharges, 100 - mute.chemicalCost);
  assert.ok(said(user, "We stealthily sting Carol Target"));
  mute.use(user);
  assert.equal(ling.chosenSting, null, "put away");

  ling.purchasePower("Cryogenic Sting");
  const cryo = power(ling, "Cryogenic Sting");
  ling.chosenSting = cryo;
  await cryo.tryToSting(user, target);
  assert.ok(target.reagents.has("/datum/reagent/consumable/frostoil"), "frost oil injected");

  // The DNA extraction sting adds a profile without killing
  ling.purchasePower("Extract DNA Sting");
  const extract = power(ling, "Extract DNA Sting");
  ling.chosenSting = extract;
  await extract.tryToSting(user, target);
  assert.ok(ling.getDna("Carol Target"), "extracted their DNA");
  assert.notEqual(target.stat, Stat.Dead);

  // A sting out of range fails
  const farTurf = world.turfAt(floor.x + 10, floor.y, floor.z);
  if (farTurf) {
    const far = human("Dan Far");
    far.forceMove(farTurf);
    ling.chosenSting = mute;
    ling.chemCharges = 100;
    await mute.tryToSting(user, far);
    assert.equal(far.silent, 0, "out of sting range");
  }

  // Hivemind: changelings with Hivemind Communication hear each other, outsiders don't
  const other = human("Eve Ling");
  const ling2 = L.makeChangeling(other)!;
  assert.notEqual(ling.changelingID, ling2.changelingID, "distinct hivemind names");
  ling.changelingSpeak = true;
  ling2.changelingSpeak = true;
  assert.equal(L.lingcheck(user), L.LingHive.Ling);
  assert.equal(L.lingcheck(target), L.LingHive.None);
  const fakePlayers = [user, other, target].map((mob) => ({ mob }) as any);
  for (const p of fakePlayers) world.players.add(p);
  L.hivemindSay(user, "we are many");
  assert.ok(said(other, "we are many"), "heard in the hivemind");
  assert.ok(!said(target, "we are many"), "outsiders hear nothing");
  for (const p of fakePlayers) world.players.delete(p);

  // Reviving stasis: playing dead, with no evolving meanwhile
  ling.chemCharges = 100;
  const stasis = power(ling, "Reviving Stasis");
  const origAlert = prompts.alert;
  prompts.alert = (async () => "Yes") as any;
  await stasis.tryToSting(user, null);
  prompts.alert = origAlert;
  assert.ok(user.hasTrait(Trait.DeathComa), "in stasis");
  ling.geneticPoints = 10;
  ling.purchasePower("Fleshmend");
  assert.ok(said(user, "lack the energy to evolve new abilities right now"), "no evolving in stasis");
  assert.ok(!power(ling, "Fleshmend"));
  user.cureFakedeath("changeling");

  // The absorb objective: the first changeling was alone, so it was given the plain genome goal
  const absorbObj = ling.objectives.find((O: any) => O.name === "absorb") as any;
  assert.ok(absorbObj, "an absorb objective");
  absorbObj.targetAmount = ling.absorbedCount;
  assert.ok(absorbObj.checkCompletion(), "absorbed enough");
  absorbObj.targetAmount = ling.absorbedCount + 1;
  assert.ok(!absorbObj.checkCompletion(), "not yet");
});
