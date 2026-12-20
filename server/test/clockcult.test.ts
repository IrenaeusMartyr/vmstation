// The clockwork cult core (game/gamemodes/clock_cult, modules/antagonists/clockcult)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
// The test ticks the server fast; a short lobby would set up a new round (and reset the cult) halfway through
process.env.VMSTATION_LOBBY_SECONDS = "100000";

test("clockwork cult", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Master } = await import("../src/controllers/master");
  const cc = await import("../src/game/antag/clockcult");
  const slabs = await import("../src/game/antag/clock_slab");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k === "clickIntercept" ? null : k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const tick = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      if (i % 10 === 0) await new Promise((r) => setTimeout(r, 2));
    }
  };

  // Ratvarian is rot13 with flourishes, and reads back
  const r = cc.text2ratvar("Purge all untruths and honor Engine.");
  assert.notEqual(r, "Purge all untruths and honor Engine.");
  assert.equal(cc.ratvar2text(r).toLowerCase(), "purge all untruths and honor engine.");

  // Reebe loads on demand, with the Ark and the servant spawns
  const reebe = cc.loadReebe();
  assert.ok(reebe && cc.clockState.reebeZ === reebe.z, "Reebe loaded");
  assert.ok(cc.clockState.ark && cc.clockState.servantSpawns.length, "the Ark and somewhere to stand");

  // A servant, equipped
  const s = human(0, "servant");
  cc.equipServant(s);
  assert.ok(cc.addServant(s, true) && cc.isServant(s), "converted");
  const slab = [...s.contents, ...(s.slots.back?.contents ?? [])].find((x: any) => x instanceof slabs.ClockworkSlab) as any;
  assert.ok(slab, "they have a slab");
  assert.ok(s.actions.some((a: any) => a.id === "clock_hierophant"), "and the Hierophant Network");

  // The captain can't be converted
  const cap = human(4, "captain");
  cap.job = "Captain";
  assert.equal(cc.addServant(cap, true), false);

  // Power: capped, and the unlocks happen
  cc.adjustClockworkPower(30000);
  assert.ok(cc.clockState.scriptUnlocked && !cc.clockState.applicationUnlocked, "scripts unlock at 25 kW");
  cc.adjustClockworkPower(1e9);
  assert.equal(cc.clockState.power, cc.MAX_CLOCKWORK_POWER, "capped");

  // Reciting: a sigil of submission at their feet
  const hold = () => {
    if (!s.isHolding(slab)) {
      if (slab.loc !== s.getTurf()) s.unequip?.(slab, true);
      s.putInHands(slab);
    }
    s.activeHand = s.held.indexOf(slab);
  };
  hold();
  const before = cc.clockState.power;
  assert.ok(await slab.reciteScripture("/datum/clockwork_scripture/create_object/sigil_of_submission", s), "recited");
  const sigil = at(0).contents.find((c: any) => c instanceof slabs.SigilSubmission);
  assert.ok(sigil && cc.clockState.power === before - 125, "a sigil, paid for");

  // The sigil converts whoever stays on it (a servant is nearby)
  sigil.convertTime = 2;
  const victim = human(1, "victim");
  victim.forceMove(at(0));
  await sigil.sigilEffects(victim);
  assert.ok(cc.isServant(victim), "enlightened");
  assert.ok(cc.clockState.applicationUnlocked, "the first convert unlocks applications");
  cc.removeServant(victim, true);
  assert.ok(!cc.isServant(victim), "deconverted");

  // Transgression stuns and slows
  const trans = world.spawn<any>("/obj/effect/clockwork/sigil/transgression", at(2));
  const walker = human(3, "walker");
  trans.sigilEffects(walker);
  assert.ok(walker.stunnedUntil > world.time && hasStatus(walker, "belligerent") && trans.destroyed, "smitten");

  // Vanguard: stuns are absorbed, then a quarter of them land at the end
  hold();
  assert.ok(await slab.reciteScripture("/datum/clockwork_scripture/vanguard", s));
  assert.ok(hasStatus(s, "vanguard"));
  s.paralyze(100);
  assert.ok(s.paralyzedUntil <= world.time, "absorbed");
  const { removeStatus } = await import("../src/game/status_effects");
  removeStatus(s, "vanguard");
  assert.ok(s.paralyzedUntil > world.time, "the weight crashes down");
  s.paralyzedUntil = 0;
  s.updateMobility();

  // Hateful Manacles: the slab eats the next click
  hold();
  const cuffee = human(1, "cuffee");
  const recital = slab.reciteScripture("/datum/clockwork_scripture/ranged_ability/hateful_manacles", s);
  // Wait for the recital to charge the slab (slow under a loaded test run)
  for (let i = 0; i < 400 && slab.overlayState !== "hateful_manacles"; i++) await tick(1);
  assert.ok(s.checkClickIntercept({ button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }, cuffee), "the click was taken");
  assert.ok(await recital, "the ability finished");
  assert.ok(cuffee.handcuffed instanceof slabs.ClockworkManacles, "shackled");
  // They break when removed
  const cuffs = cuffee.handcuffed;
  cuffee.unequip(cuffs);
  await tick(3);
  assert.ok(cuffs.destroyed, "the manacles came apart");

  // Abscond: home to Reebe, once the slab has finished with the manacles
  for (let i = 0; i < 60 && slab.busy; i++) await passTime(50);
  hold();
  const fx: any[] = [];
  s.client = new Proxy({ sendFx: (f: any) => fx.push(f), clickIntercept: null, prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });
  assert.ok(await slab.reciteScripture("/datum/clockwork_scripture/abscond", s));
  assert.equal(s.z, cc.clockState.reebeZ, "back on Reebe");
  assert.deepEqual(fx.filter((f) => f.kind === "color").map((f) => f.colorSteps[1].ms), [5000, 2500], "purple over the recital, back on arrival");
  s.client = null;

  // The integration cog siphons an APC
  const apc = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.cell && a.cell.charge > 1000) as any;
  const cog = world.spawn<any>("/obj/item/clockwork/integration_cog", s.getTurf());
  s.doAfter = async () => true;
  s.doMob = async () => true;
  s.forceMove(apc.getTurf());
  for (const x of [...s.held]) if (x) s.dropItem(x);
  s.putInActiveHand(cog);
  await apc.attackBy(cog, s);
  assert.ok(apc.opened, "the cover lock sliced");
  await apc.attackBy(cog, s);
  assert.ok(slabs.apcHasCog(apc) && cog.loc === apc, "installed");
  cc.clockState.power = 0;
  cog.process();
  cog.process();
  assert.ok(cc.clockState.power > 0, "siphoning");

  // The Ark: countdown, activation, the rifts
  const ark = cc.clockState.ark!;
  ark.finalCountdown(100);
  assert.ok(cc.clockState.servantsActive && ark.secondsUntilActivation === 60);
  for (let i = 0; i < 60; i++) ark.second();
  assert.equal(ark.secondsUntilActivation, -1, "the countdown ran out");
  ark.letSlipTheDogs();
  assert.ok(ark.active, "activated");
  ark.gracePeriod = 0;
  ark.second();
  assert.ok(ark.progress > 0, "Ratvar is coming");

  // A rift sends the crew to the City of Cogs
  const rift = world.spawn<any>("/obj/effect/clockwork/city_of_cogs_rift", at(3));
  const crew = human(3, "crew");
  rift.beckon(crew);
  assert.equal(crew.z, cc.clockState.reebeZ, "through the rift");

  // Breaking the Ark ends it
  ark.qdel();
  assert.ok(!cc.clockState.ark, "the Ark has fallen");
  assert.ok(victim.stat !== Stat.Dead);
});
