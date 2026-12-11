// Cyborg modules from the original data, maintenance (cover, cell, repairs, deconstruction) and upgrade boards
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cyborg maintenance and upgrades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("borg test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const rob = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  rob.toChat = (m: string) => chat.push(m);
  rob.doAfter = async () => true;
  rob.doMob = async () => true;
  rob.getAccess = () => [29];
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 5));
  borg.toChat = () => {};
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(5, 5));
    rob.dropItem?.(rob.getActiveHeld());
    rob.putInHands(i);
    return i;
  };

  // Modules come from robot_modules.dm
  await borg.module.transformTo("/obj/item/robot_module/medical");
  assert.equal(borg.designation, "Medical");
  borg.updateIcon();
  assert.equal(borg.iconState, "medical");
  assert.ok(borg.module.modules.some((i: any) => i.isType("/obj/item/reagent_containers/borghypo")), "borghypo");
  assert.ok(borg.module.modules.some((i: any) => i.isType("/obj/item/surgical_drapes")), "surgery kit");

  // Cover: locked until robotics swipes an ID
  const cb = give("/obj/item/crowbar");
  borg.attackBy(cb, rob);
  assert.ok(!borg.opened && chat.some((m) => m.includes("locked")), "locked cover");
  const id = give("/obj/item/card/id");
  id.access = [29];
  borg.attackBy(id, rob);
  assert.ok(!borg.locked, "unlocked with robotics access");
  borg.attackBy(cb, rob);
  assert.ok(borg.opened, "cover open");

  // Upgrades: a defibrillator and thrusters
  const defib = give("/obj/item/borg/upgrade/defib");
  borg.attackBy(defib, rob);
  assert.ok(borg.module.modules.some((i: any) => i.isType("/obj/item/twohanded/shockpaddles/cyborg")), "paddles added");
  assert.ok(borg.upgrades.includes(defib));
  const thr = give("/obj/item/borg/upgrade/thrusters");
  borg.attackBy(thr, rob);
  assert.ok(borg.ionpulse, "ion thrusters");
  // A miner-only board won't fit a medical unit
  const dd = give("/obj/item/borg/upgrade/ddrill");
  borg.attackBy(dd, rob);
  assert.ok(!borg.upgrades.includes(dd) && dd.loc === at(6, 5), "rejected");
  // Self-repair gives a button
  const sr = give("/obj/item/borg/upgrade/selfrepair");
  borg.attackBy(sr, rob);
  // The ion thrusters added their own toggle; self-repair adds another
  const srAction = borg.actions.find((a: any) => a.name === "Toggle self-repair module");
  assert.ok(srAction, "toggle button");
  borg.adjustBruteLoss(20);
  borg.useAction(srAction.id);
  assert.ok(sr.on);
  const hp = borg.health;
  sr.process();
  sr.process();
  assert.ok(borg.health > hp, "repairing");

  // Repairs: welder for dents
  const weld = give("/obj/item/weldingtool");
  weld.welding = true;
  borg.attackBy(weld, rob);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(borg.getBruteLoss(), 0, "dents fixed");

  // The cell comes out by hand, goes back in
  const cell = borg.cell;
  rob.dropItem(rob.getActiveHeld());
  borg.attackHand(rob);
  assert.equal(borg.cell, null, "cell out");
  assert.ok(rob.held.includes(cell));
  borg.attackBy(cell, rob);
  assert.equal(borg.cell, cell, "cell back");

  // Module reset drops the reusable upgrades
  borg.resetModule();
  await new Promise((r) => setImmediate(r));
  assert.ok(!borg.hasModule());
  assert.ok(!borg.ionpulse && borg.upgrades.length === 0, "upgrades out");
  assert.ok(at(6, 5).contents.some((o: any) => o.isType("/obj/item/borg/upgrade/defib")), "defib board on the floor");

  // Deconstruction needs lockdown and no cell
  borg.attackHand(rob);
  const wr = give("/obj/item/wrench");
  borg.attackBy(wr, rob);
  assert.ok(!borg.destroyed && chat.some((m) => m.includes("bolts spark")), "must be locked down");
  borg.setLockdown(true);
  borg.attackBy(wr, rob);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(borg.destroyed, "taken apart");
  assert.ok(at(6, 5).contents.some((o: any) => o.isType("/obj/item/robot_suit")), "robot suit left");
  assert.ok(at(6, 5).contents.some((o: any) => o.isType("/obj/item/bodypart/head/robot")), "head left");
});
