// The cyborg (robot.dm, inventory.dm, life.dm, robot_defense.dm, examine.dm, death.dm, _onclick/hud/robot.dm): its
// cell made from the type's path and the blank module, the module chosen from the menu, the three module slots and
// their selection, the headlamp's levels, the power drawn and the cell's alerts, the modules going offline as the
// damage mounts, lockdown, the cover lock and the emag, hats, examine, death, and the robot HUD
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cyborg", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { prompts } = await import("../src/game/input");
  const { Cell } = await import("../src/game/combat/weapons");
  const { RobotModule, BASE_MODULE } = await import("../src/game/mobs/robot_module");
  const { hudAction } = await import("../src/game/hud");
  await bootGame();
  const lvl = world.loadSpaceLevel("cyborg test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;

  const R = world.spawn<any>("/mob/living/silicon/robot", at(5, 5));
  const chat: string[] = [];
  R.toChat = (m: string) => chat.push(m);
  const player: any = { userkey: "borgplayer", mob: R, prefs: {}, roleBans: new Map(), openWindow() {}, updateWindow() {}, sendSound() {}, playSoundLocal() {}, queueHud() {}, toChat() {}, setViewRange() {}, send() {}, resetView() {}, sendFx() {} };
  R.client = player;

  // ---- Initialize(): the cell from its path, the blank module, three empty slots, and a brain ----
  assert.ok(R.cell instanceof Cell && R.cell.loc === R, "the high-capacity cell");
  assert.ok(R.module instanceof RobotModule && R.module.type === BASE_MODULE);
  assert.deepEqual(R.held, [null, null, null]);
  assert.ok(R.mmi?.isType("/obj/item/mmi"), "an MMI");
  assert.match(R.name, /^Default Cyborg-\d+$/);
  assert.equal(R.hudData().robot.moduleIcon, "nomod");

  // ---- pick_module(): the module button on a blank module opens the menu ----
  const choose = prompts.choose;
  let offered: string[] = [];
  prompts.choose = async (_u: unknown, _t: string, options: string[]) => {
    offered = options;
    return "Medical";
  };
  hudAction(player, { action: "robot", button: "module" });
  await new Promise((r) => setTimeout(r, 20));
  prompts.choose = choose;
  assert.ok(offered.includes("Peacekeeper") && offered.includes("Security") && offered.includes("Service"));
  assert.equal(R.module.type, "/obj/item/robot_module/medical");
  assert.equal(R.designation, "Medical");
  assert.match(R.name, /^Medical Cyborg-\d+$/, "renamed for the module");

  // ---- the three slots ----
  const [a, b, c, d] = R.module.modules;
  assert.ok(R.activateModule(a) && R.activateModule(b) && R.activateModule(c));
  assert.deepEqual(R.held, [a, b, c]);
  assert.ok(!R.activateModule(d) && chat.includes("<span class='warning'>You need to disable a module first!</span>"));
  assert.ok(!R.activateModule(a) && chat.includes("<span class='warning'>That module is already activated.</span>"));
  assert.equal(R.getSelectedModule(), 0, "nothing selected yet");
  R.cycleModules();
  assert.equal(R.getActiveHeld(), a);
  R.swapHand();
  assert.equal(R.getActiveHeld(), b, "swap hands cycles");
  R.toggleModule(2);
  assert.equal(R.getActiveHeld(), null, "toggled off");
  R.toggleModule(3);
  assert.equal(R.getActiveHeld(), c);
  assert.equal(R.hudData().robot.selected, 3);
  R.uneqActive();
  assert.ok(R.held[2] === null && c.loc === R.module, "stored back in the module");
  // Clicking a tool in the module menu with nothing selected equips it (item attack_ai)
  R.nextClick = 0;
  R.nextMove = 0;
  R.clickOn(c, { button: "left" });
  assert.equal(R.held[2], c);

  // ---- the module menu ----
  R.toggleShowRobotModules();
  const hud = R.hudData();
  assert.ok(hud.robot.store && hud.robot.menu.items.length === R.module.getInactiveModules().length);
  assert.equal(hud.robot.menu.rows, Math.ceil(R.module.getInactiveModules().length / 8));
  R.toggleShowRobotModules();
  assert.equal(R.hudData().robot.menu, null);

  // ---- the headlamp: two levels a press, then off ----
  R.controlHeadlamp();
  assert.equal(R.lampIntensity, 2);
  assert.equal(R.lightRange, 2);
  for (let i = 0; i < 4; i++) R.controlHeadlamp();
  assert.equal(R.lampIntensity, 10);
  R.controlHeadlamp();
  assert.equal(R.lampIntensity, 0);
  assert.ok(chat.includes("Headlamp disabled."));

  // ---- power: the lamp's draw, the modules put away near empty, low power at nothing ----
  R.lampIntensity = 6;
  const before = R.cell.charge;
  R.usePower();
  assert.equal(before - R.cell.charge, 8, "(6 - 2) * 2 a tick");
  R.lampIntensity = 0;
  R.cell.charge = 50;
  R.usePower();
  assert.deepEqual(R.held, [null, null, null], "everything put away");
  R.cell.charge = 0;
  R.usePower();
  assert.ok(R.lowPowerMode);
  R.updateCellHudIcon();
  assert.equal(R.screenAlerts.get("charge"), "/obj/screen/alert/emptycell");
  R.cell.charge = R.cell.maxcharge * 0.6;
  R.handleRobotCell();
  assert.ok(!R.lowPowerMode);
  R.updateCellHudIcon();
  assert.equal(R.screenAlerts.get("charge"), "/obj/screen/alert/lowcell");
  R.cell.charge = R.cell.maxcharge;

  // ---- damage: the slots go offline one by one ----
  R.activateModule(a);
  R.activateModule(b);
  R.activateModule(c);
  R.adjustBruteLoss(60);
  R.updateHealth();
  assert.ok(R.held[2] === null && R.held[1] === b, "module 3 offline");
  assert.ok(chat.includes("<span class='userdanger'>SYSTEM ERROR: Module 3 OFFLINE.</span>"));
  R.adjustBruteLoss(-60);
  R.updateHealth();

  // ---- lockdown ----
  R.setLockdown(true);
  assert.ok(!R.canMove() && R.screenAlerts.has("locked"));
  R.setLockdown(false);
  assert.ok(R.canMove() && !R.screenAlerts.has("locked"));

  // ---- the cover and the emag ----
  const H = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  const hchat: string[] = [];
  H.toChat = (m: string) => hchat.push(m);
  const crowbar = world.spawn<any>("/obj/item/crowbar", at(6, 5));
  H.putInHands(crowbar);
  R.attackBy(crowbar, H);
  assert.ok(!R.opened && hchat.includes("<span class='warning'>The cover is locked and cannot be opened!</span>"));
  assert.ok(R.emagAct(H));
  assert.ok(!R.locked && hchat.includes("<span class='notice'>You emag the cover lock.</span>"));
  assert.ok(R.examine(H).includes("Its cover is closed, and looks unlocked."));
  R.attackBy(crowbar, H);
  assert.ok(R.opened);
  assert.ok(R.examine(H).includes("<span class='warning'>Its cover is open and the power cell is installed.</span>"));
  R.emagAct(H);
  assert.ok(R.emagged && !R.lawupdate && R.connectedAi === null, "subverted");
  assert.ok(R.screenAlerts.has("hacked"));
  assert.ok(R.module.modules.some((m: any) => R.module.emagModules.includes(m)), "the emag tools");
  R.emagAct(H);
  assert.equal(hchat.filter((m) => m.includes("emag " + R.name)).length, 1, "the interface on cooldown");
  // The emagger can't emag themselves through the borg
  assert.equal(R.emagAct(R), false);

  // ---- hats ----
  const hat = world.spawn<any>("/obj/item/clothing/head/hardhat", at(5, 5));
  R.placeOnHead(hat);
  assert.equal(R.hat, hat);
  assert.ok(R.buildOverlays().some((o: any) => o.state === hat.iconState), "drawn on its head");

  // ---- robot_items.dm ----
  // The hugging module: hugs and firm hugs, the shock and the crush only for an emagged peacekeeper's
  const hug = world.spawn<any>("/obj/item/borg/cyborghug/peacekeeper", at(5, 5));
  const plain = world.spawn<any>("/obj/item/borg/cyborghug", at(5, 5));
  plain.attackSelf(R);
  plain.attackSelf(R);
  assert.equal(plain.mode, 0, "only two strengths without the shock");
  for (let i = 0; i < 3; i++) hug.attackSelf(R);
  assert.equal(hug.mode, 3, "an emagged peacekeeper's crush");
  const victim = world.spawn<any>("/mob/living/carbon/human", at(5, 6));
  const brute = victim.getBruteLoss();
  hug.ccooldown = world.time - 100;
  hug.attack(victim, R);
  assert.equal(victim.getBruteLoss(), brute + 15, "crushed");
  // The harm alarm: a siren that confuses, paid for from the cell
  const alarm = world.spawn<any>("/obj/item/harmalarm", at(5, 5));
  R.emagged = false;
  const charge = R.cell.charge;
  alarm.attackSelf(R);
  assert.equal(R.cell.charge, charge - 1000);
  assert.equal(victim.confused, 6, "confused by the siren");
  alarm.attackSelf(R);
  assert.ok(chat.includes("<font color='red'>The device is still recharging!</font>"));
  // The treat fabricator: a lollipop into the hands, then the throwing modes
  const treats = world.spawn<any>("/obj/item/borg/lollipop", at(5, 5));
  treats.afterAttack(victim, R, true);
  assert.ok(victim.held.some((i: any) => i?.isType("/obj/item/reagent_containers/food/snacks/lollipop")), "a lollipop handed over");
  assert.equal(treats.candy, 29);
  treats.attackSelf(R);
  assert.equal(treats.mode, 2);
  assert.ok(chat.includes("<span class='notice'>Module is now throwing lollipops.</span>"));
  // The power connector toggles between drawing and charging
  const conn = world.spawn<any>("/obj/item/borg/charger", at(5, 5));
  conn.attackSelf(R);
  assert.equal(conn.iconState, "charger_charge");

  // ---- death: the cover unlocks and the slots empty ----
  R.locked = true;
  R.activateModule(a);
  R.death();
  assert.equal(R.stat, Stat.Dead);
  assert.ok(!R.locked && R.held.every((h: any) => h === null));
  assert.ok(R.examine(H).includes("<span class='deadsay'>It looks like its system is corrupted and requires a reset.</span>"));
  assert.equal(R.healthIconState(), "health7");
});
