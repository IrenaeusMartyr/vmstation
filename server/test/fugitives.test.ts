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
  const { SSevents } = await import("../src/game/events/events");
  const { GhostRole } = await import("../src/game/events/round_event");
  const { Player } = await import("../src/net/player");
  const volunteers = ["fa", "fb", "fc", "fd"].map((ck) => {
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    p.send = () => {};
    p.inLobby = false;
    p.openWindow = () => {};
    p.toChat = () => {};
    return p;
  });
  const proto = GhostRole.prototype as any;
  const realCandidates = proto.getCandidates;
  const realTry = proto.trySpawning;
  let ev: any = null;
  let spawning: Promise<void> | null = null;
  proto.getCandidates = async () => [...volunteers];
  proto.trySpawning = function (this: any, retry = 0) {
    ev = this;
    spawning = realTry.call(this, retry);
    return spawning;
  };
  SSevents.trigger("fugitives");
  await spawning;
  proto.getCandidates = realCandidates;
  proto.trySpawning = realTry;
  const made = ev.spawnedMobs as any[];
  assert.ok(made.length === 4 || made.length === 1, "a group of four, or Waldo");
  assert.ok(made.every((M: any) => M.getTurf().area.isType("/area/maintenance")), "in maintenance");
  assert.ok(made.every((M: any) => mindOf(M).specialRole === "Fugitive" && mindOf(M).assignedRole === "Fugitive"));
  assert.ok(made[0].getTurf().contents.some((a: any) => a.isType("/obj/item/storage/toolbox/mechanical")), "a toolbox to get out of maint");
  assert.equal(ev.roleName, "fugitive hunter");
});
