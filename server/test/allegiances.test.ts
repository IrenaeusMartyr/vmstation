// What follows someone's allegiances and the round around them: servants of Ratvar keep their faith with their mind,
// what an antagonist makes joins its maker's cause, heirlooms are described to whoever looks, components and the
// wraith spectacles, gateways for ghosts, what the deaf see of a sound, suicides' jobs, the news and the revision
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("allegiances and the round", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const cc = await import("../src/game/antag/clockcult");
  const { mindOf } = await import("../src/game/mind");
  const { HEIRLOOM_OWNERS } = await import("../src/game/quirks");
  const { hasStatus } = await import("../src/game/status_effects");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const { z } = world.loadSpaceLevel("allegiances", "space", 40, 40, []);
  for (let x = 1; x <= 12; x++) for (let y = 1; y <= 6; y++) world.turfAt(x, y, z)!.changeTurf("/turf/open/floor/plasteel");
  const at = (x: number, y = 3) => world.turfAt(x, y, z)!;
  const human = (x: number, key: string, y = 3) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.userkey = key;
    h.said = [] as string[];
    h.toChat = (m: string) => h.said.push(m);
    mindOf(h);
    return h;
  };
  const heard = (m: any, text: string) => m.said.some((l: string) => l.includes(text));

  await t.test("a servant's faith is the mind's", () => {
    const s = human(2, "servant");
    assert.ok(cc.addServant(s, true));
    const alert = s.thrownAlerts().find((a: any) => a.id === "clockinfo");
    assert.ok(alert?.desc.includes("currently <b>1</b> servant of Ratvar"), alert?.desc);
    const body = human(3, "");
    s.mind.transferTo(body, true);
    assert.ok(cc.isServant(body), "in the new body");
    assert.ok(!cc.isServant(s), "and not the old");
    const golem = human(4, "golem");
    golem.mind.enslaveMindToCreator(body);
    assert.ok(cc.isServant(golem), "its creation serves as well");
    cc.removeServant(golem, true);
    assert.ok(!cc.isServant(golem));
    cc.removeServant(body, true);
  });

  await t.test("clockwork components and shards", () => {
    const s = human(2, "crusher", 4);
    cc.addServant(s, true);
    const eye = world.spawn<any>("/obj/item/clockwork/component/belligerent_eye/blind_eye", at(2, 4));
    assert.ok(eye.examine(s).some((l: string) => l.includes("break it down for power")));
    assert.ok(eye.examine(s).some((l: string) => l.includes("A smashed ocular warden")));
    const power = cc.clockState.power;
    eye.attackSelf(s);
    assert.ok(eye.destroyed && cc.clockState.power > power, "crushed for power");
    const crew = human(3, "crew", 4);
    const cog = world.spawn<any>("/obj/item/clockwork/component/vanguard_cogwheel", at(3, 4));
    cog.attackSelf(crew);
    assert.ok(!cog.destroyed, "nobody else can");
    const gear = world.spawn<any>("/obj/item/clockwork/alloy_shards/medium/gear_bit/large", at(3, 4));
    assert.equal(gear.name, "complex gear bit");
    assert.match(gear.iconState, /^gear_bit[1-4]$/);
  });

  await t.test("wraith spectacles", () => {
    const s = human(5, "seer");
    cc.addServant(s, true);
    const specs = world.spawn<any>("/obj/item/clothing/glasses/wraith_spectacles", at(5));
    s.equipToSlot(specs, "glasses");
    assert.equal(s.slots.glasses, specs);
    assert.ok(heard(s, "all is revealed to you"));
    assert.equal(s.sight & 28, 28, "true sight");
    const st = hasStatus(s, "wraith_spectacles") as any;
    assert.ok(st.def.alertDesc(st).includes("You will become blind at"), st.def.alertDesc(st));
    specs.attackSelf(s);
    assert.equal(s.sight & 28, 0, "pushed up");
    const crew = human(6, "blindfolded");
    const other = world.spawn<any>("/obj/item/clothing/glasses/wraith_spectacles", at(6));
    crew.equipToSlot(other, "glasses");
    assert.ok(heard(crew, "can't see through the glass"));
    assert.equal(other.tint, 3);
    assert.equal(crew.sight & 28, 0);
  });

  await t.test("a trap trigger links with what is beneath it", async () => {
    const s = human(8, "trapper");
    cc.addServant(s, true);
    const vent = world.spawn<any>("/obj/structure/destructible/clockwork/trap/steam_vent", at(8));
    const lever = world.spawn<any>("/obj/structure/destructible/clockwork/trap/trigger/lever", at(8));
    assert.ok(lever.wiredTo.has(vent));
    world.events.emit("stackBuilt", lever, s);
    assert.ok(heard(s, "automatically links with"));
  });

  await t.test("the eminence spire asks who to nominate", async () => {
    const s = human(9, "nominee");
    cc.addServant(s, true);
    s.client = new Proxy({} as any, { get: (o, k) => (k in o ? o[k] : () => {}) });
    const spire = world.spawn<any>("/obj/structure/destructible/clockwork/eminence_spire", at(10));
    spire.attackHand(s);
    assert.ok(heard(s, "The Ark isn't active!"));
    cc.clockState.servantsActive = true;
    const alert = prompts.alert;
    prompts.alert = (async () => "Nominate Yourself") as any;
    spire.attackHand(s);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(spire.nominee, s);
    prompts.alert = (async () => "Withdraw Nomination") as any;
    spire.attackHand(s);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(spire.nominee, null);
    prompts.alert = alert;
    cc.clockState.servantsActive = false;
    s.client = null;
    spire.qdel();
  });

  await t.test("heirlooms are described to whoever looks", () => {
    const owner = human(2, "heir", 5);
    const other = human(3, "stranger", 5);
    const lamp = world.spawn<any>("/obj/item/flashlight", at(2, 5));
    HEIRLOOM_OWNERS.set(lamp, { owner: owner.mind, familyName: "Smith" } as any);
    const seen = (m: any) => {
      const lines: string[] = [];
      world.events.emit("examineExtra", lamp, m, lines);
      return lines.join();
    };
    assert.ok(seen(owner).includes("your precious Smith family heirloom"));
    assert.equal(seen(other), "");
    const ghost = world.spawn<any>("/mob/dead/observer", at(3, 5));
    assert.ok(seen(ghost).includes("the Smith family heirloom, belonging to"));
  });

  await t.test("the deaf see what others hear", () => {
    const hears = human(5, "hears", 5);
    const deaf = human(6, "deaf", 5);
    deaf.traits.add("deaf", "test");
    hears.client = deaf.client = new Proxy({} as any, { get: (o, k) => (k in o ? o[k] : () => {}) });
    at(5, 6).audibleMessage("<span>CLANG!</span>", 7, "<span>It shakes.</span>");
    assert.ok(heard(hears, "CLANG!"));
    assert.ok(!heard(deaf, "CLANG!") && heard(deaf, "It shakes."), deaf.said.join());
    hears.client = deaf.client = null;
  });

  await t.test("suicides' jobs open again", async () => {
    const { gameOptions } = await import("../src/game/gamemodes/game_options");
    const { reopenRoundstartSuicideRoles } = await import("../src/game/gamemodes/suicide_roles");
    const { JOBS } = await import("../src/game/jobs");
    const janitor = JOBS.get("Janitor")!;
    const captain = JOBS.get("Captain")!;
    janitor.currentPositions = captain.currentPositions = 1;
    for (const [x, job] of [[2, "Janitor"], [3, "Captain"]] as const) {
      const h = human(x, job, 6);
      h.job = job;
      h.suiciding = true;
    }
    reopenRoundstartSuicideRoles();
    assert.equal(janitor.currentPositions, 0);
    assert.equal(captain.currentPositions, 1, "command's only if the server says so");
    gameOptions.reopenRoundstartSuicideRolesCommandPositions = true;
    reopenRoundstartSuicideRoles();
    assert.equal(captain.currentPositions, 0);
    gameOptions.reopenRoundstartSuicideRolesCommandPositions = false;
  });

  await t.test("the news report and the server's revision", async () => {
    const { newsMessage } = await import("../src/game/news_report");
    const { NewsReport } = await import("../src/game/gamemodes/game_mode");
    const { revisionInfo } = await import("../src/game/server_revision");
    const { stationName } = await import("../src/game/station_name");
    assert.equal(newsMessage(NewsReport.RevsLose), `${stationName()} quickly put down a misguided attempt at mutiny. Remember, unionizing is illegal!`);
    assert.equal(newsMessage(null), undefined);
    assert.match(revisionInfo(), /Enforce Continuous Rounds: \d+ of \d+ roundtypes/);
  });
});
