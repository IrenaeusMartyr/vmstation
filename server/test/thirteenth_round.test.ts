// The thirteenth round of the featurefix ledger
import { before, describe, it } from "node:test";
import assert from "node:assert";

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
});
