// The cult team (cult_comms.dm, cult.dm): Communion, electing a master, blood marks, Eldritch Pulse,
// Final Reckoning, and red eyes as the cult grows
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult communion and the master", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeCultist, cultState } = await import("../src/game/antag/cult");
  const comms = await import("../src/game/antag/cult_comms");
  const { answerPoll } = await import("../src/game/ghost_poll");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5, 6].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  // Fake players, so the cult can be counted and polled
  const chats = new Map<any, string[]>();
  const players: any[] = [];
  const person = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    const log: string[] = [];
    chats.set(h, log);
    h.client = new Proxy({}, { get: () => () => {} });
    h.toChat = (m: string) => log.push(m);
    const base: any = { mob: h, toChat: (m: string) => log.push(m), ckey: `p${dx}`, eyeTurf: () => h.getTurf() };
    const p: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    players.push(p);
    (world.players as Set<any>).add(p);
    return h;
  };
  const a = person(0);
  const b = person(1);
  const c = person(2);
  const crew = person(3);
  for (const m of [a, b, c]) makeCultist(m);
  assert.ok(a.actions.some((x: any) => x.id === "cult_comm"), "Communion");
  assert.ok(a.actions.some((x: any) => x.id === "cult_vote"), "Assert Leadership");

  // Communion reaches every cultist, and not the crew
  comms.cultistCommune(a, "The sacrifice is in the bar.");
  assert.ok(chats.get(b)!.some((m) => m.includes("Acolyte") && m.includes("The sacrifice is in the bar.")));
  assert.ok(!chats.get(crew)!.some((m) => m.includes("Acolyte")), "the crew only hear a whisper");

  // Three cultists against one crewmember: the cult has risen, and then some
  assert.ok(cultState.risen && cultState.ascendent, "risen");
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 5));

  // Too early to elect a master
  SSticker.roundStartedAt = Date.now();
  assert.equal(await comms.pollCultists(a), false);
  // Later, with both others voting yes
  SSticker.roundStartedAt = Date.now() - 300_000;
  const poll = comms.pollCultists(a);
  await new Promise((r) => setTimeout(r, 30));
  const yes = [...chats.get(b)!].reverse().find((m) => m.includes("data-poll"));
  const pid = Number(/data-poll='(\d+)'/.exec(yes ?? "")?.[1]);
  for (const p of players.filter((p) => p.mob === b || p.mob === c)) answerPoll(p, pid);
  assert.equal(await poll, true, "elected");
  assert.equal(cultState.master, a);
  assert.ok(a.actions.some((x: any) => x.id === "cult_mark") && a.actions.some((x: any) => x.id === "cult_reckoning"), "the master's rites");
  assert.ok(!b.actions.some((x: any) => x.id === "cult_vote"), "no more votes");
  comms.cultistCommune(a, "Gather.");
  assert.ok(chats.get(b)!.some((m) => m.includes("Master")), "the master speaks loudly");

  // A blood mark, seen only by the cult
  assert.ok(comms.markTarget(a, crew), "marked");
  assert.equal(cultState.bloodTarget, crew);
  const markFx = [...world.atoms.values()].find((x: any) => x instanceof comms.CultMark) as any;
  assert.ok(markFx && markFx.visibleTo(b) && !markFx.visibleTo(crew), "for the cult's eyes only");
  assert.equal(comms.markTarget(a, b), false, "one at a time");
  const alerts = b.alerts();
  assert.ok(alerts.some((x: any) => x.id === "bloodsense" && x.desc.includes(crew.name)), "blood sense points the way");
  comms.clearBloodTarget(false);

  // Eldritch Pulse: seize a cultist, put them elsewhere
  comms.pulseClick(a, b);
  comms.pulseClick(a, at(5));
  assert.equal(b.getTurf(), at(5), "pulsed");

  // Final Reckoning brings everyone to the master
  a.doAfter = async () => true;
  c.forceMove(at(6));
  await comms.finalReckoning(a);
  const { Master } = await import("../src/controllers/master");
  // The phase-in takes a second of real time
  for (let i = 0; i < 60 && Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y)) > 1; i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y)) <= 1 && Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) <= 1, "the cult gathers");
  assert.ok(cultState.reckoningComplete && !a.actions.some((x: any) => x.id === "cult_reckoning"), "only once");

  for (const p of players) (world.players as Set<any>).delete(p);
});
