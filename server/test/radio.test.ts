// Radios against radio.dm, headset.dm and the mobs' radio(): a headset's department key goes through telecomms to
// the other headsets on that channel, binary chat reaches whoever understands it, a frequency passed as the channel
// sends nothing from a radio with channels, and a cut transmit wire silences it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("radio", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const T = await import("../src/game/machinery/telecomms");
  const C = await import("../src/game/communications");
  const { livingSay } = await import("../src/game/speech");
  const { WIRE_TX } = await import("../src/game/wires");
  await bootGame();
  const all: any[] = [...world.atoms.values()].filter((a) => a instanceof T.Telecomms);
  for (const m of all) {
    m.stat = 0;
    m.updatePower();
    m.addTimer = (fn: () => void) => fn();
  }
  const hub: any = all.find((m) => m instanceof T.Hub);
  const here = hub.getTurf();
  const far = world.turfAt(here.x + 12, here.y, here.z) ?? here;
  // headsets are heard by everyone on their tile, so each listener gets its own
  const away = (n: number) => world.turfAt(here.x + 12, here.y + n, here.z) ?? here;

  const human = (turf: any, headset: string) => {
    const H = world.spawn<any>("/mob/living/carbon/human", turf);
    const R = world.spawn<any>(headset, turf);
    H.equipToSlot(R, "ears");
    const told: string[] = [];
    H.toChat = (s: string) => void told.push(s);
    H.hearMessage = (s: string) => void told.push(s);
    H.client = new Proxy({}, { get: (_t, k) => (k === "prefs" ? {} : () => {}) });
    return { H, R, told };
  };
  const a = human(here, "/obj/item/radio/headset/headset_sec");
  const b = human(far, "/obj/item/radio/headset/headset_sec");
  const c = human(away(2), "/obj/item/radio/headset/headset_med");
  assert.equal(b.H.slots.ears, b.R);
  assert.ok(a.R.channels[C.RADIO_CHANNEL_SECURITY], "the security key gives the channel");

  livingSay(a.H, ":s halt, criminal scum");
  const line = b.told.find((s) => s.includes("Halt, criminal scum"));
  assert.ok(line, "the other security headset hears it");
  assert.ok(line!.includes("[Security]") && line!.includes("secradio"), "named and coloured as the channel");
  assert.ok(!c.told.some((s) => s.includes("Halt, criminal scum")), "medical doesn't");

  livingSay(a.H, "; all hands");
  assert.ok(c.told.some((s) => s.includes("All hands")), "the common channel reaches everyone");

  // The binary key: speaking and hearing robotic talk
  const d = human(away(4), "/obj/item/radio/headset/binary");
  const e = human(away(6), "/obj/item/radio/headset/binary");
  // robot_talk() goes to GLOB.player_list
  const fakes = [c, d, e].map((x) => ({ mob: x.H, toChat: (s: string) => x.told.push(s) }) as any);
  for (const f of fakes) world.players.add(f);
  // saymodes come before treat_message(), so it isn't capitalised
  livingSay(d.H, ":b beep boop");
  assert.ok(e.told.some((s) => s.includes("Robotic Talk") && s.includes("beep boop")), "binary reaches binary headsets");
  assert.ok(!c.told.some((s) => s.includes("beep boop")), "and nobody else");
  for (const f of fakes) world.players.delete(f);

  // A frequency passed as the channel: a radio with channels sends nothing
  const heard: string[] = [];
  world.events.on("hearRadio", (_r: unknown, _x: string, _v: unknown, _l: unknown, message: string) => void heard.push(message));
  a.R.talkInto(a.H, "numbered", C.FREQ_SECURITY);
  assert.ok(!heard.includes("numbered"));
  // A plain radio has no channels, so it just uses its own frequency
  const plain = world.spawn<any>("/obj/item/radio", here);
  plain.setFrequency(C.FREQ_SECURITY);
  plain.addTimer = (fn: () => void) => fn();
  plain.talkInto(plain, "plain numbered", C.FREQ_SECURITY);
  assert.ok(heard.includes("plain numbered"));

  // A cut transmit wire
  a.R.wires.cut(WIRE_TX);
  livingSay(a.H, ":s anyone there");
  assert.ok(!b.told.some((s) => s.includes("Anyone there")), "nothing goes out with the transmit wire cut");
});
