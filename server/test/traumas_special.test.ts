// Imaginary friends and split personalities (brain_damage/{imaginary_friend,split_personality}.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("imaginary friend and split personality", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const T = (await import("../src/game/medical/traumas")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const host = world.spawn<any>("/mob/living/carbon/human", floor);
  const stranger = world.spawn<any>("/mob/living/carbon/human", floor);
  // The friend: only the host sees and hears it
  const friend = world.spawn<any>("/mob/camera/imaginary_friend", floor);
  friend.owner = host;
  friend.setupFriend();
  assert.ok(friend.copied.length > 0, "looks like a crewmember");
  assert.equal(friend.visibleTo(host), true);
  assert.equal(friend.visibleTo(stranger), false, "nobody else sees it");
  const heard: string[] = [];
  host.toChat = (m: string) => void heard.push(m);
  const strangerHeard: string[] = [];
  stranger.toChat = (m: string) => void strangerHeard.push(m);
  friend.say("hello friend");
  assert.ok(heard.some((m) => m.includes("hello friend")), "the host hears it");
  assert.ok(!strangerHeard.some((m) => m.includes("hello friend")), "nobody else does");
  friend.hidden = true;
  assert.equal(friend.visibleTo(host), false, "hiding from the host");
  friend.qdel();
  // Split personality: no ghost volunteers, so it goes away again
  host.client = {} as any;
  const t = T.gainTrauma(host, "/datum/brain_trauma/severe/split_personality", 5);
  assert.ok(t, "gained");
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(!T.traumasOf(host).some((x: any) => x.path === "/datum/brain_trauma/severe/split_personality"), "no volunteers, no second personality");
});

test("obsession", async () => {
  const { world } = await import("../src/engine/world");
  const T = (await import("../src/game/medical/traumas")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const creep = world.spawn<any>("/mob/living/carbon/human", floor);
  const crush = world.spawn<any>("/mob/living/carbon/human", floor);
  creep.ckey = "creep"; crush.ckey = "crush";
  creep.job = "Assistant"; crush.job = "Botanist";
  crush.client = {} as any;
  const t = T.gainTrauma(creep, "/datum/brain_trauma/special/obsessed", 2);
  assert.ok(t, "gained");
  assert.equal(t.data.obsession, crush, "obsessed with the only other crewmember");
  const { ObsessedAntag } = await import("../src/game/medical/traumas_special");
  const antag: any = creep.mind?.hasAntagDatum(ObsessedAntag);
  assert.ok(antag, "an antagonist now");
  assert.ok(antag.objectives.length >= 2, "has objectives");
  assert.match(antag.objectives[antag.objectives.length - 1].explanationText, /Murder/);

  // ---- magic traumas and the Criminal (magic.dm, special.dm beepsky) ----
  {
    const { gainTrauma: gain } = await import("../src/game/medical/traumas");
    // Earlier checks leave stub clients behind; drop them so messages don't trip over them
    for (const m of world.mobs as Set<any>) if (m.client && typeof m.client.toChat !== "function") m.client = null;
    const tick = (m: any) => world.events.emit("lifeEnvironment", m, 2);
    const mk = () => world.spawn<any>("/mob/living/carbon/human", world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density) ?? null);
    // Athaumasia: magic bolts fizzle
    const blank = mk();
    gain(blank, "/datum/brain_trauma/magic/antimagic");
    assert.ok(blank.traits.has("anti_magic"));
    const out: any = { deflect: false, blocked: false };
    const bolt = world.spawn<any>("/obj/item/projectile/magic", null);
    world.events.emit("mobProjectileHit", blank, bolt, out);
    assert.ok(out.blocked, "magic soaked up");
    bolt.qdel();
    // The stalker: only its victim sees it, and it closes in
    const prey = mk();
    const st = gain(prey, "/datum/brain_trauma/magic/stalker")!;
    const phantom = st.data.stalker;
    assert.ok(phantom?.visibleTo(prey) && !phantom.visibleTo(blank), "private phantom");
    phantom.forceMove(world.turfAt(prey.x + 1, prey.y, prey.z) ?? prey.getTurf());
    const hp = prey.health;
    tick(prey);
    assert.ok(prey.health < hp, "torn by ghostly claws");
    // The Criminal: the LAW arrives
    const crook = mk();
    const ct = gain(crook, "/datum/brain_trauma/special/beepsky")!;
    const bot = ct.data.beepsky;
    assert.ok(bot && ["officer Beepsky", "officer Johnson", "officer Pingsky"].includes(bot.name));
    bot.forceMove(crook.getTurf());
    tick(crook);
    assert.ok(crook.getStaminaLoss() > 0 && bot.destroyed, "the fist of the LAW");
  }
});
