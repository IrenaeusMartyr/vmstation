// the telecomms chain on box: works, a dead bus kills its channels, no processors = garbled, servers log
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("telecomms", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/machinery/telecomms");
  const { FREQS } = await import("../src/game/radio");
  await bootGame();
  const all = [...world.atoms.values()].filter((a) => a instanceof T.Telecomms) as any[];
  for (const m of all) m.stat = 0;
  console.log("tcomms machines:", all.length, "linked:", all.filter((m) => m.links.size).length);
  assert.ok(T.hasTelecomms());
  const z = world.stationZ;
  const say = (f: number) => T.transmit(z, f, { name: "Tester", job: "Assistant", message: "hello station" });
  let r = say(FREQS.Common);
  assert.ok(r.delivered, "common works");
  assert.ok(r.levels.has(z));
  assert.equal(r.compression, 0, "processed");
  assert.ok(say(FREQS.Security).delivered, "security works");
  const common = all.find((m) => m instanceof T.Server && m.listens(FREQS.Common) && !m.freqListening.length);
  assert.ok(common.logEntries.some((e: any) => e.message === "hello station"), "logged on the common server");
  // kill bus 4 (engineering + common)
  const bus4 = all.find((m) => m.isType("/obj/machinery/telecomms/bus/preset_four"));
  bus4.toggled = false;
  assert.ok(!say(FREQS.Common).delivered, "common dead without its bus");
  assert.ok(say(FREQS.Security).delivered, "security still fine");
  bus4.toggled = true;
  // no processors: garbled
  for (const m of all) if (m instanceof T.Processor) m.toggled = false;
  r = say(FREQS.Common);
  assert.ok(r.delivered && r.compression > 0, "garbled without processors");
  for (const m of all) if (m instanceof T.Processor) m.toggled = true;
  // no broadcasters: nothing gets out
  for (const m of all) if (m instanceof T.Broadcaster) m.toggled = false;
  assert.ok(!say(FREQS.Common).delivered, "no broadcasters no radio");
});
