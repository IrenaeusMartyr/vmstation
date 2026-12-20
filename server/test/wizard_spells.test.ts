// The spell framework and the wizard's spells: casting rules (robes, recharge, refunds), blind, instant summons, force
// wall, the traps, flesh to stone, soul tap, summon guns, bind soul, knock, smoke and stop time; the spellbook's
// purchases, improvements and refunds; Summon Events and a few wizard events
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
const SPELL = "/obj/effect/proc_holder/spell";
const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("wizard spells", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const S = await import("../src/game/spells/spell");
  const learn = (m: any, path: string) => {
    const sp = S.createSpell(`${SPELL}/${path}`);
    S.mindAddSpell(m, sp);
    return sp as any;
  };
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = -2; i <= 2 && ok; i++) for (let j = -2; j <= 2 && ok; j++) {
      const n = world.turfAt(t.x + i, t.y + j, t.z) as any;
      if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false;
    }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor, "an open room");
  const at = (dx: number, dy: number) => world.turfAt(floor.x + dx, floor.y + dy, floor.z) as any;
  const wiz = world.spawn<any>("/mob/living/carbon/human", floor);
  wiz.doAfter = async () => true;
  wiz.doMob = async () => true;
  const foe = world.spawn<any>("/mob/living/carbon/human", at(1, 0));

  // The casting rules: robe and hat, then a recharge
  const mm = learn(wiz, "targeted/projectile/magic_missile");
  assert.ok(wiz.actions.some((a: any) => a.id === mm.action.id), "an action button");
  assert.equal(mm.castCheck(false, wiz), false, "no robe, no magic");
  wiz.equipToSlot(world.spawn<any>("/obj/item/clothing/suit/wizrobe", floor), "wear_suit", true);
  wiz.equipToSlot(world.spawn<any>("/obj/item/clothing/head/wizard", floor), "head", true);
  assert.equal(mm.castCheck(false, wiz), true, "robed up");
  assert.equal(mm.chargeCounter, 0, "recharging");
  assert.equal(mm.canCast(wiz), false, "and the button shows it");
  mm.revertCast(wiz);
  assert.equal(mm.chargeCounter, mm.chargeMax, "refunded");

  // Blind: the inflict and the mutation together
  const blind = learn(wiz, "targeted/trigger/blind");
  blind.perform([foe], true, wiz);
  assert.ok(foe.eyeBlind > 0, "blinded");

  // Instant summons: mark, drop, recall
  const summons = learn(wiz, "targeted/summonitem");
  const pen = world.spawn<any>("/obj/item/pen", floor);
  wiz.putInHand(pen, wiz.activeHand);
  summons.cast([wiz], wiz);
  assert.equal(summons.markedItem, pen, "marked");
  assert.match(summons.name, /^Recall /);
  wiz.unequip(pen, true);
  pen.forceMove(world.level(world.stationZ)!.turfs.find((t: any) => t && t !== floor && t.isType("/turf/open/floor")));
  summons.cast([wiz], wiz);
  assert.ok(wiz.held.includes(pen), "recalled to hand");

  // Force wall: blocks everyone but the wizard
  learn(wiz, "targeted/forcewall").cast([wiz], wiz);
  const wall = floor.contents.find((c: any) => c.type === "/obj/effect/forcefield/wizard");
  assert.ok(wall, "a wall");
  assert.equal(wall.canPass(wiz), true);
  assert.equal(wall.canPass(foe), false);
  for (const T of world.turfsInRange(floor, 1)) for (const c of [...(T as any).contents]) if (c.type === "/obj/effect/forcefield/wizard") c.qdel();

  // The traps: the caster is immune
  const traps = learn(wiz, "aoe_turf/conjure/the_traps");
  traps.chooseTargets(wiz);
  const trap = [...world.turfsInRange(floor, 3)].flatMap((t: any) => t.contents).find((c: any) => c.isType?.("/obj/structure/trap"));
  assert.ok(trap, "traps summoned");
  trap.crossed(wiz);
  assert.equal(trap.charges, 1, "the caster doesn't set them off");
  trap.crossed(foe);
  assert.equal(trap.charges, 0, "the foe does");

  // Knock
  const door = world.level(world.stationZ)!.turfs.flatMap((t: any) => t?.contents ?? []).find((c: any) => c.isType?.("/obj/machinery/door/airlock") && !c.locked) as any;
  if (door) {
    const knocker = world.spawn<any>("/mob/living/carbon/human", door.getTurf());
    learn(knocker, "aoe_turf/knock").chooseTargets(knocker);
    await sleep(1500);
    assert.ok(!door.density, "the door opens");
    knocker.qdel();
  }

  // Smoke: a real spreading smoke
  const smoke = learn(wiz, "targeted/smoke");
  smoke.perform([wiz], true, wiz);
  assert.ok([...world.turfsInRange(floor, 2)].some((t: any) => t.contents.some((c: any) => c.isType?.("/obj/effect/particle_effect/smoke/bad"))), "bad smoke spreads");
});

