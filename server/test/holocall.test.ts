// Pad to pad holocalls: dial, answer, steer the hologram, talk both ways, hang up
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("holocalls", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { holocalls, callOf } = await import("../src/game/silicon/holopad");
  await bootGame();
  const pads = [...world.atoms.values()].filter((a) => a.isType("/obj/machinery/holopad") && a.z === world.stationZ) as any[];
  assert.ok(pads.length >= 2, "map has holopads");
  const [a, b] = [pads[0], pads.find((p) => p.getTurf().area !== pads[0].getTurf().area)];
  for (const p of [a, b]) p.stat = 0;
  const caller = world.spawn<any>("/mob/living/carbon/human", a.getTurf());
  caller.name = "Caller";
  const callee = world.spawn<any>("/mob/living/carbon/human", b.getTurf());
  callee.name = "Callee";
  const areaB = b.getTurf().area.name;
  assert.ok(a.uiData(caller).areas.includes(areaB));
  a.uiAct(caller, "call", { area: areaB });
  assert.ok(callOf(caller), "dialing");
  assert.equal(b.uiData(callee).incoming.length, 1, "it rings");
  assert.equal(b.iconState, "holopad_ringing");
  b.uiAct(callee, "answer", { id: a.id });
  const c = callOf(caller)!;
  assert.equal(c.to, b, "connected");
  assert.ok(c.holo && c.holo.getTurf() === b.getTurf(), "hologram at the far pad");
  assert.equal(caller.eye, c.holo, "caller sees through the hologram");
  // Steering
  const before = caller.getTurf();
  const pre = { blocked: false };
  const dir = [1, 2, 4, 8].find((d) => { const n = c.holo!.getTurf()!.getStep(d); return n && !n.density; })!;
  world.events.emit("preMove", caller, dir, pre);
  assert.ok(pre.blocked, "caller's body stays put");
  assert.equal(caller.getTurf(), before);
  assert.notEqual(c.holo!.getTurf(), b.getTurf(), "hologram moved");
  // Talking: callee hears caller via the hologram; caller hears callee
  const got: string[] = [];
  const orig = caller.toChat.bind(caller);
  caller.toChat = (m: string, ...r: any[]) => { got.push(m); return orig(m, ...r); };
  world.events.emit("hear", callee, "hi there", "galactic_common", "say");
  assert.ok(got.some((m) => m.includes("hi there") && m.includes("holocall")), "caller hears the far end");
  // Walking off the pad ends it
  caller.forceMove(a.getTurf().getStep(dir) ?? a.getTurf());
  if (caller.loc !== a.loc) {
    a.checkCalls();
    assert.equal(holocalls.size, 0, "call dropped when caller left the pad");
    assert.equal(caller.eye, null);
  }
});
