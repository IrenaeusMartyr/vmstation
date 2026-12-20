// The Shuttle Manipulator (shuttlepanel.dm, SSshuttle ui_data/ui_act, action_load): the status rows with the
// emergency shuttle unflyable, fast travel, the templates by port with the advanced infiltrator standing in for the
// basic one, previews loaded out in transit, a load replacing the existing shuttle where it docks with its timer,
// and the backup shuttle kept safe; admins flying a shuttle into the sunset
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shuttle manipulator", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleUIAction } = await import("../src/game/ui");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { ShuttleMode, transit } = await import("../src/game/shuttle/shuttle");
  const { shuttleTemplates } = await import("../src/game/shuttle/templates");
  const { prompts } = await import("../src/game/input");
  const { SSblackbox } = await import("../src/game/blackbox");
  await bootGame();

  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const admin = world.spawn<any>("/mob/living/carbon/human", floor);
  admin.toChat = () => {};
  let html = "";
  const p: any = { userkey: "admin", mob: admin, checkRights: () => true, openWindow: (w: any) => (html = w.data.html), updateWindow: (_id: string, d: any) => (html = d.html), toChat() {} };
  const act = (action: string, params: Record<string, unknown> = {}) => handleUIAction(p, "shuttle_manipulator", action, params);

  // The catalogue: an id shared by two templates goes to the later one
  assert.equal(shuttleTemplates.get("infiltrator_basic")!.name, "advanced syndicate infiltrator");
  assert.ok(shuttleTemplates.has("emergency_meta") && shuttleTemplates.has("ferry_fancy") && shuttleTemplates.has("ruin_pirate_cutter"));

  // Status: every shuttle, the emergency shuttle with no Fly button
  await act("tab", { tab: "Status" });
  assert.ok(html.includes("(<code>laborcamp</code>)"), "the labor shuttle listed");
  assert.ok(/<span class='linkOff'>Fly<\/span><\/td><td>[^<]*\(<code>emergency<\/code>\)/.test(html), "the emergency shuttle can't be flown from here");

  // Fast travel: a flight with at least five seconds to go is cut to five
  const flier = SSshuttle.getShuttle("syndicate")!;
  flier.request("syndicate_ne");
  assert.equal(flier.mode, ShuttleMode.Igniting);
  flier.setTimer(30000);
  await act("fast_travel", { id: "syndicate" });
  assert.equal(flier.timeLeft(1), 50);
  assert.deepEqual(SSblackbox.feedbackData("shuttle_manipulator"), [flier.name]);
  flier.mode = ShuttleMode.Idle;
  flier.timer = 0;
  flier.destination = null;
  const labor = SSshuttle.getShuttle("laborcamp")!;

  // Templates, by port: selecting the fancy ferry picks the ferry as the one it replaces
  await act("tab", { tab: "Templates" });
  await act("view_port", { port: "ferry" });
  assert.ok(html.includes("fancy transport ferry"));
  await act("select_template", { shuttle_id: "ferry_fancy" });
  assert.equal(SSshuttle.selected?.suffix, "fancy");
  const ferry = SSshuttle.getShuttle("ferry");
  assert.equal(SSshuttle.existingShuttle, ferry);
  await act("tab", { tab: "Modification" });
  assert.ok(html.includes("Selected: fancy transport ferry"));

  // Preview: loaded out in transit, unregistered, with the admin taken there
  await act("preview", { shuttle_id: "ferry_fancy" });
  const preview = SSshuttle.previewShuttle!;
  assert.ok(preview, "a preview");
  assert.equal(preview.z, transit.z);
  assert.equal(admin.z, transit.z);
  assert.ok(![...SSshuttle.shuttles.values()].includes(preview), "not registered");

  // Load: the preview replaces the ferry at its dock, the old ferry ceasing
  const ferryDock = ferry?.currentDock;
  await act("load", { shuttle_id: "ferry_fancy" });
  if (ferry) {
    assert.equal(preview.currentDock, ferryDock);
    assert.equal(ferry.tiles.length, 0, "the old ferry ceased");
  }
  assert.equal(SSshuttle.getShuttle("ferry"), preview, "registered in its place");
  assert.equal(SSshuttle.previewShuttle, null);
  assert.equal(SSshuttle.selected, null);

  // The backup shuttle is never replaced
  SSshuttle.selected = shuttleTemplates.get("emergency_backup")!;
  SSshuttle.existingShuttle = SSshuttle.backupShuttle;
  const backup = SSshuttle.backupShuttle;
  await act("load", { shuttle_id: "emergency_backup" });
  assert.equal(SSshuttle.backupShuttle, backup, "left alone");

  // Fly: into the sunset, its passengers escaping (but for any in the brig) as ghosts
  const deck = labor.turfs().find((t: any) => t.isType("/turf/open/floor") && !t.density && !t.contents.some((a: any) => a.density))!;
  const rider = world.spawn<any>("/mob/living/carbon/human", deck);
  const { Mind } = await import("../src/game/mind");
  rider.mind = new Mind("rider");
  rider.mind.current = rider;
  const answers = ["Into The Sunset (delete & greentext 'escape')", "Really!"];
  prompts.choose = async () => answers.shift() ?? null;
  prompts.alert = async () => answers.shift() ?? null;
  await act("fly", { id: "laborcamp" });
  assert.equal(rider.mind.forceEscaped, deck.isType("/turf/open/floor/plasteel/shuttle/red") ? false : true);
  assert.equal(rider.loc, null, "in nullspace");
  assert.equal(SSshuttle.getShuttle("laborcamp"), null, "gone");

  // The arrivals shuttle's Retarget: where it flies from now on
  const arrivals = SSshuttle.arrivals!;
  const options = [...arrivals.adminDestinations().entries()];
  assert.ok(options.length, "somewhere it could go");
  const [label, dockId] = options.find(([, id]) => id !== "arrivals_stationary") ?? options[0];
  prompts.alert = async () => "Retarget";
  prompts.choose = async () => label;
  await act("fly", { id: "arrivals" });
  assert.equal(arrivals.targetDock, dockId);
});
