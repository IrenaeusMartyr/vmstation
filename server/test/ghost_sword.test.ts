// The spectral blade against necropolis_chests.dm: ghosts orbiting anything on its tile come to orbit it and show
// themselves, lending four force each to its strikes and five to its block chance, its call to the ghosts on a
// minute's cooldown, and the ghosts hidden again when it's gone
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("spectral blade", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { INVISIBILITY_OBSERVER } = await import("../src/game/mobs/observer");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const holder = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  holder.toChat = (m: string) => chat.push(m);
  const seen = holder.visibleMessage.bind(holder);
  holder.visibleMessage = (msg: string, ...rest: any[]) => {
    chat.push(msg);
    return seen(msg, ...rest);
  };
  const sword = world.spawn<any>("/obj/item/melee/ghost_sword", null);
  holder.putInHands(sword);
  assert.equal(sword.constructor.name, "GhostSword");

  // two ghosts orbiting the holder are drawn to the blade
  const g1 = world.spawn<any>("/mob/dead/observer", here);
  const g2 = world.spawn<any>("/mob/dead/observer", here);
  g1.toChat = g2.toChat = () => {};
  g1.orbit(holder);
  g2.orbit(holder);
  assert.equal(sword.ghostCheck(), 2, "two spirits");
  assert.ok(g1.orbiting === sword && g2.orbiting === sword, "now orbiting the blade");
  assert.ok(g1.invisibility === 0 && g2.invisibility === 0, "and seen");

  // strikes with four force per ghost
  const victim = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  holder.intent = Intent.Harm;
  sword.attack(victim, holder);
  assert.equal(sword.force, 8, "eight force");
  assert.ok(chat.some((m) => m.includes("the force of 2 vengeful spirits")), "announced");

  // blocks with five per ghost
  const r = Math.random;
  Math.random = () => 0.05;
  assert.ok(sword.hitReaction(holder, victim, "the attack", 0, 10, "melee"), "a ring of ghosts blocks it");
  Math.random = r;
  assert.ok(chat.some((m) => m.includes("protected by a ring of 2 ghosts")));

  // one wanders off and fades
  g2.stopOrbit();
  sword.ghostCheck();
  assert.equal(g2.invisibility, INVISIBILITY_OBSERVER, "hidden again");

  // calling for help, then not again for a minute
  sword.attackSelf(holder);
  assert.ok(chat.some((m) => m.includes("You call out for aid")));
  sword.attackSelf(holder);
  assert.ok(chat.some((m) => m.includes("don't want to annoy the spirits")), "on cooldown");

  sword.qdel();
  assert.equal(g1.invisibility, INVISIBILITY_OBSERVER, "its spirits hidden when it's gone");
});
