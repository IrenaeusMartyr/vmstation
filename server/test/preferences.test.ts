// preferences.dm, preferences_toggles.dm and action_button.dm: the setup window's tabs and links, the client-side
// preferences, window flashing, auto-deadmin, asay colours and the action buttons' places
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("preferences", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { S2C } = await import("@vmstation/shared");
  const P = await import("../src/game/preferences");
  const { Player } = await import("../src/net/player");
  const { handleUIAction } = await import("../src/game/ui");
  const { equipRank } = await import("../src/game/jobs");
  const { settings } = await import("../src/config");
  const { adminHelp } = await import("../src/admin/ahelp");
  const { asay } = await import("../src/game/speech");
  const AB = await import("../src/game/action_buttons");
  await bootGame();
  const floor = [...world.level(world.stationZ)!.turfs].find((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked()) as any;

  const make = (ck: string, rank: any = null) => {
    const p: any = new Player(`${ck}${Date.now()}`, ck, `id_${ck}`, null, rank);
    p.sent = [] as [string, any][];
    p.send = (k: string, d: any) => p.sent.push([k, d]);
    p.windows = [] as any[];
    p.openWindow = (w: any) => p.windows.push(w);
    p.closeWindow = () => {};
    p.chat = [] as string[];
    p.toChat = (m: string) => p.chat.push(m);
    return p;
  };

  // ShowChoices(): three tabs; the character tab has the preview, every link goes back through process_link
  const p = make("prefck");
  await P.loadPrefs(p);
  P.showChoices(p);
  let w = p.windows.at(-1);
  assert.equal(w.id, "prefs:preferences_browser");
  assert.equal(w.kind, "browse");
  assert.match(w.data.html, /Character Settings/);
  assert.ok(w.data.preview?.icon, "the character preview");
  assert.match(w.data.html, /data-preview/);
  await handleUIAction(p, w.id, "link", { preference: "tab", tab: 2 });
  w = p.windows.at(-1);
  assert.match(w.data.html, /Play Admin MIDIs/);
  assert.equal(w.data.preview, null, "no preview off the character tab");
  // Toggles from the game tab. Turning admin music off stops what's playing
  assert.equal(p.prefs.hearMidis, true);
  p.sent.length = 0;
  await P.processLink(p, { preference: "hear_midis" });
  assert.equal(p.prefs.hearMidis, false);
  assert.ok(p.sent.some(([k, d]: [string, any]) => k === S2C.sound && d.channel === "admin" && d.stop), "the admin channel stops");
  await P.processLink(p, { preference: "hear_midis" });
  // Admin Music Volume: a dialog asks for a percentage, kept between 0 and 100, saved and sent to the client
  assert.match(w.data.html, /Admin Music Volume:<\/b> <a[^>]*>25%/);
  const { prompts } = await import("../src/game/input");
  const num = prompts.num;
  let asked = "";
  for (const [answer, want] of [[60, 60], [250, 100], [-5, 0], [null, 0]] as const) {
    prompts.num = async (_p: any, _title: string, message: string) => {
      asked = message;
      return answer as any;
    };
    p.sent.length = 0;
    await P.processLink(p, { preference: "admin_music_volume", task: "input" });
    assert.equal(p.prefs.adminMusicVolume, want);
    assert.match(asked, /from 0 to 100/);
    if (answer !== null) assert.equal(p.sent.find(([k]: [string]) => k === S2C.clientPrefs)?.[1].adminMusicVolume, want, "sent to the client");
  }
  prompts.num = num;
  // Client-side preferences go to the client as they change
  p.sent.length = 0;
  await P.processLink(p, { preference: "ambientocclusion" });
  const cp = p.sent.find(([k]: [string]) => k === S2C.clientPrefs)?.[1];
  assert.ok(cp && cp.ambientOcclusion === p.prefs.ambientOcclusion, "client prefs sent");
  p.sent.length = 0;
  await P.processLink(p, { preference: "auto_fit_viewport" });
  assert.equal(p.prefs.autoFitViewport, true);
  assert.ok(p.sent.some(([k]: [string]) => k === S2C.fitViewport), "fit_viewport() when turned on");

  // window_flash(): only if the preference allows, unless it's ignored
  p.sent.length = 0;
  p.prefs.windowFlashing = false;
  p.windowFlash();
  assert.ok(!p.sent.some(([k]: [string]) => k === S2C.windowFlash));
  p.windowFlash(true);
  assert.ok(p.sent.some(([k]: [string]) => k === S2C.windowFlash));
  // An adminhelp flashes every admin regardless
  const admin = make("flashadmin", "admin");
  admin.prefs.windowFlashing = false;
  world.players.add(admin);
  adminHelp(p, "help");
  assert.ok(admin.sent.some(([k]: [string]) => k === S2C.windowFlash), "the adminhelp flashes the admin's window");

  // asay in the admin's own colour when the config allows it
  admin.prefs.asaycolor = "#123456";
  settings.game.allowAdminAsaycolor = true;
  asay(admin, "hello");
  assert.ok(admin.chat.some((m: string) => m.includes("color='#123456'")), "custom asay colour");
  settings.game.allowAdminAsaycolor = false;
  asay(admin, "hello again");
  assert.ok(admin.chat.at(-1)!.includes("color='#FF4500'"), "the default asay colour");

  // Auto-deadmin: the preference for heads deadmins an admin who joins as one
  const head = make("deadminhead", "admin");
  head.prefs.deadminHead = true;
  const H = world.spawn<any>("/mob/living/carbon/human", floor);
  H.toChat = () => {};
  head.setMob(H);
  equipRank(H, "Captain", false, head);
  assert.equal(head.rank, null, "deadminned as a head");
  assert.equal(head.holdRank, "admin");
  assert.ok(head.chat.some((m: string) => m.includes("You are now a normal player.")));
  const assistant = make("deadminasst", "admin");
  assistant.prefs.deadminHead = true;
  const H2 = world.spawn<any>("/mob/living/carbon/human", floor);
  H2.toChat = () => {};
  assistant.setMob(H2);
  equipRank(H2, "Assistant", false, assistant);
  assert.equal(assistant.rank, "admin", "an assistant isn't a head");

  // Action buttons: ButtonNumberToScreenCoords(), dragging, swapping, locking and the hide toggle
  const u = make("buttonck");
  const M = world.spawn<any>("/mob/living/carbon/human", floor);
  M.toChat = (m: string) => u.chat.push(m);
  u.setMob(M);
  const mk = (id: string, name: string): any => ({ id, name, icon: "icons/mob/actions", state: "default", use: () => used.push(id) });
  const used: string[] = [];
  const a = mk("ta", "Alpha");
  const b = mk("tb", "Beta");
  const a2 = mk("ta2", "Alpha");
  M.addAction(a);
  M.addAction(b);
  M.addAction(a2);
  assert.deepEqual([a, a2].map((x: any) => x.buttonId), [1, 2], "same-named buttons get their own ids");
  let btns = M.actionButtons();
  assert.equal(btns[0].loc, "WEST+0:6,NORTH+0:-6");
  assert.equal(btns[1].loc, "WEST+1:8,NORTH+0:-6");
  assert.equal(M.actionToggleData().loc, "WEST+3:12,NORTH+0:-6", "the toggle after the last button");
  AB.actionButtonClick(u, M, "ta", {});
  assert.deepEqual(used, ["ta"], "a plain click triggers it");
  AB.actionButtonDrop(u, M, "ta", null, "5:3,7:-2");
  assert.equal(M.actionButtons()[0].loc, "5:3,7:-2", "dropped where it was let go");
  AB.actionButtonClick(u, M, "ta", { ctrl: true });
  assert.ok(a.locked && u.prefs.actionButtonsScreenLocs["Alpha_1"] === "5:3,7:-2", "locked and remembered");
  AB.actionButtonClick(u, M, "ta", { shift: true });
  assert.match(u.chat.at(-1), /is locked, unlock it first/);
  AB.actionButtonDrop(u, M, "ta", "tb", null);
  assert.equal(M.actions[0], a, "a locked button doesn't swap");
  AB.actionButtonClick(u, M, "ta", { ctrl: true });
  assert.equal(u.prefs.actionButtonsScreenLocs["Alpha_1"], undefined, "forgotten when unlocked");
  AB.actionButtonDrop(u, M, "ta", "tb", null);
  assert.deepEqual(M.actions.slice(0, 2), [b, a], "swapped");
  assert.equal(a.moved, null, "back in the bar");
  // A regranted button goes back to where it was remembered locked
  AB.actionButtonDrop(u, M, "ta", null, "2:0,2:0");
  AB.actionButtonClick(u, M, "ta", { ctrl: true });
  M.removeAction("ta");
  M.addAction(a);
  assert.equal(a.moved, "2:0,2:0");
  assert.equal(a.locked, true);
  // The toggle hides them all, alt-click resets every place
  AB.hideToggleClick(u, M, {});
  assert.equal(M.actionButtons().length, 0);
  assert.deepEqual(M.actionToggleData(), { loc: "WEST+0:6,NORTH+0:-6", hidden: true });
  AB.hideToggleClick(u, M, {});
  AB.hideToggleClick(u, M, { alt: true });
  assert.equal(a.moved, null);
  assert.equal(u.prefs.actionButtonsScreenLocs["Alpha_1"], undefined);
  assert.match(u.chat.at(-1), /positions have been reset/);
  btns = M.actionButtons();
  assert.equal(btns.length, 3);

  // The ethereal colour is the preference's, without the hash
  const E = world.spawn<any>("/mob/living/carbon/human", floor);
  const ep = make("ethck");
  await P.loadPrefs(ep);
  ep.prefs.species = "ethereal";
  ep.prefs.features.ethcolor = "3399ff";
  P.applyPrefsToHuman(E, ep);
  assert.equal(E.features.ethcolor, "3399ff");
});
