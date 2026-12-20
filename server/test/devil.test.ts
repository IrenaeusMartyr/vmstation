// Devils: contracts, souls, forms, banes, banishment and the Codex Gigas (modules/antagonists/devil)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("devils", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Stat } = await import("../src/engine/mob");
  const dv = await import("../src/game/antag/devil");
  const { hasSpell } = await import("../src/game/spells/spell");
  const { getDNA } = await import("../src/game/genetics/dna");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };

  // A devil with a true name and four rules
  const devilBody = human(0, "devil");
  const devilChat: string[] = [];
  devilBody.toChat = (m: string) => devilChat.push(m);
  const d = dv.makeDevil(devilBody, true)!;
  assert.ok(d.truename && dv.isDevil(devilBody), "a devil");
  // on_gain() sleeps a second before the greeting and the powers
  await passTime(1000);
  assert.ok(devilChat.some((m) => m.includes(`You are ${d.truename}, an agent of hell, a devil.`) && m.includes("Convince the crew to sin, and embroiden Hell's grasp.")), "greeted");
  assert.ok(d.antagMemory.startsWith(`Your devilic true name is ${d.truename}<br>`), "remembered");
  assert.ok(hasSpell(devilBody, "/obj/effect/proc_holder/spell/targeted/summon_contract") && hasSpell(devilBody, "/obj/effect/proc_holder/spell/aimed/fireball/hellish"), "with its starting powers");
  // The codex knows its true name
  assert.equal(dv.devilInfo(d.truename).bane, d.bane, "the codex reads the real devil");

  // A contract for power: the signer gets hulk, the devil gets a soul
  const mark = human(1, "mark");
  const c = world.spawn<any>("/obj/item/paper/contract/infernal/power", at(1));
  c.setup(mindOf(mark), d);
  assert.ok(c.info.includes(d.truename), "names the devil");
  const pen = world.spawn<any>("/obj/item/pen", at(1));
  c.attackBy(pen, mark);
  assert.ok(c.signed && getDNA(mark).checkMutation("/datum/mutation/human/hulk"), "signed for power");
  assert.equal(dv.soulOwnerOf(mark), d, "the devil owns the soul");
  assert.ok(dv.isHellbound(mark) && d.souls.has("mark"));
  // Someone else can't sign it
  const other = human(2, "other");
  const c2 = world.spawn<any>("/obj/item/paper/contract/infernal/wealth", at(2));
  c2.setup(mindOf(mark), d);
  assert.equal(c2.attemptSignature(other), false, "not their contract");

  // The small print
  assert.ok(c2.info.startsWith("## Contract for unlimited wealth") && c2.info.includes("a pocket that never runs out of valuable resources"), "the terms");
  // Knowledge comes with x-ray eyes and distant vision
  const sage = human(4, "sage");
  const kn = world.spawn<any>("/obj/item/paper/contract/infernal/knowledge", at(4));
  kn.setup(mindOf(sage), d);
  kn.attackBy(world.spawn<any>("/obj/item/pen", at(4)), sage);
  assert.ok(kn.signed && kn.info.includes(sage.realName) && hasSpell(sage, "/obj/effect/proc_holder/spell/targeted/view_range"), "distant vision");
  assert.equal(kn.attemptSignature(sage), false, "already sold");
  dv.returnSoul(sage);
  sage.qdel();

  // A lawyer can win the soul back for Nanotrasen
  const lawyer = human(2, "lawyer");
  lawyer.job = "Lawyer";
  const employment = world.spawn<any>("/obj/item/paper/contract/employment", at(2));
  const out = { handled: false };
  world.events.emit("itemUsedOn", employment, lawyer, mark, out);
  assert.ok(out.handled && dv.ownsSoul(mark) && !d.souls.has("mark"), "the soul returned");

  // Three souls make a blood lizard
  for (let i = 0; i < 3; i++) {
    const s = human(3, `soul${i}`);
    const k = world.spawn<any>("/obj/item/paper/contract/infernal/wealth", at(3));
    k.setup(mindOf(s), d);
    k.attackBy(world.spawn<any>("/obj/item/pen", at(3)), s);
  }
  // increase_blood_lizard() waits five seconds
  await passTime(5000);
  assert.equal(devilBody.speciesId, "lizard", "a blood lizard");
  assert.ok(hasSpell(devilBody, "/obj/effect/proc_holder/spell/targeted/infernal_jaunt"), "with infernal jaunt");

  // Banishment: the right ritual keeps it dead
  d.banish = "water";
  devilBody.reagents.add("/datum/reagent/water/holywater", 5);
  assert.ok(d.checkBanishment(devilBody), "holy water banishes this one");
  d.banish = "coffin";
  assert.equal(d.checkBanishment(devilBody), false, "not in a coffin");

  // Resurrection costs souls
  const before = d.soulValue;
  devilBody.death();
  d.banish = "coffin";
  d.hellishResurrection(devilBody);
  assert.ok(devilBody.stat !== Stat.Dead && d.soulValue === before - 2, "rises again, weaker");

  // A toolbox bane hurts more
  d.bane = "toolbox";
  const brute = devilBody.getBruteLoss();
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(1));
  assert.equal(devilBody.checkWeakness(toolbox, other), 2.5, "check_weakness()");
  other.intent = "harm";
  devilBody.attackedBy(toolbox, other);
  assert.equal(Math.round(devilBody.getBruteLoss() - brute), Math.round(toolbox.force * 2.5), "the toolbox is its unmaking");
  // White clothes count by exact type
  d.bane = "whiteclothes";
  const scrubs = world.spawn<any>("/obj/item/clothing/under/color/white", at(1));
  other.equipToSlot(scrubs, "w_uniform", true);
  assert.equal(devilBody.checkWeakness(toolbox, other), 3, "pure white");
  // A flyperson is weak to flyswatters (moths, the other species weak to them, were removed)
  const fly = human(3, "fly");
  fly.setSpecies("fly");
  assert.equal(fly.checkWeakness(world.spawn<any>("/obj/item/melee/flyswatter", at(3)), other), 30, "thirty times the damage");

  // Sin touch
  const sinner = human(1, "sinner");
  const st = mindOf(sinner).addAntagDatum(new dv.Sintouched())!;
  assert.ok(sinner.mind?.hasAntagDatum(dv.Sintouched) && st.objectives.length === 1, "sintouched");

  // The codex builds a name from its parts
  const codex = world.spawn<any>("/obj/item/book/codex_gigas", at(0));
  codex.add("Lord ");
  codex.add("hal");
  codex.add("ve");
  assert.equal(codex.current, "Lord halve");
  assert.equal(codex.section, 4);

  // Summon Friend: a shell a ghost can take up; the friend is soullinked to the summoner
  {
    const { createSpell } = await import("../src/game/spells/spell");
    const summoner = human(2, "summoner");
    summoner.realName = summoner.name = "Sammy";
    const spell: any = createSpell("/obj/effect/proc_holder/spell/targeted/summon_friend");
    spell.cast([summoner], summoner);
    const shell = spell.friendShell;
    assert.ok(shell instanceof dv.DemonicFriendShell && shell.getTurf() === summoner.getTurf(), "the essence of friendship");
    assert.ok(String(shell.objectives).includes("Sammy"), "keep Sammy alive");
    const { volunteers } = await import("./helpers/ghost_role");
    const [p] = volunteers("friend_ghost");
    shell.create(p);
    const friend = spell.friend;
    assert.ok(friend && friend.userkey === "friend_ghost", "a friend");
    assert.equal(friend.realName, "Sammy's best friend");
    assert.equal(spell.chargeCounter, spell.chargeMax);
    // The summoner dies: the friend goes back to hell
    summoner.death();
    assert.ok(friend.destroyed, "dusted");
  }

  // A true devil: a carbon made of hellfire, wearing the old body
  {
    const { Carbon, Human } = await import("../src/game/mobs/human");
    const body = human(4, "truedevil");
    const td = dv.makeDevil(body, false)!;
    await passTime(1000);
    for (let i = 0; i < 6; i++) td.souls.add(`bought${i}`);
    td.addSoul("bought6");
    // increase_true_devil() waits five seconds
    await passTime(5000);
    const D: any = td.current;
    assert.ok(D instanceof dv.TrueDevil && D instanceof Carbon && !(D instanceof Human), "a true devil");
    assert.equal(D.name, td.truename, "named for its true name");
    assert.ok(D.oldform === body && body.loc === D, "wearing the old body");
    assert.ok(D.faction.includes("hell"));
    assert.ok(D.bodyparts.some((B: any) => B.isType("/obj/item/bodypart/chest/devil")), "devil bodyparts");
    assert.ok(D.contents.some((o: any) => o.isType("/obj/item/organ/ears/invincible")), "invincible ears");
    assert.equal(D.needsToBreathe(), false, "no need to breathe");
    assert.ok(hasSpell(D, "/obj/effect/proc_holder/spell/targeted/sintouch"), "true devil powers");
    const hud: any = D.hudData();
    assert.equal(hud.kind, "devil");
    assert.ok(hud.screenObjs!.some((o: any) => o.id === "devil_soul_counter" && o.text === "7" && o.state === "Devil-4"), "the soul counter");
    // Explosions hurt, but flashes don't stop it
    const b0 = D.getBruteLoss();
    D.exAct(3);
    assert.ok(D.getBruteLoss() - b0 >= 30, "a light blast");
    td.bane = "salt";
    assert.equal(D.flashAct(), false, "not blinded");
    assert.equal(D.getEarProtection(), 2);
    // Losing a soul drops it back into the blood lizard
    td.removeSoul("bought6");
    assert.equal(td.current, body, "back in the old body");
    assert.ok(D.destroyed && body.loc === at(4), "the shell is gone, the body dropped where it stood");
  }

  // An imp, with its promotion to work towards
  {
    const imp = world.spawn<any>("/mob/living/simple_animal/imp", at(4));
    assert.ok(imp.playstyleString.includes("You are an imp,"), "its playstyle");
    imp.client = stub();
    const A = mindOf(imp).addAntagDatum(new dv.ImpAntag())!;
    assert.equal(A.objectives[0].explanationText, "Try to get a promotion to a higher devilic rank.");
  }

  // The event: a devil arrives on the shuttle in an assistant's clothes, and the occurrence is given back
  {
    const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
    const { SSevents } = await import("../src/game/events/events");
    const ev = await runGhostRole("devil", volunteers("devil_ghost"));
    const D = ev.spawnedMobs[0];
    assert.ok(D && dv.isDevil(D) && D.userkey === "devil_ghost", "a devil");
    assert.equal(mindOf(D).specialRole, "Devil");
    assert.equal(D.job, "Assistant");
    assert.ok(D.slots.w_uniform, "dressed");
    assert.equal(SSevents.counts.get("devil") ?? 0, 0);
  }
});
