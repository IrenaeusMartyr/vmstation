// Pda cartridges: default carts, records, MULE remote, scanners, honk.exe and detomatix
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "MetaStation";

test("pda cartridges", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Cartridge } = await import("../src/game/items/cartridges");
  const { Mulebot } = await import("../src/game/mobs/bots/mulebot");
  const { statusDisplays } = await import("../src/game/machinery/status_display");
  await bootGame();
  const mule = [...world.atoms.values()].find((a) => a instanceof Mulebot) as any;
  const t = mule.getTurf();
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  const qm = world.spawn<any>("/obj/item/pda/quartermaster", t);
  assert.ok(qm.cartridge instanceof Cartridge, "QM pda comes with its cart");
  qm.setOwner("Quarter Master", "Quartermaster");
  h.putInHand(qm, h.activeHand);
  const progs = () => (qm.uiData(h).programs as any[]).map((x) => x.id);
  assert.ok(progs().includes("bots") && progs().includes("supply"));
  // Drive the MULE from the pda
  qm.uiAct(h, "prog", { id: "bots" });
  const list = qm.uiData(h).screen;
  assert.ok(list.rows.some((r: any) => r.text?.includes("MULEbot")), "MULE shows up in the bot list");
  qm.uiAct(h, "cartsel", { id: mule.id });
  qm.uiAct(h, "botcmd", { cmd: "autoret" });
  assert.equal(!!mule.autoReturn, false, "remote toggles auto return");
  assert.ok(qm.uiData(h).screen.rows.some((r: any) => r.text?.includes("Mode:")));
  qm.uiAct(h, "cartback", {});
  qm.uiAct(h, "cartback", {});
  assert.equal(qm.program, "");

  // Captain's cart sets status displays and has a signaler
  const cap = world.spawn<any>("/obj/item/pda/captain", t);
  h.dropItem(qm);
  h.putInHand(cap, h.activeHand);
  cap.uiAct(h, "prog", { id: "status" });
  cap.uiAct(h, "setstatus", { mode: "message", m1: "HELLO", m2: "<b>x</b>" });
  assert.equal(statusDisplays.mode, "message");
  assert.equal(statusDisplays.message1, "HELLO");
  assert.equal(statusDisplays.message2, "bx/b");
  assert.ok(cap.cartridge.radio, "value-pak has a signaler");
  cap.uiAct(h, "prog", { id: "manifest" });
  assert.ok(cap.uiData(h).screen.title.includes("Manifest"));

  // Med scanner mode: click someone with the pda
  cap.uiAct(h, "prog", { id: "scan1" });
  assert.equal(cap.scanmode, 1);
  let got = "";
  const orig = h.toChat.bind(h);
  h.toChat = (m: string, ...r: any[]) => { got += m; return orig(m, ...r); };
  cap.afterAttack(h, h, true);
  assert.match(got, /health|Health/i, "health scan printed");

  // Eject and reinsert
  cap.uiAct(h, "ejectcart", {});
  assert.equal(cap.cartridge, null);
  const cart = h.held.find((i: any) => i instanceof Cartridge);
  assert.ok(cart, "cart lands in hand");
  await cap.attackBy(cart, h);
  assert.equal(cap.cartridge, cart);

  // clown virus
  const clown = world.spawn<any>("/obj/item/pda/clown", t);
  clown.setOwner("Honk", "Clown");
  cap.setOwner("Cap", "Captain");
  h.dropItem(cap);
  h.putInHand(clown, h.activeHand);
  clown.uiAct(h, "prog", { id: "virus" });
  assert.ok(clown.uiData(h).screen.rows.length > 0);
  clown.uiAct(h, "virussend", { ref: cap.id });
  assert.ok(cap.honkamt >= 15, "honk.exe installed");

  // Detomatix vs a cartless pda: always works
  const victim = world.spawn<any>("/obj/item/pda", t);
  victim.setOwner("Victim", "Assistant");
  const det = world.spawn<any>("/obj/item/cartridge/virus/syndicate", t);
  const traitorPda = world.spawn<any>("/obj/item/pda", t);
  h.dropItem(clown);
  h.putInHand(traitorPda, h.activeHand);
  h.putInHand(det, 1 - h.activeHand);
  await traitorPda.attackBy(det, h);
  assert.equal(traitorPda.cartridge, det);
  const charges = det.charges;
  traitorPda.uiAct(h, "virussend", { ref: victim.id });
  assert.equal(det.charges, charges - 1);
  assert.ok(victim.destroyed, "kaboom");
});
