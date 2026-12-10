// The hand tools against screwdriver.dm, wirecutters.dm, kitchen.dm and items.dm eyestab(): random handle colours with
// uncoloured heads, the screwdriver, hand drill, knife and fork stabbing eyes (refused through eye protection and by
// pacifists, seven brute to the head, eye damage, the mood), badly hurt eyes going nearsighted, wirecutters snipping
// cable cuffs but not real ones, and a forkful of omelette
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("hand tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const { moodOf } = await import("../src/game/mood");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const victim = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const chat: string[] = [];
  user.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));
  user.intent = Intent.Harm;

  // ---- random colours ----
  const SD = world.spawn<any>("/obj/item/screwdriver", null);
  assert.equal(SD.constructor.name, "Screwdriver");
  assert.ok(SD.iconState === "screwdriver" && SD.color && SD.overlays.some((o: any) => o.state === "screwdriver_screwybits" && !o.color), "coloured handle");
  user.putInHands(SD);
  const inhand = SD.inhandOverlays("r");
  assert.ok(inhand[0].color === SD.color && inhand.some((o: any) => o.state === "screwdriver_head" && !o.color), "uncoloured head in hand");
  const brass = world.spawn<any>("/obj/item/wirecutters/brass", null);
  assert.ok(brass.iconState === "cutters_brass" && !brass.color, "brass keeps its own look");
  const WC = world.spawn<any>("/obj/item/wirecutters", null);
  assert.ok(WC.iconState === "cutters" && WC.color && WC.overlays.some((o: any) => o.state === "cutters_cutty_thingy"), "coloured cutters");

  // ---- a toolbelt shows them ----
  const belt = world.spawn<any>("/obj/item/storage/belt/utility", here);
  const sd2 = world.spawn<any>("/obj/item/screwdriver", null);
  belt.storageInsert(sd2, null, true);
  assert.ok(belt.overlays.some((o: any) => o.state === "screwdriver_head") && belt.overlays.some((o: any) => o.state === "screwdriver" && o.color === sd2.color), "on the belt");
  sd2.forceMove(here);
  assert.ok(!belt.overlays.some((o: any) => o.state === "screwdriver_head"), "off the belt");

  // ---- the eyes ----
  user.zoneSelected = "chest";
  SD.attack(victim, user);
  assert.ok(!moodOf(victim)?.events.has("eye_stab"), "a body blow is just a stab");
  user.zoneSelected = "eyes";
  const r = Math.random;
  Math.random = () => 0.99;
  const head = victim.getBodypart("head");
  const before = head.bruteDam;
  SD.attack(victim, user);
  Math.random = r;
  const eyes = getOrgan(victim, "eye_sight") as any;
  assert.ok(head.bruteDam - before === 7, "seven to the head");
  assert.ok(eyes.damage >= 2 && victim.eyeBlurry > 0, "the eyes hurt");
  assert.ok(moodOf(victim)?.events.has("eye_stab"), "that'll stick with them");
  // badly hurt eyes go nearsighted
  eyes.damage = 9;
  Math.random = () => 0.99;
  SD.attack(victim, user);
  Math.random = r;
  assert.ok(victim.traits.hasFrom(Trait.Nearsight, "eye_damage"), "nearsighted");

  // ---- eye protection and pacifism ----
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/sunglasses", null);
  victim.equipToSlot(glasses, "glasses", true);
  chat.length = 0;
  SD.attack(victim, user);
  assert.ok(said("remove"), "covered eyes");
  victim.unequip(glasses, true);
  user.traits.add(Trait.Pacifism, "test");
  chat.length = 0;
  SD.attack(victim, user);
  assert.ok(said("You don't want to harm"), "pacifist");
  user.traits.delete(Trait.Pacifism, "test");

  // ---- the hand drill and kitchen knife go for the eyes too ----
  const drill = world.spawn<any>("/obj/item/screwdriver/power", null);
  const knife = world.spawn<any>("/obj/item/kitchen/knife", null);
  for (const I of [drill, knife]) {
    const v = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
    I.attack(v, user);
    assert.ok(moodOf(v)?.events.has("eye_stab"), `${I.name} stabs eyes`);
  }

  // ---- wirecutters cut cable cuffs, not real ones ----
  const cable = world.spawn<any>("/obj/item/restraints/handcuffs/cable", null);
  victim.equipToSlot(cable, "handcuffed", true);
  user.zoneSelected = "chest";
  WC.attack(victim, user);
  assert.ok(!victim.handcuffed && cable.destroyed, "snipped");
  const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", null);
  victim.equipToSlot(cuffs, "handcuffed", true);
  WC.attack(victim, user);
  assert.ok(victim.handcuffed === cuffs, "real cuffs hold");

  // ---- a forkful of omelette ----
  const fork = world.spawn<any>("/obj/item/kitchen/fork", null);
  const omelette = world.spawn<any>("/obj/item/reagent_containers/food/snacks/omelette", here);
  const total = omelette.reagents.total;
  omelette.attackBy(fork, user);
  assert.ok(fork.forkload && fork.iconState === "forkloaded" && omelette.reagents.total === total - 1, "loaded");
  omelette.attackBy(fork, user);
  assert.ok(said("You already have omelette"), "one at a time");
  const load = fork.forkload;
  fork.attack(victim, user);
  assert.ok(!fork.forkload && fork.iconState === "fork" && victim.reagents.amount(load) > 0, "fed");
});
