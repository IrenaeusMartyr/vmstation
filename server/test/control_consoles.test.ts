// Robotics control, power flow control, the AI restorer, exosuit control and the bank machine
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("control consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const cc = await import("../src/game/machinery/control_consoles");
  const { departmentBudgets } = await import("../src/game/economy");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const human = (dx: number, userkey: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    h.userkey = userkey;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    h.hasUnlimitedAccess = () => true;
    return h;
  };
  const u = human(0, "roboticist");

  // Robotics: lock a cyborg down and release it
  const robo = world.spawn<any>("/obj/machinery/computer/robotics", at(1));
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(2));
  borg.client = stub();
  borg.name = "Robot-1234";
  const page = robo.uiData(u).html as string;
  assert.ok(page.includes(borg.name), "the cyborg is listed");
  robo.uiAct(u, "stopbot", { id: borg.id });
  assert.ok(borg.lockcharge && !borg.canMove(), "locked down");
  robo.uiAct(u, "stopbot", { id: borg.id });
  assert.ok(!borg.lockcharge, "released");
  // Scrambled units don't show up
  borg.scrambledcodes = true;
  assert.ok(!(robo.uiData(u).html as string).includes(borg.name), "scrambled codes hide it");

  // Power flow control: log in, find an APC, and unlock it remotely
  const pfc = world.spawn<any>("/obj/machinery/computer/apc_control", at(1));
  pfc.emagAct(u);
  assert.ok(pfc.authenticated, "logged in");
  const apc = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.z === pfc.z && !a.opened) as any;
  apc.locked = true;
  pfc.operator = u;
  pfc.uiAct(u, "access_apc", { id: apc.id });
  assert.ok(!apc.locked && apc.remoteControl === pfc && apc.uiCanUse(u), "remote access");
  pfc.operator = null;
  pfc.disconnect();
  assert.ok(apc.locked, "locked again when disconnected");

  // The AI restorer brings a dead AI back
  const fixer = world.spawn<any>("/obj/machinery/computer/aifixer", at(3));
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(4));
  ai.adjustBruteLoss(250);
  ai.death?.();
  const card = world.spawn<any>("/obj/item/aicard", at(3));
  card.ai = ai;
  ai.forceMove(card);
  fixer.stat = 0;
  await card.afterAttack(fixer, u, true);
  assert.equal(fixer.occupier, ai, "uploaded");
  fixer.uiAct(u, "fix");
  for (let i = 0; i < 400 && fixer.active; i++) fixer.tick();
  assert.ok(ai.stat !== Stat.Dead && ai.health >= 0, "restored");

  // Exosuit tracking beacons report to the console
  const mech = world.spawn<any>("/obj/mecha/working/ripley", at(4));
  const beacon = world.spawn<any>("/obj/item/mecha_parts/mecha_tracking", at(4));
  u.putInHands?.(beacon);
  await mech.attackBy(beacon, u);
  assert.ok(beacon.loc === mech && mech.trackers.includes(beacon), "installed");
  assert.equal(mech.diagTrackHud, "hudtracking");
  const mc = world.spawn<any>("/obj/machinery/computer/mecha", at(3));
  assert.ok((mc.uiData().html as string).includes("<b>Integrity:</b>"), "tracked");

  // The bank machine takes deposits and can be siphoned
  const bank = world.spawn<any>("/obj/machinery/computer/bank_machine", at(2));
  const before = departmentBudgets.CAR;
  const chip = world.spawn<any>("/obj/item/holochip", at(2), { credits: 500 });
  bank.attackBy(chip, u);
  assert.equal(departmentBudgets.CAR, before + 500, "deposited");
  bank.uiAct(u, "siphon");
  bank.tick();
  assert.equal(departmentBudgets.CAR, before + 300, "siphoning");
  bank.uiAct(u, "halt");
  assert.ok(at(2).contents.some((c: any) => c.isType("/obj/item/holochip") && c.credits === 200), "the take, as a holochip");
  void cc;
});
