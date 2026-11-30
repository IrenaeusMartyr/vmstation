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
  pat.unconscious(60000);
  pat.updateStat();
  const ui = (await import("../src/game/ui")) as any;
  const tool = (p: string) => world.spawn<any>(p, floor);
  const click = (item: any, target: any) => {
    const old = doc.getActiveHeld();
    if (old) { doc.unequip(old, true); old.forceMove(null); }
    doc.putInHand(item, doc.activeHand);
    const pre = { handled: false };
    world.events.emit("preClick", doc, target, pre);
    return pre.handled;
  };
  const run = async (target: any, proc: string, zone: string, tools: any[]) => {
    doc.zoneSelected = zone;
    assert.ok(click(tool("/obj/item/surgical_drapes"), target), `${proc}: drapes`);
    await ui.handleUIAction({ ckey: "x", mob: doc, toChat() {} }, "surgery", "start", { target: target.id, zone, proc });
    for (const t of tools) {
      assert.ok(click(typeof t === "string" ? tool(t) : t, target), `${proc}: ${typeof t === "string" ? t : t.type}`);
      await new Promise((r) => setImmediate(r));
    }
  };

  await run(pat, "amputation", "l_arm", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel"]);
  assert.ok(pat.missingLimbs.has("l_arm"), "left arm amputated");

  pat.eyeBlind = 10;
  await run(pat, "eye_surgery", "eyes", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.equal(pat.eyeBlind, 0, "eyes fixed");
  assert.ok(pat.eyeBlurry > 0, "vision blurred while healing");

  pat.gender = "male";
  await run(pat, "gender_reassignment:Female", "groin", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/cautery"]);
  assert.equal(pat.gender, "female");

  const coin = tool("/obj/item/coin");
  await run(pat, "cavity_implant", "chest", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/retractor", "/obj/item/scalpel", coin, "/obj/item/cautery"]);
  assert.equal(pat.cavityItem, coin, "coin in the chest cavity");
  assert.equal(coin.loc, pat);

  const pill = tool("/obj/item/reagent_containers/pill");
  const actions = pat.actions.length;
  await run(pat, "dental_implant", "mouth", ["/obj/item/surgicaldrill", pill]);
  assert.equal(pat.actions.length, actions + 1, "pill activation action granted");

  // Advanced surgeries, once researched. Some steps are under 100% (brainwash 85%, a baton 75%), so make every roll land
  const realRandom = Math.random;
  Math.random = () => 0;
  const R = (await import("../src/game/research/research")) as any;
  for (const n of ["adv_surgery", "exp_surgery", "alien_surgery"]) R.station.researched.add(n);
  const T = (await import("../src/game/medical/traumas")) as any;
  await run(pat, "pacify", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.ok(T.traumasOf(pat).some((t: any) => t.path === "/datum/brain_trauma/severe/pacifism"), "pacified");

  pat.ckey = "brainwash_test";
  doc.zoneSelected = "head";
  assert.ok(click(tool("/obj/item/surgical_drapes"), pat));
  // no objective yet: starting opens a text prompt instead
  let prompted: any = null;
  const surgeon = { ckey: "x", mob: doc, toChat() {}, openWindow(w: any) { prompted = w; } };
  await ui.handleUIAction(surgeon, "surgery", "start", { target: pat.id, zone: "head", proc: "brainwashing" });
  assert.equal(prompted?.kind, "textinput", "asked for the objective");
  await ui.handleUIAction(surgeon, "surgery", "start", { ...prompted.data.extra, text: "Obey the clown." });
  for (const t of ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]) {
    doc.zoneSelected = "head";
    assert.ok(click(tool(t), pat), `brainwashing: ${t}`);
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(pat.cloneDirective, "Obey the clown.", "brainwashed");
  const shield = tool("/obj/item/implant/mindshield");
  shield.implant?.(pat, doc, true) ?? shield.onImplant(pat, true);
  assert.equal(pat.cloneDirective, undefined, "mindshield clears it");

  const D = (await import("../src/game/disease/disease")) as any;
  D.infect(pat, "cold");
  for (const r of ["/datum/reagent/medicine/spaceacillin", "/datum/reagent/consumable/virus_food", "/datum/reagent/toxin/formaldehyde"]) pat.reagents.add(r, 5);
  await run(pat, "viral_bonding", "chest", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/cautery", "/obj/item/cautery"]);
  assert.ok(D.diseasesOf(pat)[0].carrier, "bonded as a carrier");

  pat.death();
  assert.equal(pat.stat, Stat.Dead);
  const baton = tool("/obj/item/melee/baton/loaded");
  baton.status = 1;
  await run(pat, "revival", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel", baton]);
  assert.notEqual(pat.stat, Stat.Dead, "revived");
  Math.random = realRandom;

  const slime = world.spawn<any>("/mob/living/simple_animal/slime", floor);
  slime.cores = 2;
  slime.death();
  assert.equal(slime.stat, Stat.Dead);
  const before = floor.contents.filter((c: any) => c.isType("/obj/item/slime_extract")).length;
  await run(slime, "core_removal", "chest", ["/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/hemostat"]);
  assert.equal(slime.cores, 0);
  assert.equal(floor.contents.filter((c: any) => c.isType("/obj/item/slime_extract")).length, before + 2, "two cores extracted");
});
