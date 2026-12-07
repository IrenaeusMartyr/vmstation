// One-click antagonists and ERTs: willing crew become traitors, an ERT spawns at CentCom with its outfits and mission
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("one click antag and ert", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Traitor } = await import("../src/game/antag/traitor");
  const { makeErt, ErtMember } = await import("../src/admin/one_click");
  const { handleUIAction } = await import("../src/game/ui");
  await bootGame();
  const mkPlayer = (ckey: string, special: string[] = []) => {
    const p: any = { ckey, mob: null, prefs: { beSpecial: special }, roleBans: new Set(), isAdmin: () => true, checkRights: () => true, toChat: () => {}, openWindow: () => {}, closeWindow: () => {}, updateWindow: () => {}, queueHud: () => {}, sendSound: () => {}, setViewRange: () => {}, notify: () => {}, send: () => {} };
    p.setMob = (m: any) => {
      if (p.mob && p.mob.client === p) p.mob.client = null;
      p.mob = m;
      m.client = p;
      m.ckey = ckey;
    };
    return p;
  };

  // ERT: three ghosts, amber template
  const ghosts = [mkPlayer("g1"), mkPlayer("g2"), mkPlayer("g3")];
  const n = await makeErt({ template: "amber", teamsize: 5, mission: "Assist the station.", polldesc: "an ERT", enforceHuman: true, openArmory: true }, ghosts);
  assert.equal(n, 3, "three responders");
  const leader = ghosts.map((g) => g.mob).find((m: any) => m.name.startsWith("Commander"));
  assert.ok(leader, "a commander leads them");
  assert.ok(leader.mind?.hasAntagDatum(ErtMember));
  assert.ok(ghosts.every((g) => g.mob.slots.w_uniform), "dressed in their outfits");

  // One-click traitors: a willing crewmember on the station
  const st = world.levelsWithTrait("station")[0];
  const t = world.turfAt(Math.round(st.width / 2), Math.round(st.height / 2), st.z)!;
  const crew = mkPlayer("crew1", ["traitor"]);
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.job = "Assistant";
  crew.setMob(h);
  h.toChat = () => {};
  const admin = mkPlayer("admin");
  await handleUIAction(admin, "oneclick:panel", "make", { antag: "traitors" });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(h.mind?.hasAntagDatum(Traitor), "made a traitor");
});
