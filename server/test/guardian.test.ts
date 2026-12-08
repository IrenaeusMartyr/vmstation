// Guardians and holoparasites (simple_animal/guardian/*.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("guardians", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const g = await import("../src/game/mobs/guardian");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };
  const user = human(0);
  const victim = human(1);

  // A standard holoparasite: it lives inside its summoner until it manifests
  const injector = world.spawn<any>("/obj/item/guardiancreator/tech/choose/traitor", at(0));
  const std = injector.spawnGuardian(user, null, "Standard");
  assert.ok(std instanceof g.StandardGuardian && std.loc === user, "bound and hidden");
  assert.ok(std.name.length > 3 && std.look.theme === "tech", "named for its theme");
  assert.ok(user.actions.some((a: any) => a.id === "guardian_comm"), "the summoner can talk to it");
  std.unarmedAttack(victim, true);
  assert.equal(victim.getBruteLoss(), 0, "can't hit anyone while recalled");
  assert.ok(std.manifest(), "manifested");
  assert.equal(std.getTurf(), at(0));
  std.strike(victim);
  assert.ok(victim.getBruteLoss() >= 15, "punches hard");

  // Damage to the spirit is passed to the summoner, halved
  std.adjustBruteLoss(20);
  assert.equal(user.getBruteLoss(), 10, "the summoner bleeds for it");
  assert.equal(std.stat, Stat.Conscious, "the spirit itself is fine");

  // It can't stray beyond its range
  std.forceMove(world.turfAt(here.x + 4, here.y, here.z));
  std.range = 2;
  std.snapback();
  assert.equal(std.getTurf(), at(0), "pulled back");
  std.range = 10;

  // Only one per summoner, unless it's the wizard's deck
  assert.equal(injector.spawnGuardian(user, null, "Ranged"), null, "one guardian only");

  // A protector drags its summoner along instead
  const pUser = human(2);
  const prot = world.spawn<any>("/obj/item/guardiancreator/choose", at(2)).spawnGuardian(pUser, null, "Protector");
  prot.manifest(true);
  prot.manifestCooldown = 0; // Switching modes shares the manifest cooldown
  prot.toggleMode();
  assert.ok(prot.protecting && prot.harmShare === 0.05, "protection mode");
  prot.range = 1;
  prot.forceMove(world.turfAt(here.x + 4, here.y, here.z));
  prot.snapback();
  assert.equal(pUser.getTurf(), prot.getTurf(), "the summoner is yanked to the protector");

  // Assassins hit through armour from stealth, then drop out of it
  const aUser = human(3);
  const assassin = world.spawn<any>("/obj/item/guardiancreator/choose", at(3)).spawnGuardian(aUser, null, "Assassin");
  assassin.manifest(true);
  assassin.toggleMode();
  assert.ok(assassin.stealthed && assassin.alpha === 15, "in stealth");
  const before = victim.getBruteLoss();
  assassin.strike(victim);
  assert.ok(victim.getBruteLoss() - before >= 50, "a devastating blow");
  assert.ok(!assassin.stealthed, "revealed");

  // Explosive: a trapped object goes off when touched
  const eUser = human(4);
  const bomber = world.spawn<any>("/obj/item/guardiancreator/choose", at(4)).spawnGuardian(eUser, null, "Explosive");
  bomber.manifest(true);
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(4));
  bomber.altClickOn(crate);
  assert.ok(bomber.bombCooldown > Date.now(), "armed");
  const hp = victim.health;
  world.events.emit("touched", crate, victim, null);
  assert.ok(victim.health < hp, "boom");

  // Support: healing mode mends instead of hurting
  const sUser = human(1);
  const healer = world.spawn<any>("/obj/item/guardiancreator/choose", at(1)).spawnGuardian(sUser, null, "Support");
  healer.toggleMode();
  healer.manifest(true);
  const hurt = victim.getBruteLoss();
  healer.strike(victim);
  assert.ok(victim.getBruteLoss() < hurt, "healed");

  // If the summoner dies, the guardian goes with them, and so does the body
  user.death();
  std.pulse();
  assert.ok(std.destroyed, "the guardian dies with its user");
  assert.ok(user.destroyed, "and the body is consumed");
});
