// Imaginary friends, split personalities (brain_damage/{imaginary_friend,split_personality}.dm), the magic traumas
// (magic.dm) and the Criminal (special.dm)
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("imaginary friend and split personality", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const T = await import("../src/game/medical/traumas");
  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density);
  const host = world.spawn<any>("/mob/living/carbon/human", floor);
  const stranger = world.spawn<any>("/mob/living/carbon/human", floor);
  const heard: string[] = [];
  host.toChat = (m: string) => void heard.push(m);
  const strangerHeard: string[] = [];
  stranger.toChat = (m: string) => void strangerHeard.push(m);

  // No client, no friend: it goes at once, with only the lose text
  assert.ok(T.gainTrauma(host, "/datum/brain_trauma/special/imaginary_friend"));
  assert.equal(T.traumasOf(host).length, 0, "nobody to imagine for");
  assert.ok(heard.includes("<span class='warning'>You feel lonely again.</span>"));

  // With a client, a friend that looks like a crewmember and only the host sees and hears
  host.client = { toChat: () => {}, sendSound: () => {}, playSoundLocal: () => {}, prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any;
  const trauma: any = T.gainTrauma(host, "/datum/brain_trauma/special/imaginary_friend")!;
  const friend = trauma.friend;
  assert.ok(friend && friend.buildOverlays().length > 0, "looks like a crewmember");
  assert.equal(friend.visibleTo(host), true);
  assert.equal(friend.visibleTo(stranger), false, "nobody else sees it");
  friend.toChat = () => {};
  friend.say("hello friend");
  assert.ok(heard.some((m) => m.includes("Hello friend") && m.includes("says")), "the host hears it");
  assert.ok(!strangerHeard.some((m) => m.includes("Hello friend")), "nobody else does");
  // Hiding from the host, and back inside their head
  friend.actions.find((a: any) => a.id === "imaginary_hide").use(friend);
  assert.equal(friend.visibleTo(host), false, "hidden");
  assert.equal(friend.actions.find((a: any) => a.id === "imaginary_hide").name, "Show");
  friend.actions.find((a: any) => a.id === "imaginary_join").use(friend);
  assert.equal(friend.loc, host, "joined");
  // Nobody volunteers: the friend never was
  await passTime(7600); // the 7.5-second ghost poll
  assert.ok(trauma.destroyed && friend.destroyed, "no volunteers, no friend");

  // Split personality: no ghost volunteers, so it goes away again
  const t: any = T.gainTrauma(host, "/datum/brain_trauma/severe/split_personality", 5)!;
  assert.ok(t.strangerBackseat && t.ownerBackseat, "two back seats");
  assert.equal(t.strangerBackseat.loc, host, "inside the head");
  assert.equal(t.strangerBackseat.name, host.realName);
  await passTime(7600); // the 7.5-second ghost poll
  assert.ok(t.destroyed, "no volunteers, no second personality");
  // The brainwashed kind can't be gained at all
  assert.equal(T.gainTrauma(host, "/datum/brain_trauma/severe/split_personality/brainwashing"), null);
  host.client = null;
});

test("magic traumas and the criminal", async () => {
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/medical/traumas");
  const gain = T.gainTrauma;
  for (const m of world.mobs as Set<any>) if (m.client && typeof m.client.toChat !== "function") m.client = null;
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density) ?? null);
    h.toChat = () => {};
    return h;
  };
  // Athaumasia: anti-magic, so a bolt of death only vanishes on contact
  const blank = mk();
  gain(blank, "/datum/brain_trauma/magic/antimagic");
  assert.ok(blank.traits.has(Trait.AntiMagic));
  const bolt = world.spawn<any>("/obj/item/projectile/magic/death", null);
  // living/bullet_act() turns on_hit()'s BULLET_ACT_BLOCK into BULLET_ACT_HIT, as in the original
  assert.equal(blank.bulletAct(bolt, "chest"), "HIT");
  assert.notEqual(blank.stat, 3, "magic soaked up");
  bolt.qdel();
  // The stalker: only its victim sees it, and it tears them apart up close
  const prey = mk();
  const st: any = gain(prey, "/datum/brain_trauma/magic/stalker")!;
  const phantom = st.stalker;
  assert.ok(phantom?.visibleTo(prey) && !phantom.visibleTo(blank), "private phantom");
  phantom.forceMove(world.turfAt(prey.x + 1, prey.y, prey.z) ?? prey.getTurf());
  const hp = prey.health;
  st.onLife();
  assert.ok(prey.health < hp, "torn by ghostly claws");
  // The Criminal: the LAW arrives
  const crook = mk();
  const ct: any = gain(crook, "/datum/brain_trauma/special/beepsky")!;
  const bot = ct.beepsky;
  assert.ok(bot && ["officer Beepsky", "officer Johnson", "officer Pingsky"].includes(bot.name));
  bot.forceMove(crook.getTurf());
  ct.onLife();
  assert.ok(crook.getStaminaLoss() > 0 && bot.destroyed, "the fist of the LAW");
  // Poltergeist: the most dangerous thing in sight comes flying
  const haunted = mk();
  const pg: any = gain(haunted, "/datum/brain_trauma/magic/poltergeist")!;
  const knife = world.spawn<any>("/obj/item/kitchen/knife", world.turfAt(haunted.x + 2, haunted.y, haunted.z));
  let thrown: any = null;
  knife.throwAt = (target: any) => ((thrown = target), true);
  const rnd = Math.random;
  Math.random = () => 0;
  pg.onLife();
  Math.random = rnd;
  assert.equal(thrown, haunted, "thrown at them");
});
