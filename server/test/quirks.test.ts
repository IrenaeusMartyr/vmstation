// quirks (balance rules, spawn effects, medical records), character slots, lobby music on join
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("quirks, slots and lobby music", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const Q = await import("../src/game/quirks");
  const { addictionsOf } = await import("../src/game/reagents/addiction");
  const { Player } = await import("../src/net/player");
  const { loadPrefs, changeSlot } = await import("../src/game/preferences");
  const { medicalRecordText } = Q;
  await bootGame();
  assert.ok(Q.QUIRKS.size >= 47, `quirks loaded: ${Q.QUIRKS.size}`);
  // the original's order: positive, negative, neutral
  const vals = [...Q.QUIRKS.values()].map((d) => (d.value > 0 ? 0 : d.value < 0 ? 1 : 2));
  assert.deepEqual(vals, [...vals].sort());

  const quirks: string[] = [];
  assert.ok(Q.toggleQuirk(quirks, "Freerunning"), "positive quirk needs balance first");
  assert.equal(Q.toggleQuirk(quirks, "Blind"), null);
  assert.equal(Q.toggleQuirk(quirks, "Freerunning"), null);
  assert.match(Q.toggleQuirk(quirks, "Nearsighted")!, /incompatible/);
  assert.match(Q.toggleQuirk(quirks, "Blind")!, /below your balance/, "can't refund into debt");
  assert.equal(Q.toggleQuirk(quirks, "Jolly"), null, "mood quirks are available now that mood is ported");
  assert.ok(quirks.includes("Jolly"));
  assert.equal(Q.quirkMenuData(quirks).list.find((x) => x.name === "Jolly")!.locked, null);

  // spawn effects
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const p = new Player("quirkck", "quirkck", "id_q", null, null);
  const chat: string[] = [];
  (p as any).send = () => {};
  (p as any).toChat = (m: string) => chat.push(m);
  p.prefs.quirks = ["Nearsighted", "Smoker", "Prosthetic Limb"];
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = (m: string) => chat.push(m);
  h.client = p;
  h.equipToSlot(world.spawn("/obj/item/storage/backpack", t), "back", true);
  Q.assignQuirks(h, p, true);
  assert.ok(h.getSlot("glasses")?.isType("/obj/item/clothing/glasses/regular"), "nearsighted spawns glasses");
  assert.ok(addictionsOf(h).some((a: any) => a.path === "/datum/reagent/drug/nicotine"), "smoker is addicted to nicotine");
  assert.equal(h.roboticLimbs.size, 1, "one prosthetic");
  assert.ok(medicalRecordText(h).length >= 3, "medical record text");

  // character slots: a new player gets a random character, not their account name
  const np = new Player("slotck", "SlotAccount", "id_s", null, null);
  (np as any).send = () => {};
  await loadPrefs(np);
  assert.notEqual(np.prefs.realName, "SlotAccount");
  assert.ok(np.prefs.realName.length > 2);
  const first = np.prefs.realName;
  changeSlot(np, 2);
  assert.equal(np.prefs.defaultSlot, 2);
  assert.notEqual(np.prefs.realName, first, "slot 2 is a new random character");
  changeSlot(np, 1);
  assert.equal(np.prefs.realName, first, "slot 1 comes back");

  // joining the game from the lobby stops the title music
  const sounds: any[] = [];
  const lp = new Player("musicck", "musicck", "id_m", null, null);
  (lp as any).send = () => {};
  (lp as any).sendSound = (s: any) => sounds.push(s);
  lp.inLobby = false; // the ticker clears this before setMob
  lp.setMob(world.spawn<any>("/mob/living/carbon/human", t));
  assert.ok(sounds.some((s) => s.channel === "lobby" && s.stop), "lobby music stopped");
});
