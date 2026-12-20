// controllers/subsystem/ticker.dm: the lobby countdown with the tip of the round thirty seconds out and the admin's
// delay; setup placing the crew on their start landmarks (shuffled, the AI's kept, the rest deleted afterwards), the
// captainless notice, the new crew held still for three seconds; a latejoiner sent to the arrivals; and Reboot()
// held by an admin's round end delay
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ticker", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { JoblessRole } = await import("@vmstation/shared");
  const { SSticker } = await import("../src/game/ticker");
  const { landmarks } = await import("../src/game/jobs");
  await bootGame();

  const broadcasts: string[] = [];
  const broadcast = world.broadcast.bind(world);
  world.broadcast = (m: string, ...rest: any[]) => {
    broadcasts.push(m);
    return broadcast(m, ...rest);
  };
  let n = 0;
  const player = (jobPrefs: Record<string, string>) => {
    const ck = `tickplayer${n++}`;
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    p.conn = { send: () => {} };
    p.said = [] as string[];
    p.toChat = (m: string) => p.said.push(m);
    p.sendSound = () => {};
    p.sendFx = () => {};
    p.openWindow = () => {};
    p.inLobby = true;
    p.ready = true;
    p.prefs.beSpecial = [];
    p.prefs.jobPrefs = jobPrefs;
    p.prefs.joblessRole = JoblessRole.BeOverflow;
    Object.defineProperty(p, "connected", { get: () => true });
    world.players.add(p);
    return p;
  };

  // The countdown: the admin's tip goes out with thirty seconds left; a negative time holds the lobby
  for (const p of [...world.players]) world.players.delete(p);
  SSticker.phase = "lobby";
  SSticker.selectedTip = "Wear your helmet";
  SSticker.setTimeLeft(-10);
  SSticker.fire();
  SSticker.fire();
  assert.equal(SSticker.getTimeLeft(), -10, "delayed");
  assert.ok(!broadcasts.some((m) => m.includes("Tip of the round")));
  // Nobody's here: the countdown goes back to its full length and waits for a player (a departure, the thirty-fifth round)
  const full = (await import("../src/config")).settings.server.lobbyCountdownSeconds * 10;
  SSticker.setTimeLeft(31000);
  SSticker.fire();
  SSticker.fire();
  assert.equal(SSticker.getTimeLeft(), full, "waiting for a player, from the top");
  // Nor for somebody who only has the web admin panel open
  const first = player({});
  first.inPanel = true;
  SSticker.fire();
  assert.equal(SSticker.getTimeLeft(), full, "still waiting");
  first.inPanel = false;
  SSticker.setTimeLeft(31000);
  SSticker.fire();
  SSticker.fire();
  assert.ok(broadcasts.includes("<span class='purple'><b>Tip of the round: </b>Wear your helmet</span>"));
  assert.equal(SSticker.getTimeLeft(), 270, "two seconds a fire");
  // It starts over when the last player leaves
  world.players.delete(first);
  SSticker.fire();
  assert.equal(SSticker.getTimeLeft(), full, "waiting again, from the top");

  // Setup: an extended round with a botanist, a cook and a scientist
  SSticker.setTimeLeft(-10);
  SSticker.modeChoice = "extended";
  const crew = [player({ Botanist: "high" }), player({ Cook: "high" }), player({ Scientist: "high" })];
  const botanistSpots = landmarks("/obj/effect/landmark/start").filter((l) => l.name === "Botanist").map((l) => l.getTurf());
  const aiSpots = landmarks("/obj/effect/landmark/start/ai");
  assert.ok(botanistSpots.length && aiSpots.length);
  await SSticker.setupRound();
  assert.equal(SSticker.phase, "playing");
  const [botanist] = crew;
  assert.ok(botanistSpots.includes(botanist.mob.getTurf()), "on a botanist's start landmark");
  for (const p of crew) {
    assert.ok(p.said.includes("Captainship not forced on anyone."));
    assert.ok(p.mob.notransform, "held while the splash fades");
  }
  const welcome = broadcasts.findIndex((m) => m.includes("enjoy your stay!"));
  assert.ok(welcome > 0);
  assert.ok(landmarks("/obj/effect/landmark/start").every((l) => l.isType("/obj/effect/landmark/start/ai") || (l as any).jobspawnOverride), "the rest are deleted");
  assert.ok(aiSpots.every((l) => !l.destroyed), "the AI's are kept");
  // release_characters() is on TIMER_CLIENT_TIME, the real clock
  await new Promise((r) => setTimeout(r, 3100));
  assert.ok(crew.every((p) => !p.mob.notransform), "released");

  // A latejoiner goes to the arrivals
  const late = player({});
  late.ready = false;
  await SSticker.joinLate(late, "Janitor");
  assert.ok(late.mob?.getTurf()?.area.isType("/area/shuttle/arrival"), "on the arrivals shuttle");

  // Reboot(): an admin's round end delay holds it
  SSticker.delayEnd = true;
  await SSticker.reboot("Round ended.", "proper completion", 100);
  assert.ok(broadcasts.includes("<span class='boldannounce'>An admin has delayed the round end.</span>"));
  assert.equal(SSticker.endState, "undefined");
});
