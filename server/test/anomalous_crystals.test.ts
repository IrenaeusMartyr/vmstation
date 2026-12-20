// Anomalous crystals (colossus.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("anomalous crystals", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(2))).slice(0, 40);
  const h = world.spawn<any>("/mob/living/carbon/human", spots[0]);
  h.toChat = () => {};

  // only the right method wakes it, then it cools down
  const c = world.spawn<any>("/obj/machinery/anomalous_crystal", spots[1]);
  c.activationMethod = "touch";
  assert.equal(c.activationReaction(h, "speech"), false);
  assert.equal(c.activationReaction(h, "touch"), true);
  // world.time is frozen in tests, so the cooldown holds
  c.lastUseTimer = world.time + 3000;
  assert.equal(c.activationReaction(h, "touch"), false, "cooling down");

  // the refresher remakes an item in front of it
  const r = world.spawn<any>("/obj/machinery/anomalous_crystal/refresher", spots[2]);
  r.dir = 2;
  const front = spots[2].getStep(2);
  const toy = world.spawn<any>("/obj/item/toy/crayon/red", front);
  r.activationReaction(h, "touch");
  assert.ok(toy.destroyed && front.contents.some((x: any) => x.type === "/obj/item/toy/crayon/red"), "refreshed");

  // dark reprise: the dead get up as shadowpeople
  const d = world.spawn<any>("/obj/machinery/anomalous_crystal/dark_reprise", spots[3]);
  const corpse = world.spawn<any>("/mob/living/carbon/human", spots[3]);
  corpse.death();
  d.activationReaction(h, "touch");
  assert.equal(corpse.stat, 0, "revived");
  assert.equal(corpse.speciesId, "shadow");

  // honk: stripped and dressed as a clown
  const honk = world.spawn<any>("/obj/machinery/anomalous_crystal/honk", spots[4]);
  honk.activationMethod = "bumping";
  const victim = world.spawn<any>("/mob/living/carbon/human", spots[4]);
  victim.toChat = () => {};
  honk.activationReaction(victim, "bumping");
  assert.ok(victim.slots.wear_mask?.isType("/obj/item/clothing/mask/gas/clown_hat"), "honk");

  // possessor: into a small animal and back out
  const p = world.spawn<any>("/obj/machinery/anomalous_crystal/possessor", spots[5]);
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", spots[5]);
  const ghostless = world.spawn<any>("/mob/living/carbon/human", spots[5]);
  p.activationReaction(ghostless, "touch");
  assert.ok(mouse.contents.some((x: any) => x.isType("/obj/structure/closet/stasis")), "a stasis field inside the mouse");
  assert.ok(ghostless.loc?.isType("/obj/structure/closet/stasis"), "the body is held inside it");
  // With a player, the mind moves into the animal along with Exit Possession
  const S = await import("../src/game/spells/spell");
  const rat = world.spawn<any>("/mob/living/simple_animal/mouse", spots[5]);
  const p2 = world.spawn<any>("/obj/machinery/anomalous_crystal/possessor", spots[5]);
  const player = world.spawn<any>("/mob/living/carbon/human", spots[5]);
  const fake: any = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, setMob(m: any) { if (fake.mob) fake.mob.client = null; fake.mob = m; m.client = fake; }, toChat() {}, sendSound() {}, playSoundLocal() {}, updateHud() {}, queueHud() {} };
  fake.setMob(player);
  player.userkey = "possessor";
  // Login: a played mob always has a mind
  (await import("../src/game/mind")).syncMind(player);
  for (const m of [...world.turfsInRange(spots[5], 7)].flatMap((t: any) => t.contents)) if (m !== rat && m.isType?.("/mob/living/simple_animal") && m !== mouse) m.qdel?.();
  mouse.qdel();
  p2.activationReaction(player, "touch");
  const host = fake.mob;
  assert.ok(host !== player && S.hasSpell(host, "/obj/effect/proc_holder/spell/targeted/exit_possession"), "Exit Possession");
  const exit = S.spellsOf(host).mind.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/targeted/exit_possession") as any;
  exit.cast([host], host);
  assert.equal(fake.mob, player, "back in their own body");
  assert.ok(!S.hasSpell(player, "/obj/effect/proc_holder/spell/targeted/exit_possession"), "and the spell is gone");

  // the colossus chest
  const chest = world.spawn<any>("/obj/structure/closet/crate/necropolis/colossus", spots[6]);
  chest.populateContents?.();
  const items = chest.contents.map((x: any) => x.type);
  assert.ok(items.some((t: string) => t.startsWith("/obj/machinery/anomalous_crystal/")), "a crystal");
  assert.ok(items.includes("/obj/item/organ/vocal_cords/colossus"), "and the voice");
});
