// Ghosts watch machine windows without touching them, the living don't see ghosts (or their pointing), a corpse
// sees what ghosts see, death stops the body, the orbit sprite turns, right click picks things up, and every alt
// click switches the stat panel to the listed turf
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ghost views, death and clicking", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { Stat } = await import("../src/engine/mob");
  const { clickOn } = await import("../src/game/click");
  const { statTabsFor, runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  await bootGame();
  const lvl = world.loadSpaceLevel("ghost view test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const player = (userkey: string) => {
    const p = new Player(userkey, userkey, `id_${userkey}`, null, null) as any;
    p.send = () => {};
    p.inLobby = false;
    p.windows = [] as any[];
    p.chat = [] as string[];
    p.openWindow = (w: any) => p.windows.push(w);
    p.toChat = (m: string) => p.chat.push(m);
    return p;
  };

  // A ghost clicking an air alarm sees its window, read only, and its button presses do nothing
  const gp = player("ghosty");
  const ghost = world.spawn<any>("/mob/dead/observer", at(5, 5));
  gp.setMob(ghost);
  ghost.toChat = (m: string) => gp.chat.push(m);
  const alarm = world.spawn<any>("/obj/machinery/airalarm", at(8, 5));
  clickOn(ghost, alarm, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 });
  const win = gp.windows.find((w: any) => w.id === `atom-${alarm.id}`);
  assert.ok(win && win.readOnly, "the window opened, read only");
  const locked = alarm.locked;
  let acted = false;
  const realAct = alarm.uiAct.bind(alarm);
  alarm.uiAct = (...a: any[]) => ((acted = true), realAct(...a));
  await handleUIAction(gp, win.id, "lock", {});
  assert.ok(!acted && alarm.locked === locked, "a ghost can't press anything");

  // The living don't see ghosts or their pointing; a corpse does
  const lp = player("alive");
  const living = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  lp.setMob(living);
  living.toChat = (m: string) => lp.chat.push(m);
  const frame = (p: any) => p.buildFrame();
  assert.ok(!frame(lp)?.add?.some((s: any) => s.id === ghost.id), "the living don't see the ghost");
  ghost.nextMove = 0;
  ghost.pointed(alarm);
  assert.ok(!lp.chat.some((m: string) => m.includes("points to")), "nor its pointing");
  const dp = player("corpse");
  const corpse = world.spawn<any>("/mob/living/carbon/human", at(4, 4));
  dp.setMob(corpse);
  corpse.jitteriness = 50;
  corpse.dizziness = 20;
  corpse.death();
  assert.equal(corpse.stat, Stat.Dead);
  assert.ok(corpse.jitteriness === 0 && corpse.dizziness === 0, "the body stops shaking");
  assert.ok(corpse.viewSeeInvisible() >= 60 && (corpse.viewSight() & 16), "a corpse sees ghosts and through walls");
  assert.ok(frame(dp)?.add?.some((s: any) => s.id === ghost.id), "and the ghost is in its view");
  assert.ok(corpse.screens.has("blind") && !corpse.fullscreenData().some((s: any) => s.category === "blind"), "the eyes close, but the dead see no blind overlay (reload_fullscreen)");

  // Orbiting: the ghost turns as it goes round
  ghost.orbit(living);
  ghost.followOrbit();
  assert.ok(ghost.loopAnimation.offsets.slice(1).every((o: any) => o.turn < -90), "turned as it goes");
  ghost.stopOrbit();
  assert.ok(ghost.loopAnimation.offsets.every((o: any) => o.turn === undefined), "upright again");

  // Right click: Pick up
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(7, 6));
  let menu: any = null;
  lp.send = (k: string, d: any) => { if (k === "context") menu = d; };
  runVerb(lp, "context", { id: crowbar.id });
  assert.ok(menu?.atoms[0].items.some((i: any) => i.verb === "pickup"), "Pick up is on the menu");
  runVerb(lp, "pickup", { id: crowbar.id });
  assert.ok(living.held.includes(crowbar), "picked up");

  // Alt click: every click switches the panel to the listed turf
  living.nextClick = 0;
  clickOn(living, at(7, 7), { button: "left", shift: false, ctrl: false, alt: true, px: 16, py: 16 });
  const first = statTabsFor(lp).find((t: any) => t.atoms)?.focus;
  living.nextClick = 0;
  clickOn(living, at(7, 7), { button: "left", shift: false, ctrl: false, alt: true, px: 16, py: 16 });
  living.nextClick = 0;
  clickOn(living, at(7, 7), { button: "left", shift: false, ctrl: false, alt: true, px: 16, py: 16 });
  const again = statTabsFor(lp).find((t: any) => t.atoms)?.focus;
  assert.ok(first !== undefined && again !== undefined && again !== first, "focus changes on each alt click");
});
