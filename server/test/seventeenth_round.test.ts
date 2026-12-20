// The seventeenth round's list: the grab held in the hand, the alert() window, and the pictures the windows show
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";
import fs from "node:fs";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

const ASSETS = path.resolve(import.meta.dirname, "../../client/public/assets");
const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) / 2));

test("seventeenth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { suicide } = await import("../src/game/mobs/suicide");
  const { handleUIAction } = (await import("../src/game/ui")) as any;
  const { hasIconState, dmiPath } = await import("../src/engine/iconpaths");
  const { typeExists } = await import("../src/engine/typetree") as any;
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => clear(t) && clear(t.getStep(4)) && clear(t.getStep(4).getStep(4)));
  const next = here.getStep(4);

  const H: any = world.spawn("/mob/living/carbon/human", here);
  const p: any = new Player("seventeen", "seventeen", "id_17", null, null as any);
  const windows: any[] = [];
  p.send = () => {};
  p.toChat = () => {};
  p.openWindow = (w: any) => windows.push(w);
  Object.defineProperty(p, "connected", { get: () => true });
  p.mob = H;
  H.client = p;
  world.players.add(p);
  const V: any = world.spawn("/mob/living/carbon/human", next);
  const held = () => H.getActiveHeld();
  const click = (A: any) => {
    H.nextMove = 0;
    H.nextClick = 0;
    H.clickOn(A, {} as any);
  };

  // Three seconds of holding on, at once
  const holdOn = async () => {
    H.tickDoAfters(world.time + 50);
    await sleep(0);
    await sleep(0);
  };

  // ---- dragging somebody takes no hand, a grab does ----
  H.startPulling(V);
  assert.equal(held(), null, "only pulled");
  H.stopPulling();
  H.intent = Intent.Grab;
  click(V);
  assert.equal(H.pulling, V);
  const grab = held();
  assert.ok(grab?.isType("/obj/item/grab"), "the grab is in the hand");
  assert.equal(grab.iconState, "reinforce");
  assert.ok(hasIconState(grab.icon, "reinforce") && hasIconState(grab.icon, "!reinforce") && hasIconState(grab.icon, "disarm/kill") && hasIconState(grab.icon, "disarm/kill1"));

  // ---- using it, or clicking them again, tightens the grip ----
  H.nextMove = 0;
  grab.useInHand(H);
  assert.equal(H.grabState, 1, "aggressive");
  assert.equal(held(), grab, "the same grab");
  click(V);
  await holdOn();
  assert.equal(H.grabState, 2, "by the neck");
  assert.equal(grab.iconState, "disarm/kill");
  H.nextMove = 0;
  grab.useInHand(H);
  await holdOn();
  assert.equal(H.grabState, 3, "strangled");
  assert.equal(grab.iconState, "disarm/kill1");

  // ---- letting go of either lets go of both ----
  H.dropItem(grab);
  assert.ok(grab.destroyed && !H.pulling && !V.pulledBy && H.grabState === 0, "dropped");
  V.setParalyzed?.(0);
  V.updateMobility();
  click(V);
  const second = held();
  assert.ok(second?.isType("/obj/item/grab"));
  H.stopPulling();
  assert.ok(second.destroyed && held() === null && !H.heldGrab, "let go");

  // ---- the hand that holds them still throws them, and is otherwise empty ----
  click(V);
  click(V);
  assert.equal(H.grabState, 1);
  H.intent = Intent.Harm;
  const before = V.getBruteLoss();
  const random = Math.random;
  Math.random = () => 0.999;
  click(V);
  Math.random = random;
  assert.ok(V.getBruteLoss() > before || H.pulling === V, "a punch, not the grab");
  assert.equal(H.pulling, V, "still held");
  H.throwItem(next.getStep(4));
  assert.ok(!H.pulling && held() === null, "thrown");
  V.throwing?.finalize();

  // ---- a hand already full: no grab, and no pull lost ----
  V.forceMove(next);
  H.held[0] = H.held[1] = null;
  H.putInHands(world.spawn<any>("/obj/item/crowbar", null));
  H.putInHands(world.spawn<any>("/obj/item/wrench", null));
  H.startPulling(V);
  H.grabState = 1;
  assert.ok(H.pulling === V && !H.heldGrab);
  H.dropAllHeld();
  H.stopPulling();

  // ---- carried off by the arm that held them ----
  H.intent = Intent.Grab;
  click(V);
  click(V);
  H.putInHands(world.spawn<any>("/obj/item/crowbar", null));
  assert.ok(H.buckleMob(V, true, true, null, { lying: 90, handsNeeded: 1 }), "the grab makes room for the carrying arm");
  H.unbuckleMob(V);
  H.dropAllHeld();

  // ---- an alien can be grabbed and tightened on like anybody, and does the same to people ----
  V.forceMove(here.getStep(1) ?? next);
  const alien: any = world.spawn("/mob/living/carbon/alien/humanoid/drone", next);
  click(alien);
  click(alien);
  assert.ok(H.pulling === alien && H.grabState === 1 && held()?.isType("/obj/item/grab"), "an alien, aggressively");
  H.stopPulling();
  alien.intent = Intent.Grab;
  alien.unarmedAttack(H, true);
  alien.unarmedAttack(H, true);
  assert.ok(alien.pulling === H && alien.grabState === 1, "by an alien, aggressively");
  alien.qdel();

  // ---- a ghost's examine lists what's inside ----
  const { Observer } = await import("../src/game/mobs/observer");
  const ghost: any = world.spawn("/mob/dead/observer", here);
  assert.ok(ghost instanceof Observer);
  const look = (user: any, A: any) => {
    const lines = A.examine(user);
    world.events.emit("examinate", user, A, lines);
    return lines.join(" ").replace(/<[^>]*>/g, "").replace(/ +/g, " ");
  };
  const locker: any = world.spawn("/obj/structure/closet", next.getStep(4));
  locker.opened = false;
  for (const I of [...locker.contents]) I.qdel();
  assert.match(look(ghost, locker), /It's empty\./);
  const bag: any = world.spawn("/obj/item/storage/backpack", locker);
  for (const I of [...bag.contents]) I.qdel();
  for (let i = 0; i < 2; i++) world.spawn("/obj/item/crowbar", bag);
  world.spawn("/obj/item/wrench", locker);
  // A list, each thing a bullet and what's inside it a list under it (2026-12-20-morefixes)
  const listed = (A: any) => {
    const lines = A.examine(ghost);
    world.events.emit("examinate", ghost, A, lines);
    return lines.join("").replace(/<span data-icon=[^>]*><\/span>/g, "").replace(/ +/g, " ").replace(/<ul[^>]*>/g, "<ul>");
  };
  assert.match(listed(locker), /It contains:<\/span><ul><li> a backpack<ul><li> a (pocket )?crowbar ×2<\/li><\/ul><\/li><li> a wrench<\/li><\/ul>/);
  assert.match(listed(bag), /It contains:<\/span><ul><li> a (pocket )?crowbar ×2<\/li><\/ul>/);
  assert.doesNotMatch(look(H, locker), /contains/, "the living have to open it");
  assert.doesNotMatch(look(ghost, H), /contains|empty/, "people aren't containers");
  locker.opened = true;
  assert.doesNotMatch(look(ghost, locker), /contains|empty/, "standing open");
  for (const path of ["safe", "bookcase", "filingcabinet", "guncase", "fireaxecabinet", "extinguisher_cabinet", "displaycase"]) {
    const box: any = world.spawn(`/obj/structure/${path}`, here);
    assert.match(look(ghost, box), /It contains|It's empty/, path);
    box.qdel();
  }
  ghost.qdel();

  // ---- sprites that nothing showed ----
  const { statusState } = await import("../src/game/huds");
  const { diseasesOf } = await import("../src/game/disease/disease");
  const { Trait } = await import("../src/engine/traits");
  const P: any = world.spawn("/mob/living/carbon/human", here);
  assert.equal(statusState(P), "hudhealthy");
  const ill = (severity: string, hidden = false) => diseasesOf(P).splice(0, 9, { severity, hidden, def: { severity, hidden } } as any);
  for (const [severity, state] of [["Positive", "hudbuff"], ["Harmless", "hudill0"], ["Minor", "hudill1"], ["Medium", "hudill2"], ["Harmful", "hudill3"], ["Dangerous", "hudill4"], ["BIOHAZARD", "hudill5"]]) {
    ill(severity);
    assert.equal(statusState(P), state);
    assert.ok(hasIconState("icons/mob/hud", state), state);
  }
  ill("Dangerous", true);
  assert.equal(statusState(P), "hudhealthy", "hidden from scanners");
  diseasesOf(P).length = 0;
  P.death();
  assert.equal(statusState(P), "huddefib");
  P.timeOfDeath -= 9010;
  assert.equal(statusState(P), "huddead");
  P.traits.add(Trait.XenoHost, "test");
  assert.equal(statusState(P), "hudxeno");
  P.qdel();

  const turret: any = world.spawn("/obj/machinery/porta_turret", next);
  assert.ok(turret.buildOverlays().some((o: any) => o.state === "basedark" && o.layer < 0));
  turret.qdel();
  const ai: any = world.spawn("/mob/living/silicon/ai", here);
  ai.coreDisplay = "ai-no such display";
  ai.death();
  assert.equal(ai.iconState, "ai_dead");
  ai.qdel();
  for (let i = 0; i <= 100; i += 5) assert.ok(hasIconState("icons/effects/progessbar", `prog_bar_${i}`));

  // ---- alert() ----
  windows.length = 0;
  const answered = prompts.alert(H, "Are you sure?", "Really", ["Yes", "No"]);
  assert.deepEqual([windows[0].kind, windows[0].title, windows[0].data.message, windows[0].data.buttons], ["alert", "Really", "Are you sure?", ["Yes", "No"]]);
  handleUIAction(p, "inputprompt", "pick", { v: "Yes" });
  assert.equal(await answered, "Yes");
  void suicide(H);
  assert.equal(windows[1].kind, "alert", "suicide asks as ghosting does");
  handleUIAction(p, "inputprompt", "pick", { v: "No" });
  void prompts.choose(H, "Which?", ["One", "Two"]);
  assert.equal(windows[2].kind, "picker", "a list is still a list");
  handleUIAction(p, "inputprompt", "pick", { v: null });

  // ---- pictures ----
  for (const stamp of ["ok", "deny", "qm", "law", "cap", "hop", "hos", "ce", "rd", "cmo", "clown"]) assert.ok(fs.existsSync(path.join(ASSETS, `stamp_icons/large_stamp-${stamp}.png`)), stamp);
  for (let i = 1; i <= 22; i++) assert.ok(fs.existsSync(path.join(ASSETS, `pill_icons/pill${i}.png`)), `pill${i}`);
  const css = fs.readFileSync(path.resolve(ASSETS, "../../src/styles/game.css"), "utf8");
  for (const [, file] of css.matchAll(/url\("\/assets\/(html\/[^"]+)"\)/g)) assert.ok(fs.existsSync(path.join(ASSETS, file)), file);
  assert.ok(typeExists("/turf/closed/indestructible/splashscreen") && hasIconState(dmiPath("icons/blank_title.png"), ""), "the title's backdrop");
});
