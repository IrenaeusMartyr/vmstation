// Organ damage (organ_internal.dm): thresholds, failure, decay out of a living body, the liver
// filtering toxins, eyes going blind, the analyzer report, and the two surgeries that repair organs
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("organ damage", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const O = (await import("../src/game/medical/organs")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  h.toChat = (s: string) => void chat.push(s);
  // handle_organs() each Life(); out of a body, organs decay on their processing loop
  const tick = () => O.handleOrgans(h);
  const decay = () => O.SSorgans.fire();

  // thresholds and the liver
  const liver = O.getOrgan(h, "liver");
  assert.equal(liver.maxHealth, 100);
  h.reagents.add("/datum/reagent/toxin", 50);
  tick();
  assert.ok(liver.damage > 0, "a big dose of toxin hurts the liver");
  const small = h.reagents.get("/datum/reagent/toxin");
  h.reagents.remove("/datum/reagent/toxin", small.volume - 2);
  tick();
  assert.ok(!h.reagents.get("/datum/reagent/toxin") || h.reagents.get("/datum/reagent/toxin").volume < 2, "a small one is filtered");

  // a failed heart stops
  const heart = O.getOrgan(h, "heart");
  h.adjustOrganLoss("heart", 100);
  tick();
  assert.ok(heart.failing && heart.stopped, "heart attack");

  // eyes past their max go blind
  h.adjustOrganLoss("eye_sight", 50);
  tick();
  // become_blind(EYE_DAMAGE)
  assert.ok(h.isBlind() && h.traits.hasFrom(Trait.Blind, "eye_damage"), "failed eyes are blind");

  // the analyzer report
  const lines: string[] = [];
  const { healthScan } = await import("../src/game/medical/medical");
  healthScan({ toChat: (s: string) => lines.push(s) } as any, h);
  assert.ok(lines.some((l) => l.includes("Non-Functional Organs") && l.includes("heart")), lines.join("\n"));

  // a loose organ decays
  const loose = world.spawn<any>("/obj/item/organ/liver", floor);
  decay();
  assert.ok(loose.damage > 0, "organs rot outside a body");

  // coronary bypass and lobectomy
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  world.spawn("/obj/structure/table/optable", floor);
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  heart.stopped = false;
  h.unconscious(60000);
  h.updateStat();
  h.adjustOxyLoss(-h.oxyLoss);
  const S = (await import("../src/game/medical/surgery")) as any;
  let pick = "";
  S.prompts.choose = async (_u: any, _t: string, opts: string[]) => (opts.includes(pick) ? pick : null);
  const tool = (p: string) => world.spawn<any>(p, floor);
  const click = async (item: any) => {
    const old = doc.getActiveHeld();
    if (old) { doc.unequip(old, true); old.forceMove(null); }
    doc.putInHand(item, doc.activeHand);
    // The click is taken when a procedure starts, is cancelled, or steps
    const { Living } = await import("../src/game/mobs/living");
    const step = Living.surgeryStep;
    let stepped = false;
    Living.surgeryStep = (u, t, otherwise) => (stepped = step(u, t, otherwise) || stepped);
    const before = S.surgeriesOf(h).length;
    doc.nextClick = 0;
    doc.nextMove = 0;
    doc.clickOn(h, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
    Living.surgeryStep = step;
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    return stepped || S.surgeriesOf(h).length !== before;
  };
  const run = async (proc: string, tools: string[]) => {
    doc.zoneSelected = "chest";
    pick = proc;
    assert.ok(await click(tool("/obj/item/surgical_drapes")));
    for (const t of tools) assert.ok(await click(tool(t)), `${proc}: ${t}`);
  };
  // the 90% steps: make every roll land so the test is deterministic
  const realRandom = Math.random;
  Math.random = () => 0;
  assert.ok(h.stat !== Stat.Dead);
  await run("Coronary Bypass", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.ok(heart.operated && !heart.failing, `bypass grafted (damage ${heart.damage})`);
  assert.ok(heart.damage <= 60);

  const lungs = O.getOrgan(h, "lungs");
  h.setOrganLoss("lungs", 80);
  await run("Lobectomy", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/scalpel", "/obj/item/cautery"]);
  Math.random = realRandom;
  assert.ok(lungs.operated && lungs.damage <= 60, "lobe excised");
});
