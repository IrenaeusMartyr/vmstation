// The revenant (antagonists/revenant/*.dm): invisible and incorporeal, unhurt unless revealed, harvests the
// helpless for essence, unlocks and casts its spells, spreads the blight, and leaves ectoplasm when it dies
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
const SPELL = "/obj/effect/proc_holder/spell";

test("revenant", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const S = await import("../src/game/spells/spell");
  const { diseasesOf } = await import("../src/game/disease/disease");
  await bootGame();
  world.time = 1000000;
  let floor: any = null;
  let wall: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    const w = world.turfAt(t.x + 1, t.y, t.z) as any;
    if (w?.isType("/turf/closed/wall") && !t.contents.some((c: any) => c.density)) { floor = t; wall = w; break; }
  }
  const rev = world.spawn<any>("/mob/living/simple_animal/revenant", floor);
  assert.ok(rev.invisibility > 0, "invisible");
  assert.match(rev.name, / of /, "a random spirit name");
  // Its spells: night vision, transmit and the four locked powers
  const spell = (p: string) => S.spellsOf(rev).mob.find((sp: any) => sp.type === `${SPELL}/${p}`) as any;
  for (const p of ["targeted/night_vision/revenant", "targeted/telepathy/revenant", "aoe_turf/revenant/defile", "aoe_turf/revenant/overload", "aoe_turf/revenant/blight", "aoe_turf/revenant/malfunction"]) assert.ok(spell(p), p);
  const defile = spell("aoe_turf/revenant/defile");
  assert.equal(defile.name, "Defile (10SE)", "locked");
  assert.equal(defile.panel, "Revenant Abilities (Locked)");
  // Through walls
  rev.relayMove(4);
  assert.equal(rev.getTurf(), wall, "drifted into the wall");
  rev.forceMove(floor);
  // Unhurt while concealed
  rev.adjustBruteLoss(50);
  assert.equal(rev.essence, 75, "no damage while concealed");
  // Harvest a helpless victim
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  victim.unconscious(60000);
  victim.updateStat();
  rev.doAfter = async () => true;
  rev.doMob = async () => true;
  await rev.harvestSoul(victim);
  assert.equal(victim.stat, Stat.Dead, "harvested");
  assert.ok(rev.essence > 75 && rev.essenceExcess > 0, `fed (${rev.essence}E, ${rev.essenceExcess}SE)`);
  assert.ok(rev.revealed, "feeding revealed it");
  assert.ok(rev.notransform, "and froze it");
  // Unlock Defile: the first cast unlocks it and costs nothing else
  rev.notransform = false;
  defile.click(rev);
  assert.equal(defile.locked, false, "unlocked");
  assert.equal(defile.name, "Defile (30E)");
  assert.equal(defile.panel, "Revenant Abilities");
  // Then a real cast costs essence
  const before = rev.essence;
  defile.click(rev);
  assert.equal(rev.essence, before - 30, "the cast cost essence");
  // Blight: the unnatural wasting, and a tinted head of hair
  const blight = spell("aoe_turf/revenant/blight");
  blight.locked = false;
  blight.chargeCounter = blight.chargeMax;
  rev.essence = 200;
  const sick = world.spawn<any>("/mob/living/carbon/human", floor);
  const revSaid: string[] = [];
  const revChat = rev.toChat.bind(rev);
  rev.toChat = (m: string) => (revSaid.push(m), revChat(m));
  blight.click(rev);
  rev.toChat = revChat;
  assert.ok(diseasesOf(sick).some((d: any) => d.name === "Unnatural Wasting"), `blighted (${revSaid.join(" | ")})`);
  assert.equal(sick.forcedColour, "#1d2953", "hair tinted");
  diseasesOf(sick).find((d: any) => d.name === "Unnatural Wasting")!.cure();
  assert.equal(sick.forcedColour, null, "and restored when cured");
  // A null rod suppresses its powers
  const rod = world.spawn<any>("/obj/item/nullrod", floor);
  rev.attackBy(rod, sick);
  assert.ok(rev.inhibited, "inhibited");
  assert.equal(rev.castcheck(0), false, "no casting while inhibited");
  rev.inhibited = false;
  // Revealed, it can be hurt, and dies into ectoplasm
  rev.revealed = true;
  rev.adjustBruteLoss(1000);
  assert.ok(rev.stasis, "dying");
  await passTime(3500);
  const ecto = floor.contents.find((c: any) => c.isType("/obj/item/ectoplasm/revenant"));
  assert.ok(ecto, "ectoplasm left behind");
  assert.equal(ecto.revenant, rev);
  // Scattering it destroys the revenant for good
  ecto.attackSelf(sick);
  assert.ok(ecto.destroyed && rev.destroyed, "scattered");

  // The event waits for twenty dead before it asks for a volunteer
  const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
  const { GhostRole, SpawnStatus } = await import("../src/game/events/round_event");
  // The random ruins bring their own corpses: none of them count here
  const { Observer } = await import("../src/game/mobs/observer");
  for (const M of [...world.mobs]) if (M instanceof Observer || M.stat === Stat.Dead) M.qdel();
  const waiting = await runGhostRole("revenant", volunteers("rev_early"));
  assert.equal(waiting.status, SpawnStatus.WaitingForSomething, "not enough dead yet");
  assert.equal(waiting.spawnedMobs.length, 0);
  // The admins' Make Revenant doesn't wait
  const { makeRevenant } = await import("../src/game/antag/revenant");
  const proto = GhostRole.prototype as any;
  const realCandidates = proto.getCandidates;
  const realTry = proto.trySpawning;
  let made: any = null;
  let spawning: Promise<void> | null = null;
  proto.getCandidates = async () => volunteers("rev_admin");
  proto.trySpawning = function (this: any, retry = 0) {
    made = this;
    spawning = realTry.call(this, retry);
    return spawning;
  };
  const { eventsRunning } = await import("../src/game/events/events");
  makeRevenant();
  (eventsRunning().at(-1) as any).process();
  await spawning;
  proto.getCandidates = realCandidates;
  proto.trySpawning = realTry;
  assert.equal(made.status, SpawnStatus.Successful);
  assert.ok(made.spawnedMobs[0]?.isType("/mob/living/simple_animal/revenant") && made.spawnedMobs[0].userkey === "rev_admin", "a revenant");
});
