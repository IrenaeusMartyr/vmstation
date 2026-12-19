// A cyborg's wires against wires/robot.dm: only reachable with the wires exposed; the lockdown wire toggles the
// lockdown, the law sync wire stops and restores law updates, the AI wire disconnects its master, the camera wire
// turns the camera back the way it was, and the module wire resets the module
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("robot wires", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const W = await import("../src/game/wires");
  await bootGame();
  const lvl = world.loadSpaceLevel("borg wires", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(2, 2));
  const aiChat: string[] = [];
  ai.toChat = (m: string) => void aiChat.push(m);
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 5));
  borg.toChat = () => {};
  const H = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  H.toChat = () => {};
  borg.connectedAi = ai;
  borg.lawupdate = true;
  const wires = borg.wires;
  assert.ok(wires instanceof W.Wires, "built on initialize");
  assert.equal(wires.colors.size, 7, "five wires and two duds");

  borg.wiresexposed = false;
  assert.ok(!wires.interactable(H), "closed panel");
  borg.wiresexposed = true;
  assert.ok(wires.interactable(H));
  const status = wires.getStatus();
  assert.equal(status[0], "The law sync module is on.");
  assert.ok(status[1].includes(ai.name));
  assert.ok(status[4].startsWith("There is a star symbol above the "));

  // Lockdown: a pulse toggles it, a cut holds it, a mend lifts it
  wires.onPulse(W.WIRE_LOCKDOWN, H);
  assert.ok(borg.lockcharge, "pulse locks");
  wires.onPulse(W.WIRE_LOCKDOWN, H);
  assert.ok(!borg.lockcharge, "pulse again unlocks");
  wires.cut(W.WIRE_LOCKDOWN, H);
  assert.ok(borg.lockcharge && wires.isCut(W.WIRE_LOCKDOWN));
  wires.cut(W.WIRE_LOCKDOWN, H);
  assert.ok(!borg.lockcharge, "mended");

  // Law sync
  wires.cut(W.WIRE_LAWSYNC, H);
  assert.ok(!borg.lawupdate);
  wires.cut(W.WIRE_LAWSYNC, H);
  assert.ok(borg.lawupdate);

  // Camera: cutting it sets the status to off, then toggle_cam flips it back on (the original's quirk)
  const cam = borg.builtInCamera;
  if (cam) {
    cam.status = true;
    wires.cut(W.WIRE_CAMERA, H);
    assert.ok(cam.status, "the toggle undoes the cut");
    wires.cut(W.WIRE_CAMERA, H);
  }

  // Cutting the AI wire disconnects it and tells the AI
  wires.cut(W.WIRE_AI, H);
  assert.equal(borg.connectedAi, null);
  assert.ok(aiChat.some((m) => m.includes("Remote telemetry lost")), "the AI is told");
  wires.cut(W.WIRE_AI, H);

  // The module wire resets the module
  await borg.module.transformTo("/obj/item/robot_module/medical");
  assert.equal(borg.designation, "Medical");
  wires.cut(W.WIRE_RESET_MODULE, H);
  await new Promise((r) => setImmediate(r));
  assert.ok(!borg.hasModule(), "module reset");
});
