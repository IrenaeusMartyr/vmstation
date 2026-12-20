// The thirty-ninth round (docs/featurefix-ledger.md): what the original has but never reaches, and the client verbs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("thirty-ninth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { initial, typeExists, resolvedVars } = await import("../src/engine/typetree");
  const { mindOf } = await import("../src/game/mind");
  const { runVerb } = await import("../src/game/verbs");
  await bootGame();
  const z = world.stationZ;
  const free = (t: any) => !!t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.length;
  const here: any = (world.level(z)!.turfs as any[]).find((t: any) => free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t.x + dx, t.y, t.z))));
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const clean = () => {
    for (let dx = 0; dx <= 4; dx++) for (const c of [...at(dx).contents]) if (!c.isMob?.()) c.qdel();
  };
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    const chat: string[] = [];
    h.toChat = (m: string) => chat.push(m);
    return [h, chat] as const;
  };

  // ---- fugitives: the synths and the russian hunters are told their story ----
  {
    const F = await import("../src/game/antag/fugitives");
    const [synth, heard] = human(0);
    const f = new F.Fugitive();
    f.backstory = "synth";
    mindOf(synth).addAntagDatum(f);
    f.greet("synth");
    assert.ok(heard.some((m) => m.includes("FREE THEM FREE THEM FREE THEM")), `the synth's diagnostics: ${heard.join(" | ")}`);
    assert.ok(heard.some((m) => m.includes("You are not an antagonist")));
    const [russian, told] = human(1);
    const hd = new F.FugitiveHunter();
    hd.backstory = "russian";
    mindOf(russian).addAntagDatum(hd);
    hd.greet();
    assert.ok(told.some((m) => m.includes("Ay blyat. I am a space-russian smuggler!")), `the russians' story: ${told.join(" | ")}`);
    assert.ok(told.some((m) => m.includes("so we must do as he says and capture them.")));
    synth.qdel();
    russian.qdel();
  }

  // ---- self-aware: the strongest toxin and suffocation message that applies ----
  {
    const [h, chat] = human(0);
    h.traits.add(Trait.SelfAware, "test");
    const check = (tox: number, oxy: number) => {
      chat.length = 0;
      h.toxLoss = tox;
      h.oxyLoss = oxy;
      h.checkSelfForInjuries();
      return chat.join(" | ");
    };
    let said = check(15, 15);
    assert.ok(said.includes("You feel sick.") && said.includes("You feel lightheaded."), said);
    said = check(25, 25);
    assert.ok(said.includes("You feel nauseated.") && said.includes("Your thinking is clouded and distant."), said);
    assert.ok(!said.includes("You feel sick.") && !said.includes("You feel lightheaded."), "one message each");
    said = check(45, 35);
    assert.ok(said.includes("You feel very unwell!") && said.includes("You're choking!"), said);
    h.toxLoss = h.oxyLoss = 0;
    h.qdel();
  }

  // ---- the anti-drop implant: an EMP makes the hands throw what they gripped ----
  {
    const { insertOrgan } = await import("../src/game/medical/organs");
    const { NODROP } = await import("../src/engine/mob");
    const [h, chat] = human(1);
    const imp = world.spawn<any>("/obj/item/organ/cyberimp/brain/anti_drop", null);
    insertOrgan(h, imp, null, true);
    const wrench = world.spawn<any>("/obj/item/wrench", null);
    h.putInHands(wrench);
    imp.toggle();
    assert.ok(imp.active && wrench.itemFlags & NODROP, "gripped");
    imp.empAct(1);
    assert.ok(!imp.active && !(wrench.itemFlags & NODROP), "released");
    assert.ok(!h.held.includes(wrench), "and thrown from the hand");
    assert.ok(chat.some((m) => /Your (left|right) hand spasms and throws the wrench!/.test(m)), chat.join(" | "));
    h.qdel();
    wrench.qdel();
    clean();
  }

  // ---- the chili bounties, each its own; the collectable slime cap and the crate that holds it ----
  {
    assert.equal(initial("/datum/bounty/item/botany/chili", "name"), "Chili Peppers");
    assert.equal(initial("/datum/bounty/item/botany/chili_ghost", "name"), "Ghost Chili Peppers");
    assert.equal(initial("/datum/bounty/item/botany/chili_ice", "name"), "Ice Chili Peppers");
    assert.equal(initial("/datum/bounty/item/botany/chili_ghost", "multiplier"), 2);
    assert.equal(initial("/datum/bounty/item/botany/chili_ice", "multiplier"), 2);
    assert.ok(typeExists("/obj/item/clothing/head/collectable/slime_cap"));
    assert.equal(initial("/obj/item/clothing/head/collectable/slime_cap", "name"), "collectable slime cap!");
    assert.equal(initial("/obj/item/clothing/head/collectable/slime", "name"), "collectable slime hat", "the hat keeps its own name");
    const contains = JSON.stringify(resolvedVars("/datum/supply_pack/costumes_toys/randomised").contains);
    assert.ok(contains.includes("/obj/item/clothing/head/collectable/slime_cap"), "the crate can hold the cap");
    const cap = world.spawn<any>("/obj/item/clothing/head/collectable/slime_cap", at(0));
    assert.equal(cap.iconState, "headslime", "drawn with the hat's sprite, the only one there is");
    cap.qdel();
  }

  // ---- wrestling: Recall Teachings ----
  {
    const M = await import("../src/game/combat/martial");
    const [w] = human(0);
    mindOf(w);
    const heard: string[] = [];
    const asPlayer = (mob: any) => ({ mob, toChat: (m: string) => heard.push(m), isMentor: () => false, checkRights: () => false }) as any;
    runVerb(asPlayer(w), "wrestling_help", {});
    assert.equal(heard.length, 0, "not before learning it");
    new M.Wrestling().teach(w);
    runVerb(asPlayer(w), "wrestling_help", {});
    assert.equal(heard[0], "<b><i>You flex your muscles and have a revelation...</i></b>");
    assert.ok(heard.some((m) => m.includes("Suplex")) && heard.some((m) => m.includes("Clinch")) && heard.some((m) => m.includes("Advanced grab")));
    w.qdel();
  }

  // ---- shadow mend, its void price, and Inath-neq's endowment ----
  {
    const { applyStatus, hasStatus, removeStatus } = await import("../src/game/status_effects");
    const [h] = human(0);
    h.visibleMessage = () => {};
    h.adjustBruteLoss(40);
    h.adjustFireLoss(40);
    const mend = applyStatus(h, "shadow_mend");
    assert.ok(mend && hasStatus(h, "shadow_mend"));
    mend!.def.tick!(mend!);
    assert.equal(h.getBruteLoss(), 25, "15 brute healed a tick");
    assert.equal(h.getFireLoss(), 25, "and 15 burn");
    removeStatus(h, "shadow_mend");
    assert.ok(!hasStatus(h, "shadow_mend") && hasStatus(h, "void_price"), "the price follows the mend");
    const price = hasStatus(h, "void_price") as any;
    assert.ok(price, "the void price is on the mob");
    price.def.tick(price);
    assert.equal(h.getBruteLoss(), 28, "3 brute a tick");
    removeStatus(h, "void_price");
    applyStatus(h, "inathneqs_endowment");
    assert.ok(h.hasTrait(Trait.Godmode), "invulnerable");
    assert.equal(h.getBruteLoss(), 0, "and fully healed");
    assert.equal(h.color, "#1E8CE1");
    removeStatus(h, "inathneqs_endowment");
    assert.ok(!h.hasTrait(Trait.Godmode), "until it fades");
    h.qdel();
  }

  // ---- magnetic catch, beetlejuice and archaeology, and the helper that puts them on things ----
  {
    const U = await import("../src/game/components/unreached");
    const table = world.spawn<any>("/obj/structure/table", at(1));
    U.addMagneticCatch(table);
    const mug = world.spawn<any>("/obj/item/wrench", at(1));
    const pre = { cancel: false };
    world.events.emit("movablePreThrow", mug, at(4), pre);
    assert.ok(pre.cancel, "nothing is thrown off a magnetic catch");
    const lines: string[] = [];
    world.events.emit("examineExtra", table, null, lines);
    assert.ok(lines.some((l) => l.includes("inertia dampening")));
    mug.forceMove(at(2));
    const off = { cancel: false };
    world.events.emit("movablePreThrow", mug, at(4), off);
    assert.ok(!off.cancel, "off the catch it throws as ever");
    U.removeMagneticCatch(table);

    const [caller] = human(0);
    const toy = world.spawn<any>("/obj/item/toy/plush/carpplushie", at(4));
    const B = U.addBeetlejuice(toy);
    B.keyword = "carp";
    B.sayReact(caller, "carp carp");
    assert.equal(toy.loc, at(4), "twice isn't enough");
    B.sayReact(caller, "Carp!");
    assert.equal(toy.getTurf(), at(0), "said three times, it appears");
    assert.equal(B.active, false, "and rests before it can again");

    const mound = world.spawn<any>("/obj/structure/table", at(3));
    let dug = 0;
    const A = U.addArchaeology(mound, { "/obj/item/wrench": { prob: 100, maxDrop: 2 } }, () => dug++);
    A.bombDig(1);
    assert.ok(A.dug, "a bomb digs it up");
    assert.equal(dug, 1, "the callback ran");
    assert.equal(at(3).contents.filter((c: any) => c.isType("/obj/item/wrench")).length, 2, "what was buried");

    const crate = world.spawn<any>("/obj/structure/closet/crate", at(2));
    const injector = world.spawn<any>("/obj/effect/mapping_helpers/component_injector", at(2), { targetType: "/obj/structure/closet/crate", componentType: "/datum/component/magnetic_catch" });
    if (!injector.destroyed) injector.lateInitialize();
    assert.ok(injector.destroyed, "the injector is spent");
    const seen: string[] = [];
    world.events.emit("examineExtra", crate, null, seen);
    assert.ok(seen.some((l) => l.includes("inertia dampening")), "and its target has the component");
    U.removeMagneticCatch(crate);
    caller.qdel();
    clean();
  }

  // ---- the luxury shuttle's booth gives change ----
  {
    const { LuxuryShuttleBooth } = await import("../src/game/shuttle/special");
    const booth = world.spawn<any>("/obj/effect/forcefield/luxury_shuttle", at(3));
    const [flush] = human(2);
    const chip = world.spawn<any>("/obj/item/holochip", flush, { credits: booth.threshold + 150 });
    chip.updateIcon();
    let welcome = "";
    booth.say = (m: string) => (welcome = m);
    booth.bumpedBy(flush);
    const change = flush.held.find((I: any) => I?.isType("/obj/item/holochip"));
    assert.equal(change?.credits, 150, "the change, in hand");
    assert.ok(welcome.includes("Here is your change."), welcome);
    assert.ok(LuxuryShuttleBooth.approvedPassengers.has(flush), "and let through");
    flush.qdel();
    booth.qdel();
    clean();
  }

  // ---- Cancel Camera View, the ghost's wheel, and the attack effect ----
  {
    const [h] = human(0);
    const calls: string[] = [];
    h.resetPerspective = () => calls.push("reset");
    h.unsetMachine = () => calls.push("unset");
    const asPlayer = (mob: any, more: object = {}) => ({ mob, toChat: () => {}, isMentor: () => false, checkRights: () => false, ...more }) as any;
    runVerb(asPlayer(h), "cancel_camera", {});
    assert.deepEqual(calls, ["reset", "unset"], "back to the mob's own view");

    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    const p = asPlayer(ghost, { viewRange: 7, setViewRange(this: any, n: number) { this.viewRange = n; } });
    runVerb(p, "add_view_range", { input: 1 });
    runVerb(p, "add_view_range", { input: 1 });
    assert.equal(p.viewRange, 9, "the wheel widens a ghost's view");
    runVerb(p, "add_view_range", { input: -1 });
    assert.equal(p.viewRange, 8);
    for (let i = 0; i < 5; i++) runVerb(p, "add_view_range", { input: -1 });
    assert.equal(p.viewRange, 7, "never narrower than the usual view");
    for (let i = 0; i < 60; i++) runVerb(p, "add_view_range", { input: 1 });
    assert.ok(p.viewRange > 7 && p.viewRange < 60, "nor wider than a ghost may have");
    const living = asPlayer(h, { viewRange: 7, setViewRange(this: any, n: number) { this.viewRange = n; } });
    runVerb(living, "add_view_range", { input: 1 });
    assert.equal(living.viewRange, 7, "only for ghosts");

    const sent: any[] = [];
    const fx = world.fx;
    world.fx = ((f: any) => void sent.push(f)) as any;
    h.doAttackAnimation(h, null, "punch");
    const wrench = world.spawn<any>("/obj/item/wrench", null);
    h.doAttackAnimation(h, wrench);
    world.fx = fx;
    assert.equal(sent[0].state, "punch");
    assert.equal(sent[0].effect, true, "a punch is an effect, played through its frames");
    assert.ok(!sent[1].effect, "an item is not");
    wrench.qdel();
    ghost.qdel();
    h.qdel();
  }
});
