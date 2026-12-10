// Guardians and holoparasites (simple_animal/guardian/*.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("guardians", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { VERBS } = await import("../src/game/verb_registry");
  const { Living } = await import("../src/game/mobs/living");
  const g = await import("../src/game/mobs/guardian/guardian");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };
  const summon = (u: any, kind: string, creator = "/obj/item/guardiancreator") => {
    const c = world.spawn<any>(creator, u.getTurf());
    c.possibleGuardians = [kind];
    c.random = true;
    return c.spawnGuardian(u, null);
  };
  const can = (verb: string, mob: any) => !!VERBS.get(verb)!.available!({ mob } as any);
  const user = human(0);
  const victim = human(1);

  // A standard holoparasite lives inside its summoner until it manifests
  const std = await summon(user, "Standard", "/obj/item/guardiancreator/tech");
  assert.ok(std instanceof g.Guardian && std.loc === user && std.summoner === user, "bound and hidden");
  assert.equal(std.nameDatum.theme, "tech", "named for its theme");
  assert.ok(std.name.endsWith(std.nameDatum.suffixcolour), "a tech name");
  assert.equal(std.aiStatus, 3, "AI_OFF");
  assert.ok(can("guardian_comm", user) && can("guardian_recall", user) && can("guardian_reset", user), "the summoner's verbs");
  assert.ok(can("guardian_battlecry", std) && can("guardian_showtype", std) && !can("guardian_snare", std));
  assert.equal(std.attackTarget(victim), false, "can't attack while recalled");
  assert.equal(victim.getBruteLoss(), 0);
  assert.ok(std.manifest(), "manifested");
  assert.equal(std.getTurf(), at(0));
  assert.equal(std.manifest(), false, "already out");
  std.attackTarget(victim);
  assert.equal(victim.getBruteLoss(), 20, "punches hard");

  // Damage to the spirit reaches the summoner through its damage coefficients
  std.adjustBruteLoss(20);
  assert.equal(user.getBruteLoss(), 10, "the summoner bleeds for it");
  assert.equal(std.getBruteLoss(), 0, "the spirit itself is fine");

  // It can't stray beyond its range
  std.range = 2;
  std.forceMove(at(4));
  std.snapback();
  assert.equal(std.getTurf(), at(0), "pulled back");
  std.range = 10;

  // One per summoner from anything but the wizard's deck and the fishsticks
  assert.equal(await summon(user, "Ranged"), null, "one guardian only");
  const carp = await summon(user, "Ranged", "/obj/item/guardiancreator/carp");
  assert.ok(carp && carp.nameDatum.theme === "carp" && carp.attacktext === "bites", "a holocarp too");
  carp.qdel();

  // A ranged guardian toggles to scout mode only while recalled
  const rUser = human(2);
  const ranged = await summon(rUser, "Ranged");
  ranged.toggleMode();
  assert.ok(ranged.toggle && ranged.alpha === 45 && ranged.range === 255 && ranged.ranged === 0, "scout mode");
  assert.ok(can("guardian_snare", ranged));
  ranged.manifest(true);
  ranged.snare();
  assert.ok(ranged.snares.length === 1 && ranged.snares[0].isType("/obj/effect/snare"), "a snare");
  ranged.toggleMode();
  assert.ok(ranged.toggle, "has to be recalled to switch back");

  // A protector drags its summoner along instead
  const pUser = human(2);
  const prot = await summon(pUser, "Protector");
  prot.manifest(true);
  prot.cooldown = 0; // Switching modes shares the manifest cooldown
  prot.toggleMode();
  assert.ok(prot.toggle && prot.damageCoeff.brute === 0.05 && prot.speed === 1, "protection mode");
  prot.range = 1;
  prot.forceMove(at(4));
  prot.snapback();
  assert.equal(pUser.getTurf(), prot.getTurf(), "the summoner is yanked to the protector");

  // Assassins hit through armour from stealth, then drop out of it
  const aUser = human(3);
  const assassin = await summon(aUser, "Assassin");
  assassin.toggleMode();
  assert.ok(!assassin.toggle, "has to be manifested");
  assassin.manifest(true);
  assassin.toggleMode();
  assert.ok(assassin.toggle && assassin.alpha === 15 && assassin.armourPenetration === 100, "in stealth");
  // A fresh target, so no limb is near its damage cap
  const mark = human(4);
  assassin.attackTarget(mark);
  assert.equal(mark.getBruteLoss(), 50, "a devastating blow");
  assert.ok(!assassin.toggle && assassin.stealthcooldown > world.time && assassin.cooldown > world.time, "revealed, and can't recall yet");

  // Explosive: a trapped object goes off when touched by hand, but not when hit with an item
  const eUser = human(4);
  const bomber = await summon(eUser, "Explosive");
  bomber.manifest(true);
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(4));
  bomber.altClickOn(crate);
  assert.ok(bomber.bombCooldown > world.time, "armed");
  const examined: string[] = [];
  world.events.emit("examineExtra", crate, victim, examined);
  assert.ok(examined.some((l) => l.includes("strange")), "it glows");
  const hp = victim.health;
  world.events.emit("touched", crate, victim, world.spawn("/obj/item/crowbar", at(4)));
  assert.equal(victim.health, hp, "an item doesn't set it off");
  world.events.emit("touched", crate, victim, null);
  assert.ok(victim.health < hp, "boom");

  // Support: healing mode mends carbons instead of hurting them
  const sUser = human(1);
  const healer = await summon(sUser, "Support");
  healer.toggleMode();
  assert.ok(healer.toggle && healer.meleeDamageUpper === 0, "healing mode");
  healer.manifest(true);
  const hurt = victim.getBruteLoss();
  healer.attackTarget(victim);
  assert.equal(victim.getBruteLoss(), hurt - 5, "healed");

  // Gravitokinetic: a punch makes everything heavy, until the guardian is recalled
  const gUser = human(3);
  const grav = await summon(gUser, "Gravitokinetic");
  grav.manifest(true);
  grav.attackTarget(victim);
  assert.equal(Living.gravityLevelOf(victim), 2, "heavy gravity");
  grav.cooldown = 0;
  grav.recall();
  assert.equal(Living.gravityLevelOf(victim), 1, "released");

  // If the summoner dies, the guardian goes with them, and so does the body
  user.death();
  std.life(2);
  assert.ok(std.destroyed, "the guardian dies with its user");
  assert.ok(user.destroyed, "and the body is consumed");
});
