// The wizard's summons: apprentices, slaughter and laughter demons, blood crawling and the demon heart
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("wizard summons", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Stat } = await import("../src/engine/mob");
  const ws = await import("../src/game/antag/wizard_summons");
  const W = await import("../src/game/antag/wizard");
  const S = await import("../src/game/spells/spell");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = `h${dx}`;
    return h;
  };
  const master = human(0);
  master.realName = master.name = "Merlin";

  // An apprentice of the healing school: forcewall and charge, and a staff of healing
  const app = human(1);
  const a = new W.Apprentice(master, "healing");
  a.allowRename = false;
  a.moveToLair = false;
  mindOf(app).addAntagDatum(a);
  assert.ok(app.mind?.hasAntagDatum(W.Apprentice));
  assert.ok(a.objectives[0].explanationText.includes("Merlin"), "protect the master");
  assert.ok(S.hasSpell(app, "/obj/effect/proc_holder/spell/targeted/forcewall") && S.hasSpell(app, "/obj/effect/proc_holder/spell/targeted/charge"), "the healing school's spells");
  assert.ok(app.held.some((h: any) => h?.isType("/obj/item/gun/magic/staff/healing")), "a staff of healing");

  // A slaughter demon arrives phased out, and rises from a pool of blood
  const bottle = world.spawn<any>("/obj/item/antag_spawner/slaughter_demon", at(2));
  const demon = bottle.spawnDemon(at(2), master);
  assert.ok(ws.isBloodcrawling(demon) && demon.loc?.invisibility > 0, "waiting beyond the veil, in its holder");
  const crawlSpell = S.spellsOf(demon).mob.find((sp: any) => sp.type === "/obj/effect/proc_holder/spell/bloodcrawl") as any;
  assert.ok(crawlSpell?.phased, "Blood Crawl, already phased");
  const crawl = async (m: any, sp: any) => {
    sp.click(m);
    await new Promise((r) => setTimeout(r, 30));
  };
  await crawl(demon, crawlSpell);
  assert.ok(ws.isBloodcrawling(demon), "no blood, no way out");
  world.spawn("/obj/effect/decal/cleanable/blood", at(2));
  demon.doAfter = async () => true;
  demon.doMob = async () => true;
  await crawl(demon, crawlSpell);
  assert.ok(!ws.isBloodcrawling(demon) && demon.loc?.isTurf(), "risen");

  // Dragging a downed victim into the pool: a meal
  const victim = human(3);
  victim.forceMove(at(2));
  victim.paralyze(600);
  victim.stat = Stat.Unconscious;
  demon.adjustBruteLoss(100);
  demon.startPulling(victim);
  demon.pulling = victim;
  await crawl(demon, crawlSpell);
  assert.ok(ws.isBloodcrawling(demon), "sunk");
  // bloodcrawl_swallow(): three crunches, three seconds apart
  for (let i = 0; i < 200 && !victim.destroyed; i++) await passTime(0.5);
  assert.ok(victim.destroyed, "devoured");
  assert.equal(demon.getBruteLoss(), 0, "fully healed");

  // Its death leaves a demon heart; eating it grants blood crawling
  await crawl(demon, crawlSpell);
  demon.death();
  const heart = [...world.turfsInRange(at(2), 1)].flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/item/organ/heart/demon"));
  assert.ok(heart, "a demon heart");
  const eater = human(4);
  eater.putInHands(heart);
  heart.attack(eater, eater);
  assert.ok(S.hasSpell(eater, "/obj/effect/proc_holder/spell/bloodcrawl"), "the eater can blood crawl");
  assert.equal(heart.loc, eater, "it replaced their heart");

  // A laughter demon only borrows its victims
  const tickles = world.spawn<any>("/obj/item/antag_spawner/slaughter_demon/laughter", at(1));
  const laugh = tickles.spawnDemon(at(1), master);
  const friend = human(1);
  friend.death();
  laugh.consumed.push(friend);
  friend.forceMove(laugh);
  laugh.death();
  assert.notEqual(friend.stat, Stat.Dead, "released and healed");
  assert.ok(friend.loc?.isTurf(), "back in the world");

  // Nuclear operative reinforcements only answer operatives at their base
  const tele = world.spawn<any>("/obj/item/antag_spawner/nuke_ops/borg_tele/medical", at(0));
  assert.equal(tele.checkUsability(master), false, "not an operative");
  const { NukeOp } = await import("../src/game/antag/nukeops");
  // Kept where they stand rather than sent to the operatives' base
  const op = new NukeOp();
  op.sendToSpawnpoint = false;
  mindOf(master).addAntagDatum(op);
  assert.equal(tele.checkUsability(master), false, "not at base");
  const fake: any = { mob: null, setMob(m: any) { this.mob = m; }, toChat() {} };
  tele.spawnReinforcement(fake, at(0), master);
  assert.ok(fake.mob?.isType("/mob/living/silicon/robot/modules/syndicate/medical"), "a syndicate medical cyborg");


  // Shattering a bottle: the demon's role, with the original's objectives (the summoner isn't its target)
  {
    const { volunteers } = await import("./helpers/ghost_role");
    const [p] = volunteers("bottle_ghost");
    const vial = world.spawn<any>("/obj/item/antag_spawner/slaughter_demon", at(1));
    const D = vial.spawnAntag(p, at(1));
    const A = D.mind.hasAntagDatum(ws.SlaughterAntag);
    assert.ok(A && D.userkey === "bottle_ghost", "a slaughter demon");
    assert.equal(D.mind.specialRole, D.name);
    assert.deepEqual(A.objectives.map((o: any) => o.explanationText), ["Kill everyone."]);
    const tickle = world.spawn<any>("/obj/item/antag_spawner/slaughter_demon/laughter", at(1));
    const L = tickle.spawnAntag(volunteers("tickle_ghost")[0], at(1));
    assert.deepEqual(L.mind.hasAntagDatum(ws.LaughterAntag).objectives.map((o: any) => o.explanationText), ["Hug and Tickle everyone."]);
  }

  // The event: a slaughter demon waiting beyond the veil at a carp spawn
  {
    const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
    const ev = await runGhostRole("slaughter", volunteers("slaughter_ghost"));
    const D = ev.spawnedMobs[0];
    assert.ok(D?.isType("/mob/living/simple_animal/slaughter") && D.userkey === "slaughter_ghost", "a demon");
    assert.ok(ws.isBloodcrawling(D), "phased out");
    assert.equal(D.mind.specialRole, "Slaughter Demon");
    assert.ok(D.mind.hasAntagDatum(ws.SlaughterAntag));
  }
});
