// The thirteenth round of the featurefix ledger
import { before, describe, it } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

describe("thirteenth round", () => {
  let world: any;
  let Player: any;
  let runVerb: any;
  let statTabsFor: any;
  let at: (x: number, y: number) => any;
  const chats = new Map<any, string[]>();

  before(async () => {
    ({ world } = await import("../src/engine/world"));
    ({ Player } = await import("../src/net/player"));
    ({ runVerb, statTabsFor } = await import("../src/game/verbs"));
    await (await import("../src/game/index")).bootGame();
    const lvl = world.loadSpaceLevel("thirteenth", "space", 30, 30, []);
    at = (x, y) => world.turfAt(x, y, lvl.z);
    for (let x = 2; x <= 25; x++) for (let y = 2; y <= 25; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
  });

  const player = (name: string, rank: string | null = null) => {
    const p = new Player(name, name, `id_${name}`, null, rank);
    const chat: string[] = [];
    Object.assign(p, { conn: { send() {}, leave() {} }, toChat: (m: string) => chat.push(m), send() {}, openWindow() {}, closeWindow() {}, updateWindow() {}, queueHud() {} });
    chats.set(p, chat);
    world.players.add(p);
    return p;
  };
  const says = (p: any, verb: string) => {
    const chat = chats.get(p)!;
    chat.length = 0;
    runVerb(p, verb, {});
    return chat.join("\n");
  };

  it("a squidperson in the gibber is carp meat and human skin", () => {
    const gib = world.spawn("/obj/machinery/gibber", at(8, 8));
    Object.assign(gib, { stat: 0, meatProduced: 3 });
    const squid = world.spawn("/mob/living/carbon/human/species/squid", at(7, 8));
    squid.realName = squid.name = "Squilliam";
    assert.equal(squid.species.id, "squid");
    squid.forceMove(gib);
    gib.occupant = squid;
    const cook = world.spawn("/mob/living/carbon/human", at(7, 9));
    let made: any[] = [];
    gib.makeMeat = (skin: any, meat: any[]) => (made = [skin, ...meat]);
    gib.addTimer = (fn: () => void) => fn();
    gib.startGibbing(cook);
    assert.ok(squid.destroyed);
    assert.deepEqual(made.map((i) => i.type), ["/obj/item/stack/sheet/animalhide/human", ...Array(3).fill("/obj/item/reagent_containers/food/snacks/carpmeat")]);
    assert.equal(made[1].name, "Squilliam carp fillet");
  });

  it("deadmin takes an admin off adminwho until they readmin", () => {
    const boss = player("boss", "gamemaster");
    const looker = player("looker");
    const admin = player("otheradmin", "admin");
    const list = (p: any) => statTabsFor(p).find((t: any) => t.name === "Admin")?.verbs.map((v: any) => v.label) ?? [];
    assert.ok(list(boss).includes("Deadmin") && !list(boss).includes("Readmin"));
    assert.deepEqual(list(boss), [...list(boss)].sort((a, b) => a.localeCompare(b)), "by name, so it can be found");
    assert.match(says(looker, "adminwho"), /boss is a gamemaster/);

    runVerb(boss, "deadmin", {});
    assert.equal(boss.isAdmin(), false);
    assert.doesNotMatch(says(looker, "adminwho"), /boss/);
    assert.doesNotMatch(says(admin, "adminwho"), /boss/, "not even to other admins");
    assert.ok(list(boss).includes("Readmin") && !list(boss).includes("Deadmin"));

    runVerb(boss, "readmin", {});
    assert.equal(boss.rank, "gamemaster");
    assert.match(says(looker, "adminwho"), /boss is a gamemaster/);
    for (const p of [boss, looker, admin]) world.players.delete(p);
  });

  it("who and adminwho tell players less than admins", () => {
    const boss = player("boss", "gamemaster");
    const looker = player("looker");
    const H = world.spawn("/mob/living/carbon/human", at(12, 12));
    H.realName = H.name = "Lou Kerr";
    H.client = looker;
    Object.assign(looker, { mob: H, inLobby: false });

    boss.fakekey = "nobody in particular";
    assert.match(says(boss, "adminwho"), /boss is a gamemaster <i>\(as nobody in particular\)<\/i> - Lobby/);
    assert.doesNotMatch(says(looker, "adminwho"), /boss/, "in stealth mode");
    const seen = says(looker, "who");
    assert.ok(seen.includes("nobody in particular (0ms)") && !seen.includes("boss"), seen);
    assert.doesNotMatch(says(boss, "who"), /Lou Kerr/, "not while they aren't a ghost");

    const ghost = world.spawn("/mob/dead/observer", at(12, 13));
    ghost.client = boss;
    Object.assign(boss, { mob: ghost, inLobby: false });
    assert.match(says(boss, "who"), /looker - Playing as Lou Kerr/);
    H.stat = 3;
    assert.match(says(boss, "who"), /looker - Playing as Lou Kerr - <b>DEAD<\/b>/);

    boss.fakekey = null;
    boss.lastInput = Date.now() - 11 * 60_000;
    assert.doesNotMatch(says(looker, "adminwho"), /boss/, "away");
    assert.match(says(boss, "adminwho"), /Observing \(AFK\)/);
  });

  it("monkeys and humans keep what makes them who they are", async () => {
    const { monkeyize, humanize, TR_KEEP_ALL, TR_DEFAULTMSG } = await import("../src/game/mobs/transform");
    const { organs } = await import("../src/game/medical/organs");
    const { getDNA } = await import("../src/game/genetics/dna");
    const { getMissingLimbs } = await import("../src/game/mobs/bodyparts");
    const H = world.spawn("/mob/living/carbon/human", at(5, 15));
    H.realName = H.name = "Jane Goodall";
    H.setSpecies("lizard");
    const mind = (await import("../src/game/mind")).mindOf(H);
    const heart = organs(H).find((O: any) => O.slot === "heart")!;
    heart.name = "Jane's heart";
    const implant = world.spawn("/obj/item/implant/tracking", at(5, 15));
    implant.implant(H, null, true);
    const swallowed = world.spawn("/obj/item/coin/gold", H);
    H.getBodypart("chest").cavityItem = swallowed;
    H.getBodypart("l_arm").dropLimb();
    H.adjustBruteLoss(15);
    const hat = world.spawn("/obj/item/clothing/head/hardhat", at(5, 15));
    H.equipToSlot(hat, "head", true);
    const ghost = world.spawn("/mob/dead/observer", at(5, 16));
    ghost.orbit(H);

    const changing = monkeyize(H, TR_KEEP_ALL);
    assert.ok(H.notransform && H.invisibility === 101, "hidden while it changes");
    assert.ok(at(5, 15).contents.some((A: any) => A.isType("/obj/effect/temp_visual/monkeyify")));
    assert.equal(await monkeyize(H), null, "only once");
    const M: any = await changing;
    assert.ok(M.isType("/mob/living/carbon/monkey") && H.destroyed);
    assert.match(M.name, /^monkey/);
    assert.equal(mind.current, M);
    assert.equal(ghost.orbiting, M);
    assert.ok(organs(M).includes(heart) && new Set(organs(M).map((O: any) => O.slot)).size === organs(M).length, "with its own heart, and one of each");
    assert.deepEqual([...M.implants], [implant]);
    assert.equal(M.getBodypart("chest").cavityItem, swallowed);
    assert.deepEqual(getMissingLimbs(M), ["l_arm"]);
    assert.ok(M.getBruteLoss() > 0 && M.getBruteLoss() <= 15, "hurt, less what went with the missing arm");
    assert.equal(hat.loc, at(5, 15), "the clothes are left behind");
    assert.equal(getDNA(M).realName, "Jane Goodall");

    const back: any = await humanize(M, TR_KEEP_ALL | TR_DEFAULTMSG);
    assert.equal(back.realName, "Jane Goodall");
    assert.equal(back.species.id, "lizard");
    assert.equal(mind.current, back);
    assert.ok(organs(back).includes(heart) && back.implants.includes(implant));
    assert.equal(back.slots.head, hat, "and picked up again");
    assert.ok(M.destroyed && !back.destroyed);

    // A monkey that never was anybody
    const stranger: any = await humanize(world.spawn("/mob/living/carbon/monkey", at(9, 15)));
    assert.doesNotMatch(stranger.realName, /monkey/i);
    assert.ok(stranger.name === stranger.realName && stranger.realName.includes(" "));
  });

  it("whoever is inside a machine stays in it", async () => {
    const { monkeyize } = await import("../src/game/mobs/transform");
    const scanner = world.spawn("/obj/machinery/dna_scannernew", at(12, 18));
    const H = world.spawn("/mob/living/carbon/human", at(12, 18));
    H.forceMove(scanner);
    scanner.occupant = H;
    const M: any = await monkeyize(H);
    assert.ok(M.loc === scanner && scanner.occupant === M);
  });

  it("a brain put into a changeling stays a brain", async () => {
    const { makeChangeling } = await import("../src/game/antag/changeling");
    const { organs } = await import("../src/game/medical/organs");
    const ling = world.spawn("/mob/living/carbon/human", at(15, 15));
    makeChangeling(ling);
    organs(ling).find((O: any) => O.slot === "brain")!.remove(ling, true);
    const brain = world.spawn("/obj/item/organ/brain", at(15, 16));
    const B = world.spawn("/mob/living/brain", brain);
    const heard: string[] = [];
    B.toChat = (m: string) => heard.push(m);
    brain.brainmob = B;
    brain.insert(ling, true);
    assert.ok(brain.owner === ling && brain.brainmob === B && !B.destroyed);
    assert.match(heard.join(), /You're still just a brain!/);
    assert.ok(ling.mind.current === ling);
  });

  it("a dead legion leaves behind someone dressed", async () => {
    const { LegionCorpse } = await import("../src/game/mining/legion_corpses");
    const { SSticker } = await import("../src/game/ticker");
    const before = new Set(world.mobs);
    SSticker.phase = "playing";
    const spot = world.spawn("/obj/effect/mob_spawn/human/corpse/damaged/legioninfested", at(20, 20));
    assert.ok(spot instanceof LegionCorpse);
    await passTime(300);
    const bodies = [...world.mobs].filter((m: any) => !before.has(m)) as any[];
    assert.equal(bodies.length, 1);
    // one in ten was a golem, who needs no clothes
    const golem = bodies[0].species.type.startsWith("/datum/species/golem");
    assert.ok(bodies[0].stat === 3 && (golem || bodies[0].slots.w_uniform), "in uniform");
  });

  it("every bomb goes on the bombing list and to the admins", async () => {
    const { secretsLogs } = await import("../src/admin/secrets_logs");
    const boss = player("boss", "gamemaster");
    const H = world.spawn("/mob/living/carbon/human", at(22, 5));
    H.realName = H.name = "Guy Fawkes";
    const grenade = world.spawn("/obj/item/grenade/smokebomb", at(22, 5));
    grenade.logGrenade(H, at(22, 5));
    assert.match(secretsLogs.bombers.at(-1)!, /Guy Fawkes.* has primed a .* at .*\(22, 5, \d+\) for detonation\.$/);
    assert.match(chats.get(boss)!.join("\n"), /Guy Fawkes.* has primed a .*JMP.* for detonation\./);
    world.players.delete(boss);
  });
});
