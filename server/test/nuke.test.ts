// The nuclear fission explosive: disk and code authorization, the timer, arming and disarming, the plutonium core
// heist, the beer nuke, the core container, and the disk that never leaves the station
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nuclear bomb", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const N = await import("../src/game/antag/nukeops");
  const { security } = await import("../src/game/announce");
  const { SSobj } = await import("../src/controllers/subsystems");
  const { SSticker } = await import("../src/game/ticker");
  const { eventWeight } = await import("../src/game/events/events");
  const { stationLovingOf } = await import("../src/game/components/stationloving");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked() && !t.contents.length) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const hold = (p: string) => { h.dropItem(h.getActiveHeld()); const i = world.spawn<any>(p, floor); h.putInHand(i, h.activeHand); return i; };
  const now = (a: any) => { a.addTimer = (fn: () => void) => fn(); return a; };

  const bomb: any = world.spawn<any>("/obj/machinery/nuclearbomb/syndicate", floor);
  assert.ok(bomb instanceof N.SyndicateNuke && bomb.core instanceof (await import("../src/game/items/theft_tools")).NukeCore, "a syndicate bomb with its core");
  assert.ok(!SSobj.processing.has(bomb.core), "the core is inert while sealed in");
  bomb.rCode = "12345";
  assert.deepEqual([bomb.uiData().status1, bomb.uiData().status2, bomb.uiData().message], ["Auth S1.", "Safe", "AUTH"]);

  // A fake disk is refused
  const said: string[] = [];
  bomb.say = (m: string) => said.push(m);
  const fake = hold("/obj/item/disk/nuclear/fake");
  bomb.attackBy(fake, h);
  assert.ok(!bomb.auth && said.includes("Authentication failure; disk not recognised."), "fake refused");
  h.dropItem(fake);
  // The real disk goes in through the interface
  const disk = world.spawn<any>("/obj/item/disk/nuclear", floor);
  h.putInHand(disk, h.activeHand);
  assert.ok(bomb.uiAct(h, "insert_disk", {}) && bomb.auth === disk && disk.loc === bomb, "disk inserted");
  assert.equal(bomb.uiData().status1, "Auth S2.");

  // The keypad: too many digits is an error, R clears it, the right code approves
  for (const d of "123456") bomb.uiAct(h, "keypad", { digit: d });
  assert.equal(bomb.uiData().message, "ERROR");
  bomb.uiAct(h, "keypad", { digit: "R" });
  for (const d of "12345E") bomb.uiAct(h, "keypad", { digit: d });
  assert.ok(bomb.uiData().codeApproved && bomb.uiData().message === "*****", "code approved");

  // The timer
  bomb.uiAct(h, "timer", { change: "decrease" });
  assert.equal(bomb.timerSet, 90, "can't go below the minimum");
  bomb.uiAct(h, "timer", { change: "increase" });
  assert.equal(bomb.timerSet, 100);
  bomb.uiAct(h, "timer", { change: "reset" });
  assert.equal(bomb.timerSet, 90);

  // Can't arm with the safety on; with it off it counts down at delta, and the safety stops it again
  bomb.uiAct(h, "toggle_timer", {});
  assert.ok(!bomb.timing, "safety on");
  bomb.uiAct(h, "safety", {});
  assert.equal(bomb.uiData().status2, "Engaged");
  const before = security.level;
  bomb.uiAct(h, "toggle_timer", {});
  assert.ok(bomb.timing && security.level === "delta", "armed, delta");
  assert.equal(bomb.getTimeLeft(), 90);
  assert.ok(bomb.examine(h).some((l: string) => l.includes("90 seconds until detonation")));
  bomb.uiAct(h, "safety", {});
  assert.ok(!bomb.timing && bomb.safety && security.level === before, "disarmed, the old level back");

  // Anchoring: it bolts to the floor
  bomb.uiAct(h, "anchor", {});
  assert.ok(bomb.anchored, "anchored on a floor");

  // A bomb whose core was taken only plays the dud cinematic
  bomb.uiAct(h, "safety", {});
  bomb.uiAct(h, "toggle_timer", {});
  bomb.core.qdel();
  bomb.core = null;
  now(bomb);
  bomb.explode();
  assert.ok(bomb.exploding && !SSticker.roundendCheckPaused && !N.nukeState.detonated, "no core, no boom");

  // The self-destruct terminal heist: screws, panel, plate, core
  const sd: any = world.spawn<any>("/obj/machinery/nuclearbomb/selfdestruct", floor);
  assert.equal(sd instanceof N.SelfDestructTerminal && sd.anchored, true);
  const tool = (p: string) => { const i = hold(p); i.useTool = async () => true; i.toolStartCheck = () => true; return i; };
  await sd.attackBy(tool("/obj/item/screwdriver/nuke"), h);
  assert.equal(sd.deconstructionState, N.NukeDeconstruction.Unscrewed);
  assert.ok(sd.overlays.some((o: any) => o.state === "panel-unscrewed"));
  await sd.crowbarAct(h, tool("/obj/item/crowbar"));
  assert.equal(sd.deconstructionState, N.NukeDeconstruction.PanelRemoved);
  await sd.attackBy(tool("/obj/item/weldingtool"), h);
  assert.equal(sd.deconstructionState, N.NukeDeconstruction.Welded);
  await sd.crowbarAct(h, tool("/obj/item/crowbar"));
  assert.ok(sd.deconstructionState === N.NukeDeconstruction.CoreExposed && SSobj.processing.has(sd.core), "the core glows");
  const core = sd.core;
  const box = now(hold("/obj/item/nuke_core_container"));
  await sd.attackBy(box, h);
  assert.ok(sd.deconstructionState === N.NukeDeconstruction.CoreRemoved && !sd.core && box.core === core && core.loc === box, "core loaded");
  assert.ok(box.iconState === "core_container_sealed" && !SSobj.processing.has(core), "sealed, radiation contained");
  // A used container can't take another
  assert.ok(!box.load(world.spawn<any>("/obj/item/nuke_core", floor), h));

  // The beer nuke: off the station it fizzes into beer foam and is spent
  const lvl = world.loadSpaceLevel("beer nuke test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const beer = now(world.spawn<any>("/obj/machinery/nuclearbomb/beer", world.turfAt(5, 5, lvl.z)));
  assert.ok(!beer.properBomb && !beer.core, "decommissioned");
  beer.safety = false;
  beer.setActive(null);
  beer.explode();
  assert.ok(beer.exploded && !beer.exploding, "spent");
  assert.ok(world.turfAt(5, 5, lvl.z)!.contents.some((c: any) => c.isType("/obj/effect/particle_effect/foam")), "beer foam");
  assert.equal(beer.uiData().status2, "Warhead triggered, thanks for flying Nanotrasen");

  // The disk never leaves the station: taken off it, or destroyed, it turns up again somewhere safe
  bomb.uiAct(h, "eject_disk", {});
  assert.ok(!bomb.auth && disk.loc === floor, "ejected");
  assert.ok(stationLovingOf(disk));
  disk.forceMove(world.turfAt(2, 2, lvl.z));
  assert.equal(disk.getTurf()?.z, world.stationZ, "moved back to the station");
  disk.qdel();
  assert.ok(!disk.destroyed && disk.getTurf()?.z === world.stationZ, "can't be destroyed");

  // A disk sitting still gets the lone operative's attention
  const w0 = eventWeight("/datum/round_event_control/operative");
  disk.process();
  world.time += 5000000;
  const real = Math.random;
  Math.random = () => 0;
  disk.process();
  Math.random = real;
  assert.equal(eventWeight("/datum/round_event_control/operative"), w0 + 1, "lone op weight up");

  // Fakes are spotted by ghosts
  const ghost = world.spawn<any>("/mob/dead/observer", floor);
  assert.ok(fake.examine(ghost).some((l: string) => l.includes("serial numbers")));
  assert.ok(!disk.examine(ghost).some((l: string) => l.includes("serial numbers")));
});
