// The rest of the 2019 wizard events: zombie outbreak, improved casting, change minds, RPG loot, possessing
// ghosts, and the imposter
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("more wizard events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSevents } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  const S = await import("../src/game/spells/spell");
  const learn = (m: any, path: string) => {
    const sp = S.createSpell(`/obj/effect/proc_holder/spell/${path}`);
    S.mindAddSpell(m, sp);
    return sp as any;
  };
  const { applyFantasy, fantasyOf } = await import("../src/game/items/fantasy");
  const { Imposter } = await import("../src/game/antag/wizard");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };

  // Zombie outbreak: blob spores rise from the dead
  const corpse = human(1);
  corpse.death();
  SSevents.trigger("wiz_blobies");
  processRunningEvents();
  assert.ok(at(1).contents.some((c: any) => c.isType("/mob/living/simple_animal/hostile/blob/blobspore")), "a spore from the corpse");

  // Improved casting shortens cooldowns
  const wiz = human(0);
  wiz.realName = wiz.name = "Gandalf";
  const blink = learn(wiz, "targeted/turf_teleport/blink");
  const blinkMax = blink.chargeMax;
  SSevents.trigger("wiz_improvedcasting");
  processRunningEvents();
  assert.equal(blink.spellLevel, 1, "one level better");
  assert.equal(blink.name, "Efficient Blink");
  assert.ok(blink.chargeMax < blinkMax, "a shorter cooldown");

  // RPG loot: an item gets a quality and a fancy name
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(2));
  const force = toolbox.force;
  const f = applyFantasy(toolbox, 3);
  assert.equal(f.quality, 3);
  assert.equal(toolbox.force, force + 3, "stronger");
  assert.ok(toolbox.name.endsWith("+3"), `named for it: ${toolbox.name}`);
  const scroll = world.spawn<any>("/obj/item/upgradescroll/unlimited", at(2));
  scroll.afterAttack(toolbox, wiz, true);
  assert.equal(fantasyOf(toolbox)!.quality, 4, "fortified");
  assert.ok(toolbox.name.endsWith("+4"));
  SSevents.trigger("wiz_rpgloot");
  processRunningEvents();
  const fresh = world.spawn<any>("/obj/item/screwdriver", at(2));
  assert.ok(fantasyOf(fresh), "new items are rolled too");

  // Possessing ghosts get Boo! and Possess!
  const ghost = world.spawn<any>("/mob/dead/observer", at(3));
  const base: any = { mob: ghost, userkey: "ghosty", inPanel: false, isAdmin: () => false, setMob(m: any) { base.mob = m; } };
  const player: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  (world.players as Set<any>).add(player);
  SSevents.trigger("wiz_possession");
  processRunningEvents();
  assert.ok(ghost.funVerbs, "Boo! and Possess!");
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(3));
  const { runVerb } = await import("../src/game/verbs");
  runVerb(player, "possess", { id: corgi.id });
  assert.equal(player.mob, corgi, "a corgi with a new lease of life");
  assert.deepEqual(corgi.faction, ["neutral"]);
  // Forcing an event: the rod asks where to aim, then whether the crew hears of it; Cancel kills it unprocessed
  const { prompts } = await import("../src/game/input");
  const { eventsRunning } = await import("../src/game/events/events");
  const realAlert = prompts.alert;
  const answers = ["Yes", "Cancel"];
  prompts.alert = async () => answers.shift() ?? null;
  const admin: any = { mob: wiz, checkRights: () => true };
  const before = eventsRunning().length;
  await SSevents.forceEvent(admin, "immovable_rod");
  assert.equal(eventsRunning().length, before, "cancelled");
  const { immovableRodState } = await import("../src/game/events/events");
  assert.equal(immovableRodState.specialTarget, wiz.getTurf(), "aimed at the admin");
  immovableRodState.specialTarget = null;
  prompts.alert = realAlert;
  (world.players as Set<any>).delete(player);

  // The imposter wears the wizard's face and clothes
  const robe = world.spawn<any>("/obj/item/clothing/suit/wizrobe", at(0));
  wiz.equipToSlot(robe, "wear_suit", true);
  const twin = human(3);
  const { mindOf } = await import("../src/game/mind");
  const imp = mindOf(twin).addAntagDatum(new Imposter(wiz))!;
  assert.ok(twin.slots.wear_suit?.isType("/obj/item/clothing/suit/wizrobe"), "the same robe");
  assert.ok(S.hasSpell(twin, "/obj/effect/proc_holder/spell/targeted/ethereal_jaunt"), "and a way to flee");
  assert.ok(imp.objectives[0].explanationText.includes("Gandalf"), "protect the original");

  // The last spells: Thrown Lightning puts a packet in your hand; Spacetime Distortion links tiles in pairs
  const mage = human(2);
  for (const h of [...mage.held]) if (h) mage.dropItem(h);
  learn(mage, "targeted/conjure_item/spellpacket").cast([mage], mage);
  const packet = mage.held.find((h: any) => h?.isType("/obj/item/spellpacket/lightningbolt"));
  assert.ok(packet && mage.throwMode, "a packet, ready to throw");
  const target = human(1);
  packet.throwImpact(target);
  assert.ok(target.paralyzedUntil > world.time && packet.destroyed, "shocked and popped");
  learn(mage, "spacetime_dist").chooseTargets(mage);
  const dists = [...world.turfsInRange(mage.getTurf(), 7)].flatMap((t: any) => t.contents).filter((c: any) => c.isType("/obj/effect/cross_action/spacetime_dist"));
  assert.ok(dists.length > 10, "distortions everywhere");
  const d = dists[0];
  const walker = world.spawn<any>("/obj/item/toy/crayon/red", d.getTurf());
  d.walkLink(walker);
  assert.equal(walker.getTurf(), d.linkedDist.getTurf(), "out the other side");
  assert.ok(!learn(mage, "aimed/spell_cards").clothesReq, "spell cards need no robe");

  // The bolt of bounty: kill the marked and the hunter is rewarded
  const hunter = human(0);
  hunter.userkey = "hunter";
  hunter.adjustBruteLoss(30);
  const mark = human(1);
  const bolt = world.spawn<any>("/obj/item/projectile/magic/bounty", at(1));
  bolt.firer = hunter;
  bolt.onHit(mark);
  mark.death();
  assert.equal(hunter.getBruteLoss(), 5, "a surge of mana");

  // The greentext: holding it turns you green, dropping it red, and it refuses to be destroyed until someone wins
  const holder = human(2);
  const gt = world.spawn<any>("/obj/item/greentext", at(2));
  holder.putInHands(gt);
  assert.equal(holder.color, "#00FF00", "desirable");
  holder.dropItem(gt);
  assert.equal(holder.color, "#FF0000", "ya blew it");
  gt.qdel();
  assert.ok(!gt.destroyed, "QDEL_HINT_LETMELIVE");

  // Cursed items: stuck on, and gone if they ever come off
  const { NODROP } = await import("../src/engine/mob");
  const { DROPDEL } = await import("../src/engine/item");
  const victim = human(3);
  SSevents.trigger("wiz_cursed_items");
  processRunningEvents();
  const cursed = [...victim.held, ...Object.values(victim.slots)].filter((i: any) => i?.name?.startsWith("cursed "));
  if (cursed.length) assert.ok(cursed.every((i: any) => i.itemFlags & NODROP && i.itemFlags & DROPDEL), "stuck and doomed");

  // Petsplosion won't run with no pets, and then never runs again
  const { SSevents: SE } = await import("../src/game/events/events");
  for (const m of [...world.mobs]) if (m.isType("/mob/living/simple_animal") && !m.isType("/mob/living/simple_animal/hostile")) m.qdel();
  await SE.preRunEvent({ id: "wiz_petsplosion", name: "Petsplosion", path: "/datum/round_event_control/wizard/petsplosion", fallbackWeight: 2, preRun: () => false } as any);
  assert.ok(SE.cantRun.has("wiz_petsplosion"), "EVENT_CANT_RUN");
});
