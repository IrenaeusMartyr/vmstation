// Lobby: Ready / Not Ready / Observe, and the late join categories
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("lobby", async () => {
  const { bootGame } = await import("../src/game/index");
  const { Player } = await import("../src/net/player");
  const { lobbyAction } = await import("../src/game/lobby");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  const p = new Player("lobbyck", "lobbyck", "id_lobby", null, null);
  (p as any).send = () => {};
  SSticker.phase = "lobby";
  lobbyAction(p, "ready", { state: "observe" });
  assert.equal(SSticker.lobbyPacket(p).readyState, "observe");
  lobbyAction(p, "ready", { state: "ready" });
  assert.ok(p.ready && !p.readyObserve);
  lobbyAction(p, "ready", { state: "notready" });
  assert.equal(SSticker.lobbyPacket(p).readyState, "notready");
  SSticker.phase = "playing";
  SSticker.roundStartedAt = Date.now() - 65_000;
  const lj = SSticker.lobbyPacket(p).lateJoin!;
  assert.deepEqual(lj.categories.map((c) => c.name), ["Command", "Engineering", "Supply", "Silicon", "Service", "Medical", "Science", "Security"]);
  assert.ok(lj.categories.find((c) => c.name === "Service")!.jobs.some((j) => j.title === "Assistant"));
  assert.match(lj.roundDuration, /1/);
});
