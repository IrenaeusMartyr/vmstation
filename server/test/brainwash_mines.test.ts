// antagonists/brainwashing, antagonists/blood_contract and game/objects/effects/mines.dm: directives imprinted as a
// Brainwashed Victim's objectives and cleared again; mines going off underfoot; the orbs; the blood contract's hunt
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("brainwashing, mines and the blood contract", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { mindOf } = await import("../src/game/mind");
  const { brainwash, unbrainwash, Brainwashed } = await import("../src/game/antag/brainwashing");
  const { BloodContractTarget } = await import("../src/game/antag/blood_contract");
  const { NODROP } = await import("../src/engine/mob");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  let next = 0;
  const chat = new Map<any, string[]>();
  const human = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floors[next++ * 7]);
    h.realName = h.name = name;
    h.userkey = name.toLowerCase().replace(/ /g, "");
    const log: string[] = [];
    chat.set(h, log);
    h.toChat = (m: string) => log.push(m);
    mindOf(h);
    return h;
  };
  const heard = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));
  const withClient = (h: any) => {
    const base: any = { userkey: h.userkey, mob: h, prefs: { actionButtonsScreenLocs: {} }, roleBans: new Map(), left: false, connected: true, conn: { leave: () => (base.left = true) } };
    const p: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    h.client = p;
    world.players.add(p);
    return p;
  };

  // brainwash(): a new victim, then more directives on the same datum
  const victim = human("Vic Tim");
  brainwash(victim, "Dance.");
  const B = victim.mind.hasAntagDatum(Brainwashed)!;
  assert.ok(B, "a Brainwashed Victim");
  assert.equal(B.objectives[0].explanationText, "Dance.");
  assert.ok(B.objectives[0].completed);
  assert.ok(heard(victim, "Follow the Directives, at any cost!") && heard(victim, "<b>1.</b> Dance."));
  brainwash(victim, ["Sing.", "Bow."]);
  assert.equal(victim.mind.hasAntagDatum(Brainwashed), B);
  assert.deepEqual(B.objectives.map((O: any) => O.explanationText), ["Dance.", "Sing.", "Bow."]);
  assert.ok(heard(victim, "<b>3.</b> Bow."));
  unbrainwash(victim);
  assert.ok(!victim.mind.hasAntagDatum(Brainwashed));
  assert.ok(heard(victim, "Your mind suddenly clears..."));

  // admin_add: directives until the admin stops, then a confirmation
  const admin = human("Ad Min");
  const texts = ["Obey.", ""];
  const alerts = ["Yes", "No", "Yes"];
  prompts.text = async () => texts.shift() ?? null;
  prompts.alert = async () => alerts.shift() ?? null;
  new Brainwashed().adminAdd(victim.mind, admin);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(victim.mind.hasAntagDatum(Brainwashed)!.objectives.map((O: any) => O.explanationText), ["Obey."]);
  unbrainwash(victim);

  // A mindshield clears it
  brainwash(victim, "Dance.");
  const shield = world.spawn<any>("/obj/item/implant/mindshield", victim.getTurf());
  shield.implant(victim, null, true);
  assert.ok(!victim.mind.hasAntagDatum(Brainwashed), "the mindshield clears it");

  // Mines: a stun mine paralyzes whoever walks on, and is gone
  const walker = human("Walk Er");
  const stun = world.spawn<any>("/obj/effect/mine/stun", floors[200]);
  assert.equal(stun.name, "stun mine");
  walker.forceMove(floors[200]);
  stun.crossed(walker);
  assert.ok(walker.paralyzedUntil > world.time, "paralyzed");
  assert.ok(stun.destroyed);
  // A flying mob doesn't set one off
  const dummy = world.spawn<any>("/obj/effect/mine", floors[201]);
  const { MovementType } = await import("../src/engine/movable");
  walker.movementType |= MovementType.Flying;
  dummy.crossed(walker);
  assert.ok(!dummy.destroyed);
  walker.movementType &= ~MovementType.Flying;
  dummy.crossed(walker);
  assert.ok(heard(walker, "*click*") && dummy.destroyed);
  // The kick mine disconnects a player
  const kicked = human("Kick Ed");
  const kp = withClient(kicked);
  world.spawn<any>("/obj/effect/mine/kickmine", floors[202]).crossed(kicked);
  assert.ok(kp.left && heard(kicked, "You have been kicked FOR NO REISIN!"));

  // The blue orb heals a player; the yellow orb speeds one up for its duration
  const runner = human("Run Ner");
  withClient(runner);
  runner.adjustBruteLoss(50);
  world.spawn<any>("/obj/effect/mine/pickup/healing", floors[203]).crossed(runner);
  assert.equal(runner.bruteLoss, 0);
  assert.ok(heard(runner, "You feel great!"));
  const yellow = world.spawn<any>("/obj/effect/mine/pickup/speed", floors[204]);
  yellow.crossed(runner);
  assert.equal(runner.movespeedModifiers.get("YELLOW_ORB")?.slowdown, -2);
  assert.ok(!yellow.destroyed, "the orb waits out its duration");

  // The blood contract: the victim goes red with a chainsaw stuck in hand, everyone else gets a knife
  const buyer = human("Buy Er");
  withClient(buyer);
  const marked = human("Mark Ed");
  const markedClient = withClient(marked);
  const fx: any[] = [];
  markedClient.sendFx = (f: any) => fx.push(f);
  const contract = world.spawn<any>("/obj/item/blood_contract", buyer.getTurf());
  prompts.choose = async (_u: any, _t: string, options: string[]) => (options.includes("Buy Er") ? "Buy Er" : null);
  contract.attackSelf(buyer);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(heard(buyer, "You feel like writing your own name into a cursed death warrant would be unwise."));
  assert.equal(contract.used, false);
  prompts.choose = async () => "Mark Ed";
  contract.attackSelf(buyer);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(contract.destroyed);
  assert.ok(marked.mind.hasAntagDatum(BloodContractTarget));
  assert.ok(heard(marked, "You've been marked for death!") && heard(marked, "RIP AND TEAR"));
  const saw = marked.held.find((i: any) => i?.type === "/obj/item/twohanded/required/chainsaw/doomslayer");
  assert.ok(saw && saw.itemFlags & NODROP && saw.on && saw.force === 30, "THE GREAT COMMUNICATOR, running and stuck");
  const red = fx.find((f) => f.kind === "color");
  assert.deepEqual(red?.colorSteps.map((s: any) => s.ms), [0, 1000, 120000], "pure red, the splash, then back over two minutes");
  assert.ok(heard(buyer, "You have an overwhelming desire to kill Mark Ed."));
  assert.ok(buyer.held.some((i: any) => i?.type === "/obj/item/kitchen/knife/butcher"), "a knife for the hunt");
});
