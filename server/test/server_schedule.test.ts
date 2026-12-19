// The server schedule (game/server_schedule.ts): opening times in a time zone, closing time's shuttle and self-destruct,
// the lobby held while closed, and what players are told
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("server schedule", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/server_schedule");
  const { SSticker } = await import("../src/game/ticker");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { ShuttleMode } = await import("../src/game/shuttle/shuttle");
  const { game } = await import("../src/game/hooks");
  await bootGame();

  const said: string[] = [];
  const admin: any = { userkey: "scheduler", timezone: "America/New_York", connected: true, toChat: (m: string) => said.push(m) };
  const set = (schedule: unknown) => assert.strictEqual(S.setSchedule(admin, schedule), null);
  const DAY = 24 * 60;

  // Refused: unknown zones and bad times
  assert.ok(S.setSchedule(admin, { enabled: true, timezone: "Mars/Olympus", windows: [] }));
  assert.ok(S.setSchedule(admin, { enabled: true, timezone: "UTC", windows: [{ day: 7, open: 0, close: 60 }] }));
  assert.ok(S.setSchedule(admin, { enabled: true, timezone: "UTC", windows: [{ day: 1, open: DAY, close: 60 }] }));

  // Saturdays 18:00 to 23:00 in New York: 23:00 to 04:00 UTC in winter, an hour earlier in summer
  set({ enabled: true, timezone: "America/New_York", windows: [{ day: 6, open: 18 * 60, close: 23 * 60 }] });
  const sat = Date.UTC(2026, 11, 19, 23, 30);
  assert.ok(S.serverOpen(sat));
  assert.ok(!S.serverOpen(Date.UTC(2026, 11, 19, 22, 59)));
  assert.strictEqual(S.closesAt(sat), Date.UTC(2026, 11, 20, 4, 0));
  assert.strictEqual(S.opensAt(Date.UTC(2026, 11, 19, 22, 0)), Date.UTC(2026, 11, 19, 23, 0));
  assert.strictEqual(S.opensAt(Date.UTC(2026, 6, 18, 21, 0)), Date.UTC(2026, 6, 18, 22, 0));
  // Within two hours of closing, a round is the last
  assert.ok(!S.lastRound(sat));
  assert.ok(S.lastRound(Date.UTC(2026, 11, 20, 2, 30)));
  // Told in their own time zone
  assert.strictEqual(S.formatFor(admin, Date.UTC(2026, 11, 19, 23, 0)), "Saturday, December 19 at 6:00 PM EST");

  // A closing time at or before the opening runs past midnight; the same time is the whole day
  set({ enabled: true, timezone: "UTC", windows: [{ day: 5, open: 22 * 60, close: 2 * 60 }, { day: 1, open: 0, close: 0 }] });
  assert.ok(S.serverOpen(Date.UTC(2026, 11, 19, 1, 0)));
  assert.ok(!S.serverOpen(Date.UTC(2026, 11, 19, 2, 0)));
  assert.ok(S.serverOpen(Date.UTC(2026, 11, 14, 23, 59)));
  assert.ok(!S.serverOpen(Date.UTC(2026, 11, 15, 0, 0)));

  // Schedules for now: open around the clock, or closed (an hour three days ahead)
  const allWeek = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: 0, close: 0 }));
  const later = { day: (new Date().getUTCDay() + 3) % 7, open: 600, close: 660 };
  const open = () => set({ enabled: true, timezone: "UTC", windows: allWeek });
  const close = () => set({ enabled: true, timezone: "UTC", windows: [later] });

  // Closed: only admins get in, the sign-in page and lobby say when it opens, and the lobby's countdown waits
  close();
  const info = game.scheduleInfo();
  assert.ok(info.enabled && !info.open && info.opensAt! > Date.now() && info.upcoming!.length === 2, "this week's opening and next week's");
  assert.ok(SSticker.scheduleHold());
  SSticker.phase = "lobby";
  SSticker.startAt = 0;
  SSticker.fire();
  assert.ok(SSticker.startAt > world.time, "the lobby countdown starts over");
  assert.strictEqual(SSticker.phase, "lobby");
  said.length = 0;
  S.scheduleLoginNotice(admin);
  assert.match(said[0], /The server is closed\. It will be playable again on .+ at .+ E[SD]T\./);

  // Open, closing within two hours: the last round
  set({ enabled: true, timezone: "UTC", windows: [{ day: new Date().getUTCDay(), open: 0, close: 0 }] });
  said.length = 0;
  S.scheduleLoginNotice(admin);
  if (S.lastRound()) assert.match(said[0], /The server is open until .+\. This is the last round before the server shuts down\. It will be playable again on /);
  else assert.match(said[0], /^<span class='boldannounce'>Server Notice: The server is open until [^.]+\.<\/span>$/);

  // A round that started open runs past closing time: the shuttle comes, and can't be recalled
  open();
  SSticker.phase = "playing";
  const closing = new S.ScheduleSubsystem();
  closing.init();
  world.events.emit("roundStart");
  assert.strictEqual(SSshuttle.mode, ShuttleMode.Idle);
  close();
  closing.fire();
  assert.strictEqual(SSshuttle.mode, ShuttleMode.Call);
  assert.ok(SSshuttle.emergencyNoRecall && !SSshuttle.canRecall());
  SSshuttle.cancel(null);
  assert.strictEqual(SSshuttle.mode, ShuttleMode.Call, "no recall");

  // The shuttle can't come: the self-destruct, armed for 15 minutes, and nothing stops it
  SSshuttle.mode = ShuttleMode.Stranded;
  open();
  const nuking = new S.ScheduleSubsystem();
  nuking.init();
  world.events.emit("roundStart");
  close();
  nuking.fire();
  const nuke = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/nuclearbomb/selfdestruct") && a.timing) as any;
  assert.ok(nuke, "the self-destruct is armed");
  assert.strictEqual(nuke.getTimeLeft(), S.CLOSING_NUKE_SECONDS);
  nuke.setSafety();
  nuke.setActive(null);
  nuke.uiAct({} as any, "safety", {});
  nuke.uiAct({} as any, "toggle_timer", {});
  assert.ok(nuke.timing && !nuke.safety, "it can't be disarmed");

  // Off: open around the clock
  set({ enabled: false, timezone: "UTC", windows: [] });
  assert.ok(S.serverOpen() && !SSticker.scheduleHold() && !game.scheduleInfo().enabled);
});
