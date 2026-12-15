// The round end (__HELPERS/roundend.dm): the personal result and survivor statistics with the first death, the AI
// laws and their cyborgs, the antagonists by category, medals and station goals, the report saved for "Your Last
// Round", the button to see it again, the mode result after the report, and DisplayTimeText
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("round end", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSticker } = await import("../src/game/ticker");
  const GM = await import("../src/game/gamemodes/game_mode");
  const { mindOf } = await import("../src/game/mind");
  const { makeTraitor } = await import("../src/game/antag/traitor");
  const { makeChangeling } = await import("../src/game/antag/changeling");
  const { printPlayer } = await import("../src/game/antag/antag");
  const { commendations } = await import("../src/game/items/uniforms");
  const { displayTimeText } = await import("../src/game/util");
  const { handleUIAction } = await import("../src/game/ui");
  const { runVerb } = await import("../src/game/verbs");
  await bootGame();

  // DisplayTimeText
  assert.equal(displayTimeText(0), "right now");
  assert.equal(displayTimeText(55), "5.5 seconds");
  assert.equal(displayTimeText(10), "1 second");
  assert.equal(displayTimeText(650), "1 minute and 5 seconds");
  assert.equal(displayTimeText(36000 + 1200), "1 hour and 2 minutes");
  assert.equal(displayTimeText(864000 * 2 + 36000), "2 days and 1 hour");

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const windows = new Map<any, any[]>();
  const chat = new Map<any, string[]>();
  const player = (mob: any, userkey: string) => {
    const p = new Proxy(
      {
        mob,
        userkey,
        key: userkey,
        prefs: {},
        isAdmin: () => false,
        openWindow: (w: any) => windows.get(p)!.push(w),
        toChat: (m: string) => chat.get(p)!.push(m),
      } as any,
      { get: (o, k) => (k in o ? o[k] : () => null) },
    );
    windows.set(p, []);
    chat.set(p, []);
    world.players.add(p);
    SSticker.joinedPlayers.add(userkey);
    return p;
  };
  const human = (name: string, job = "Assistant") => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub();
    h.userkey = `rend${h.id}`;
    h.realName = name;
    h.name = name;
    const m = mindOf(h);
    m.assignedRole = job;
    m.userkey = h.userkey;
    m.name = name;
    return h;
  };

  const mode = GM.pickMode("extended") as any;
  SSticker.mode = mode;
  SSticker.phase = "playing" as any;
  SSticker.roundStartedAt = Date.now() - 65_000;
  world.events.emit("roundStart");

  // The crew: a survivor, someone who dies first with last words, a traitor and a changeling
  const survivor = human("Sam Survivor");
  const pSurvivor = player(survivor, survivor.userkey);
  const victim = human("Vic Victim", "Chemist");
  const pVictim = player(victim, victim.userkey);
  victim.lastWords = "tell my wife";
  victim.adjustBruteLoss(30);
  victim.death();
  const second = human("Second Death");
  second.death();
  const traitor = makeTraitor(human("Tina Traitor"))!;
  makeChangeling(human("Larry Ling"));

  // printplayer(): the role in bold, a new name, and fleeing the station
  const mind = traitor.owner!;
  assert.ok(printPlayer(mind).includes(" the <b>Assistant</b> and <span class='greentext'>survived</span>"));
  mind.current!.realName = "Disguised Tina";
  assert.ok(printPlayer(mind).endsWith(" as <b>Disguised Tina</b>"), "a new name");
  mind.current!.realName = "Tina Traitor";
  const away = world.level(world.levelsWithTrait("centcom")[0]?.z ?? 1)?.turfs.find((t: any) => t);
  if (away && away.z !== floor.z) {
    mind.current!.forceMove(away);
    assert.ok(printPlayer(mind, true).includes("while <span class='redtext'>fleeing the station</span>"), "fled");
    mind.current!.forceMove(floor);
  }

  // An AI with a cyborg, and a cyborg on its own
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  mindOf(ai).userkey = "aiplayer";
  ai.lawChangeCounter = 2;
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  mindOf(borg).userkey = "borgplayer";
  borg.connectedAi = ai;
  const lone = world.spawn<any>("/mob/living/silicon/robot", floor);
  mindOf(lone).userkey = "loneplayer";
  lone.connectedAi = null;

  commendations.push("Someone awarded <b>Sam Survivor</b> the medal!");

  // The round ends. The clock starts again here: setting up can take longer than the second it would read
  SSticker.roundStartedAt = Date.now() - 65_000;
  SSticker.endRound("test");
  const report = windows.get(pSurvivor)!.find((w) => w.id === "roundend")?.data.html as string;
  assert.ok(report, "the report window");
  assert.ok(report.startsWith("<div class='panel greenborder'>") && report.includes("You managed to survive the events on"), "survived");
  assert.ok(report.includes("Shift Duration: <B>1 minute and 5"), "the duration");
  assert.ok(/Station Integrity: <B>[\d.]+%<\/B>/.test(report), "station integrity");
  assert.ok(report.includes("Total Population: <B>2</B>"), "the population");
  assert.ok(report.includes("Survival Rate: <B>"), "the survival rate");
  assert.ok(report.includes("First Death: <b>Vic Victim, Chemist, at ") && report.includes('Their last words were: "tell my wife"'), "the first death, not the second");
  assert.ok(report.includes("(Played by: <b>aiplayer</b>)'s laws at the end of the round were:"), "the AI's laws");
  assert.ok(report.includes("<b>Total law changes: 2</b>"), "law changes");
  assert.ok(report.includes("'s minions were:") && report.includes("(Played by: <b>borgplayer</b>)"), "the AI's cyborgs");
  assert.ok(report.includes("(Played by: <b>loneplayer</b>) <span class='greentext'>survived</span> as an AI-less borg!"), "the lone cyborg");
  assert.ok(report.indexOf("<span class='header'>The changelings were:</span>") < report.indexOf("<span class='header'>The traitors were:</span>"), "categories sorted");
  assert.ok(report.includes("<span class='header'>Medal Commendations:</span><br>Someone awarded"), "medals");

  // The dead get their own result
  const dead = windows.get(pVictim)!.find((w) => w.id === "roundend")?.data.html as string;
  assert.ok(dead.startsWith("<div class='panel redborder'><span class='redtext'>You did not survive the events on"), "did not survive");
  assert.equal(SSticker.modeResult, mode.setRoundResult().modeResult, "the mode result is recorded");

  // Every antag HUD is shown to the players
  const { AntagHudKind, antagHud } = await import("../src/game/antag/antag_hud");
  assert.ok(antagHud(AntagHudKind.Traitor).isUser(survivor) && antagHud(AntagHudKind.Cult).isUser(survivor), "the antag HUD reveal");

  // Seeing it again: the chat link and the button
  assert.ok(chat.get(pSurvivor)!.some((m) => m.includes("Show roundend report again")), "the chat link");
  assert.ok(survivor.actions.some((a: any) => a.id === "roundend_report"), "the button");
  const before = windows.get(pSurvivor)!.length;
  await handleUIAction(pSurvivor, "roundend", "show", {});
  assert.equal(windows.get(pSurvivor)!.length, before + 1, "shown again");

  // Your Last Round reads the saved report back
  runVerb(pSurvivor, "show_previous_roundend_report", {});
  assert.equal(windows.get(pSurvivor)!.at(-1).data.html, report, "the saved report");
});
