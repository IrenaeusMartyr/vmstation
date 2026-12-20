// new_player.dm: the login message, Ready and Not Ready, Observe with its confirmation, IsJobUnavailable and its
// messages, the late join menu's departments, and the join queue at the hard popcap
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("lobby", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { lobbyAction, newPlayerLoginNotices, isJobUnavailable, JobAvailability } = await import("../src/game/lobby");
  const { SSticker } = await import("../src/game/ticker");
  const { prompts } = await import("../src/game/input");
  const { settings } = await import("../src/config");
  const { Observer } = await import("../src/game/mobs/observer");
  const { JOBS } = await import("../src/game/jobs");
  await bootGame();

  const player = (ck: string) => {
    const p: any = new Player(ck, ck, `id_${ck}`, null, null);
    p.said = [] as string[];
    p.packets = [] as any[];
    p.send = (_t: unknown, d: unknown) => p.packets.push(d);
    p.toChat = (m: string) => p.said.push(m);
    p.sendSound = () => {};
    p.openWindow = () => {};
    Object.defineProperty(p, "connected", { get: () => true });
    world.players.add(p);
    return p;
  };
  const p = player("lobbyck");

  // Login: when the game starts
  SSticker.phase = "lobby";
  SSticker.setTimeLeft(-10);
  newPlayerLoginNotices(p);
  assert.ok(p.said.includes('Please set up your character and select "Ready". The game will start soon.'));

  // Ready, then Not Ready
  lobbyAction(p, "ready", { state: "ready" });
  assert.ok(p.ready);
  lobbyAction(p, "ready", { state: "notready" });
  assert.equal(SSticker.lobbyPacket(p).readyState, "notready");

  // Observe asks first; saying no leaves them unready in the lobby, yes makes an observer
  const answers = ["No", "Yes"];
  let asked = "";
  prompts.alert = async (_u: any, prompt: string) => ((asked = prompt), answers.shift() ?? null);
  lobbyAction(p, "ready", { state: "observe" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked, "Are you sure you wish to observe? You will not be able to play this round!");
  assert.ok(p.inLobby && !p.ready);
  lobbyAction(p, "ready", { state: "observe" });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!p.inLobby && p.mob instanceof Observer && p.said.includes("<span class='notice'>Now teleporting.</span>"));

  // Late join: the departments, named after their first job
  SSticker.phase = "playing";
  SSticker.roundStartTime = world.time - 65000;
  const q = player("lobbylate");
  const lj = SSticker.lobbyPacket(q).lateJoin!;
  assert.deepEqual(lj.categories.map((c) => c.name), ["Command", "Engineering", "Supply", "Silicon", "Service", "Medical", "Science", "Security"]);
  assert.ok(lj.categories.find((c) => c.name === "Service")!.jobs.some((j) => j.title === "Assistant"));
  assert.match(lj.roundDuration, /^1 minute/);

  // IsJobUnavailable(): full slots (except the Assistant), bans, with its alert
  const janitor = JOBS.get("Janitor")!;
  janitor.currentPositions = janitor.totalPositions;
  assert.equal(isJobUnavailable(q, "Janitor"), JobAvailability.SlotFull);
  janitor.currentPositions = 0;
  const assistant = JOBS.get("Assistant")!;
  const cap = assistant.totalPositions;
  assistant.totalPositions = assistant.currentPositions;
  assert.equal(isJobUnavailable(q, "Assistant"), JobAvailability.Available);
  assistant.totalPositions = cap;
  q.roleBans.set("Janitor", { until: 0, reason: "mop" });
  prompts.alert = async (_u: any, prompt: string) => ((asked = prompt), "OK");
  await SSticker.joinLate(q, "Janitor");
  assert.equal(asked, "You are currently banned from Janitor.");
  assert.ok(q.inLobby);

  // The join queue past the hard popcap
  settings.game.hardPopcap = 1;
  const alive: any = world.spawn("/mob/living/carbon/human", world.level(world.stationZ)!.turfs.find((t: any) => t && !t.density)!);
  const holder = player("lobbyalive");
  holder.mob = alive;
  lobbyAction(q, "late_join", {});
  assert.ok(q.said.some((m: string) => m.includes("You cannot currently join")));
  assert.ok(q.said.includes("<span class='notice'>You have been added to the queue to join the game. Your position in queue is 1.</span>"));
  lobbyAction(q, "late_join", {});
  assert.ok(q.said.includes("<span class='notice'>You are next in line to join the game. You will be notified when a slot opens up.</span>"));
  settings.game.hardPopcap = 0;
  SSticker.queuedPlayers.length = 0;
  lobbyAction(q, "late_join", {});
  assert.ok(q.packets.at(-1).openLateChoices, "the menu opens");
});
