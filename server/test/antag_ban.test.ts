// antag_datum.dm's is_banned() and replace_banned_player(): a player banned from a role who is given it anyway has
// their body handed to a willing ghost who isn't banned, and is told to appeal
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("antag ban replacement", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Traitor } = await import("../src/game/antag/traitor");
  const { answerPoll } = await import("../src/game/ghost_poll");
  await bootGame();
  const floor = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const stub = (userkey: string, mob: any, chat: string[]) => {
    const base: any = {
      userkey, key: userkey, mob, roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, beSpecial: ["Traitor"] },
      isRoleBanned(role: string) { return this.roleBans.has(role); },
      setMob(m: any) { if (this.mob?.client === p) this.mob.client = null; this.mob = m; if (m) m.client = p; },
      toChat: (m: string) => chat.push(m),
    };
    const p: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => ((o[k] = v), true) });
    mob.client = p;
    mob.userkey = userkey;
    world.players.add(p);
    return p;
  };

  // The banned player's traitor
  const body = world.spawn<any>("/mob/living/carbon/human", floor);
  const bodyChat: string[] = [];
  body.toChat = (m: string) => bodyChat.push(m);
  const banned = stub("banned", body, bodyChat);
  banned.roleBans.set("Traitor", { until: 0, reason: "griff" });
  // A willing ghost, who volunteers when asked
  const ghost = world.spawn<any>("/mob/dead/observer", floor);
  const ghostChat: string[] = [];
  const volunteer = stub("volunteer", ghost, ghostChat);
  const poll = new Promise<void>((resolve) => {
    volunteer.toChat = (m: string) => {
      const id = /data-poll='(\d+)'/.exec(m)?.[1];
      if (id) answerPoll(volunteer, Number(id)), resolve();
    };
  });
  mindOf(body).addAntagDatum(new Traitor());
  await poll;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(volunteer.mob, body, "the volunteer has the body");
  assert.equal(body.userkey, "volunteer");
  assert.equal(body.mind.userkey, "volunteer", "the mind goes with it");
  assert.ok(bodyChat.includes("Your mob has been taken over by a ghost! Appeal your job ban if you want to avoid this in the future!"));
  assert.notEqual(banned.mob, body, "the banned player was ghosted out");

  // Someone who isn't banned keeps their body
  const fine = world.spawn<any>("/mob/living/carbon/human", floor);
  fine.toChat = () => {};
  const ok = stub("fine", fine, []);
  mindOf(fine).addAntagDatum(new Traitor());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(ok.mob, fine);
});
