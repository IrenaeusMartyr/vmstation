// Surgery (modules/surgery): drapes start a procedure picked from the list, tools do the steps in order,
// clothes get in the way, drapes cancel, disarm intent fails on purpose, and advanced procedures need an
// operating computer that has been taught them. Brain surgery clears surgery-tier traumas like hypnosis
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("surgery steps", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const S = (await import("../src/game/medical/surgery")) as any;
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density || t.contents.some((c: any) => c.density)) continue;
    const e = t.getStep(4);
    if (e && !e.density && !e.contents.some((c: any) => c.density)) { floor = t; break; }
  }
  const table = world.spawn("/obj/structure/table/optable", floor);
  const pat = world.spawn<any>("/mob/living/carbon/human", floor);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  pat.unconscious(60000);
  pat.updateStat();
  pat.adjustBruteLoss(60);
  let pick = "";
  let offered: string[] = [];
  S.prompts.choose = async (_u: any, _t: string, opts: string[]) => { offered = opts; return opts.includes(pick) ? pick : null; };
  const tool = (p: string) => world.spawn<any>(p, floor);
  const click = async (item: any) => {
    const old = doc.getActiveHeld();
    if (old && old !== item) { doc.unequip(old, true); old.forceMove(null); }
    if (item && doc.getActiveHeld() !== item) doc.putInHand(item, doc.activeHand);
    // The click is taken when a procedure starts, is cancelled, or steps
    const { Living } = await import("../src/game/mobs/living");
    const step = Living.surgeryStep;
    let stepped = false;
    Living.surgeryStep = (u, t, otherwise) => (stepped = step(u, t, otherwise) || stepped);
    const before = S.surgeriesOf(pat).length;
    doc.nextClick = 0;
    doc.nextMove = 0;
    doc.clickOn(pat, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
    Living.surgeryStep = step;
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    return stepped || S.surgeriesOf(pat).length !== before;
  };
  const run = async (proc: string, zone: string, tools: string[]) => {
    doc.zoneSelected = zone;
    pick = proc;
    assert.ok(await click(tool("/obj/item/surgical_drapes")));
    assert.ok(S.surgeriesOf(pat).some((s: any) => s.name === proc && s.location === zone), `${proc} started`);
    for (const t of tools) assert.ok(await click(tool(t)), `${proc}: ${t}`);
    assert.ok(!S.surgeriesOf(pat).some((s: any) => s.name === proc), `${proc} finished`);
  };
  // basic tending: careful incision, patch until there's nothing left, close
  await run("Tend Wounds (Bruises, Basic)", "chest", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.equal(pat.getBruteLoss(), 0, "patched every bruise");

  // a normal incision makes them bleed; clamping and closing stop it again
  doc.zoneSelected = "head";
  pick = "Brain surgery";
  T: {
    const T = (await import("../src/game/medical/traumas")) as any;
    T.gainTrauma(pat, "/datum/brain_trauma/hypnosis", 2, { phrase: "dance" });
    break T;
  }
  assert.ok(await click(tool("/obj/item/surgical_drapes")));
  assert.ok(await click(tool("/obj/item/scalpel")));
  assert.ok(pat.bleedRate >= 3, "the incision bleeds");
  for (const t of ["/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]) assert.ok(await click(tool(t)), t);
  assert.equal(pat.hypnosis, undefined, "hypnosis cleared");
  assert.equal(pat.bleedRate, 0, "bleeding stopped");

  // drapes again before the first cut cancel; after it, only with a cautery in the other hand
  doc.zoneSelected = "chest";
  pick = "implant removal";
  const drapes = tool("/obj/item/surgical_drapes");
  assert.ok(await click(drapes));
  assert.equal(S.surgeriesOf(pat).length, 1);
  assert.ok(await click(drapes));
  assert.equal(S.surgeriesOf(pat).length, 0, "cancelled before the first step");
  assert.ok(await click(drapes));
  assert.ok(await click(tool("/obj/item/scalpel")));
  await click(drapes);
  assert.equal(S.surgeriesOf(pat).length, 1, "needs a cautery in the other hand");
  doc.putInHand(tool("/obj/item/cautery"), 1 - doc.activeHand);
  assert.ok(await click(drapes));
  assert.equal(S.surgeriesOf(pat).length, 0, "closed and cancelled");

  // clothes over the zone block the step
  const suit = tool("/obj/item/clothing/under/color/grey");
  pat.equipToSlot(suit, "w_uniform", true);
  pick = "implant removal";
  await click(tool("/obj/item/surgical_drapes"));
  assert.equal(S.surgeriesOf(pat).length, 0, "can't drape a clothed chest");
  pat.unequip(suit, true);

  // disarm intent: the step fails on purpose
  assert.ok(await click(tool("/obj/item/surgical_drapes")));
  doc.intent = Intent.Disarm;
  assert.ok(await click(tool("/obj/item/scalpel")));
  assert.equal(S.surgeriesOf(pat)[0].status, 1, "failed on purpose");
  doc.intent = Intent.Help;
  S.surgeriesOf(pat).length = 0;

  // advanced procedures: researched isn't enough, the operating computer next to the table has to sync them
  pat.unconscious(60000);
  pat.updateStat();
  const { SSresearch } = await import("../src/game/research/techweb");
  SSresearch.scienceTech.researchNodeId("adv_surgery", true, false, false);
  doc.zoneSelected = "head";
  pick = "Lobotomy";
  await click(tool("/obj/item/surgical_drapes"));
  assert.ok(!offered.includes("Lobotomy") && offered.includes("Brain surgery"), "not without the computer");
  const comp = world.spawn<any>("/obj/machinery/computer/operating", floor.getStep(4));
  assert.equal(comp.table(), table, "found its table");
  comp.uiAct(doc, "sync", {});
  assert.ok(comp.advancedSurgeries.has("/datum/surgery/advanced/lobotomy"));
  assert.ok(await click(tool("/obj/item/surgical_drapes")));
  assert.equal(S.surgeriesOf(pat)[0].name, "Lobotomy");
  pat.resting = true;
  const data = comp.uiData();
  assert.equal(data.procedures[0].nextStep, "Make incision");
});
