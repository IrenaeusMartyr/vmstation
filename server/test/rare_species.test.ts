// Androids, corporate agents, mushroompeople, snailpeople, angels, vampires, dullahans and synths
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("rare species", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { martialArtOf } = await import("../src/game/combat/martial");
  const { Mind } = await import("../src/game/mind");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && !t.area.type.includes("chapel") && free(t) && free(world.turfAt(t.x + 1, t.y, t.z)));
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const mk = (sp: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.client = stub();
    // martial arts are learnt by the mind
    h.mind = new Mind(sp);
    h.mind.current = h;
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    h.setSpecies(sp);
    return h;
  };
  const states = (h: any) => h.buildOverlays().map((o: any) => o.state);

  const android = mk("android");
  assert.equal(android.roboticLimbs.size, 6, "all six bodyparts robotic");
  android.adjustToxLoss(20);
  assert.equal(android.toxLoss, 0, "toxin immune");
  assert.equal(android.species.sayMod, "states");

  const agent = mk("agent");
  assert.equal(agent.species.punchdamagelow, 20);

  const mush = mk("mush");
  assert.equal(martialArtOf(mush)?.id, "mushpunch", "mushroom punch");
  assert.ok(mush.faction.includes("mushroom"));
  assert.ok(states(mush).includes("m_caps_round_ADJ"), "cap drawn");
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", here);
  assert.equal(mush.equipToSlot(suit, "w_uniform"), false, "no jumpsuits");
  mush.setSpecies("human");
  assert.ok(martialArtOf(mush)?.id !== "mushpunch" && !mush.faction.includes("mushroom"), "back to the default art");

  const snail = mk("snail");
  assert.ok(snail.slots.back?.isType("/obj/item/storage/backpack/snail"), "snail shell");
  assert.equal(snail.dropItem(snail.slots.back), false, "the shell stays on");
  snail.resting = true;
  world.events.emit("mobMoved", snail);
  assert.equal(here.isWet(), 8, "lube trail");
  assert.equal(snail.movespeedModifiers.get("SNAIL_CRAWL")?.slowdown, -7);
  here.clearWet();
  snail.setSpecies("human");
  assert.ok(!snail.slots.back?.isType?.("/obj/item/storage/backpack/snail"), "shell gone");

  const angel = mk("angel");
  assert.ok(angel.hasTrait(Trait.Holy));
  assert.ok(states(angel).includes("m_wings_angel_BEHIND"));
  angel.actions.find((a: any) => a.name === "Toggle Flight").use(angel);
  assert.ok(angel.movementType & 2, "scalying: " + angel.said.join("|") + " lying=" + angel.lying + " stat=" + angel.stat);
  assert.ok(states(angel).includes("m_wingsopen_angel_BEHIND"), "wings open");
  assert.equal(angel.species.spaceMove(angel), true);
  angel.stun(1000);
  assert.ok(!(angel.movementType & 2), "stunned out of the air");
  assert.ok(angel.said.some((m: string) => m.includes("wings spazz out")));

  const vamp = mk("vampire");
  assert.equal(vamp.skinTone, "albino");
  const blood = vamp.bloodVolume;
  vamp.species.specLife(vamp);
  assert.equal(vamp.bloodVolume, blood - 0.75, "losing blood outside a coffin");
  const coffin = world.spawn<any>("/obj/structure/closet/crate/coffin", here);
  vamp.adjustBruteLoss(20);
  vamp.forceMove(coffin);
  vamp.species.specLife(vamp);
  assert.equal(vamp.getBruteLoss(), 16, "healing in a coffin");
  vamp.forceMove(here);
  const victim = mk("human");
  vamp.pulling = victim;
  vamp.doAfter = async () => true;
  vamp.doMob = async () => true;
  const vb = victim.bloodVolume;
  const { getOrgan } = await import("../src/game/medical/organs");
  const fangs: any = getOrgan(vamp, "tongue");
  // drain_cooldown starts at 0, and the test world starts at time 0
  fangs.drainCooldown = -1;
  await (await import("../src/game/mobs/rare_species")).drainVictim(vamp, fangs);
  assert.equal(victim.bloodVolume, vb - 50, "drained: " + vamp.said.join("|"));

  const dull = mk("dullahan");
  const relay = dull.species.myhead;
  const head = relay?.loc;
  assert.ok(head && !dull.getBodypart("head") && dull.held.includes(head), "head in hand");
  dull.species.specLife(dull);
  assert.ok(!dull.destroyed, "fine while the head's around");
  dull.setSpecies("human");
  assert.ok(dull.getBodypart("head") && relay.destroyed && !head.destroyed, "a new head grows back; the old one stays where it is");

  const scaly = mk("lizard");
  scaly.setSpecies("synth");
  assert.equal(scaly.species.name, "Lizardperson", "disguised as what it was");
  assert.equal(scaly.species.sayMod, "hisses");
  assert.ok(scaly.hasTrait(Trait.VirusImmune));
});