test("more wizard spells", async () => {
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/spells/spell");
  const learn = (m: any, path: string) => {
    const sp = S.createSpell(`${SPELL}/${path}`);
    S.mindAddSpell(m, sp);
    return sp as any;
  };
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const wiz = world.spawn<any>("/mob/living/carbon/human", floor);
  wiz.doAfter = async () => true;
  wiz.doMob = async () => true;
  const foe = world.spawn<any>("/mob/living/carbon/human", floor);

  // Flesh to stone: the charged hand, then the touch
  const fts = learn(wiz, "targeted/touch/flesh_to_stone");
  fts.cast([wiz], wiz);
  const hand = wiz.held.find((h: any) => h?.isType("/obj/item/melee/touch_attack/fleshtostone"));
  assert.ok(hand, "the petrifying touch in hand");
  hand.afterAttack(foe, wiz, true);
  assert.ok(foe.loc?.isType?.("/obj/structure/statue/petrified"), "turned to stone");
  assert.ok(hand.destroyed, "the hand is spent");

  // Soul tap: every mind spell recharged
  const fire = learn(wiz, "aimed/fireball");
  fire.chargeCounter = 0;
  const max = wiz.maxHealth;
  learn(wiz, "self/tap").cast([], wiz);
  assert.equal(wiz.maxHealth, max - 20, "paid with the soul");
  assert.equal(fire.chargeCounter, fire.chargeMax, "cooldowns reset");

  // Lesser summon guns
  learn(wiz, "targeted/infinite_guns/gun").cast([wiz], wiz);
  assert.ok(wiz.held.some((h: any) => h?.isType("/obj/item/gun/ballistic/rifle/boltaction/enchanted")), "a magic rifle in hand");

  // Bind soul
  for (const h of [...wiz.held]) if (h) { wiz.unequip(h, true); h.qdel(); }
  const pen = world.spawn<any>("/obj/item/pen", floor);
  wiz.putInHand(pen, wiz.activeHand);
  const lich = learn(wiz, "targeted/lichdom");
  await lich.bind(wiz, wiz);
  assert.ok(pen.contents.some((c: any) => c.isType("/obj/item/phylactery")), "a phylactery");
  assert.match(pen.name, /ensouled/);
  assert.equal(wiz.speciesId, "skeleton", "a lich");
  assert.ok(!S.hasSpell(wiz, `${SPELL}/targeted/lichdom`), "only one phylactery");

  // Stop Time: the wizard is immune, the foe frozen
  const other = world.spawn<any>("/mob/living/carbon/human", floor);
  learn(wiz, "aoe_turf/conjure/timestop");
  // Knowing Stop Time only protects connected players, as in the original; this caster has no client
  const stop = world.spawn<any>("/obj/effect/timestop/wizard", floor);
  stop.immune.add(wiz);
  await sleep(50);
  assert.ok(other.stunnedUntil > world.time, "frozen in time");
  assert.ok(!(wiz.stunnedUntil > world.time), "the caster moves freely");
  stop.qdel();

  // ---- the spellbook ----
  const { Wizard } = await import("../src/game/antag/wizard");
  const { mindOf } = await import("../src/game/mind");
  const mage = world.spawn<any>("/mob/living/carbon/human", floor);
  mage.doAfter = async () => true;
  mage.doMob = async () => true;
  const w = new Wizard();
  w.allowRename = false;
  w.moveToLair = false;
  mindOf(mage).addAntagDatum(w);
  const book = mage.held.find((h: any) => h?.isType("/obj/item/spellbook"));
  assert.ok(book, "the spellbook in hand");
  assert.equal(book.owner, mage, "bound to the wizard");
  const idx = (name: string) => book.entries.findIndex((E: any) => E.name === name) + 1;
  await book.topic(mage, { buy: idx("Staff of Healing") });
  assert.ok(mage.getTurf().contents.some((c: any) => c.isType("/obj/item/gun/magic/staff/healing")), "the staff appears");
  assert.equal(book.uses, 9);
  await book.topic(mage, { buy: idx("Fireball") });
  const fb = S.spellsOf(mage).mind.find((sp: any) => sp.type === `${SPELL}/aimed/fireball`) as any;
  assert.ok(fb, "fireball learned");
  assert.equal(book.uses, 7);
  const before = fb.chargeMax;
  await book.topic(mage, { buy: idx("Fireball") });
  assert.equal(fb.name, "Efficient Fireball", "improved");
  assert.ok(fb.chargeMax < before, "a shorter cooldown");
  // Refunds only at the lair
  const E = book.entries[idx("Fireball") - 1];
  assert.equal(E.refund(mage, book), -1, "no refunds outside the lair");

  // Summon Events switches the event pool over to wizard events
  const { SSevents } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  const wasOn = SSevents.wizardMode;
  world.events.emit("summonEvents");
  assert.ok(SSevents.wizardMode && !wasOn);
  const upper = SSevents.frequencyUpper;
  world.events.emit("summonEvents");
  assert.ok(SSevents.frequencyUpper < upper, "faster each casting");
  // Robeless casting frees every mind spell from the robe
  SSevents.trigger("wiz_robeless");
  processRunningEvents();
  assert.ok(S.spellsOf(mage).mind.every((sp: any) => !sp.clothesReq), "robeless");
  // Ghosts are revealed, and so is every ghost made afterwards
  SSevents.trigger("wiz_ghost");
  processRunningEvents();
  const ghost = world.spawn<any>("/mob/dead/observer", floor);
  assert.equal(ghost.invisibility, 0, "ghosts revealed");
});
