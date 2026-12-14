// ID cards (cards_ids.dm), chameleon gear (chameleon.dm), money (holochips, cash and coins paid into a card) and the
// standard outfits' post_equip(): the card is labelled from its name and job with its stripes, money goes into the linked
// account, the agent card copies access, the chameleon jumpsuit lists every jumpsuit but its own kind and the
// blacklisted roots, takes on a picked look, and with a chameleon item on you the outfit action dresses you as a job
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cards and chameleon gear", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { openAccount, getDepAccount } = await import("../src/game/economy");
  const { chameleonActionOf } = await import("../src/game/items/chameleon");
  const { equipOutfit } = await import("../src/game/jobs");
  const { centcomAccess, allStationAccess } = await import("../src/game/access");
  const { prompts } = await import("../src/game/input");
  await bootGame();

  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      here = t;
      break;
    }
  }
  assert.ok(here);
  const said: string[] = [];
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = (m: string) => said.push(m);
  H.realName = H.name = "Jane Roe";

  // update_label(): blank, then named with the job; the stripes follow
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.updateLabel();
  assert.strictEqual(card.name, "identification card");
  assert.ok(!card.buildOverlays().some((o: any) => o.state === "assigned"), "no stripe on a blank card");
  card.registeredName = "Jane Roe";
  card.assignment = "Botanist";
  card.updateLabel();
  assert.strictEqual(card.name, "Jane Roe's ID Card (Botanist)");
  const states = card.buildOverlays().map((o: any) => o.state);
  assert.ok(states.includes("assigned") && states.includes("idbotanist"), states.join());

  // insert_money(): a holochip, cash and a coin go into the linked account; with none it says so
  const chip = world.spawn<any>("/obj/item/holochip", here, { credits: 40 });
  card.attackBy(chip, H);
  assert.ok(said.some((m) => m.includes("doesn't have a linked account")), "no account");
  assert.ok(!chip.destroyed);
  const acc = openAccount("Jane Roe", "Botanist");
  const before = acc.balance;
  card.account = acc.id;
  card.attackBy(chip, H);
  const cash = world.spawn<any>("/obj/item/stack/spacecash/c20", here, { amount: 3 });
  assert.strictEqual(cash.desc, "It's worth 60 credits");
  card.attackBy(cash, H);
  const coin = world.spawn<any>("/obj/item/coin/gold", here);
  card.attackBy(coin, H);
  assert.strictEqual(acc.balance, before + 40 + 60 + 25);
  assert.ok(chip.destroyed && cash.destroyed && coin.destroyed);
  assert.ok(card.examine(H).some((l: string) => l.includes("belongs to 'Jane Roe'")));

  // The departmental cards draw on their department's budget
  const dep = world.spawn<any>("/obj/item/card/id/departmental_budget/sec", here);
  assert.strictEqual(dep.account, getDepAccount("SEC")!.id);
  assert.strictEqual(dep.name, "departmental card (Defense Budget)");

  // The agent card copies another card's access
  const agent = world.spawn<any>("/obj/item/card/id/syndicate", here);
  card.access = [5, 6];
  agent.afterAttack(card, H, true);
  assert.ok([5, 6].every((a) => agent.access.includes(a)));
  // ...and looks like any other card
  const agentLook = chameleonActionOf(agent)!;
  assert.ok([...agentLook.chameleonList.values()].includes("/obj/item/card/id/gold"));
  agentLook.updateItem("/obj/item/card/id/gold");
  assert.strictEqual(agent.iconState, "gold");
  assert.strictEqual(agent.idTypeName, "gold identification card");

  // The chameleon jumpsuit: everything under /obj/item/clothing/under but its own kind and the blacklisted roots
  const suit = world.spawn<any>("/obj/item/clothing/under/chameleon", here);
  const look = chameleonActionOf(suit)!;
  const listed = new Set(look.chameleonList.values());
  assert.ok(listed.has("/obj/item/clothing/under/rank/security/officer"));
  assert.ok(!listed.has("/obj/item/clothing/under/rank") && !listed.has("/obj/item/clothing/under/chameleon/ratvar"));
  assert.ok(H.equipToSlot(suit, "w_uniform", true));
  assert.strictEqual(look.owner, H, "worn, the button is the wearer's");
  look.updateLook(H, "/obj/item/clothing/under/rank/security/officer");
  assert.strictEqual(suit.iconState, "rsecurity");

  // The outfit action: the jumpsuit and the agent card in the ID slot become a job's
  assert.ok(H.equipToSlot(agent, "wear_id", true));
  const outfitButton = H.actions.find((b: any) => b.name === "Select Chameleon Outfit");
  assert.ok(outfitButton, "the outfit action came with the chameleon item");
  const choose = prompts.choose;
  prompts.choose = async (_u: any, _t: string, options: string[]) => options.find((o) => o === "Chief Medical Officer") ?? null;
  outfitButton.use(H);
  await new Promise((r) => setTimeout(r, 10));
  prompts.choose = choose;
  assert.strictEqual(suit.iconState, "cmo", suit.iconState);
  assert.strictEqual(agent.assignment, "Chief Medical Officer");

  // Taken off, the buttons go, the outfit action with the last of them
  H.unequip(suit, true);
  H.unequip(agent, true);
  assert.ok(!H.actions.some((b: any) => b.name === "Select Chameleon Outfit"));

  // An EMP scrambles a chameleon item's look until the timer runs out
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/chameleon", here);
  shoes.empAct(1);
  assert.ok(chameleonActionOf(shoes)!.empTimer > world.time);

  // Coins: a string stops the flip
  const coin2 = world.spawn<any>("/obj/item/coin/silver", here);
  const cable = world.spawn<any>("/obj/item/stack/cable_coil", here, { amount: 5 });
  coin2.attackBy(cable, H);
  assert.ok(coin2.stringAttached);
  coin2.cooldown = -1;
  assert.strictEqual(await coin2.attackSelf(H), false);
  assert.ok(coin2.examine(H).some((l: string) => l.includes("worth 10 credits")));

  // Outfits: the CentCom commander's card has the station's access and theirs, in their name
  const C = world.spawn<any>("/mob/living/carbon/human", here);
  C.realName = C.name = "Cmdr Doe";
  equipOutfit(C, "/datum/outfit/centcom/commander");
  const W = C.slots.wear_id;
  assert.strictEqual(W.registeredName, "Cmdr Doe");
  assert.strictEqual(W.assignment, "CentCom Commander");
  assert.deepStrictEqual(W.access, [...allStationAccess(), ...centcomAccess("CentCom Commander")!]);
});
