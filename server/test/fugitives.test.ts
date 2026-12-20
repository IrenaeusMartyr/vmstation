// Fugitives: the hunter ships load with their sleepers and capture machine, capturing works, the report adds up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fugitives", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const F = await import("../src/game/antag/fugitives");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  await bootGame();
  for (const story of ["space cop", "russian", "bounty hunter"]) {
    SSshuttle.shuttles.delete("huntership");
    const sh: any = await F.spawnHunters(story);
    assert.ok(sh, `${story} ship loaded`);
    const all = sh.turfs().flatMap((t: any) => t.contents);
    assert.ok(all.some((a: any) => a.isType("/obj/machinery/fugitive_capture")), `${story}: capture machine`);
    assert.ok(all.some((a: any) => a.isType("/obj/effect/mob_spawn/human/fugitive")), `${story}: hunter sleepers`);
  }

  const lvl = world.loadSpaceLevel("fugitive test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const machine = world.spawn<any>("/obj/machinery/fugitive_capture", at(5, 5));
  const fugitive = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  fugitive.toChat = () => {};
  const f = new F.Fugitive();
  f.backstory = "prisoner";
  mindOf(fugitive).addAntagDatum(f);
  const hunter = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  hunter.toChat = () => {};
  hunter.doAfter = async () => true;
  hunter.doMob = async () => true;
  // Not on the wanted list: refused
  const bystander = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  await machine.mouseDrop(bystander, hunter);
  assert.notEqual(bystander.loc, machine, "not a fugitive");
  machine.addPrisoner(fugitive, f);
  assert.equal(fugitive.loc, machine, "captured");
  assert.ok(f.isCaptured);
  // The outfits' post_equip(): Waldo's look, his cursed clothes and Knock; the prisoner's number
  const { equipOutfit } = await import("../src/game/jobs");
  const S = await import("../src/game/spells/spell");
  const waldo = world.spawn<any>("/mob/living/carbon/human", at(3, 3));
  equipOutfit(waldo, "/datum/outfit/waldo");
  assert.equal(waldo.realName, "Waldo");
  assert.ok(S.hasSpell(waldo, "/obj/effect/proc_holder/spell/aoe_turf/knock"), "Knock");
  const con = world.spawn<any>("/mob/living/carbon/human", at(3, 4));
  equipOutfit(con, "/datum/outfit/prisoner");
  assert.match(con.realName, /^NTP #CC-0\d{3}$/);

  // The event: four volunteers land together in maintenance as one of the group backstories (or Waldo, alone)
  const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
  const ev = await runGhostRole("fugitives", volunteers("fa", "fb", "fc", "fd"));
  const made = ev.spawnedMobs as any[];
  assert.ok(made.length === 4 || made.length === 1, "a group of four, or Waldo");
  assert.ok(made.every((M: any) => M.getTurf().area.isType("/area/maintenance")), "in maintenance");
  assert.ok(made.every((M: any) => mindOf(M).specialRole === "Fugitive" && mindOf(M).assignedRole === "Fugitive"));
  assert.ok(made[0].getTurf().contents.some((a: any) => a.isType("/obj/item/storage/toolbox/mechanical")), "a toolbox to get out of maint");
  assert.equal(ev.roleName, "fugitive hunter");

  // Every fugitive joins the one fugitive team, whose report lists them and never closes its panel
  const team = f.getTeam()!;
  assert.ok(made.every((M: any) => mindOf(M).hasAntagDatum(F.Fugitive)!.getTeam() === team), "one fugitive team");
  assert.ok(team.members.length === made.length + 1);
  const fugReport = team.roundendReport();
  assert.match(fugReport, /<B>\d<\/B> fugitives took refuge on /);
  assert.ok(!fugReport.includes("</div>"), "the panel is left open");

  // The hunters: the sleeper's backstory names their team; the russians are told their story (a departure)
  const chat = new Map<any, string[]>();
  const wake = (path: string, x: number) => {
    const pod = world.spawn<any>(path, at(x, 8));
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, 7));
    const log: string[] = [];
    chat.set(h, log);
    h.toChat = (m: string) => log.push(m);
    mindOf(h);
    pod.special(h);
    return h;
  };
  const cop = wake("/obj/effect/mob_spawn/human/fugitive/spacepol", 1);
  const cop2 = wake("/obj/effect/mob_spawn/human/fugitive/russian", 2);
  const hunt = mindOf(cop).hasAntagDatum(F.FugitiveHunter)!;
  const hunters = hunt.getTeam()!;
  assert.equal(mindOf(cop2).hasAntagDatum(F.FugitiveHunter)!.getTeam(), hunters, "one hunter team");
  assert.equal(hunters.backstory, "space cop", "the first hunter's backstory");
  assert.equal(hunt.roundendCategory, "Fugitive");
  assert.ok(chat.get(cop)!.some((m) => m.includes("I am a member of the Spacepol!")));
  assert.ok(chat.get(cop)!.some((m) => m.includes("Your current objectives:")));
  assert.ok(chat.get(cop2)!.some((m) => m.includes("Ay blyat")), "the russian hears the russians' story");
  assert.ok(!chat.get(cop)!.some((m) => m.includes("Ay blyat")), "the space cop doesn't");

  // One fugitive captured while the (human) hunters live; every one captured is never the badass victory
  assert.equal(hunters.getResult(), F.FugitiveResult.HunterVictory);
  assert.match(hunters.roundendReport(), /\.\.\.And <B>2<\/B> space cops tried to hunt them down!.*Space cop Victory/s);
  const all = [...team.members].map((M: any) => M.hasAntagDatum(F.Fugitive));
  for (const A of all) A.isCaptured = true;
  assert.equal(hunters.getResult(), F.FugitiveResult.MajorHunter, "alive or not, never the badass victory");
  // Nobody captured: the fugitives only ever get the minor victory while a human hunter stands
  for (const A of all) A.isCaptured = false;
  assert.equal(hunters.getResult(), F.FugitiveResult.MinorFugitive);
  // A dead human hunter still stands as far as the original's count goes
  cop.death();
  cop2.death();
  assert.equal(hunters.getResult(), F.FugitiveResult.MinorFugitive);

  // The capture machine finds the fugitive through the mind
  const runner = made[0];
  runner.forceMove(at(5, 6));
  await machine.mouseDrop(runner, hunter);
  assert.equal(runner.loc, machine, "dragged into the machine");
  assert.ok(mindOf(runner).hasAntagDatum(F.Fugitive)!.isCaptured);

  // The hunters' outfits label their cards; the bounty synth is a plain synth
  const pol = world.spawn<any>("/mob/living/carbon/human", at(8, 3));
  equipOutfit(pol, "/datum/outfit/spacepol");
  assert.equal(pol.slots.wear_id.assignment, "Police Officer");
  const syn = world.spawn<any>("/mob/living/carbon/human", at(8, 4));
  equipOutfit(syn, "/datum/outfit/bountysynth");
  assert.equal(syn.slots.wear_id.assignment, "Bounty Hunter");
  assert.equal(syn.speciesId, "synth");
  assert.equal(syn.species.name, "Synth", "no disguise");
  const hook = world.spawn<any>("/mob/living/carbon/human", at(8, 5));
  equipOutfit(hook, "/datum/outfit/bountyhook");
  assert.notEqual(hook.slots.wear_id?.assignment, "Bounty Hunter", "the hook hunter's card is never labelled");
});
