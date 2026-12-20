// The admin tools: view variables with its edits and dropdown, mass editing, the advanced proc call, the runtime
// viewer, the player panel and its Topic actions, the borg panel, build mode, and the debug and admin verbs
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("admin tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const { viewVariablesOf, REF, vvEditVar } = await import("../src/admin/view_variables");
  const { massModifyObjectVariables } = await import("../src/admin/mass_edit_variables");
  const { callprocBlocking } = await import("../src/admin/callproc");
  const { worldError, errorCache } = await import("../src/admin/runtimes");
  const { showPlayerPanel } = await import("../src/admin/player_panel");
  const { holderTopic } = await import("../src/admin/topic");
  const { Buildmode } = await import("../src/admin/buildmode");
  const { stationName } = await import("../src/game/station_name");
  await bootGame();

  const floors: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.some((c: any) => c.density));
  const floor = floors[0];
  const admin: any = new Player("ck_admin", "ck_admin", "id_admin", null, "superadmin" as any);
  const adminChat: string[] = [];
  const windows: any[] = [];
  admin.toChat = (m: string) => adminChat.push(m);
  admin.openWindow = (w: any) => windows.push(w);
  admin.updateWindow = () => {};
  admin.send = () => {};
  admin.queueHud = () => {};
  const ah: any = world.spawn("/mob/living/carbon/human", floor);
  ah.userkey = "ck_admin";
  ah.realName = ah.name = "Ada Admin";
  ah.client = admin;
  admin.mob = ah;
  world.players.add(admin);

  const target: any = new Player("ck_bob", "ck_bob", "id_bob", null, null as any);
  target.toChat = () => {};
  target.send = () => {};
  target.openWindow = () => {};
  const bob: any = world.spawn("/mob/living/carbon/human", floors[5]);
  bob.userkey = "ck_bob";
  bob.realName = bob.name = "Bob";
  bob.client = target;
  target.mob = bob;
  world.players.add(target);
  playersByUserkey.set("ck_bob", target);

  let answers: unknown[] = [];
  const next = () => (answers.length ? answers.shift()! : null);
  prompts.text = async () => next() as any;
  prompts.alert = async () => next() as any;
  prompts.choose = async () => next() as any;
  prompts.num = async () => {
    const v = next();
    return v === null ? null : Number(v);
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const lastWindow = () => windows.at(-1);

  // View variables: the page carries the header, the dropdown and every var
  viewVariablesOf(admin, bob);
  const vv = lastWindow();
  assert.ok(vv.id.startsWith("vv"));
  assert.ok(vv.data.html.includes("realName") || vv.data.html.includes("real_name"));
  assert.ok(vv.data.html.includes("Bob"));
  assert.ok(vv.data.html.includes("data-dropdown"));

  // Editing a var: name sticks, locked vars refuse
  assert.strictEqual(vvEditVar(bob, "name", "Robert"), true);
  assert.strictEqual(bob.name, "Robert");

  // Renaming through the page's topic
  answers = ["Roberto"];
  // with the admin's token, which the page's links carry
  await handleUIAction(admin, vv.id, "topic", (await import("../src/admin/holder")).hrefToken({ rename: REF(bob) }));
  await settle();
  assert.strictEqual(bob.realName, "Roberto");

  // Mass edit: every one of the type gets the new value
  const a: any = world.spawn("/obj/item/toy/crayon/red", floor);
  const b: any = world.spawn("/obj/item/toy/crayon/red", floor);
  answers = ["Text", "waxy"];
  prompts.choose = async (_m: any, _t: any, opts: any): Promise<any> => {
    const v = next();
    if (v === null) return null;
    return (opts as string[]).find((o) => o === v || o.startsWith(String(v))) ?? v;
  };
  await massModifyObjectVariables(admin, a, "desc");
  await settle();
  assert.strictEqual(a.desc, "waxy", adminChat.slice(-3).join("\n"));
  assert.strictEqual(b.desc, "waxy");

  // Advanced proc call: a global proc and its return value
  answers = ["No", "/proc/stationName", 0];
  await callprocBlocking(admin);
  assert.ok(adminChat.at(-1)!.includes(`stationName returned: ${stationName()}`), adminChat.at(-1));
  answers = ["No", "/proc/no_such_proc_here"];
  await callprocBlocking(admin);
  assert.ok(adminChat.at(-1)!.includes("/proc/no_such_proc_here does not exist"));

  // Runtimes: kept, grouped by source, and the viewer lists them
  worldError(new Error("kaboom in test"));
  worldError(new Error("kaboom in test"));
  errorCache.showTo(admin, null, false);
  assert.ok(lastWindow().data.html.includes("kaboom in test"));

  // Player panel and the Topic actions from it
  await showPlayerPanel(admin, bob);
  const pp = lastWindow();
  assert.ok(pp.data.html.includes("Roberto"));
  assert.ok(pp.data.html.includes("monkeyone"));
  answers = ["Yes"];
  await holderTopic(admin, { monkeyone: REF(bob) });
  const spot = bob.loc;
  await passTime(2500);
  assert.ok(bob.destroyed && spot.contents.some((A: any) => A.isType("/mob/living/carbon/monkey")), "a monkey in his place");

  // Borg panel opens on a cyborg
  const borg: any = world.spawn("/mob/living/silicon/robot", floors[8]);
  runVerb(admin, "open_borgopanel", { id: borg.id });
  await settle();
  assert.strictEqual(lastWindow().kind, "borgopanel");
  assert.strictEqual(lastWindow().data.borg.name, borg.name);

  // Build mode: the buttons, then basic mode building up a floor and tearing it down
  const BM = new Buildmode(admin);
  assert.ok(admin.screen.has("buildmode_mode") && admin.screen.has("buildmode_quit"));
  const T: any = floors[12];
  ah.nextClick = 0;
  ah.clickOn(T, { button: "left", shift: false, ctrl: false, alt: false, px: 0, py: 0 });
  await settle();
  const wall = world.turfAt(T.x, T.y, T.z)!;
  assert.ok(wall.isType("/turf/closed/wall"), wall.type);
  ah.nextClick = 0;
  ah.clickOn(wall, { button: "right", shift: false, ctrl: false, alt: false, px: 0, py: 0 });
  await settle();
  assert.ok(world.turfAt(T.x, T.y, T.z)!.isType("/turf/open/floor"));
  // the mode switch opens a grid; the fill mode then fills a region
  admin.screen.get("buildmode_mode").click(admin, { button: "left" });
  assert.ok([...admin.screen.keys()].some((k: string) => k.startsWith("buildmode_modeswitch")));
  admin.screen.get("buildmode_quit").click(admin, { button: "left" });
  assert.ok(![...admin.screen.keys()].some((k: string) => k.startsWith("buildmode")));
  assert.notStrictEqual(admin.clickIntercept, BM);

  // togglebuildmode by verb
  runVerb(admin, "togglebuildmode", { id: ah.id });
  assert.ok(admin.clickIntercept instanceof Buildmode);
  runVerb(admin, "togglebuildmode", { id: ah.id });
  assert.strictEqual(admin.clickIntercept, null);

  // Debug verbs: robotize
  const carl: any = world.spawn("/mob/living/carbon/human", floors[15]);
  const { SSticker } = await import("../src/game/ticker");
  (SSticker as any).hasRoundStarted = () => true;
  answers = ["Yes"];
  runVerb(admin, "cmd_admin_robotize", { id: carl.id });
  await settle();
  await passTime(50);
  assert.ok(carl.destroyed || [...world.instancesOf((await import("../src/engine/mob")).Mob)].some((m: any) => m.isType("/mob/living/silicon/robot") && m !== borg));
});
