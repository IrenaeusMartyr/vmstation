// The friendly animals (simple_animal/friendly/): the cockroach squashed underfoot, the penguin's waddle, the mouse's
// death and the dead mouse butchered, make_babies() never counting the children, emotes code asks for being silent,
// the pets' collars, cow tipping, milking the udder, and a fertile egg hatching
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("friendly animals", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat, Intent } = await import("../src/engine/mob");
  const { isWaddling } = await import("../src/game/components/waddling");
  const { bindRoundState, currentRoundState } = await import("../src/game/gamemodes/round_state");
  await bootGame();
  const lvl = world.loadSpaceLevel("friendly test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", at(2, 2));
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const { defaultPreferences } = await import("../src/net/player");
  H.client = new Proxy({ mob: H, userkey: "farmer", prefs: defaultPreferences("stub"), toChat: (m: string) => chat.push(m), isAfk: () => false }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });

  // ---- the cockroach: a human stepping on it squashes it half the time; immune to explosions ----
  const roach = world.spawn<any>("/mob/living/simple_animal/cockroach", at(3, 2));
  roach.squishChance = 100;
  roach.crossed(H, at(2, 2));
  assert.ok(roach.destroyed || roach.stat === Stat.Dead, "squashed");
  const roach2 = world.spawn<any>("/mob/living/simple_animal/cockroach", at(4, 2));
  roach2.exAct(1);
  assert.ok(!roach2.destroyed && roach2.stat !== Stat.Dead, "explosions don't");
  // Nor does the nuke
  const state = currentRoundState();
  bindRoundState({ ...state, stationWasNuked: () => true });
  roach2.death();
  assert.ok(!roach2.destroyed && roach2.stat !== Stat.Dead, "cockroaches are immune to nukes");
  bindRoundState(state);

  // ---- the penguin waddles ----
  const penguin = world.spawn<any>("/mob/living/simple_animal/pet/penguin", at(5, 5));
  assert.ok(isWaddling(penguin));

  // ---- the mouse: the dead mouse it leaves, toasted by a live cable ----
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse/gray", at(6, 6));
  mouse.death(false, true);
  const body = at(6, 6).contents.find((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/deadmouse"));
  assert.ok(mouse.destroyed && body, "a dead mouse");
  assert.equal(body.desc, "It's toast.");
  assert.equal(body.iconState, "mouse_gray_dead");
  // Butchered with something sharp on harm intent, but only on a surface
  const knife = world.spawn<any>("/obj/item/kitchen/knife", at(2, 2));
  H.putInHands(knife);
  H.intent = Intent.Harm;
  body.attackBy(knife, H);
  assert.ok(body.destroyed && at(6, 6).contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/meat/slab/mouse")));
  H.intent = Intent.Help;

  // ---- make_babies(): a male kitten counts as a partner, and the kittens are never counted ----
  bindRoundState({ ...state, roundInProgress: () => true });
  const queen = world.spawn<any>("/mob/living/simple_animal/pet/cat", at(17, 17));
  queen.gender = "female";
  const kittens = [0, 1, 2, 3].map(() => world.spawn<any>("/mob/living/simple_animal/pet/cat/kitten", at(18, 17)));
  for (const k of kittens) k.gender = "male";
  const baby = queen.makeBabies();
  assert.ok(baby?.isType("/mob/living/simple_animal/pet/cat/kitten"), "four kittens around and still another");
  // Not again for forty seconds
  assert.equal(queen.makeBabies(), null);
  bindRoundState(state);

  // ---- emote("me") from code is never intentional, so it shows nothing ----
  const dog = world.spawn<any>("/mob/living/simple_animal/pet/dog/pug", at(3, 3));
  const before = chat.length;
  dog.customEmote("chases its tail.");
  assert.equal(chat.length, before, "silent");
  // Petting the dog: a heart and nothing said
  dog.attackHand(H);
  assert.ok(at(3, 3).contents.some((c: any) => c.isType("/obj/effect/temp_visual/heart")));

  // ---- the collar: drawn dead once the pet dies ----
  const collar = world.spawn<any>("/obj/item/clothing/neck/petcollar", at(2, 2));
  collar.tagname = "Rex";
  H.dropItemToGround(knife);
  H.putInHands(collar);
  dog.attackBy(collar, H);
  assert.equal(dog.pcollar, collar);
  assert.equal(dog.realName, "Rex", "renamed by the tag");
  dog.death();
  assert.ok(dog.buildOverlays().some((o: any) => o.state === "pug_deadcollar"));
  dog.revive(true);
  assert.ok(dog.buildOverlays().some((o: any) => o.state === "pugcollar"));

  // ---- the cow: tipped over, and milked through its udder ----
  const cow = world.spawn<any>("/mob/living/simple_animal/cow", at(8, 2));
  H.intent = Intent.Disarm;
  cow.attackHand(H);
  assert.equal(cow.iconState, cow.iconDead, "lying there as if dead");
  assert.ok(chat.includes(`<span class='notice'>You tip over ${cow.name}.</span>`));
  H.intent = Intent.Help;
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", at(2, 2));
  cow.stat = Stat.Conscious;
  cow.attackBy(beaker, H);
  assert.ok(beaker.reagents.has("/datum/reagent/consumable/milk"));
  assert.ok(chat.includes("<span class='notice'>You milk udder using the beaker.</span>"), "the udder is what gets milked");

  // ---- a fertile egg on the floor hatches ----
  const egg = world.spawn<any>("/obj/item/reagent_containers/food/snacks/egg", at(12, 12));
  egg.amountGrown = 99;
  egg.process();
  assert.ok(egg.destroyed && at(12, 12).contents.some((c: any) => c.isType("/mob/living/simple_animal/chick")));
});
