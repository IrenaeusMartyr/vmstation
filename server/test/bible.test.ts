// Bibles (book.dm) and the chaplain's religion (chaplain.dm after_spawn): the chaplain founds the religion and gets a
// bible titled for it; the bible heals the faithful when it doesn't knock some sense out of them, refuses metal,
// can't heal its holder, sizzles in unholy hands, blesses water and purifies unholy water, and the syndicate tome
// makes its reader holy
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bible", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { religion, bibleCheck } = await import("../src/game/religion/religion");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  const human = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    mindOf(h);
    return h;
  };

  // The first chaplain founds the religion; their bible is titled for it
  const chaplain = human();
  chaplain.job = "Chaplain";
  (await import("../src/game/jobs")).equipRank(chaplain, "Chaplain", false, null);
  // the job's equipping may seat them at its spawn point
  chaplain.buckledTo?.unbuckleMob(chaplain);
  chaplain.forceMove(floor);
  assert.ok(mindOf(chaplain).isHoly, "the chaplain is holy");
  assert.equal(religion.name, "Christianity");
  assert.equal(religion.deity, "Space Jesus");
  assert.ok(["The Holy Bible", "The Dead Sea Scrolls"].includes(religion.bibleName!), "titled for the religion");
  const bible = world.spawn<any>("/obj/item/storage/book/bible", floor);
  chaplain.dropAllHeld?.();
  chaplain.putInHands(bible);
  assert.equal(bibleCheck(chaplain), bible, "held");

  // A second chaplain is an acolyte, with a null rod
  const acolyte = human();
  (await import("../src/game/jobs")).equipRank(acolyte, "Chaplain", false, null);
  assert.ok(acolyte.held.some((i: any) => i?.isType("/obj/item/nullrod")), "an acolyte's null rod");

  // Healing: a hurt human is healed or beaten; whatever happens, the chaplain can't heal themself
  const patient = human();
  patient.adjustBruteLoss(30);
  const before = patient.getBruteLoss();
  for (let i = 0; i < 10; i++) bible.attack(patient, chaplain);
  assert.ok(patient.getBruteLoss() < before, "healed at least once in ten tries");
  chaplain.adjustBruteLoss(20);
  const self = chaplain.getBruteLoss();
  bible.attack(chaplain, chaplain);
  assert.equal(chaplain.getBruteLoss(), self, "can't heal yourself");

  // In unholy hands it burns
  const heathen = human();
  heathen.putInHands(bible);
  const burn = heathen.getFireLoss();
  bible.attack(patient, heathen);
  assert.ok(heathen.getFireLoss() > burn, "the book sizzles");

  // Blessing water and purifying unholy water
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", floor);
  beaker.reagents.add("/datum/reagent/water", 10);
  beaker.reagents.add("/datum/reagent/fuel/unholywater", 5);
  bible.afterAttack(beaker, chaplain, true);
  assert.equal(beaker.reagents.amount("/datum/reagent/water/holywater"), 15, "all holy water now");
  assert.equal(beaker.reagents.amount("/datum/reagent/water"), 0);

  // The syndicate tome bites its first reader and makes them holy
  const reader = human();
  mindOf(reader).isHoly = false;
  const tome = world.spawn<any>("/obj/item/storage/book/bible/syndicate", floor);
  reader.putInHands(tome);
  tome.attackSelf(reader);
  assert.ok(mindOf(reader).isHoly, "holy now");
  assert.equal(tome.uses, 0, "used up");

  // The null rod: a holy person picks the round's holy weapon, which then sticks
  const rod = world.spawn<any>("/obj/item/nullrod", floor);
  chaplain.dropAllHeld?.();
  chaplain.putInHands(rod);
  rod.attackSelf(chaplain);
  assert.ok(rod.choices.has("god hand"), "the god hand is on offer");
  rod.pickTheme(chaplain, "god hand");
  assert.ok(rod.destroyed, "the old rod is gone");
  const hand = chaplain.held.find((i: any) => i?.isType("/obj/item/nullrod/godhand"));
  assert.ok(hand?.reskinned, "the god hand in hand");
  const { holyWeaponTypeHook } = await import("../src/game/religion/religion");
  assert.equal(holyWeaponTypeHook.get(), "/obj/item/nullrod/godhand", "the round's holy weapon");

  // Prayers carry the faith's icon to the admins, and the chaplain's the deity's name
  const { pray } = await import("../src/game/client_verbs");
  const heard: string[] = [];
  const admin: any = { isAdmin: () => true, prefs: { listenPrayers: true, soundPrayers: false }, toChat: (m: string) => heard.push(m), sendSound() {} };
  world.players.add(admin);
  chaplain.job = "Chaplain";
  pray(chaplain, "Deliver us a toolbox");
  world.players.delete(admin);
  assert.ok(heard[0].includes("data-state='kingyellow'") && heard[0].includes(`CHAPLAIN PRAYER (to ${religion.deity})`));

  // The armaments beacon only answers the holy, and drops one kit a round
  const beacon = world.spawn<any>("/obj/item/choice_beacon/holy", floor);
  const layman = human();
  mindOf(layman).isHoly = false;
  beacon.attackSelf(layman);
  const opened: string[] = [];
  chaplain.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => opened.push(w.id) };
  beacon.attackSelf(chaplain);
  chaplain.client = null;
  assert.equal(opened.length, 1, "the holy get the list");
  beacon.choose(chaplain, "Templar Kit");
  assert.ok(beacon.destroyed, "used up");

  // A banner heals and steadies its holder and nearby allies of its allegiance, then needs a minute
  const officer = human();
  const bystander = human();
  mindOf(officer).assignedRole = "Security Officer";
  mindOf(bystander).assignedRole = "Assistant";
  const flagbearer = human();
  const banner = world.spawn<any>("/obj/item/banner/security", floor);
  assert.deepEqual(banner.jobLoyalties, ["Security Officer", "Warden", "Detective", "Head of Security"], "loyalties from the original");
  flagbearer.putInHands(banner);
  for (const h of [officer, bystander, flagbearer]) h.adjustBruteLoss(30);
  banner.attackSelf(flagbearer);
  assert.equal(flagbearer.getBruteLoss(), 15, "the bearer is always inspired");
  assert.equal(officer.getBruteLoss(), 15, "security rallies");
  assert.equal(bystander.getBruteLoss(), 30, "not their banner");
  banner.attackSelf(flagbearer);
  assert.equal(flagbearer.getBruteLoss(), 15, "not inspired enough yet");
  const mundane = world.spawn<any>("/obj/item/banner/security/mundane", floor);
  flagbearer.dropAllHeld?.();
  flagbearer.putInHands(mundane);
  mundane.attackSelf(flagbearer);
  assert.equal(flagbearer.getBruteLoss(), 15, "a crafted banner is just a flag");
});
