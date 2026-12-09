// The telecomms chain on box: a headset's subspace signal through receiver, hub, bus, processor, server and
// broadcaster to the radios; a dead bus kills its channels, no processors and it's garbled and late, servers log it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("telecomms", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/machinery/telecomms");
  const C = await import("../src/game/communications");
  await bootGame();
  const all: any[] = [...world.atoms.values()].filter((a) => a instanceof T.Telecomms);
  for (const m of all) {
    m.stat = 0;
    m.updatePower();
    // the network lag a slowed signal waits out
    m.addTimer = (fn: () => void) => fn();
  }
  console.log("tcomms machines:", all.length, "linked:", all.filter((m) => m.links.length).length);
  assert.ok(all.some((m) => m instanceof T.Hub && m.links.length > 5), "the hub autolinked");

  const hub: any = all.find((m) => m instanceof T.Hub);
  const turf = hub.getTurf();
  const headset = world.spawn<any>("/obj/item/radio/headset", turf);
  const listener = world.spawn<any>("/obj/item/radio", turf);
  listener.on = true;
  listener.listening = true;
  listener.setFrequency(C.FREQ_COMMON);
  const speaker = world.spawn<any>("/obj/item/pen", turf);

  const heard: { message: string; freq: number }[] = [];
  world.events.on("hearRadio", (radios: unknown[], _r: string, _v: unknown, _l: unknown, message: string, freq: number) => {
    if (radios.includes(listener)) heard.push({ message, freq });
  });
  let n = 0;
  const say = () => {
    const message = `hello station ${++n}`;
    heard.length = 0;
    headset.talkInto(speaker, message, null);
    return { message, got: heard[0] ?? null };
  };

  let r = say();
  assert.ok(r.got, "common reaches the radio");
  assert.equal(r.got!.message, r.message, "processed, so not garbled");
  const common = all.find((m) => m.isType("/obj/machinery/telecomms/server/presets/common"));
  const entry = common.logEntries.find((e: any) => e.parameters.message === r.message);
  assert.ok(entry, "logged on the common server");
  assert.equal(entry.inputType, "Speech File");
  assert.equal(entry.parameters.job, "Machine");
  assert.match(entry.name, /^data packet \([0-9a-f]{32}\)$/);

  // Kill bus 4 (engineering and common)
  const bus4 = all.find((m) => m.isType("/obj/machinery/telecomms/bus/preset_four"));
  bus4.toggled = false;
  bus4.updatePower();
  assert.ok(!say().got, "common dead without its bus");
  bus4.toggled = true;
  bus4.updatePower();

  // No processors: the bus sends it on compressed, and it comes out garbled
  for (const m of all) if (m instanceof T.Processor) (m.toggled = false), m.updatePower();
  r = say();
  assert.ok(r.got, "still delivered without processors");
  const corrupt = common.logEntries[common.logEntries.length - 1];
  assert.equal(corrupt.inputType, "Corrupt File", "the server logs it as corrupt");
  for (const m of all) if (m instanceof T.Processor) (m.toggled = true), m.updatePower();

  // No broadcasters: nothing gets out
  for (const m of all) if (m instanceof T.Broadcaster) (m.toggled = false), m.updatePower();
  assert.ok(!say().got, "no broadcasters, no radio");
  for (const m of all) if (m instanceof T.Broadcaster) (m.toggled = true), m.updatePower();

  // An EMP knocks a machine out for a while
  const rec: any = all.find((m) => m instanceof T.Receiver);
  rec.addTimer = () => null;
  const origProb = Math.random;
  Math.random = () => 0;
  rec.empAct(1);
  Math.random = origProb;
  rec.updatePower();
  assert.ok(!rec.on, "EMPed receiver is off");
  rec.deEmp();
  rec.updatePower();
  assert.ok(rec.on);

  // The multitool window: buffer a machine and link another to it
  const { prompts } = await import("../src/game/input");
  void prompts;
  const H = world.spawn<any>("/mob/living/carbon/human", turf);
  const tool = world.spawn<any>("/obj/item/multitool", turf);
  H.putInHands(tool);
  const relay: any = all.find((m) => m instanceof T.Relay);
  relay.panelOpen = false;
  const bus: any = all.find((m) => m instanceof T.Bus);
  (bus as any).adjacent = () => true;
  (relay as any).adjacent = () => true;
  H.adjacent = () => true;
  H.canUseTopic = () => true;
  await relay.uiAct(H, "topic", { buffer: 1 });
  assert.equal(tool.buffer, relay);
  bus.links = bus.links.filter((l: any) => l !== relay);
  await bus.uiAct(H, "topic", { link: 1 });
  assert.ok(bus.links.includes(relay) && relay.links.includes(bus), "linked both ways");
  const html = bus.uiData(H).html as string;
  assert.ok(html.includes("MULTITOOL BUFFER"), "the window shows the buffer");
});
