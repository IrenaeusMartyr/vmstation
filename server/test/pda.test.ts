// PDAs (PDA.dm, cart.dm, virus_cart.dm): the ID slot and the owner, the hub and its menus through Topic hrefs, the
// messenger through the message server, the cartridges' menus (status displays, the MULE remote, records), the
// scanners, honk.exe and the Detomatix, and the AI's built-in messenger
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("pda", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { Cartridge } = await import("../src/game/items/cartridges");
  const { Mulebot } = await import("../src/game/mobs/bots/mulebot");
  const { statusDisplays } = await import("../src/game/machinery/status_display");
  const T = await import("../src/game/machinery/telecomms");
  await bootGame();
  const all = [...world.atoms.values()] as any[];
  for (const m of all) if (m instanceof T.Telecomms) ((m as any).stat = 0), (m as any).updatePower();

  const mule = all.find((a) => a instanceof Mulebot) as any;
  const t = mule.getTurf();
  const said: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = (m: string) => void said.push(m);
  const texts: (string | null)[] = [];
  (prompts as any).text = async () => texts.shift() ?? null;
  const hold = (P: any) => {
    for (const I of [...h.held]) if (I) h.dropItem(I);
    h.putInHand(P, h.activeHand);
  };
  const html = (P: any) => P.uiData(h).html as string;
  const go = (P: any, href: Record<string, unknown>) => P.topic(h, Object.fromEntries(Object.entries(href).map(([k, v]) => [k, String(v)])));
  const cart = (P: any, href: Record<string, unknown>) => P.cartridge.topic(h, Object.fromEntries(Object.entries(href).map(([k, v]) => [k, String(v)])));

  // An ID in the slot names the PDA after its owner
  const qm = world.spawn<any>("/obj/item/pda/quartermaster", t);
  assert.ok(qm.cartridge instanceof Cartridge, "the QM's PDA comes with its cartridge");
  hold(qm);
  assert.ok(html(qm).includes("Warning: No owner information entered."), "no owner yet");
  const id = world.spawn<any>("/obj/item/card/id", t);
  id.registeredName = "Quarter Master";
  id.assignment = "Quartermaster";
  h.putInHand(id, 1 - h.activeHand);
  await qm.attackBy(id, h);
  assert.equal(qm.owner, "Quarter Master");
  assert.equal(qm.name, "PDA-Quarter Master (Quartermaster)", "update_label()");
  assert.equal(qm.idCard, null, "the first swipe only registers it");
  await qm.attackBy(id, h);
  assert.equal(qm.idCard, id, "the second puts it in the slot");
  assert.ok(html(qm).includes("Owner: Quarter Master, Quartermaster"));

  // Notekeeper, through the hrefs
  await go(qm, { choice: 1 });
  texts.push("buy *more* crates");
  await go(qm, { choice: "Edit" });
  assert.equal(qm.note, "buy *more* crates");
  assert.ok(html(qm).includes("<i>more</i>") || html(qm).includes("<em>more</em>"), "markdown");
  await go(qm, { choice: "Return" });
  assert.equal(qm.mode, 0);

  // The MULE remote: the bots list, pick the MULE, toggle auto return
  await go(qm, { choice: 54 });
  assert.ok(html(qm).includes("Bots Interlink") && html(qm).includes(mule.name), "the MULE in the bot list");
  await cart(qm, { op: "control", bot: mule.id });
  const autoRet = !!mule.autoReturn;
  await cart(qm, { mule: "autoret" });
  assert.equal(!!mule.autoReturn, !autoRet, "the remote toggles auto return");
  // The supply interlink
  await go(qm, { choice: 47 });
  assert.ok(html(qm).includes("Supply Record Interlink"));

  // Eject the cartridge and put it back
  await go(qm, { choice: "Eject" });
  const ejected = h.held.find((i: any) => i instanceof Cartridge);
  assert.ok(ejected && qm.cartridge === null, "the cartridge lands in hand");
  await qm.attackBy(ejected, h);
  assert.equal(qm.cartridge, ejected);

  // The captain's value-pak: the status displays and the signaler
  const cap = world.spawn<any>("/obj/item/pda/captain", t);
  cap.owner = "Cap";
  cap.ownjob = "Captain";
  cap.updateLabel();
  hold(cap);
  await go(cap, { choice: 42 });
  assert.ok(html(cap).includes("Station Status Display Interlink"));
  texts.push("HELLO", "<b>x</b>");
  await cart(cap, { choice: "Status", statdisp: "setmsg1" });
  await cart(cap, { choice: "Status", statdisp: "setmsg2" });
  await cart(cap, { choice: "Status", statdisp: "message" });
  assert.equal(statusDisplays.mode, "message");
  assert.equal(statusDisplays.message1, "HELLO");
  assert.ok(cap.cartridge.radio, "the value-pak has a signaler");
  await go(cap, { choice: 41 });
  assert.ok(html(cap).includes("Crew Manifest"));

  // The medical scanner: click someone with it
  await go(cap, { choice: "Medical Scan" });
  assert.equal(cap.scanmode, 1);
  said.length = 0;
  cap.attack(h, h);
  assert.ok(said.some((m) => /health/i.test(m)), "a health scan");
  await go(cap, { choice: "Medical Scan" });
  assert.equal(cap.scanmode, 0, "toggles off");

  // Messaging through the server
  const other = world.spawn<any>("/obj/item/pda", t);
  other.owner = "Bob Baker";
  other.ownjob = "Chef";
  other.updateLabel();
  texts.push("hello there");
  await go(cap, { choice: "Message", target: other.id });
  assert.ok(other.tnote.includes("hello there") && other.tnote.includes("From"), "delivered");
  assert.ok(cap.tnote.includes("To Bob Baker (Chef)"), "the sender keeps a copy");
  assert.ok(said.some((m) => m.includes("Message sent to Bob Baker (Chef)")));
  other.toff = true;
  await go(cap, { choice: 2 });
  assert.ok(!html(cap).includes("Bob Baker"), "a PDA with its messenger off isn't listed");
  other.toff = false;

  // honk.exe
  const clown = world.spawn<any>("/obj/item/pda/clown", t);
  clown.owner = "Honk";
  clown.ownjob = "Clown";
  clown.updateLabel();
  hold(clown);
  await go(clown, { choice: 2 });
  assert.ok(html(clown).includes("Send Virus"), "the messenger offers the virus");
  await go(clown, { choice: "cart", special: "virus", target: cap.id });
  assert.ok(cap.honkamt >= 15, "honk.exe installed");

  // The Detomatix against a PDA without a cartridge: it always works
  const victim = world.spawn<any>("/obj/item/pda", t);
  victim.owner = "Victim";
  victim.ownjob = "Assistant";
  const det = world.spawn<any>("/obj/item/cartridge/virus/syndicate", t);
  const traitorPda = world.spawn<any>("/obj/item/pda", t);
  hold(traitorPda);
  h.putInHand(det, 1 - h.activeHand);
  await traitorPda.attackBy(det, h);
  assert.equal(traitorPda.cartridge, det);
  const charges = det.charges;
  await go(traitorPda, { choice: "cart", special: "virus", target: victim.id });
  assert.equal(det.charges, charges - 1);
  assert.ok(victim.destroyed, "kaboom");
  // The captain's PDA can't be detonated
  await go(traitorPda, { choice: "cart", special: "virus", target: cap.id });
  assert.ok(!cap.destroyed && said.some((m) => m.includes("An error flashes")));

  // The AI's built-in messenger
  const ai = world.spawn<any>("/mob/living/silicon/ai", t);
  assert.ok(ai.aiPDA && ai.aiPDA.ownjob === "AI" && ai.aiPDA.name === `${ai.realName} (AI)`, "the AI's PDA");
  assert.ok(ai.hudData().screenObjs!.some((a: any) => a.id === "pda_msg_send") && ai.hudData().screenObjs!.some((a: any) => a.id === "pda_msg_show"), "its HUD buttons");
  texts.push("from the AI");
  await ai.aiPDA.createMessage(ai, other);
  assert.ok(other.tnote.includes("from the AI"), "the AI messages a PDA");
});
