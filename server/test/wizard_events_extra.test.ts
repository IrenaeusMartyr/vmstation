// The rest of the 2019 wizard events: zombie outbreak, improved casting, change minds, RPG loot, possessing
// ghosts, and the imposter
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("more wizard events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSevents } = await import("../src/game/events/events");
  const { casterOf, grantSpell } = await import("../src/game/antag/wizard");
  const { applyFantasy, fantasyOf } = await import("../src/game/items/fantasy");
  const { Imposter } = await import("../src/game/events/wizard_events");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };

  // Zombie outbreak: blob spores rise from the dead
  const corpse = human(1);
  corpse.death();
  SSevents.trigger("wiz_blobies");
  assert.ok(at(1).contents.some((c: any) => c.isType("/mob/living/simple_animal/hostile/blob/blobspore")), "a spore from the corpse");

  // Improved casting shortens cooldowns
  const wiz = human(0);
  wiz.realName = wiz.name = "Gandalf";
  grantSpell(wiz, "blink", true);
  SSevents.trigger("wiz_improvedcasting");
  assert.equal(casterOf(wiz).spellLevel, 1, "one level better");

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
  const fresh = world.spawn<any>("/obj/item/screwdriver", at(2));
  assert.ok(fantasyOf(fresh), "new items are rolled too");

  // Possessing ghosts get Boo! and Possess!
  const ghost = world.spawn<any>("/mob/dead/observer", at(3));
  const base: any = { mob: ghost, ckey: "ghosty", isAdmin: () => false, setMob(m: any) { base.mob = m; } };
  const player: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  (world.players as Set<any>).add(player);
  SSevents.trigger("wiz_possession");
  assert.ok(ghost.actions.some((a: any) => a.id === "ghost_possess"), "Possess!");
  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", at(3));
  const { handleUIAction } = await import("../src/game/ui");
  await handleUIAction(player, "ghostpossess", "possess", { target: corgi.id });
  assert.equal(player.mob, corgi, "a corgi with a new lease of life");
  (world.players as Set<any>).delete(player);

  // The imposter wears the wizard's face and clothes
  const robe = world.spawn<any>("/obj/item/clothing/suit/wizrobe", at(0));
  wiz.equipToSlot(robe, "wear_suit", true);
  const twin = human(3);
  const imp = new Imposter(twin, wiz, "imposter");
  imp.onGain();
  assert.ok(twin.slots.wear_suit?.isType("/obj/item/clothing/suit/wizrobe"), "the same robe");
  assert.ok(casterOf(twin).spells.has("jaunt"), "and a way to flee");
  assert.ok(imp.objectives[0].explanation.includes("Gandalf"), "protect the original");

  // The last spells: Thrown Lightning puts a packet in your hand; Spacetime Distortion links tiles in pairs
  const { spellById } = await import("../src/game/antag/wizard");
  const mage = human(2);
  for (const h of [...mage.held]) if (h) mage.dropItem(h);
  spellById("thrownlightning")!.cast(mage, null);
  const packet = mage.held.find((h: any) => h?.isType("/obj/item/spellpacket/lightningbolt"));
  assert.ok(packet && mage.throwMode, "a packet, ready to throw");
  const target = human(1);
  packet.throwImpact(target);
  assert.ok(target.paralyzedUntil > Date.now() && packet.destroyed, "shocked and popped");
  spellById("spacetime")!.cast(mage, null);
  const dists = [...world.turfsInRange(mage.getTurf(), 7)].flatMap((t: any) => t.contents).filter((c: any) => c.isType("/obj/effect/cross_action/spacetime_dist"));
  assert.ok(dists.length > 10, "distortions everywhere");
  const d = dists[0];
  const walker = world.spawn<any>("/obj/item/toy/crayon/red", d.getTurf());
  d.walkLink(walker);
  assert.equal(walker.getTurf(), d.linked.getTurf(), "out the other side");
  assert.ok(spellById("spellcards")?.noRobes, "spell cards need no robe");

  // The bolt of bounty: kill the marked and the hunter is rewarded
  const hunter = human(0);
  hunter.ckey = "hunter";
  hunter.adjustBruteLoss(30);
  const mark = human(1);
  const bolt = world.spawn<any>("/obj/item/projectile/magic/bounty", at(1));
  bolt.firer = hunter;
  bolt.onHit(mark);
  mark.death();
  assert.equal(hunter.getBruteLoss(), 5, "a surge of mana");
});
