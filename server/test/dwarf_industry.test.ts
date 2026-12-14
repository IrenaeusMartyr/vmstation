// The dwarfs' fortress and industry (tgstation PR #27761): the fort ruin, smelting, molds, the anvil, smithed
// weapons, brewing, the bow, clay and adamantine, fort-in-a-box, the royal scepter and holosign projectors
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the dwarf fortress and its industry", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSticker } = await import("../src/game/ticker");
  const { recipesFor } = await import("../src/game/items/items");
  const { typeExists } = await import("../src/engine/typetree");
  const { getOrgan } = await import("../src/game/medical/organs");
  const ind = await import("../src/game/mining/dwarf_industry");
  await bootGame();
  SSticker.phase = "playing";

  // The fort ruin loads with everything in it
  const lvl = world.loadSpaceLevel("dwarf test", "space", 60, 60, [["RandomRuins/LavaRuins/lavaland_surface_dorffort.json", 5, 5]]);
  const all = (path: string) => lvl.turfs.flatMap((t: any) => (t ? t.contents.filter((c: any) => c.isType(path)) : []));
  for (const p of ["/obj/machinery/migrant_spawner", "/obj/machinery/smelter", "/obj/machinery/anvil", "/obj/machinery/brewing_barrel", "/obj/item/smith_hammer", "/obj/item/holosign_creator/mandate", "/obj/item/gun/ballistic/bow", "/obj/item/storage/backpack/quiver"]) {
    assert.ok(all(p).length, `the fort has ${p}`);
  }
  const portal: any = all("/obj/machinery/migrant_spawner")[0];
  const at = (dx: number, dy = 0) => world.turfAt(40 + dx, 40 + dy, lvl.z) as any;

  // A dwarf, through the portal, and a human
  const ghost = world.spawn<any>("/mob/dead/observer", at(0));
  const { defaultPreferences } = await import("../src/net/player");
  const prefs = { ...defaultPreferences("urist"), species: "human", gender: "male", age: 30, realName: "Bob", randomName: false, skinTone: "caucasian1", hairStyle: "Bald", hairColor: "#000", facialHairStyle: "Shaved", facialHairColor: "#000", eyeColor: "#000", underwear: "Nude", undershirt: "Nude", socks: "Nude", backpack: "Backpack", features: {} };
  const said: string[] = [];
  const base: any = { roleBans: new Map(), openWindow() {}, userkey: "urist", mob: ghost, prefs, setMob(m: any) { base.mob = m; m.client = player; m.userkey = base.userkey; } };
  const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
  (world.players as Set<any>).add(player);
  portal.attackGhost(ghost);
  portal.becomeBy(player);
  const dwarf = player.mob;
  dwarf.forceMove(at(0));
  dwarf.toChat = (m: string) => said.push(m);
  dwarf.doAfter = async () => true;
  dwarf.doMob = async () => true;
  const human = world.spawn<any>("/mob/living/carbon/human", at(1));
  human.toChat = (m: string) => said.push(m);
  const put = (m: any, path: string, dx = 0) => {
    const it = world.spawn<any>(path, at(dx));
    m.putInHands(it);
    return it;
  };

  // The smelter: only dwarfs, ore to a bucket of molten metal
  const smelter = world.spawn<any>("/obj/machinery/smelter", at(0, 1));
  const ore = put(human, "/obj/item/stack/ore/iron");
  ore.amount = 2;
  smelter.attackBy(ore, human);
  assert.ok(said.pop()!.includes("comprehend"), "humans don't get it");
  human.dropItem(ore);
  dwarf.putInHands(ore);
  smelter.attackBy(ore, dwarf);
  assert.equal(ore.amount, 1, "one ore smelted");
  const bucket: any = world.turfAt(40, 41, lvl.z)!.contents.find((c: any) => c.isType("/obj/item/reagent_containers/glass/bucket"));
  assert.ok(bucket && bucket.reagents.amount("/datum/reagent/iron") > 25 && bucket.name === "bucket of Iron", "a bucket of molten iron");

  // Clay becomes molds
  const titles = recipesFor("/obj/item/stack/sheet/mineral/clay").map((r: any) => r?.title);
  assert.ok(titles.includes("sword mold") && titles.includes("bar mold") && titles.includes("crossbow mold"), "clay makes molds");
  assert.ok(recipesFor("/obj/item/stack/sheet/mineral/wood").some((r: any) => r?.title === "broom"), "wood makes brooms");

  // Cast a blade on the anvil
  const anvil = world.spawn<any>("/obj/machinery/anvil", at(1, 1));
  const mold = put(dwarf, "/obj/item/reagent_containers/glass/mold/sword");
  bucket.reagents.transferTo(mold.reagents, 10);
  anvil.attackBy(mold, dwarf);
  assert.ok(said.pop()!.includes("not enough"), "a full cast or nothing");
  bucket.reagents.transferTo(mold.reagents, 15);
  anvil.attackBy(mold, dwarf);
  assert.equal(anvil.currentMold, mold, "the mold is on the anvil");
  const hammer = put(dwarf, "/obj/item/smith_hammer");
  anvil.attackBy(hammer, dwarf);
  const here = world.turfAt(41, 41, lvl.z)!.contents as any[];
  const blade = here.find((c) => c instanceof ind.MoldResult);
  assert.ok(blade && blade.name === "Iron blade" && blade.smeltedMaterial === "/datum/reagent/iron" && blade.attackAmt === 15, "an iron blade");
  assert.ok(here.some((c) => c.type === "/obj/item/reagent_containers/glass/mold/sword" && c !== mold), "and the mold back");
  // A bar mold makes five sheets
  const bar = here.find((c) => c.type === "/obj/item/reagent_containers/glass/mold/sword");
  bar.qdel();
  // A bucket holds 70: smelt the other ore for a second bucket
  smelter.attackBy(ore, dwarf);
  const barMold = put(dwarf, "/obj/item/reagent_containers/glass/mold/bar");
  const bucket2: any = (world.turfAt(40, 41, lvl.z)!.contents as any[]).find((c) => c.isType("/obj/item/reagent_containers/glass/bucket") && c !== bucket);
  bucket2.reagents.transferTo(barMold.reagents, 25);
  anvil.attackBy(barMold, dwarf);
  anvil.attackBy(hammer, dwarf);
  const sheets = (world.turfAt(41, 41, lvl.z)!.contents as any[]).find((c) => c.isType("/obj/item/stack/sheet/metal"));
  assert.ok(sheets && sheets.amount === 5, "five metal sheets");

  // The broadsword: the blade goes in, the sword takes its stats, and wears out with every hit
  assert.ok(typeExists("/datum/crafting_recipe/dwarf/broadsword") && typeExists("/datum/crafting_recipe/dwarf/farm"), "smithing recipes");
  const sword = world.spawn<any>("/obj/item/smithed_sword", at(0));
  blade.forceMove(sword);
  sword.checkParts([blade]);
  assert.ok(sword.name === "Iron broadsword" && sword.force === 30 && sword.partOverlay, "an iron broadsword");
  dwarf.putInHands(sword);
  human.attackedBy(sword, dwarf);
  assert.equal(sword.objIntegrity, 192, "eight integrity a hit for iron");

  // Brewing: crops in, ale out, and the ale keeps a dwarf's vessel topped up
  dwarf.dropItem(sword);
  dwarf.dropItem(hammer);
  const barrel = world.spawn<any>("/obj/machinery/brewing_barrel", at(2, 1));
  const potato = put(dwarf, "/obj/item/reagent_containers/food/snacks/grown/potato");
  barrel.attackBy(potato, dwarf);
  const wheat = put(dwarf, "/obj/item/reagent_containers/food/snacks/grown/wheat");
  barrel.attackBy(wheat, dwarf);
  const potato2 = put(dwarf, "/obj/item/reagent_containers/food/snacks/grown/potato");
  barrel.attackBy(potato2, dwarf);
  assert.ok(said.pop()!.includes("already brewing"), "one of each");
  dwarf.dropItem(potato2);
  barrel.attackHand(dwarf);
  const mug: any = (world.turfAt(42, 41, lvl.z)!.contents as any[]).find((c) => c.isType("/obj/item/reagent_containers/food/drinks/wooden_mug"));
  const ale = mug?.reagents.get("/datum/reagent/consumable/ethanol/customizable");
  assert.ok(ale && ale.data.boozepwr === 90 && mug.name === `${potato.name} ale`, "potato ale, booze power 65 + 25");
  const vessel: any = getOrgan(dwarf, "dwarf_organ");
  vessel.storedAlcohol = 100;
  mug.reagents.transferTo(dwarf.reagents, 10);
  vessel.booze(dwarf);
  assert.ok(vessel.storedAlcohol > 101, "brewed ale fills the vessel by its own booze power");

  // The bow: nock, draw, loose, and the arrow lands for picking up again
  const bow = put(dwarf, "/obj/item/gun/ballistic/bow");
  bow.chambered = null;
  bow.updateIcon();
  assert.equal(bow.iconState, "bow_unloaded");
  const arrow = put(dwarf, "/obj/item/ammo_casing/caseless/arrow");
  bow.attackBy(arrow, dwarf);
  assert.ok(bow.chambered && bow.iconState === "bow_loaded", "nocked");
  bow.attackSelf(dwarf);
  assert.ok(bow.readyToFire && bow.iconState === "bow_firing" && bow.slowdown === 2, "drawn");
  bow.afterAttack(at(5), dwarf, false);
  assert.ok(!bow.chambered && !bow.readyToFire, "loosed");
  const { Master } = await import("../src/controllers/master");
  for (let i = 0; i < 40; i++) Master.tick();
  assert.ok(lvl.turfs.some((t: any) => t?.contents.some((c: any) => c.isType("/obj/item/ammo_casing/caseless/arrow"))), "the arrow can be picked up again");

  // Clay and adamantine: in the random rock, pinged by beard sense, and adamantine wakes something
  const { EXTRA_MINERALS } = await import("../src/game/mining/mining");
  assert.equal(EXTRA_MINERALS.get("/turf/closed/mineral/random/volcanic")!["/turf/closed/mineral/clay"], 15);
  const rock = world.changeTurf(at(-2), "/turf/closed/mineral/adamantine") as any;
  assert.equal(rock.scanIcon, "icons/vm/dwarf/effects/ore_visuals.dmi");
  rock.getsDrilled(dwarf);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(at(-2).contents.some((c: any) => c.isType("/obj/item/stack/ore/adamantine")), "adamantine ore");
  assert.ok(at(-2).contents.some((c: any) => c.isType("/obj/effect/rend/hfs")), "and an ancient evil");

  // Clay spreads like the other ores; adamantine doesn't
  const { resolvedVars } = await import("../src/engine/typetree");
  assert.ok(resolvedVars("/turf/closed/mineral/clay").spreadChance === 20 && resolvedVars("/turf/closed/mineral/clay").spread === 1, "clay spreads");
  assert.equal(resolvedVars("/turf/closed/mineral/adamantine").spread, 0);

  // Bolts and the smeltery need you to stand by an anvil: a machine counts as the recipe's tool
  const { personalCrafting, craftingRecipes } = await import("../src/game/crafting/personal_crafting");
  const crafting = personalCrafting(dwarf)!;
  const bolts = craftingRecipes().find((r) => r.type === "/datum/crafting_recipe/dwarf/bolts")!;
  dwarf.forceMove(at(0));
  const metal = put(dwarf, "/obj/item/stack/sheet/metal");
  metal.amount = 10;
  const anvilNear = (world.turfAt(dwarf.x + 1, dwarf.y + 1, lvl.z)!.contents as any[]).some((c) => c.isType("/obj/machinery/anvil"));
  assert.ok(anvilNear, "the anvil from earlier is beside the dwarf");
  assert.equal(crafting.checkTools(dwarf, bolts, crafting.getSurroundings(dwarf)), true, "next to the anvil");
  const away = world.turfAt(10, 10, lvl.z);
  const here0 = dwarf.loc;
  dwarf.forceMove(away);
  assert.equal(crafting.checkTools(dwarf, bolts, crafting.getSurroundings(dwarf)), false, "away from it");
  dwarf.forceMove(here0);
  metal.qdel();

  // Ale poured into ale takes on the other's ingredients and strength
  const mugA = world.spawn<any>("/obj/item/reagent_containers/food/drinks/wooden_mug", at(5));
  const mugB = world.spawn<any>("/obj/item/reagent_containers/food/drinks/wooden_mug", at(5));
  const ALE = "/datum/reagent/consumable/ethanol/customizable";
  mugA.reagents.add(ALE, 30, { contained: ["/datum/reagent/medicine/charcoal"], boozepwr: 40 });
  mugB.reagents.add(ALE, 30, { contained: ["/datum/reagent/consumable/nutriment"], boozepwr: 70 });
  mugB.reagents.transferTo(mugA.reagents, 10);
  const mixed = mugA.reagents.get(ALE);
  assert.deepEqual(mixed.contained.map((r: any) => r.type).sort(), ["/datum/reagent/consumable/nutriment", "/datum/reagent/medicine/charcoal"]);
  assert.equal(mixed.boozepwr, 70);

  // Dorm-in-a-box makes room for six more migrants
  const before = portal.spawnsLeft;
  const dorm = world.spawn<any>("/obj/item/survivalcapsule/fort_in_a_box/dorm", world.turfAt(30, 20, lvl.z));
  assert.equal(dorm.deploy(null), true, "the dorm unfolds");
  assert.equal(portal.spawnsLeft, before + 6);

  // The royal scepter: a mandate every dwarf hears about
  const scepter = put(human, "/obj/item/holosign_creator/mandate");
  human.doAfter = async () => true;
  human.doMob = async () => true;
  said.length = 0;
  await ind.issueMandate(scepter, at(3, -1), human, "Strike the earth");
  const sign = at(3, -1).contents.find((c: any) => c.isType("/obj/structure/holosign/mandate"));
  assert.ok(sign && sign.mandate === "Strike the earth", "the mandate is up");
  assert.ok(said.some((m) => m.includes("Strike the earth")), "and the dwarf heard it");
  // Ordinary holosign projectors work too
  const jani = put(human, "/obj/item/holosign_creator");
  jani.afterAttack(at(4, -1), human, true);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(at(4, -1).contents.some((c: any) => c.isType("/obj/structure/holosign/wetsign")), "a wet floor sign");
  jani.afterAttack(at(4, -1), human, true);
  assert.ok(!at(4, -1).contents.some((c: any) => c.isType("/obj/structure/holosign/wetsign")), "and gone again");
});
