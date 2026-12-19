// Internal affairs agents (antagonists/traitor/IAA): the target ring, the integrated pinpointer, taking over an
// eliminated agent's targets, the last agent standing turning to martyrdom, and the escape objective coming back
// when a target turns out to be alive
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("internal affairs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { SSticker } = await import("../src/game/ticker");
  const GM = await import("../src/game/gamemodes/game_mode");
  const IAA = await import("../src/game/antag/internal_affairs");
  const { InternalAssassinateObjective, EscapeObjective, MartyrObjective } = await import("../src/game/antag/objective");
  const { hasStatus, statusAlerts } = await import("../src/game/status_effects");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const human = (name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));

  // The mode: three agents in a ring, each with the next one as a target
  const mode = GM.pickMode("internal_affairs") as any;
  SSticker.mode = mode;
  const [a, b, c] = [human("Agent Alpha"), human("Agent Bravo"), human("Agent Charlie")];
  const [ma, mb, mc] = [a, b, c].map((h) => mindOf(h));
  mode.targetList.set(ma, mb);
  mode.targetList.set(mb, mc);
  mode.targetList.set(mc, ma);
  const agents = [ma, mb, mc].map((m) => m.addAntagDatum(mode.newTraitorDatum(m)) as any);
  for (const agent of agents) assert.ok(agent instanceof IAA.InternalAffairsAgent);
  const [agentA, agentB] = agents;

  // Each agent is told the cover story and gets the target from the ring, an escape objective and a pinpointer
  assert.ok(said(a, "watch your back"), "the greeting");
  const kill = agentA.objectives.find((O: any) => O instanceof InternalAssassinateObjective);
  assert.equal(kill?.target, mb, "the next agent along the ring");
  assert.ok(agentA.objectives.some((O: any) => O instanceof EscapeObjective), "an escape objective");
  assert.ok(hasStatus(a, "agent_pinpointer"), "the integrated pinpointer");
  const effect = hasStatus(a, "agent_pinpointer")!;
  effect.def.tick!(effect);
  assert.equal(statusAlerts(a).find((x: any) => x.id === "status_agent_pinpointer")?.state, "pinondirect", "the target is right here");
  assert.ok(agentA.syndicate ? agentA.specialRole === "Syndicate External Affairs Agent" : agentA.employer === "Nanotrasen", "employer matches the allegiance");

  // Bravo dies: Alpha takes over Bravo's target (Charlie)
  b.stat = Stat.Dead;
  agentA.process();
  assert.ok(kill.stolen, "the kill is noted");
  assert.ok(said(a, "Target eliminated: Agent Bravo"), "told of the kill");
  const inherited = agentA.objectives.filter((O: any) => O instanceof InternalAssassinateObjective && O.target === mc);
  assert.equal(inherited.length, 1, "Charlie added to Alpha's targets");
  assert.ok(said(a, "New target added to database: Agent Charlie (active)"));
  assert.ok(!agentA.lastManStanding, "Charlie is still alive");

  // Charlie dies too: Alpha is the last one, and martyrdom replaces escaping
  c.stat = Stat.Dead;
  agentA.process();
  assert.ok(agentA.lastManStanding, "last man standing");
  assert.ok(agentA.objectives.some((O: any) => O instanceof MartyrObjective), "martyrdom");
  assert.ok(!agentA.objectives.some((O: any) => O instanceof EscapeObjective), "no more escaping");

  // Bravo turns out to be alive: the target comes back, and escaping is the goal again
  b.stat = Stat.Conscious;
  agentA.process();
  assert.ok(!kill.stolen && !agentA.lastManStanding, "the kill no longer counts");
  assert.ok(said(a, "pulled one over on you"), "told");
  assert.ok(agentA.objectives.some((O: any) => O instanceof EscapeObjective), "escape reinstated");
  assert.ok(!agentA.objectives.some((O: any) => O instanceof MartyrObjective), "martyrdom dropped");

  // Dead agents don't process, and removing the datum takes the pinpointer away
  b.stat = Stat.Dead;
  const before = agentB.objectives.length;
  agentB.process();
  assert.equal(agentB.objectives.length, before, "dead agents steal nothing");
  ma.removeAntagDatum(IAA.InternalAffairsAgent);
  assert.ok(!hasStatus(a, "agent_pinpointer"), "the pinpointer goes with the role");

  // Latejoiners wait until there are enough of them to make a ring
  mode.lateJoiningList = [];
  const late = [human("Late One"), human("Late Two"), human("Late Three"), human("Late Four"), human("Late Five")];
  for (const h of late) {
    mode.addLatejoinTraitor(mindOf(h));
    if (late.some((x) => mindOf(x).hasAntagDatum(IAA.InternalAffairsAgent))) break;
  }
  const made = late.filter((x) => mindOf(x).hasAntagDatum(IAA.InternalAffairsAgent));
  assert.ok(made.length >= 3, "a ring of latejoin agents");
  for (const h of made) assert.ok(made.some((x) => mode.targetList.get(mindOf(h)) === mindOf(x)), "each hunts another latejoiner");
});
