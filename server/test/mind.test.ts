// Minds: the player behind a body, carrying their antagonist roles from body to body
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("minds", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { mindOf, minds } = await import("../src/game/mind");
  const { AntagDatum, AntagTeam, allAntags, allTeams } = await import("../src/game/antag/antag");
  const { Traitor } = await import("../src/game/antag/traitor");
  const { transferMind } = await import("../src/game/mobs/observer");
  await bootGame();
  const lvl = world.loadSpaceLevel("mind test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number) => world.turfAt(x, 5, lvl.z)!;

  // A player taking a body syncs a mind to it
  const p: any = new Player("ck_mind", "ck_mind", "id_mind", null, "player" as any);
  p.toChat = () => {};
  p.openWindow = () => {};
  (world.players as any).add(p);
  const first = world.spawn<any>("/mob/living/carbon/human", at(2));
  first.realName = first.name = "Alice";
  p.setMob(first);
  const mind = first.mind;
  assert.ok(mind, "a mind on login");
  assert.equal(mind.userkey, "ck_mind");
  assert.equal(mind.current, first);
  assert.ok(mind.active, "synced with the client");
  assert.equal(mind.name, "Alice");
  assert.ok(minds.includes(mind), "registered");

  // Giving an antagonist datum: owner set, on_gain run, greeted
  class Gained extends AntagDatum {
    override name = "Gained";
    gained = 0;
    greeted = 0;
    transfers: [unknown, unknown][] = [];
    override onGain() {
      this.gained++;
      super.onGain();
    }
    override greet() {
      this.greeted++;
    }
    override onBodyTransfer(oldBody: unknown, newBody: unknown) {
      this.transfers.push([oldBody, newBody]);
    }
  }
  class Subtype extends Gained {}
  const datum = mind.addAntagDatum(new Subtype());
  assert.ok(datum, "added");
  assert.equal(datum.owner, mind);
  assert.equal(datum.gained, 1);
  assert.equal(datum.greeted, 1, "greeted once");
  assert.equal(datum.current, first);
  assert.ok(allAntags.includes(datum), "GLOB.antagonists");
  assert.equal(mind.hasAntagDatum(Gained), datum, "found by its parent type");
  assert.equal(mind.hasAntagDatum(Gained, false), null, "but not as an exact type");
  assert.equal(mind.hasAntagDatum(Subtype, false), datum, "exactly");
  assert.ok(mind.isAntag());

  // A silent datum is not greeted
  class Quiet extends Gained {
    override silent = true;
  }
  const quiet = mind.addAntagDatum(new Quiet())!;
  assert.equal(quiet.greeted, 0, "silent");

  // can_be_owned(): a mind can't hold the same role twice
  assert.equal(mind.addAntagDatum(new Subtype()), null, "no duplicates");

  // mind_initialize(): a human's mind starts Unassigned and the body remembers it
  assert.equal(mind.assignedRole, "Unassigned");
  assert.equal(first.lastMind, mind);
  // A permanent art and an action button on the body, to see them move
  const { newArt, martialArtOf } = await import("../src/game/combat/martial");
  assert.equal(martialArtOf(first)!.id, "", "the default art");
  assert.ok(newArt("cqc")!.teach(first));
  first.addAction({ id: "test_button", name: "Test", icon: "", state: "", use: () => {} });

  // transfer_to(): the mind, its roles and the player move to the new body
  const second = world.spawn<any>("/mob/living/carbon/human", at(4));
  let event: unknown[] = [];
  const onTransfer = (...args: unknown[]) => (event = args);
  world.events.on("mindTransferred", onTransfer);
  mind.transferTo(second);
  world.events.off?.("mindTransferred", onTransfer);
  assert.equal(second.mind, mind);
  assert.equal(first.mind, null, "the old body is empty");
  assert.equal(mind.current, second);
  assert.equal(p.mob, second, "the player followed");
  assert.equal(datum.current, second, "the datum's body follows the mind");
  assert.deepEqual(datum.transfers, [[first, second]], "on_body_transfer()");
  assert.deepEqual(event.slice(0, 2), [first, second], "mindTransferred");
  assert.equal(second.lastMind, mind);
  assert.ok(second.actions.some((a: any) => a.id === "test_button") && !first.actions.some((a: any) => a.id === "test_button"), "transfer_actions()");
  assert.equal(martialArtOf(second)!.id, "cqc", "the art is the mind's");
  // A temporary art falls away in the next body, back to what it was stored over
  const krav = newArt("krav_maga")!;
  assert.ok(krav.teach(second, true));
  assert.equal(krav.base!.id, "cqc");

  // transferMind(): the shared helper used by borging, cloning, wabbajack and the like
  const third = world.spawn<any>("/mob/living/carbon/human", at(6));
  assert.ok(transferMind(second, third));
  assert.equal(third.mind, mind);
  assert.equal(p.mob, third);
  assert.equal(martialArtOf(third)!.id, "cqc", "the temporary art removed on transfer");
  assert.equal(transferMind(first, third), false, "nobody behind an empty body");

  // Ghosting keeps the mind with the body; the ghost carries a reference so it can re-enter
  const ghost: any = third.ghostize(true);
  assert.ok(ghost);
  assert.equal(ghost.mind, mind);
  assert.equal(mind.current, third, "the mind stays in the body");
  assert.equal(p.mob, ghost);
  // An observer logging in doesn't overwrite the mind's body
  assert.equal(mindOf(third), mind);

  // Teams: members are minds; joining via add_antag_datum and leaving on removal
  class Crew extends AntagTeam {
    override name = "crew";
  }
  class Member extends AntagDatum {
    override name = "Member";
    team: Crew | null = null;
    override createTeam(team: InstanceType<typeof AntagTeam> | null) {
      this.team = team instanceof Crew ? team : new Crew();
    }
    override getTeam() {
      return this.team;
    }
  }
  const team = new Crew();
  assert.ok(allTeams.includes(team));
  const member = mind.addAntagDatum(new Member(), team)!;
  assert.equal(member.getTeam(), team);
  assert.deepEqual(team.members, [mind], "joined the team");
  const otherBody = world.spawn<any>("/mob/living/carbon/human", at(7));
  const solo = mindOf(otherBody).addAntagDatum(new Member())!;
  assert.notEqual(solo.getTeam(), team, "a new team when none is given");
  assert.ok(solo.getTeam()!.isSolo());

  // remove_antag_datum(): off the mind, out of the team, out of GLOB.antagonists
  mind.removeAntagDatum(Member);
  assert.equal(mind.hasAntagDatum(Member), null);
  assert.deepEqual(team.members, [], "left the team");
  assert.ok(!allAntags.includes(member));

  // Objectives across every role
  const traitorBody = world.spawn<any>("/mob/living/carbon/human", at(8));
  traitorBody.toChat = () => {};
  const t = mindOf(traitorBody).addAntagDatum(new Traitor());
  assert.ok(t, "a traitor");
  const objectives = traitorBody.mind.getAllObjectives();
  assert.ok(objectives.length > 0 && objectives.every((o: any) => t!.objectives.includes(o)), "get_all_objectives()");
  traitorBody.mind.removeAllAntagDatums();
  assert.ok(!traitorBody.mind.isAntag(), "remove_all_antag_datums()");

  // Memory
  mind.storeMemory("The code is 12345.");
  assert.ok(mind.memory.includes("12345"));
  for (let i = 0; i < 200; i++) mind.storeMemory("x".repeat(600));
  assert.ok(mind.memory.length > 100000, "never trimmed");
  mind.wipeMemory();
  assert.equal(mind.memory, "");
  (world.players as any).delete(p);
});
