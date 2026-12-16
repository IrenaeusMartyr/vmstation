// Ghosts, ported from observer.dm: observing, ghostizing with hair, one Ghost tab, the ghost HUD, orbiting,
// ghost ears, data huds, health scans, double clicks, the spawners menu, notifications, view range and pAI setup
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ghosts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { defaultPreferences } = await import("../src/net/player");
  const { makeObserver, ghostize, Observer, notifyGhosts, brightenColor, setObserverDefaultInvisibility } = await import("../src/game/mobs/observer");
  const gv = await import("../src/game/mobs/ghost_verbs");
  const { syncMind } = await import("../src/game/mind");
  const { statTabsFor, runVerb } = await import("../src/game/verbs");
  const { game } = await import("../src/game/hooks");
  const { speak } = await import("../src/game/speech");
  const { mobSpawners } = await import("../src/game/mob_spawn");
  const { paiCandidates, findPai } = await import("../src/game/mobs/pai");
  const { handleUIAction } = await import("../src/game/ui");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  SSticker.phase = "playing";
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;

  const makePlayer = (userkey: string) => {
    const chat: string[] = [];
    const windows: any[] = [];
    const base: any = {
      userkey, key: userkey, prefs: { ...defaultPreferences(userkey), realName: `${userkey} Smith`, hairStyle: "Short Hair", hairColor: "#000000" }, mob: null, viewRange: 7, roleBans: new Map(), inLobby: true,
      chat, windows,
      setMob(m: any) { if (base.mob?.client === player) { base.mob.client = null; base.mob.userkey = null; } base.mob = m; m.client = player; m.userkey = userkey; if (!m.isType("/mob/dead")) syncMind(m); m.possessedBy?.(player); },
      setViewRange(n: number) { base.viewRange = n; },
      toChat(h: string) { chat.push(h); },
      openWindow(w: any) { windows.push(w); },
      checkRights: () => false, isAdmin: () => false, isMentor: () => false, inPanel: false,
      clickIntercept: null,
    };
    const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
    (world.players as Set<any>).add(player);
    return player;
  };

  // Observing from the lobby: a ghost with your character's name and hair, no body to go back to
  const p = makePlayer("watcher");
  const g: any = makeObserver(p);
  g.forceMove(at(0));
  assert.equal(g instanceof Observer, true);
  assert.ok(g.startedAsObserver && !g.canReenter, "started as an observer");
  assert.equal(g.name, "watcher Smith");
  assert.equal(g.iconState, "ghost");
  assert.ok(g.buildOverlays().some((o: any) => o.state.startsWith("hair") && o.alpha === 200 && o.color === "#666666"), "brightened hair on the ghost");
  // One Ghost tab, with the original's verbs in it
  const tabs = statTabsFor(p);
  assert.equal(tabs.filter((t: any) => t.name === "Ghost").length, 1, "one Ghost tab");
  const verbs = tabs.find((t: any) => t.name === "Ghost")!.verbs!.map((v: any) => v.name);
  for (const v of ["reenter", "dnr", "jumptoarea", "follow", "jumptomob", "viewrange", "ghostvision", "darkness", "datahuds", "healthscan", "gasscan", "restoreghost", "ghostmanifest", "paisetup", "spawners", "tray", "notificationprefs"]) assert.ok(verbs.includes(v), `Ghost has ${v}`);
  assert.ok(!verbs.includes("boo") && !verbs.includes("possess"), "no fun verbs");
  assert.ok(tabs.find((t: any) => t.name === "OOC")!.verbs!.some((v: any) => v.name === "observe"), "Observe in OOC");
  // The ghost HUD
  const hud = g.hudData();
  assert.ok(hud.kind === "ghost" && hud.ghostButtons, "ghost buttons");
  assert.ok(g.seeInDark >= 8 && g.lightingAlpha === 128, "sees in the dark");

  // Dying leaves a ghost with the body's hair, and double clicking the body goes back in
  const bob = world.spawn<any>("/mob/living/carbon/human", at(1));
  bob.hairStyle = "Short Hair";
  bob.hairColor = "#ff0000";
  const bp = makePlayer("bob");
  bp.setMob(bob);
  bob.death();
  const bg: any = ghostize(bob, true);
  assert.ok(bg.body === bob && bg.hairColor === "#ff6666", "the body's hair, brighter");
  bg.dblClickOn(bob, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  assert.equal(bp.mob, bob, "back in the body");

  // Orbiting goes round the target; moving stops it
  const alice = world.spawn<any>("/mob/living/carbon/human", at(2));
  g.orbit(alice);
  g.followOrbit();
  // The client goes round: 36 segments of a two-second lap, starting at the top, head first
  const spin = g.loopAnimation;
  assert.ok(g.loc === at(2) && spin?.loop && spin.offsets.length === 37, "going round");
  assert.deepEqual(spin.offsets[0], { px: 0, py: 24, turn: -90, ms: 0 });
  assert.equal(spin.offsets[36].turn, -450, "a full turn a lap");
  assert.ok(Math.abs(spin.offsets.reduce((t: number, o: any) => t + o.ms, 0) - 2000) < 1e-6, "two seconds a lap");
  g.relayMove(4);
  assert.ok(!g.orbiting && g.pixelX === 0, "free again");
  assert.deepEqual(g.loopAnimation.offsets, [{ px: 0, py: 2, ms: 1000 }, { px: 0, py: 0, ms: 0 }], "bobbing again");

  // Ghost ears: a player's speech from anywhere, with a follow link
  const talker = world.spawn<any>("/mob/living/carbon/human", world.turfAt(here.x, here.y + 30, here.z) ?? at(3));
  const tp = makePlayer("talker");
  tp.setMob(talker);
  g.forceMove(at(0));
  p.chat.length = 0;
  speak(talker, "hello from far away");
  assert.ok(p.chat.some((h: string) => h.toLowerCase().includes("hello from far away") && h.includes("data-act='follow'")), "heard it, with (F)");
  p.prefs.ghostEars = false;
  p.chat.length = 0;
  if (Math.abs(talker.y - g.y) > 7) {
    speak(talker, "quiet");
    assert.ok(!p.chat.some((h: string) => h.toLowerCase().includes("quiet")), "not with ghost ears off");
  }
  p.prefs.ghostEars = true;

  // Data huds, health scans and inquisitive clicking
  assert.ok(game.hudOverlays(g, alice)?.length, "the data huds");
  runVerb(p, "datahuds", {});
  assert.ok(!game.hudOverlays(g, alice)?.length, "toggled off");
  runVerb(p, "healthscan", {});
  p.chat.length = 0;
  g.nextMove = 0;
  g.clickOn(alice, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  assert.ok(p.chat.some((h: string) => h.includes("Analyzing results")), "health scan on click");
  runVerb(p, "healthscan", {});
  p.chat.length = 0;
  const pen = world.spawn<any>("/obj/item/pen", at(0));
  g.nextMove = 0;
  g.clickOn(pen, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  assert.ok(p.chat.join(" ").includes("pen"), "examined");

  // The spawners menu and its ghost role spawners
  const egg = world.spawn<any>("/obj/effect/mob_spawn/human/ash_walker", at(3));
  assert.ok(mobSpawners().get(egg.name)?.includes(egg), "listed by name");
  runVerb(p, "spawners", {});
  assert.ok(p.windows.at(-1).id === "spawners:menu" && p.windows.at(-1).data.spawners.some((s: any) => s.name === egg.name && s.amount_left >= 1), "in the menu");
  await handleUIAction(p, "spawners:menu", "jump", { name: egg.name });
  assert.equal(g.loc, at(3), "jumped to it");
  await handleUIAction(p, "spawners:menu", "spawn", { name: egg.name });
  assert.equal(p.windows.at(-1).kind, "alert", "asked first");

  // notify_ghosts: a screen alert that does what it says
  g.forceMove(at(0));
  notifyGhosts("Something happened.", { source: alice, action: "jump" });
  const al = g.hudData().alerts.find((a: any) => a.id === `notify_${alice.id}`);
  assert.ok(al && al.overlay, "an alert with the source on it");
  g.clickAlert(al.id);
  assert.equal(g.loc, at(2), "jumped");

  // View range, getpois, ghosts of others, pAI setup
  runVerb(p, "viewrange", { range: 10 });
  assert.equal(p.viewRange, 10);
  const pois = gv.getpois();
  assert.ok(pois.some((x) => x.name.includes("[ghost]")), "ghosts are tagged");
  const other: any = world.spawn<any>("/mob/dead/observer", at(0));
  other.iconState = "ghost_red";
  p.prefs.ghostOthers = "simple";
  assert.equal(other.appearanceFor(g).state, "ghost_nodir", "white ghosts by preference");
  runVerb(p, "paisetup", {});
  await handleUIAction(p, "pairecruit:main", "new", { option: "name", value: "Buddy" });
  await handleUIAction(p, "pairecruit:main", "new", { option: "submit" });
  assert.ok(paiCandidates.find((c: any) => c.userkey === "watcher")?.ready, "submitted");
  const card = world.spawn<any>("/obj/item/paicard", at(2));
  const holder = makePlayer("holder");
  holder.setMob(alice);
  findPai(card, alice);
  assert.ok(holder.windows.at(-1).data.html.includes("Download Buddy"), "the card's user sees the candidate");
  assert.equal(alice.stat, Stat.Conscious);

  // brighten_color(): a three-digit colour is each digit times 16 before brightening
  assert.equal(brightenColor("#000000"), "#666666");
  assert.equal(brightenColor("fff"), "#f6f6f6");
  // set_observer_default_invisibility(): ghosts show, glowing faintly, and so do new ones
  setObserverDefaultInvisibility(0, "obvious");
  assert.equal(g.invisibility, 0);
  assert.ok(g.lightRange > 0, "a visible ghost glows");
  const newcomer: any = world.spawn<any>("/mob/dead/observer", at(0));
  assert.equal(newcomer.invisibility, 0);
  setObserverDefaultInvisibility(60);
  assert.equal(g.invisibility, 60);
  assert.equal(g.lightRange, 0);

  // succumb(): only in critical condition
  const dying = world.spawn<any>("/mob/living/carbon/human", at(3));
  dying.succumb();
  assert.equal(dying.stat, Stat.Conscious, "not while healthy");
  dying.adjustBruteLoss(110);
  dying.updateHealth();
  dying.succumb();
  assert.equal(dying.stat, Stat.Dead);
});
