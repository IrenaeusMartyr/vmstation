// The away mission odds and ends (modules/awaymissions): away_props.dm, super_secret_room.dm, pamphlet.dm,
// bluespaceartillery.dm, corpse.dm's odd spawners, Academy.dm, Cabin.dm's lumbermill and stationCollision.dm
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("away mission props", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.anchored || c.isMob?.());
  let mid: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!free(t)) continue;
    const ok = [[-1, 0], [1, 0], [0, 1], [0, -1], [2, 0], [-2, 0]].every(([dx, dy]) => free(world.turfAt(t!.x + dx, t!.y + dy, t!.z)));
    if (ok) { mid = t; break; }
  }
  assert.ok(mid, "found room");
  const at = (dx: number, dy: number) => world.turfAt(mid.x + dx, mid.y + dy, mid.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", at(-1, 0));
  const said: string[] = [];
  const oldChat = user.toChat.bind(user);
  user.toChat = (m: string) => { said.push(m); oldChat(m); };

  // The one-way effect lets things in only from its dir: dir 4 means coming in heading east
  const oneway = world.spawn<any>("/obj/effect/oneway", at(0, 0), { dir: 4 });
  assert.ok(oneway.canPass(user, at(0, 0), at(-1, 0)), "in from the west, heading east");
  user.forceMove(at(1, 0));
  assert.ok(!oneway.canPass(user, at(0, 0), at(1, 0)), "not from the east");
  oneway.qdel();

  // The path blocker stops anyone carrying a blocked type
  const blocker = world.spawn<any>("/obj/effect/path_blocker", at(0, 0), { blockedTypes: ["/obj/item/pen"] });
  assert.ok(blocker.canPass(user), "nothing blocked on them");
  const pen = world.spawn<any>("/obj/item/pen", user.getTurf());
  user.putInHands(pen);
  assert.ok(!blocker.canPass(user), "the pen is blocked");
  blocker.reverse = true;
  assert.ok(blocker.canPass(user), "reversed, only pens go through");
  blocker.qdel();
  pen.qdel();

  // Rupees jump into your hands
  const rupee = world.spawn<any>("/obj/item/rupee", at(0, 0));
  assert.ok(["#008000", "#0000FF", "#FF0000", "#800080"].includes(rupee.color), "coloured glass");
  user.forceMove(at(0, 0));
  rupee.crossed(user, at(1, 0));
  assert.ok(user.allItems().includes(rupee), "picked up");

  // The pamphlet keeps its icon with words on it
  const pamphlet = world.spawn<any>("/obj/item/paper/pamphlet/gateway", at(0, 0));
  pamphlet.updateIcon();
  assert.equal(pamphlet.iconState, "pamphlet");

  // Bluespace artillery: charge, then a strike on the chosen area
  const arty = world.spawn<any>("/obj/machinery/artillerycontrol", at(1, 0));
  assert.ok(arty.uiData().html.includes("Charge progress: 60/60"));
  const { teleportLocs } = await import("../src/engine/area");
  const areaName = [...teleportLocs().keys()][0];
  const oldChoose = prompts.choose;
  (prompts as any).choose = async () => areaName;
  await arty.openFire(user);
  assert.equal(arty.reload, 0, "fired");
  arty.process();
  assert.equal(arty.reload, 1, "recharging");
  (prompts as any).choose = oldChoose;

  // The corrupted AI corpse and the squashed facehugger
  const aiSpawn = world.spawn<any>("/obj/effect/mob_spawn/AICorpse", at(2, 0), { name: "Corrupted AI" });
  aiSpawn.create(null);
  const ai = at(2, 0).contents.find((c: any) => c.isType("/mob/living/silicon/ai"));
  assert.ok(ai && ai.stat === 3 && ai.name === "Corrupted AI", "a dead AI with the spawner's name");
  assert.ok(ai.aiPDA?.toff, "its messenger off");
  const hugSpawn = world.spawn<any>("/obj/effect/mob_spawn/facehugger", at(-2, 0), { name: "squashed facehugger" });
  hugSpawn.create(null);
  const hugger = at(-2, 0).contents.find((c: any) => c.isType("/obj/item/clothing/mask/facehugger"));
  assert.ok(hugger && hugger.huggerStat === 3 && hugger.name === "squashed facehugger", "a dead facehugger");

  // The Academy's defensive system summons a teacher for an intruder
  const spawner = world.spawn<any>("/obj/structure/academy_wizard_spawner", at(2, 0));
  spawner.summonWizard();
  const teacher = spawner.currentWizard;
  assert.ok(teacher && teacher.realName === "Academy Teacher", "the teacher");
  assert.ok(teacher.mind.specialRole === "Academy Defender");
  spawner.takeDamage(1000, "brute", "melee", false);
  spawner.deconstruct();
  assert.equal(spawner.iconState, "forge_off", "broken down");

  // The rune ladders won't take wizards
  const { wizards } = await import("../src/game/antag/wizard");
  assert.ok(wizards.has(teacher.mind), "the teacher is a wizard");
  const runeA = world.spawn<any>("/obj/structure/ladder/unbreakable/rune", at(0, 1));
  const runeB = world.spawn<any>("/obj/structure/ladder/unbreakable/rune", at(0, -1));
  runeA.up = runeB;
  teacher.forceMove(at(0, 0));
  runeA.use(teacher);
  assert.equal(teacher.getTurf(), at(0, 0), "the wizard stays put");
  user.forceMove(at(0, 0));
  runeA.use(user);
  assert.equal(user.getTurf(), at(0, -1), "anyone else is taken");
  assert.equal(runeA.iconState, "1", "the rune doesn't redraw as a ladder");

  // Station Collision: the safe's code is spread over the hints
  const safe = world.spawn<any>("/obj/item/storage/secure/safe/sc_ssafe", at(1, 0));
  const prison = world.spawn<any>("/obj/item/paper/fluff/awaymissions/stationcollision/safehint_paper_prison", at(1, 0));
  const hydro = world.spawn<any>("/obj/item/paper/fluff/awaymissions/stationcollision/safehint_paper_hydro", at(1, 0));
  assert.equal(safe.lCode.length, 5);
  assert.ok(safe.lSet);
  assert.ok(prison.info.includes(`'${safe.lCode[0]}\u2217\u2217${safe.lCode[3]}\u2217'`), "the smudged digits");
  assert.ok(hydro.info.includes(`'${safe.lCode[1]}'`), "the shredded digit");
  assert.ok(safe.contents.some((c: any) => c.isType("/obj/item/soulstone")), "the prototype weaponry");
  world.spawn<any>("/obj/effect/landmark/sc_bible_spawner", at(-1, 0));
  const bible = at(-1, 0).contents.find((c: any) => c.isType("/obj/item/storage/book/bible/booze"));
  assert.ok(bible && bible.name === "The Holy book of the Geometer", "the Geometer's book");
  const hint = bible.contents.find((c: any) => c.isType("/obj/item/paper/fluff/awaymissions/stationcollision/safehint_paper_bible"));
  assert.ok(hint.info.includes(`${safe.lCode.slice(2)}'`), "the last three digits");
  assert.ok(!at(-1, 0).contents.some((c: any) => c.isType("/obj/effect/landmark/sc_bible_spawner")), "the spawner is gone");
  const c20r = world.spawn<any>("/obj/item/gun/ballistic/automatic/c20r/sc_c20r", at(1, 0));
  assert.ok(c20r.magazine.storedAmmo.length < 10, "most of the rounds are gone");

  // The lumbermill makes each log's planks twice
  const mill = world.spawn<any>("/obj/machinery/recycler/lumbermill", at(2, 0));
  const log = world.spawn<any>("/obj/item/grown/log", at(2, 0));
  log.seed = { potency: 50 };
  const before = at(2, 0).contents.filter((c: any) => c.isType("/obj/item/stack/sheet/mineral/wood")).reduce((n: number, c: any) => n + c.amount, 0);
  mill.recycleItem(log);
  const after = at(2, 0).contents.filter((c: any) => c.isType("/obj/item/stack/sheet/mineral/wood")).reduce((n: number, c: any) => n + c.amount, 0);
  assert.equal(after - before, 6, "three planks, twice");
  const sheet = world.spawn<any>("/obj/item/stack/sheet/metal", at(2, 0));
  mill.recycleItem(sheet);
  assert.ok(!sheet.destroyed, "anything but logs is left alone");

  // The speaking tile's first words, and the salvation signpost appears
  const tile = world.spawn<any>("/obj/structure/speaking_tile", at(1, 0));
  const post = world.spawn<any>("/obj/structure/signpost/salvation", at(2, 0), { invisibility: 60 });
  user.forceMove(at(0, 0));
  const heard: string[] = [];
  const oldAudible = tile.audibleMessage.bind(tile);
  tile.audibleMessage = (m: string) => { heard.push(m); oldAudible(m); };
  await tile.interact(user);
  assert.ok(heard[0].includes("Welcome to the error handling room."));
  assert.equal(heard.length, 3);
  assert.equal(post.invisibility, 0, "salvation revealed");
  assert.equal(tile.timesSpokenTo, 1);
});
