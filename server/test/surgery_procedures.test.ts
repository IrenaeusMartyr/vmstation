// The smaller surgeries from modules/surgery: amputation, eye surgery, gender reassignment,
// cavity implant, dental implant and slime core removal
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("surgery procedures", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  world.spawn("/obj/structure/table/optable", floor);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  const pat = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  pat.unconscious(60000);
  pat.updateStat();
  const S = (await import("../src/game/medical/surgery")) as any;
  const answers: string[] = [];
  S.prompts.choose = async (_u: any, _t: string, opts: string[]) => { const want = answers.shift() ?? ""; return opts.includes(want) ? want : null; };
  let typed = "";
  S.prompts.text = async () => typed;
  const tool = (p: string) => world.spawn<any>(p, floor);
  const click = async (item: any, target: any) => {
    const old = doc.getActiveHeld();
    if (old && old !== item) { doc.unequip(old, true); old.forceMove(null); }
    if (item && doc.getActiveHeld() !== item) doc.putInHand(item, doc.activeHand);
    // The click is taken when a procedure starts, is cancelled, or steps
    const { Living } = await import("../src/game/mobs/living");
    const step = Living.surgeryStep;
    let stepped = false;
    Living.surgeryStep = (u, t, otherwise) => (stepped = step(u, t, otherwise) || stepped);
    const before = S.surgeriesOf(target).length;
    doc.nextClick = 0;
    doc.nextMove = 0;
    doc.clickOn(target, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
    Living.surgeryStep = step;
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    return stepped || S.surgeriesOf(target).length !== before;
  };
  const run = async (target: any, proc: string, zone: string, tools: any[], extra: string[] = []) => {
    doc.zoneSelected = zone;
    answers.push(proc, ...extra);
    assert.ok(await click(tool("/obj/item/surgical_drapes"), target), `${proc}: drapes`);
    assert.ok(S.surgeriesOf(target).some((x: any) => x.name === proc), `${proc} started`);
    for (const t of tools) assert.ok(await click(typeof t === "string" ? tool(t) : t, target), `${proc}: ${typeof t === "string" ? t : t?.type ?? "empty hand"}`);
  };

  await run(pat, "Amputation", "l_arm", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel"]);
  assert.ok(pat.missingLimbs.has("l_arm"), "left arm amputated");

  pat.eyeBlind = 10;
  await run(pat, "Eye surgery", "eyes", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  // set_blindness(0), though update_stat() closes an unconscious patient's eyes again (blind_eyes(1))
  assert.ok(pat.eyeBlind <= 1, "eyes fixed");
  assert.ok(pat.eyeBlurry > 0, "vision blurred while healing");

  pat.gender = "male";
  answers.push("Gender reassignment");
  doc.zoneSelected = "groin";
  assert.ok(await click(tool("/obj/item/surgical_drapes"), pat));
  for (const t of ["/obj/item/scalpel", "/obj/item/hemostat"]) assert.ok(await click(tool(t), pat));
  answers.push("Female");
  for (const t of ["/obj/item/scalpel", "/obj/item/cautery"]) assert.ok(await click(tool(t), pat));
  assert.equal(pat.gender, "female");

  const coin = tool("/obj/item/coin");
  await run(pat, "Cavity implant", "chest", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/retractor", "/obj/item/scalpel", coin, "/obj/item/cautery"]);
  assert.equal(pat.getBodypart("chest").cavityItem, coin, "coin in the chest cavity");
  assert.equal(coin.loc, pat);

  const pill = tool("/obj/item/reagent_containers/pill");
  const actions = pat.actions.length;
  await run(pat, "Dental implant", "mouth", ["/obj/item/surgicaldrill", pill]);
  assert.equal(pat.actions.length, actions + 1, "pill activation action granted");

  // Advanced surgeries: researched, then synced into the operating computer beside the table
  const realRandom = Math.random;
  Math.random = () => 0;
  const { SSresearch } = await import("../src/game/research/techweb");
  for (const n of ["adv_surgery", "exp_surgery", "alien_surgery"]) SSresearch.scienceTech.researchNodeId(n, true, false, false);
  const comp = world.spawn<any>("/obj/machinery/computer/operating", floor.getStep(4) ?? floor.getStep(8));
  comp.syncSurgeries();
  const T = (await import("../src/game/medical/traumas")) as any;
  await run(pat, "Pacification", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.ok(T.traumasOf(pat).some((t: any) => t.type === "/datum/brain_trauma/severe/pacifism"), "pacified");

  pat.userkey = "brainwash_test";
  (await import("../src/game/mind")).mindOf(pat);
  typed = "Obey the clown.";
  await run(pat, "Brainwashing", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  const { Brainwashed } = await import("../src/game/antag/brainwashing");
  assert.equal(pat.mind.hasAntagDatum(Brainwashed)?.objectives[0].explanationText, "Obey the clown.", "brainwashed");
  const shield = tool("/obj/item/implant/mindshield");
  shield.implant?.(pat, doc, true) ?? shield.onImplant(pat, true);
  assert.ok(!pat.mind.hasAntagDatum(Brainwashed), "mindshield clears it");

  const D = (await import("../src/game/disease/disease")) as any;
  D.infect(pat, "cold");
  for (const r of ["/datum/reagent/medicine/spaceacillin", "/datum/reagent/consumable/virus_food", "/datum/reagent/toxin/formaldehyde"]) pat.reagents.add(r, 5);
  await run(pat, "Viral Bonding", "chest", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/cautery", "/obj/item/cautery"]);
  assert.ok(D.diseasesOf(pat)[0].carrier, "bonded as a carrier");

  // bioware: one per kind
  const B = S as any;
  await run(pat, "Nerve Splicing", "chest", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/scalpel", null, "/obj/item/cautery"]);
  assert.ok(B.biowareOf(pat).some((b: any) => b.name === "Spliced Nerves") && pat.physiology.stunMod === 0.5, "nerves spliced");

  pat.fullyHeal?.();
  pat.death();
  assert.equal(pat.stat, Stat.Dead);
  const baton = tool("/obj/item/melee/baton/loaded");
  baton.status = 1;
  await run(pat, "Revival", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel", baton]);
  assert.notEqual(pat.stat, Stat.Dead, "revived");
  Math.random = realRandom;

  const slime = world.spawn<any>("/mob/living/simple_animal/slime", floor);
  slime.cores = 2;
  slime.death();
  assert.equal(slime.stat, Stat.Dead);
  const before = floor.contents.filter((c: any) => c.isType("/obj/item/slime_extract")).length;
  await run(slime, "Core removal", "chest", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/hemostat"]);
  assert.equal(slime.cores, 0);
  assert.equal(floor.contents.filter((c: any) => c.isType("/obj/item/slime_extract")).length, before + 2, "two cores extracted");
});
