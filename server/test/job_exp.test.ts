// Playtime tracking and job playtime locks (job_exp.dm): the config flags, crew and department time, exemption, the
// minute-by-minute records, the exp report, and the admin playtime verbs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("job exp", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { settings } = await import("../src/config");
  const { JOBS, jobAvailableTo } = await import("../src/game/jobs");
  const { db } = await import("../src/database/db");
  const { runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const X = await import("../src/game/job_exp");
  await bootGame();

  const g = settings.game;
  g.useExpTracking = true;
  g.useExpRestrictionsHeads = true;
  g.useExpRestrictionsOther = true;
  g.useExpRestrictionsHeadsHours = 0;
  g.useExpRestrictionsHeadsDepartment = false;
  g.useExpRestrictionsAdminBypass = false;

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const userkey = `exp${Date.now() % 100000}`;
  const p: any = new Player(userkey, userkey, "id_exp", null, null as any);
  const chat: string[] = [];
  p.toChat = (m: string) => chat.push(m);
  p.send = () => {};
  Object.defineProperty(p, "connected", { get: () => true });
  await db.touchPlayer(userkey, "", userkey, "", null, 0);

  // The formats
  assert.equal(X.getExpFormat(0), "0h");
  assert.equal(X.getExpFormat(45), "45m");
  assert.equal(X.getExpFormat(150), "2h", "round() floors, as BYOND's does");

  // The captain needs crew time; the job list shows what is missing
  const captain = JOBS.get("Captain")!;
  assert.equal(captain.expType, X.ExpType.Crew);
  assert.equal(captain.expTypeDepartment, X.ExpType.Command);
  assert.equal(X.requiredPlaytimeRemaining(captain, p), captain.expRequirements);
  assert.equal(jobAvailableTo(captain, p), `${X.getExpFormat(captain.expRequirements)} as Crew`);
  // Any crew job's time counts toward it
  p.exp = { Cook: captain.expRequirements - 10, Scientist: 5 };
  assert.equal(X.requiredPlaytimeRemaining(captain, p), 5);
  // Department time instead, under USE_EXP_RESTRICTIONS_HEADS_DEPARTMENT
  g.useExpRestrictionsHeadsDepartment = true;
  assert.equal(X.requiredPlaytimeRemaining(captain, p), captain.expRequirements);
  p.exp.Captain = captain.expRequirements;
  assert.equal(X.requiredPlaytimeRemaining(captain, p), 0);
  g.useExpRestrictionsHeadsDepartment = false;
  // The hours override
  g.useExpRestrictionsHeadsHours = 100;
  assert.ok(X.requiredPlaytimeRemaining(captain, p) > 0);
  g.useExpRestrictionsHeadsHours = 0;
  // Unlocked when the heads aren't restricted, or the tracking is off
  p.exp = {};
  g.useExpRestrictionsHeads = false;
  assert.equal(X.requiredPlaytimeRemaining(captain, p), 0);
  g.useExpRestrictionsHeads = true;
  g.useExpTracking = false;
  assert.equal(jobAvailableTo(captain, p), null);
  g.useExpTracking = true;

  // Exemption is saved with the player
  assert.ok(await X.updateFlagDb(p, X.DB_FLAG_EXEMPT, true));
  assert.equal(await db.playerFlags(userkey), X.DB_FLAG_EXEMPT);
  assert.equal(X.requiredPlaytimeRemaining(captain, p), 0);
  assert.ok(await X.updateFlagDb(p, X.DB_FLAG_EXEMPT, false));
  assert.equal(p.dbFlags & X.DB_FLAG_EXEMPT, 0);

  // A living crewmember earns Living and job time, and their antagonist role's
  const h: any = world.spawn("/mob/living/carbon/human", floor);
  p.setMob(h);
  const { mindInitialize } = await import("../src/game/mind");
  const mind = mindInitialize(h);
  mind.assignedRole = "Cook";
  mind.specialRole = "traitor";
  p.exp = {};
  p.lastInput = Date.now();
  X.updateExpList(p, 10, true);
  assert.equal(p.exp.Living, 10);
  assert.equal(p.exp.Cook, 10);
  assert.equal(p.exp.traitor, 10);
  assert.ok(chat.includes("<span class='notice'>You got: 10 Cook EXP!</span>"));
  // A ghost role is tracked by name; anything else is Unknown
  mind.assignedRole = "Ash Walker";
  mind.specialRole = null;
  X.updateExpList(p, 10);
  assert.equal(p.exp["Ash Walker"], 10);
  mind.assignedRole = "Wandering Bard";
  X.updateExpList(p, 10);
  assert.equal(p.exp.Unknown, 10);
  // Dead is Ghost time
  h.stat = 3;
  X.updateExpList(p, 10);
  assert.equal(p.exp.Ghost, 10);
  assert.equal(p.ghostMinutes, 10);
  assert.equal(p.livingMinutes, 30);
  // AFK players earn nothing
  p.lastInput = 0;
  X.updateExp([p], 10);
  assert.equal(p.exp.Ghost, 10);
  // Saved to the database
  const saved = await db.playtime(userkey);
  assert.equal(saved.Living, 30);

  // The report: time by category, with the locked jobs
  const report = await X.getExpReport(p);
  assert.ok(report.includes("<LI>Living 30m (100%)</LI>"));
  assert.ok(report.includes("Jobs Not Unlocked:"));
  assert.ok(report.includes(`Captain 10m / ${X.getExpFormat(captain.expRequirements)} as Crew)`));

  // The admin verbs: the playtime list, a player's window, and the exempt toggle
  const admin: any = new Player("ck_expadmin", "ck_expadmin", "id_ea", null, "superadmin" as any);
  const adminChat: string[] = [];
  const windows: any[] = [];
  admin.toChat = (m: string) => adminChat.push(m);
  admin.openWindow = (w: any) => windows.push(w);
  Object.defineProperty(admin, "connected", { get: () => true });
  world.players.add(admin);
  world.players.add(p);
  runVerb(admin, "cmd_admin_check_player_exp", {});
  assert.equal(windows.at(-1).title, "Playtime Report");
  assert.ok(windows.at(-1).data.html.includes(">30m</a>"));
  await handleUIAction(admin, "playtime", "getplaytimewindow", { userkey });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(windows.at(-1).title, `Playtime for ${userkey}`);
  assert.ok(windows.at(-1).data.html.includes("Toggle Exempt status"));
  await handleUIAction(admin, "playtime", "toggleexempt", { userkey });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(p.dbFlags & X.DB_FLAG_EXEMPT);
  assert.ok(adminChat.some((c) => c.includes("has activated job exp exempt status on")));
  g.useExpTracking = false;
  runVerb(admin, "cmd_admin_check_player_exp", {});
  assert.ok(adminChat.at(-1)!.includes("Tracking is disabled in the server configuration file."));
});
