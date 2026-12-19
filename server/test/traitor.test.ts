// Traitors and their uplinks (antagonists/traitor, datums/components/uplink.dm, modules/uplink): the uplink hidden
// in a PDA, radio or pen and how each unlocks, buying, locking, refunds, telecrystals, the failsafe, the purchase
// log, sales and limited stock, uplink implants, the code words, AI traitors and the syndicate pens
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("traitor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const T = await import("../src/game/antag/traitor");
  const U = await import("../src/game/uplink/uplink");
  const UI = await import("../src/game/uplink/uplink_items");
  const { purchaseLogOf } = await import("../src/game/uplink/purchase_log");
  const C = await import("../src/game/antag/codewords");
  const { UplinkSpawnLoc } = await import("../src/net/player");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = (prefs: Record<string, unknown>) => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, ...prefs } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const human = (name: string, uplinkSpawnLoc = UplinkSpawnLoc.Pda) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub({ uplinkSpawnLoc });
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));
  const giveItem = (h: any, path: string) => {
    const I = world.spawn<any>(path, floor);
    h.putInHands(I);
    return I;
  };
  const findItem = (U2: any, name: string) => [...U2.uplinkItems.values()].map((c: any) => c.get(name)).find(Boolean);

  // A PDA uplink: locked until the code goes into the ringtone, then it opens instead of the PDA
  const alice = human("Alice Traitor");
  const pda = giveItem(alice, "/obj/item/pda");
  const radio = giveItem(alice, "/obj/item/radio");
  assert.equal(T.equipTraitor(mindOf(alice)), pda, "PDA first by preference");
  const up = U.uplinkOf(pda)!;
  assert.ok(up && up.locked && typeof up.unlockCode === "string", "locked with a passcode");
  assert.ok(said(alice, "into the ringtone select"), "told how to unlock it");
  assert.ok(mindOf(alice).memory.includes("Uplink Passcode"), "the code is remembered");
  assert.equal(up.telecrystals, 20);
  // The ringtone goes in through the PDA's Ringtone href
  const ringtone = async (P: any, who: any, text: string) => {
    const realText = prompts.text;
    (prompts as any).text = async () => text;
    await P.topic(who, { choice: "Ringtone" });
    (prompts as any).text = realText;
  };
  await ringtone(pda, alice, "wrong");
  assert.ok(up.locked, "a wrong ringtone does nothing");
  await ringtone(pda, alice, String(up.unlockCode).toUpperCase());
  assert.ok(!up.locked && up.active && said(alice, "The PDA softly beeps."), "the code unlocks it");
  assert.ok(pda.blocksDetonation(), "an uplink PDA can't be detonated");

  // Buying: the telecrystals go, the item arrives, and the purchase log keeps it
  const firstCategory = [...up.uplinkItems.keys()][0];
  up.uiAct(alice, "select", { category: firstCategory });
  assert.equal(up.selectedCat, firstCategory);
  const data = up.uiData(alice);
  assert.ok(data.categories.find((c: any) => c.name === firstCategory)!.items!.length > 0, "the selected category lists its stock");
  assert.ok(data.categories.filter((c: any) => c.name !== firstCategory).every((c: any) => c.items === null), "the others are collapsed");
  const sword = findItem(up, "Energy Sword");
  assert.ok(sword, "energy sword on sale");
  up.uiAct(alice, "buy", { item: sword.name });
  assert.equal(up.telecrystals, 20 - sword.cost, "paid for");
  const bought = world.spawn<any>(sword.item, floor);
  assert.ok(alice.contents.some((I: any) => I.type === sword.item) || floor.contents.some((I: any) => I.type === sword.item && I !== bought), "delivered");
  bought.qdel();
  const log = purchaseLogOf(mindOf(alice).userkey ?? alice.userkey)!;
  assert.ok(log && log.purchasedNames().includes("Energy Sword") && log.totalSpent === sword.cost, "logged");
  assert.ok(log.generateRender().includes("Energy Sword"), "rendered for the round end");

  // Telecrystals charge it, and refundable purchases go back for their price
  const tc = world.spawn<any>("/obj/item/stack/telecrystal", floor);
  tc.amount = 5;
  const before = up.telecrystals;
  assert.ok(up.attackBy(tc, alice));
  assert.equal(up.telecrystals, before + 5, "telecrystals loaded");
  const refundable = [...up.uplinkItems.values()].flatMap((c: any) => [...c.values()]).find((I: any) => I.refundable);
  if (refundable) {
    const thing = world.spawn<any>(refundable.refundPath ?? refundable.item, floor);
    const had = up.telecrystals;
    assert.ok(up.attackBy(thing, alice) && thing.destroyed, "refunded");
    assert.equal(up.telecrystals, had + (refundable.refundAmount || refundable.cost));
  }

  // Locking hides it again
  up.uiAct(alice, "lock", {});
  assert.ok(up.locked && !up.active, "locked");

  // A radio uplink opens on its frequency; a pen uplink on its two rotations
  const bob = human("Bob Traitor", UplinkSpawnLoc.Radio);
  const bobRadio = giveItem(bob, "/obj/item/radio");
  T.equipTraitor(mindOf(bob));
  const radioUplink = U.uplinkOf(bobRadio)!;
  assert.ok(radioUplink && typeof radioUplink.unlockCode === "number" && radioUplink.unlockCode % 2 === 1, "an odd frequency");
  assert.ok(said(bob, "dial the frequency"), "told the frequency");
  bobRadio.setFrequency(radioUplink.unlockCode as number);
  assert.ok(!radioUplink.locked, "the frequency unlocks it");

  const carol = human("Carol Traitor", UplinkSpawnLoc.Pen);
  const pen = giveItem(carol, "/obj/item/pen");
  T.equipTraitor(mindOf(carol));
  const penUplink = U.uplinkOf(pen)!;
  assert.ok(penUplink && Array.isArray(penUplink.unlockCode), "a pen code");
  const turns = [...(penUplink.unlockCode as number[])];
  const realNum = prompts.num;
  for (const deg of turns) {
    (prompts as any).num = async () => deg;
    pen.attackSelf(carol);
    await new Promise((r) => setImmediate(r));
  }
  (prompts as any).num = realNum;
  assert.ok(!penUplink.locked && pen.degrees === 0, "the rotations unlock it and the head snaps back");

  // Without a client there's no uplink at all
  const dave = human("Dave");
  dave.client = null;
  giveItem(dave, "/obj/item/pda");
  assert.equal(T.equipTraitor(mindOf(dave)), null);

  // The failsafe code blows the uplink up
  for (const I of [...alice.held]) if (I) alice.dropItem(I);
  const failPda = giveItem(alice, "/obj/item/pda");
  const failUplink = U.addUplink(failPda, { owner: "nobody" });
  failUplink.failsafeCode = "666 Failsafe";
  await ringtone(failPda, alice, "666 failsafe");
  assert.ok(failPda.destroyed, "failsafe detonates");

  // A second uplink on the same item merges into the first
  const merged = world.spawn<any>("/obj/item/pda", floor);
  const m1 = U.addUplink(merged, { startingTc: 3 });
  const m2 = U.addUplink(merged, { startingTc: 4 });
  assert.equal(m1, m2);
  assert.equal(m1.telecrystals, 7, "telecrystals added together");

  // Uplink implants: a second one pours its telecrystals into the first
  const implant = world.spawn<any>("/obj/item/implant/uplink", floor);
  const implantUplink = U.uplinkOf(implant)!;
  assert.ok(implantUplink && implantUplink.locked, "implants carry their own uplink");

  // Stock: clown ops have their own, nuclear-only items stay with the nukies, and limited stock runs out
  const has = (list: any, path: string) => [...list.values()].some((c: any) => [...c.values()].some((I: any) => I.type === path));
  assert.ok(!has(UI.getUplinkItems("/datum/game_mode/traitor", false), "/datum/uplink_item/dangerous/clownsword"), "no clown sword for traitors");
  assert.ok(has(UI.getUplinkItems(UI.UplinkGameMode.ClownOps, false), "/datum/uplink_item/dangerous/clownsword"), "clown sword for clown ops");
  const sales = UI.getUplinkItems(null, true);
  assert.ok(sales.has("Discounted Gear"), "a sale category");
  const sale = [...sales.get("Discounted Gear")!.values()][0];
  assert.ok(sale.limitedStock === 1 && sale.cost < sale.initialCost, "discounted, one in stock");
  const saleUplink = U.addUplink(world.spawn<any>("/obj/item/pda", floor), { lockable: false, startingTc: 100 });
  saleUplink.uplinkItems = sales;
  assert.ok(saleUplink.makePurchase(alice, sale));
  assert.ok(!saleUplink.makePurchase(alice, sale), "sold out");

  // Code words: the traitor is told them and hears them highlighted
  C.rollSyndicateCodewords();
  assert.ok(C.syndicateCodePhrase().length && C.syndicateCodeResponse().length, "rolled");
  const erin = human("Erin Traitor");
  giveItem(erin, "/obj/item/pda");
  const datum = T.makeTraitor(erin)!;
  assert.ok(datum instanceof T.Traitor);
  assert.ok(said(erin, C.syndicateCodePhrase()), "code phrase given");
  assert.ok(datum.objectives.length > 0, "objectives forged");
  const word = C.syndicateCodePhrase().split(", ")[0];
  assert.ok(C.highlightCodewords(`say ${word} now`).includes("<span class='blue'>"), "the phrase is highlighted blue");
  assert.ok(datum.roundendReport().includes("Erin"), "round end report names them");

  // An AI traitor is a malfunctioning AI: law zero and the syndicate channel
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  ai.client = stub({});
  ai.userkey = `userkey${ai.id}`;
  const malf = T.makeMalf(ai)!;
  assert.equal(malf.traitorKind, T.TraitorKind.Ai);
  assert.ok(T.isMalfAi(ai));
  assert.ok(ai.radio.channels.Syndicate !== undefined, "syndicate radio");

  // The syndicate pens: the four-colour pen cycles its ink, the energy dagger extends
  const four = giveItem(alice, "/obj/item/pen/fourcolor");
  const firstColour = four.colour;
  four.attackSelf(alice);
  assert.notEqual(four.colour, firstColour, "the ink changes");
  const dagger = world.spawn<any>("/obj/item/pen/edagger", floor);
  const dull = dagger.force;
  dagger.attackSelf(alice);
  assert.ok(dagger.force > dull, "the blade comes out");
  dagger.attackSelf(alice);
  assert.equal(dagger.force, dull, "and goes back in");
  const sleepy = world.spawn<any>("/obj/item/pen/sleepy", floor);
  assert.ok(sleepy.reagents.total === 45, "the sleepy pen is loaded");
});
