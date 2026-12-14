// cult_comms.dm and the cult team: Communion, the vote for a Master, the Master's blood mark, Eldritch Pulse and Final
// Reckoning, the blood sense alert, the Master's death rattle, the Dark Spirits' actions, and the red eyes
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult communion and the master", async () => {
  const { bootGame } = await import("../src/game/index");
  const { defaultPreferences } = await import("../src/net/player");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { mindOf } = await import("../src/game/mind");
  const { prompts } = await import("../src/game/input");
  const { answerPoll } = await import("../src/game/ghost_poll");
  const { Master } = await import("../src/controllers/master");
  const { SSprocessing } = await import("../src/controllers/subsystems");
  const { CultTeam, Cultist, CultMaster, addCultist, removeCultist } = await import("../src/game/antag/cult");
  const { CultSpiritComm, GhostMark, resetBloodTarget } = await import("../src/game/antag/cult_comms");
  const { hasStatus } = await import("../src/game/status_effects");
  const { SSticker } = await import("../src/game/ticker");
  const { ExtendedMode } = await import("../src/game/gamemodes/extended");
  await bootGame();
  SSticker.mode = new ExtendedMode();
  SSticker.phase = "playing" as any;
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5, 6].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  // Players for each body, so the cult can be counted and polled
  const chats = new Map<any, string[]>();
  const players: any[] = [];
  const person = (dx: number, name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.realName = h.name = name;
    h.gender = "male";
    const log: string[] = [];
    chats.set(h, log);
    const base: any = { mob: h, toChat: (m: string) => log.push(m), userkey: name.toLowerCase().replace(/ /g, ""), prefs: defaultPreferences("stub"), eyeTurf: () => h.getTurf(), clickIntercept: null };
    const p: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    h.client = p;
    h.toChat = (m: string) => log.push(m);
    mindOf(h).assignedRole = "Assistant";
    players.push(p);
    (world.players as Set<any>).add(p);
    return h;
  };
  const heard = (m: any, text: string) => chats.get(m)!.some((x) => x.includes(text));
  const button = (m: any, name: string) => m.actions.find((x: any) => x.name === name);
  const a = person(0, "Abe Acolyte");
  const b = person(1, "Bea Acolyte");
  const c = person(2, "Cal Acolyte");
  const crew = person(3, "Dee Crew");
  const team = new CultTeam();
  for (const m of [a, b, c]) assert.ok(addCultist(mindOf(m), false, false, team));
  // Once all are in, so none of them is the sacrifice
  team.setupObjectives();
  assert.equal(team.sacrificeObjective()!.target, crew.mind, "the one left");
  assert.ok(button(a, "Communion") && button(a, "Assert Leadership") && button(a, "Prepare Blood Magic"));

  // Communion reaches every cultist; nearby crew only hear the whisper
  prompts.text = async () => "The sacrifice is in the <bar>.";
  button(a, "Communion").use(a);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(heard(b, "<span class='cult italic'><b>Acolyte Abe Acolyte:</b> The sacrifice is in the &lt;bar&gt;.</span>"));
  assert.ok(!heard(crew, "<b>Acolyte"), "not the crew");

  // The blood sense: the sacrifice first, with a picture of them
  SSprocessing.fire();
  let sense = b.thrownAlerts().find((x: any) => x.id === "bloodsense");
  assert.equal(sense.state, "runed_sense0");
  assert.equal(sense.desc, "Nar'Sie demands that Dee Crew be sacrificed before the summoning ritual can begin.");
  assert.ok(sense.image?.length, "the target's likeness");

  // Too early to elect a Master
  world.time = 0;
  prompts.alert = async () => "Yes";
  button(a, "Assert Leadership").use(a);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(heard(a, "It would be premature to select a leader while everyone is still settling in, try again in 4 minutes."));
  // Later, both others vote yes
  world.time = 3000;
  button(a, "Assert Leadership").use(a);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(team.cultVoteCalled);
  assert.ok(heard(b, "Acolyte Abe Acolyte has asserted that he's worthy of leading the cult. A vote will be called shortly."));
  assert.ok(!button(b, "Assert Leadership").isAvailable(b), "nobody else may try");
  let pid = 0;
  for (let i = 0; i < 150 && !pid; i++) {
    await new Promise((r) => setTimeout(r, 100));
    pid = Number(/data-poll='(\d+)'/.exec([...chats.get(b)!].reverse().find((m) => m.includes("data-poll")) ?? "")?.[1] ?? 0);
  }
  assert.ok(pid, "polled");
  for (const p of players.filter((p) => p.mob === b || p.mob === c)) answerPoll(p, pid);
  for (let i = 0; i < 50 && !team.cultMaster; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(team.cultMaster, a, "elected");
  assert.ok(a.mind.hasAntagDatum(CultMaster));
  assert.ok(heard(b, "Abe Acolyte has won the cult's support and is now their master. Follow his orders to the best of your ability!"));
  assert.ok(!button(b, "Assert Leadership") && !button(c, "Assert Leadership"), "the votes are over");
  assert.ok(button(a, "Final Reckoning") && button(a, "Mark Target") && button(a, "Eldritch Pulse"), "the Master's rites");
  assert.equal(a.mind.antagHudIconState, "cultmaster");
  assert.ok(hasStatus(a, "cult_master"));
  prompts.text = async () => "Gather.";
  button(a, "Communion").use(a);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(heard(b, "<span class='cultlarge'><b>Master Abe Acolyte:</b> Gather.</span>"));

  // The blood mark: the Master's next click, seen only by the cult
  const markFor = (viewer: any) => (game.viewerAppearance(viewer, crew, crew.appearance()).overlays ?? []).some((o: any) => o.state === "glow");
  button(a, "Mark Target").use(a);
  assert.ok(heard(a, "You prepare to mark a target for your cult..."));
  (a.nextClick = 0, a.clickOn(crew, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  assert.equal(team.bloodTarget, crew);
  assert.ok(heard(b, `Abe Acolyte has marked Dee Crew in the ${here.area.name} as the cult's top priority, get there immediately!`));
  assert.ok(markFor(b) && !markFor(crew), "for the cult's eyes only");
  assert.ok(heard(a, "The marking rite is complete! It will last for 90 seconds."));
  assert.ok(!button(a, "Mark Target").isAvailable(a), "cooling down");
  button(a, "Mark Target").use(a);
  assert.ok(heard(a, "You need to wait 2 minutes before you can mark another target!"));
  // The blood sense points the way
  SSprocessing.fire();
  sense = b.thrownAlerts().find((x: any) => x.id === "bloodsense");
  assert.equal(sense.state, "arrow8", "two tiles off");
  assert.equal(sense.desc, `You are currently tracking Dee Crew in ${here.area.name}.`);
  assert.equal(sense.angle, 90, "east");
  resetBloodTarget(team);
  assert.ok(heard(b, "The blood mark has expired!"));
  assert.ok(!markFor(b) && team.bloodTarget === null);

  // Eldritch Pulse: seize a cultist, then put them elsewhere
  button(a, "Eldritch Pulse").use(a);
  (a.nextClick = 0, a.clickOn(b, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  assert.ok(heard(a, "You reach through the veil with your mind's eye and seize Bea Acolyte!"));
  (a.nextClick = 0, a.clickOn(at(5), { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
  assert.equal(b.getTurf(), at(5), "pulsed");
  assert.ok(heard(a, "A pulse of blood magic surges through you as you shift Bea Acolyte through time and space."));

  // Final Reckoning: the whole cult beside the Master, once
  a.doAfter = async () => true;
  a.doMob = async () => true;
  c.forceMove(at(6));
  button(a, "Final Reckoning").use(a);
  const near = (m: any) => Math.max(Math.abs(m.x - a.x), Math.abs(m.y - a.y)) <= 1;
  for (let i = 0; i < 60 && !(near(b) && near(c) && team.reckoningComplete); i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(near(b) && near(c), "the cult gathers");
  assert.ok(team.reckoningComplete && !button(a, "Final Reckoning"), "only once");

  // The Master's red eyes give them away
  team.rise(a);
  assert.ok(a.examine(crew).some((l: string) => l.includes("eyes are glowing an unnatural red!")));

  // A Dark Spirit marks what it orbits, and can clear it while the mark is fresh
  const spirit = world.spawn<any>("/mob/dead/observer", at(4));
  spirit.name = "Dark Spirit of Cal Acolyte";
  spirit.mind = c.mind;
  const spiritLog: string[] = [];
  spirit.toChat = (m: string) => spiritLog.push(m);
  new CultSpiritComm().grant(spirit);
  new GhostMark().grant(spirit);
  prompts.text = async () => "I see them.";
  button(spirit, "Spiritual Communion").use(spirit);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(heard(b, "<span class='cultboldtalic'>The Dark Spirit of Cal Acolyte: I see them.</span>"));
  spirit.orbiting = crew;
  button(spirit, "Blood Mark your Target").use(spirit);
  assert.equal(team.bloodTarget, crew);
  assert.ok(spiritLog.some((m) => m.includes("You have marked the Dee Crew for the cult! It will last for 1 minute.")));
  assert.ok(button(spirit, "Clear the Blood Mark"), "the button turns");
  button(spirit, "Clear the Blood Mark").use(spirit);
  assert.equal(team.bloodTarget, null);
  assert.ok(spiritLog.some((m) => m.includes("You have cleared the cult's blood target!")));

  // The Master falls, and the cult hears where
  a.death();
  for (let i = 0; i < 40 && !heard(b, "The Cult's Master"); i++) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(heard(b, `The Cult's Master, Abe Acolyte, has fallen in ${here.area.name}!`));

  // Deconversion takes the buttons and the eyes
  removeCultist(mindOf(b));
  assert.ok(!b.mind.hasAntagDatum(Cultist) && !button(b, "Communion"));
  assert.ok(heard(b, "An unfamiliar white light flashes through your mind"));

  for (const p of players) (world.players as Set<any>).delete(p);
});
