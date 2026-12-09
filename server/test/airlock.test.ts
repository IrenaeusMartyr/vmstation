// Airlocks against airlock.dm and wires/airlock.dm: cutting and mending the main power, pulsing the bolts,
// the bolts holding the door shut until forced past them, the shock wire, the open wire, the AI wire locking the
// AI out, the door remote's ntnet packet, emagging (open, bolted and dark) and blast doors only opening when
// unpowered with a crowbar
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("airlocks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const W = await import("../src/game/wires");
  const { NOPOWER } = await import("../src/game/machinery/machinery");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)));
  const A = world.spawn<any>("/obj/machinery/door/airlock", here);
  A.stat &= ~NOPOWER;
  const h = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 50));
    for (const until = Date.now() + 3000; Date.now() < until && A.operating; ) await new Promise((r) => setTimeout(r, 50));
  };
  assert.ok(A.wires, "wired");
  assert.ok(A.density && A.hasPower(), "shut and powered");

  // the main power wires: cut one and the power is gone for good, mend it and it's back
  A.panelOpen = true;
  A.wires.cut(W.WIRE_POWER1, h);
  assert.equal(A.secondsMainPowerLost, 60);
  assert.ok(A.secondsBackupPowerLost >= 10);
  A.wires.cut(W.WIRE_POWER1, h);
  assert.equal(A.secondsMainPowerLost, 0, "mended, back on");

  // bolts: a pulse drops them, nothing short of forcing past them opens it
  A.wires.pulse(W.WIRE_BOLTS, h);
  assert.ok(A.locked, "bolted");
  assert.equal(await A.open(), false);
  assert.equal(await A.open(2), false, "not even forced");
  A.wires.pulse(W.WIRE_BOLTS, h);
  assert.ok(!A.locked, "raised with power");

  // the open wire opens it (no access needed), and it closes on its own a little later
  A.wires.pulse(W.WIRE_OPEN, h);
  await settle();
  assert.ok(!A.density && !A.opacity, "opened");
  assert.equal(A.layer, 2.7);
  assert.equal(await A.close(), true);
  assert.ok(A.density, "closed");
  // the bolts wire cut, it won't close unforced
  A.wires.pulse(W.WIRE_OPEN, h);
  await settle();
  A.wires.cut(W.WIRE_BOLTS, h);
  assert.ok(A.locked, "cutting the bolt wire drops them");
  A.locked = false;
  assert.equal(await A.close(), false, "bolt wire cut");
  assert.equal(await A.close(2), true, "forced");
  A.wires.cut(W.WIRE_BOLTS, h);

  // shock wire: thirty seconds electrified
  A.wires.pulse(W.WIRE_SHOCK, h);
  assert.equal(A.secondsElectrified, 30);
  assert.ok(A.isElectrified());
  A.setElectrified(0, h);
  // and cut: permanent
  A.wires.cut(W.WIRE_SHOCK, h);
  assert.equal(A.secondsElectrified, -1);
  A.wires.cut(W.WIRE_SHOCK, h);
  assert.ok(!A.isElectrified(), "mended, safe");

  // the AI wire: a pulse locks the AI out for a second
  assert.ok(A.canAIControl(h));
  A.wires.pulse(W.WIRE_AI, h);
  assert.ok(!A.canAIControl(h));
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(A.canAIControl(h), "back after a second");

  // a door remote: open, bolt and emergency toggles over ntnet
  A.reqAccess = [];
  A.reqOneAccess = [];
  A.panelOpen = false;
  const remote = world.spawn<any>("/obj/item/door_remote", here.getStep(4));
  remote.mode = "Toggle Bolts";
  remote.afterAttack(A, h, true);
  assert.ok(A.locked, "remote bolted");
  remote.afterAttack(A, h, true);
  assert.ok(!A.locked);
  remote.mode = "Toggle Emergency Access";
  remote.afterAttack(A, h, true);
  assert.ok(A.emergency, "emergency access");

  // emagged: it opens, then it's bolted, dark and without power
  A.emergency = false;
  assert.equal(A.emagAct(h), true);
  for (const until = Date.now() + 4000; Date.now() < until && !A.locked; ) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!A.density && A.locked && !A.lights && A.emagged, "fried open");
  assert.ok(A.secondsMainPowerLost > 0 && A.secondsBackupPowerLost > 0);
  assert.equal(A.emagAct(h), false, "only once");

  // blast doors: no hands on them, a crowbar only while unpowered
  const P = world.spawn<any>("/obj/machinery/door/poddoor", here.getStep(8));
  assert.ok(P.density);
  P.stat &= ~NOPOWER;
  P.attackHand(h);
  assert.ok(P.density, "not by hand");
  const bar = world.spawn<any>("/obj/item/crowbar", here.getStep(4));
  h.putInHands(bar);
  await P.attackBy(bar, h);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(P.density, "powered, it holds");
  P.stat |= NOPOWER;
  await P.attackBy(bar, h);
  for (const until = Date.now() + 3000; Date.now() < until && P.density; ) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!P.density, "pried open unpowered");
});
