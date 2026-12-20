// The sixteenth round's list: what a window covers, hitting nothing on help intent, consoles that only sound when
// they're used, ghosts going round the whole of a singularity, alerts read with a shift-click, and no ghost of Poly
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("sixteenth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { typeExists } = await import("../src/engine/typetree") as any;
  const { Intent } = await import("../src/engine/mob");
  const { Player } = await import("../src/net/player");
  const { SSui, openUI } = await import("../src/game/ui");
  const { hudAction } = await import("../src/game/hud") as any;
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const floors: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => clear(t) && clear(t.getStep(4)));
  const here = floors[0];
  const next = here.getStep(4);

  const H: any = world.spawn("/mob/living/carbon/human", here);
  const p: any = new Player("sixteen", "sixteen", "id_16", null, null as any);
  const chat: string[] = [];
  p.send = () => {};
  p.toChat = (m: string) => chat.push(m);
  Object.defineProperty(p, "connected", { get: () => true });
  p.mob = H;
  H.client = p;
  H.toChat = (m: string) => chat.push(m);
  world.players.add(p);

  // ---- a window over a grille ----
  const grille: any = world.spawn("/obj/structure/grille", next);
  let shocks = 0;
  grille.shock = () => (shocks++, true);
  H.step(4);
  assert.equal(shocks, 1, "a bare grille shocks whoever walks into it");
  const pane: any = world.spawn("/obj/structure/window/reinforced/fulltile", next);
  assert.equal(next.contents.indexOf(pane) > next.contents.indexOf(grille), true, "the grille was there first");
  assert.equal(next.blockerFor(H, here), pane, "the window is what's touched");
  H.step(4);
  assert.equal(shocks, 1, "covered, it shocks nobody");
  // Something on the near edge comes before either
  const edge: any = world.spawn("/obj/structure/window", next, { dir: 8 });
  assert.equal(next.blockerFor(H, here), edge);
  edge.qdel();
  pane.qdel();

  // ---- help intent ----
  const crowbar: any = world.spawn("/obj/item/crowbar", here);
  H.putInHands(crowbar);
  const desk: any = world.spawn("/obj/machinery/computer/crew", next);
  const victim: any = world.spawn("/mob/living/carbon/human", here);
  H.intent = Intent.Help;
  const full = desk.objIntegrity;
  await crowbar.meleeAttackChain(H, desk);
  await crowbar.meleeAttackChain(H, victim);
  assert.equal(desk.objIntegrity, full, "the computer isn't hit");
  assert.equal(victim.getBruteLoss(), 0, "nor the person");
  grille.shock = () => false;
  const rods = grille.objIntegrity;
  grille.attackHand(H);
  assert.equal(grille.objIntegrity, rods, "nor is the grille kicked");
  H.intent = Intent.Harm;
  await crowbar.meleeAttackChain(H, desk);
  await crowbar.meleeAttackChain(H, victim);
  grille.attackHand(H);
  assert.ok(desk.objIntegrity < full && victim.getBruteLoss() > 0 && grille.objIntegrity < rods, "on harm intent they are");
  H.intent = Intent.Help;
  desk.qdel();
  grille.qdel();

  // ---- consoles ----
  for (const [type, pages] of [["/obj/machinery/computer/card", [0]], ["/obj/machinery/computer/prisoner/management", [0]], ["/obj/machinery/computer/communications", [4, 7]]] as const) {
    for (const page of pages) {
      const C: any = world.spawn(type, next);
      if (page) C.state = page;
      let sounds = 0;
      C.playSound = () => sounds++;
      assert.ok(openUI(H, C), type);
      assert.equal(sounds, 1, `${type} sounds when opened`);
      for (let i = 0; i < 5; i++) SSui.fire();
      assert.equal(sounds, 1, `${type} is quiet while it's only being looked at`);
      C.qdel();
    }
  }

  // ---- alerts ----
  H.throwAlert("hot", "/obj/screen/alert/hot");
  const alert = H.hudData().alerts.find((a: any) => a.id === "hot");
  chat.length = 0;
  hudAction(p, { action: "alert", id: "hot", shift: true });
  // Escaped as the chat gets it: the desc has an apostrophe
  const { escapeHtml } = await import("../src/engine/atom");
  assert.ok(chat.some((m) => m.includes(escapeHtml(alert.name)) && m.includes(escapeHtml(alert.desc))), "a shift-click reads an alert out");

  // ---- orbiting ----
  const ghost: any = world.spawn("/mob/dead/observer", here);
  const reach = () => Math.max(...ghost.loopAnimation.offsets.map((o: any) => o.py ?? 0));
  ghost.orbit(victim);
  assert.equal(reach(), 24);
  const S: any = world.spawn("/obj/singularity", next);
  ghost.orbit(S);
  assert.equal(reach(), 24, "a small one");
  S.icon = "icons/effects/352x352";
  ghost.followOrbit();
  assert.equal(reach(), 264, "round all eleven tiles of a big one");
  ghost.stopOrbit();

  // ---- Poly ----
  assert.equal(typeExists("/mob/living/simple_animal/parrot/Poly/ghost"), false);
  assert.equal(typeExists("/datum/disease/parrot_possession"), false);
  const poly: any = world.spawn("/mob/living/simple_animal/parrot/Poly", next);
  // A record holder, which always came back
  poly.roundsSurvived = poly.longestSurvival = 3;
  poly.memorySaved = true;
  S.consume(poly);
  assert.ok(poly.destroyed);
  assert.ok(![...world.mobs].some((m: any) => m.isType("/mob/living/simple_animal/parrot") && m.getTurf() === next), "nothing of Poly is left to eat again");
  S.qdel();

  // ---- an airlock whose power is pulsed while it's open ----
  const door: any = world.spawn("/obj/machinery/door/airlock", next);
  door.hasPower = function () { return this.secondsMainPowerLost === 0 || this.secondsBackupPowerLost === 0; };
  void door.open();
  await sleep(1500);
  assert.equal(door.density, false, "open");
  door.loseMainPower();
  assert.equal(door.hasPower(), false);
  await sleep(17_000);
  assert.equal(door.hasPower(), true, "the backup power is back");
  assert.equal(door.density, true, "and it has closed by itself");
});
