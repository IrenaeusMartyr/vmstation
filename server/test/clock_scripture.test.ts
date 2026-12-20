// The scripture framework (clock_scripture.dm), the slab (clockwork_slab.dm) and the slab abilities (slab_abilities.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_LOBBY_SECONDS = "100000";

test("clockwork scripture", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { actionsOf } = await import("../src/game/action");
  const cc = await import("../src/game/antag/clockcult");
  const cs = await import("../src/game/antag/clock_scripture");
  const sc = await import("../src/game/antag/clock_scripts");
  const { recollectionText } = await import("../src/game/antag/clock_recollection");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const said: string[] = [];
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k === "clickIntercept" ? null : k in t ? t[k] : () => {}) });
    h.doAfter = async () => true;
    h.doMob = async () => true;
    h.userkey = `servant${dx}`;
    return h;
  };
  const heard = (text: string) => said.some((m) => m.includes(text));

  // Every piece of scripture reads its vars from the typetree, sorted by priority
  const all = cs.allScripture();
  const kindle = cs.scriptureInfo("/datum/clockwork_scripture/ranged_ability/kindle")!;
  assert.equal(kindle.name, "Kindle");
  assert.equal(kindle.powerCost, 125);
  assert.equal(kindle.primaryComponent, cc.BELLIGERENT_EYE);
  assert.deepEqual(kindle.invocations, ["Divinity, show them your light!"]);
  assert.equal(all.length, 22);
  assert.ok(all.every((s, i) => !i || all[i - 1].sortPriority <= s.sortPriority), "sorted");
  assert.equal(cs.scriptureInfo("/datum/clockwork_scripture/ranged_ability/linked_vanguard")!.tier, cs.SCRIPTURE_PERIPHERAL, "the cyborg scripture is peripheral");
  assert.equal(cs.scriptureInfo("/datum/clockwork_scripture/create_object/mania_motor")!.invokersRequired, 2);

  // A servant with a slab: the quickbinds come from the slab's type
  const s = human(0);
  s.toChat = (m: string) => said.push(m);
  assert.ok(cc.addServant(s, true));
  for (const x of [...s.held]) if (x) s.dropItem(x);
  const slab = world.spawn<any>("/obj/item/clockwork/slab", at(0));
  s.putInActiveHand(slab);
  assert.deepEqual(slab.quickbound, ["/datum/clockwork_scripture/abscond", "/datum/clockwork_scripture/ranged_ability/kindle", "/datum/clockwork_scripture/ranged_ability/hateful_manacles"]);
  assert.ok(s.actions.some((a: any) => a.name === "Kindle (2)" && a.desc === "Stuns and mutes a target from a short range."), "a button per binding");
  const borgSlab = world.spawn<any>("/obj/item/clockwork/slab/cyborg/medical", at(5));
  assert.equal(borgSlab.quickbound.length, 4);
  assert.equal(borgSlab.maximumQuickbound, 6);

  // Quickbinding asks where; binding the last one again removes it
  prompts.num = async () => 4;
  await slab.bind("/datum/clockwork_scripture/vanguard", s);
  assert.equal(slab.quickbound[3], "/datum/clockwork_scripture/vanguard");
  await slab.bind("/datum/clockwork_scripture/vanguard", s);
  assert.equal(slab.quickbound.length, 3, "unbound");
  await slab.bind("/datum/clockwork_scripture/ranged_ability/kindle", s);
  assert.equal(slab.quickbound[1], null, "the gap keeps the others in place");
  slab.quickbindToSlot("/datum/clockwork_scripture/ranged_ability/kindle", 2);

  // The slab's interface and its Recollection
  const ui = slab.uiData();
  assert.ok(ui.scripture.some((x: any) => x.type === "/datum/clockwork_scripture/abscond" && x.bound === "<b>1</b>" && x.required === "(5 W+ 95 W to bring pulled creature)"), JSON.stringify(ui.scripture[0]));
  assert.ok(!ui.scripture.some((x: any) => x.type.includes("linked_vanguard")), "no cyborg scripture in the list");
  assert.ok(recollectionText("Components").includes("Components &amp; Their Uses") || recollectionText("Components").includes("Components & Their Uses"));
  assert.ok(recollectionText("Nonsense").includes("404: Nonsense Not Found!"));

  // A locked tier can't be recited
  cc.clockState.power = 20000;
  cc.clockState.scriptUnlocked = false;
  assert.equal(await slab.reciteScripture("/datum/clockwork_scripture/create_object/replica_fabricator", s), false);
  assert.ok(heard("That scripture is not unlocked, and cannot be recited!"));
  cc.clockState.scriptUnlocked = true;

  // A failed channel refunds the power
  s.doAfter = async () => false;
  s.doMob = async () => false;
  const power = cc.clockState.power;
  await slab.reciteScripture("/datum/clockwork_scripture/create_object/replicant", s);
  assert.equal(cc.clockState.power, power, "refunded");
  assert.equal(slab.busy, null);
  s.doAfter = async () => true;
  s.doMob = async () => true;

  // Multiple invokers: a mania motor needs two servants
  cc.clockState.applicationUnlocked = true;
  said.length = 0;
  await slab.reciteScripture("/datum/clockwork_scripture/create_object/mania_motor", s);
  assert.ok(heard("There aren't enough non-mute servants nearby (1/2)!"));

  // Off the station it costs twice as much
  const scripture = cs.ClockworkScripture.make(cs.scriptureClass("/datum/clockwork_scripture/create_object/replicant")!, slab, s);
  const station = scripture.checkOffstationPenalty();
  assert.equal(station, false);
  // Nowhere at all counts as off the station
  const penalised = cs.ClockworkScripture.make(cs.scriptureClass("/datum/clockwork_scripture/create_object/replicant")!, slab, s);
  const getTurf = s.getTurf;
  s.getTurf = () => null;
  assert.equal(penalised.checkOffstationPenalty(), true);
  s.getTurf = getTurf;
  assert.equal(penalised.powerCost, 50, "doubled");
  assert.equal(penalised.channelTime, 2000);

  // Kindle: the next click fires a bolt of light
  const victim = human(2);
  const recital = slab.reciteScripture("/datum/clockwork_scripture/ranged_ability/kindle", s);
  for (let i = 0; i < 100 && !slab.slabAbility; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(slab.overlayState, "volt");
  assert.ok(slab.inhandOverlays("l").some((o: any) => o.state === "slab_volt"), "charged in hand");
  (s.nextClick = 0, s.clickOn(victim, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  await recital;
  assert.ok(heard("You release the light of Ratvar!"));
  assert.equal(slab.overlayState, null, "discharged");
  const bolt = world.spawn<any>("/obj/item/projectile/kindle", at(2));
  bolt.onHit(victim);
  assert.ok(hasStatus(victim, "kindle") && victim.paralyzedUntil > world.time, "blinded and knocked down");

  // Sentinel's Compromise: brute and burn become half as much toxin
  const ally = human(1);
  cc.addServant(ally, true);
  ally.adjustBruteLoss(20);
  ally.adjustFireLoss(10);
  const healing = slab.reciteScripture("/datum/clockwork_scripture/ranged_ability/sentinels_compromise", s);
  for (let i = 0; i < 100 && !slab.slabAbility?.rangedAbilityUser; i++) await new Promise((r) => setTimeout(r, 10));
  (s.nextClick = 0, s.clickOn(ally, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  await healing;
  assert.equal(ally.getBruteLoss() + ally.getFireLoss(), 0);
  assert.equal(ally.getToxLoss(), 15);

  // Clicking the slab cancels
  const cancelled = slab.reciteScripture("/datum/clockwork_scripture/ranged_ability/hateful_manacles", s);
  for (let i = 0; i < 100 && !slab.slabAbility?.rangedAbilityUser; i++) await new Promise((r) => setTimeout(r, 10));
  (s.nextClick = 0, s.clickOn(slab, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  assert.equal(await cancelled, true);
  assert.equal(slab.slabAbility.successful, false);

  // Clockwork Armaments: bound once, and a spear to call
  await slab.reciteScripture("/datum/clockwork_scripture/clockwork_armaments", s);
  const arms = actionsOf(s).find((a) => a instanceof sc.ClockworkArmamentsAction)!;
  assert.ok(arms && actionsOf(s).some((a) => a instanceof sc.CallSpearAction), "both buttons");
  said.length = 0;
  await slab.reciteScripture("/datum/clockwork_scripture/clockwork_armaments", s);
  assert.ok(heard("You have already bound a Ratvarian spear to yourself!"));
  arms.trigger();
  assert.equal(arms.isAvailable(), false, "cooling down");
  cc.removeServant(s, true);
  assert.ok(!actionsOf(s).some((a) => a instanceof sc.CallSpearAction), "gone with the faith");
});
