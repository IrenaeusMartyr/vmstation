// What monkeys wear, how they look, how fast they go, and what Pun Pun remembers; the bounty hunters' trap, the
// hivebot beacon and the forcefields; helmets with a visor or a siren
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

process.env.VMSTATION_ENV = "testing";

test("monkeys, traps and forcefields", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { readNpcSave, NPC_SAVES } = await import("../src/game/npc_saves");
  await bootGame();
  const lvl = world.loadSpaceLevel("monkey test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const person = (path: string, x: number, y: number) => {
    const M = spawn(path, x, y);
    M.said = [];
    M.toChat = (m: string) => M.said.push(m);
    return M;
  };
  const states = (M: any) => M.appearance().overlays.map((o: any) => `${o.icon}:${o.state}`);

  await t.test("a monkey wears a hat, a mask, something round its neck and a backpack", () => {
    const M = person("/mob/living/carbon/monkey", 5, 5);
    const hat = spawn("/obj/item/clothing/head/fedora", 5, 5), bag = spawn("/obj/item/storage/backpack", 5, 5), shoes = spawn("/obj/item/clothing/shoes/sneakers/black", 5, 5);
    assert.ok(!M.equipToSlot(shoes, "shoes") && !M.equipToSlot(hat, "wear_mask"));
    assert.ok(M.equipToSlot(hat, "head") && M.equipToSlot(bag, "back"));
    assert.ok(!M.canEquip(spawn("/obj/item/clothing/head/fedora", 5, 5), "head"), "one hat at a time");
    assert.ok(states(M).includes(`icons/mob/head:${hat.iconState}`) && states(M).includes("icons/mob/animal_parts:monkey_head"));
    const hud = M.hudData();
    assert.equal(hud.kind, "monkey");
    assert.equal(hud.slots.find((s: any) => s.slot === "back").item.id, bag.id);
    M.unequipEverything();
    assert.ok(!M.slots.head && hat.loc === at(5, 5) && !states(M).some((s: string) => s.startsWith("icons/mob/head")));
    const mask = spawn("/obj/item/clothing/mask/gas", 5, 5), hood = spawn("/obj/item/clothing/head/helmet/space/syndicate", 5, 5);
    assert.ok(M.equipToSlot(mask, "wear_mask") && states(M).some((s: string) => s.startsWith("icons/mob/mask")));
    M.equipToSlot(hood, "head");
    assert.ok(!states(M).some((s: string) => s.startsWith("icons/mob/mask")), "the helmet covers the mask");
  });

  await t.test("it slows down hurt and speeds up on morphine", () => {
    const M = person("/mob/living/carbon/monkey", 8, 5);
    M.adjustBruteLoss(50);
    assert.equal(M.movespeedModifiers.get("monkey_health")?.slowdown, 2);
    M.reagents.add("/datum/reagent/medicine/morphine", 5);
    assert.equal(M.movespeedModifiers.get("monkey_reagent")?.slowdown, -1);
  });

  await t.test("Pun Pun's name, chain and hat carry over", () => {
    fs.rmSync(`${NPC_SAVES}/Punpun.json`, { force: true });
    const first = spawn("/mob/living/carbon/monkey/punpun", 10, 5), name = first.name;
    assert.equal(first.realName, name);
    first.equipToSlot(spawn("/obj/item/clothing/head/fedora", 10, 5), "head");
    first.death();
    assert.deepEqual(readNpcSave("Punpun"), { ancestor_name: name, ancestor_chain: 2, relic_hat: "/obj/item/clothing/head/fedora", relic_mask: null });
    const second = spawn("/mob/living/carbon/monkey/punpun", 12, 5);
    assert.ok(second.name === `${name} II` && second.slots.head.type === "/obj/item/clothing/head/fedora");
    second.gib();
    assert.equal(readNpcSave("Punpun")!.ancestor_name, null);
  });

  await t.test("a riot helmet's visor and the helmet of justice", () => {
    const H = person("/mob/living/carbon/human", 15, 5), riot = spawn("/obj/item/clothing/head/helmet/riot", 15, 5), cover = riot.flagsCover;
    riot.attackSelf(H);
    assert.ok(riot.up && riot.iconState === "riotup" && riot.flagsCover === 0 && cover !== 0);
    assert.ok(H.said.at(-1).startsWith("You push the visor up on"));
    const siren = spawn("/obj/item/clothing/head/helmet/justice", 15, 5);
    let sounds = 0;
    siren.playSound = () => sounds++;
    siren.attackSelf(H);
    assert.ok(siren.up && sounds === 1 && siren.iconState === "justiceup");
  });

  await t.test("a bounty trap", async () => {
    const H = person("/mob/living/carbon/human", 20, 5), trap = spawn("/obj/item/bountytrap", 20, 5), V = person("/mob/living/carbon/human", 21, 5);
    H.putInHands(trap);
    trap.attackSelf(H);
    const set = trap.storedTrap;
    assert.ok(set.loc === at(20, 5) && trap.loc === set && set.name === trap.name);
    set.crossed(V);
    assert.ok(set.loc === at(20, 5), "only for fugitives");
    let call = "";
    trap.radio.talkInto = (_: any, m: string) => (call = m);
    V.mind = { antagDatums: [{ isType: (p: string) => p === "/datum/antagonist/fugitive" }] };
    set.lastTrigger = -1000;
    set.crossed(V);
    assert.ok(trap.loc === at(20, 5) && set.loc === trap && call.startsWith("Fugitive has triggered") && V.paralyzedUntil > Date.now());
  });

  await t.test("the hivebot beacon and forcefields", () => {
    const B = spawn("/obj/structure/hivebot_beacon", 25, 20);
    B.warpbots();
    assert.equal(at(25, 20).contents.filter((a: any) => a.isType("/mob/living/simple_animal/hostile/hivebot")).length, 10);
    assert.ok(spawn("/obj/effect/forcefield/cult", 30, 5).timeleft === 200 && spawn("/obj/effect/forcefield/mime/advanced", 30, 6).timeleft === 600);
    const wall = spawn("/obj/effect/forcefield/slimewall", 30, 7);
    assert.ok(wall.opacity && wall.density);

    spawn("/obj/effect/landmark/shuttle_arena_safe", 35, 30);
    const L = person("/mob/living/carbon/human", 34, 5), exit = spawn("/obj/effect/forcefield/arena_shuttle", 35, 5);
    exit.bumpedBy(L);
    assert.ok(L.loc === at(34, 5), "not worthy");
    const head = spawn("/obj/item/bodypart/head", 33, 5);
    L.pulling = head;
    exit.bumpedBy(L);
    assert.ok(head.destroyed && L.loc === at(35, 30));
  });
});
