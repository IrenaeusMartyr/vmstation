// Thrown hats, the stethoscope, the eye of god, the flight helmet's zoom, the saboteur's chameleon projector,
// drunkenness, what monkeys look like up close, and telekinesis on a singularity
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("clothing and status extras", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NODROP } = await import("../src/engine/mob");
  const { mindOf } = await import("../src/game/mind");
  const { getOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const { z } = world.loadSpaceLevel("clothing extras", "space", 40, 40, []);
  for (let x = 1; x <= 16; x++) for (let y = 1; y <= 6; y++) world.turfAt(x, y, z)!.changeTurf("/turf/open/floor/plasteel");
  const at = (x: number, y = 3) => world.turfAt(x, y, z)!;
  const human = (x: number, key = "") => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x));
    if (key) {
      h.userkey = key;
      mindOf(h);
    }
    h.said = [] as string[];
    h.toChat = (m: string) => h.said.push(m);
    return h;
  };
  const heard = (m: any, text: string) => m.said.some((l: string) => l.includes(text));
  const head = { targetZone: "head" } as any;

  await t.test("a hat thrown at the head lands on it", () => {
    const h = human(2);
    const bowler = world.spawn<any>("/obj/item/clothing/head/bowler", at(2));
    bowler.throwImpact(h, { targetZone: "chest" } as any);
    assert.equal(h.slots.head ?? null, null, "only at the head");
    bowler.throwImpact(h, head);
    assert.equal(h.slots.head, bowler);
    const top = world.spawn<any>("/obj/item/clothing/head/that", at(2));
    top.throwImpact(h, head);
    assert.equal(h.slots.head, top, "knocked the other one off");
    assert.equal(bowler.loc, at(2));
    top.itemFlags |= NODROP;
    bowler.throwImpact(h, head);
    assert.equal(h.slots.head, top, "stuck on");
    const borg = world.spawn<any>("/mob/living/silicon/robot", at(3));
    bowler.throwImpact(borg, head);
    assert.equal(borg.hat, bowler);
  });

  await t.test("the stethoscope", async () => {
    const doc = human(4);
    const patient = human(5);
    const steth = world.spawn<any>("/obj/item/clothing/neck/stethoscope", at(4));
    doc.putInHands(steth);
    doc.visibleMessage = (_m: string, self: string) => doc.said.push(self);
    doc.intent = "help";
    doc.zoneSelected = "chest";
    await steth.attack(patient, doc);
    assert.ok(heard(doc, "You hear a healthy pulse and healthy respiration."), doc.said.join());
    doc.zoneSelected = "l_arm";
    getOrgan(patient, "lungs")!.remove(patient);
    getOrgan(patient, "heart")!.remove(patient);
    await steth.attack(patient, doc);
    assert.ok(heard(doc, "You faintly hear <span class='danger'>no</span> pulse."), doc.said.join());
  });

  await t.test("the eye of god", () => {
    const h = human(6);
    const worn = world.spawn<any>("/obj/item/clothing/glasses/godeye", at(6));
    const held = world.spawn<any>("/obj/item/clothing/glasses/godeye", at(6));
    assert.ok(worn.itemFlags & NODROP, "stuck on");
    h.putInHands(held);
    worn.attackBy(held, h);
    assert.ok(worn.destroyed);
    assert.equal(held.iconState, "doublegodeye");
    assert.ok(held.desc.startsWith("A pair of strange eyes"));
  });

  await t.test("the flight helmet zooms", () => {
    const h = human(7);
    const ranges: number[] = [];
    h.client = new Proxy({} as any, { get: (_o, k) => (k === "setViewRange" ? (r: number) => ranges.push(r) : k === "prefs" ? { actionButtonsScreenLocs: {} } : () => {}) });
    const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/space/hardsuit/flightsuit", at(7));
    helmet.toggleZoom(h);
    assert.ok(helmet.zoom);
    helmet.dropped(h);
    assert.ok(!helmet.zoom);
    assert.deepEqual(ranges, [12, 7]);
    h.client = null;
  });

  await t.test("the saboteur's chameleon projector", async () => {
    const borg = world.spawn<any>("/mob/living/silicon/robot/modules/syndicate/saboteur", at(8));
    borg.doAfter = async () => true;
    // The module gives it its name once it is in
    await passTime(0.5);
    const projector = world.spawn<any>("/obj/item/borg_chameleon", borg);
    const name = borg.name;
    projector.attackSelf(borg);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(projector.active);
    assert.equal(borg.name, projector.friendlyName);
    assert.equal(borg.module.cyborgBaseIcon, "engineer");
    world.events.emit("bulletAct", borg);
    assert.ok(!projector.active, "a shot breaks it");
    assert.equal(borg.name, name);
  });

  await t.test("drink wears off, and slurs on the way", () => {
    const h = human(9);
    h.drunkenness = 50;
    h.handleStatusEffects(1);
    assert.ok(h.drunkenness < 50 && h.drunkenness > 47, `${h.drunkenness}`);
    assert.ok(h.slurring > 0);
    assert.ok(h.dizziness > 0);
    h.drunkenness = 0;
    h.slurring = 4;
    h.handleStatusEffects(1);
    assert.equal(h.slurring, 3);
  });

  await t.test("a monkey up close", () => {
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(10));
    const looker = human(11);
    monkey.adjustBruteLoss(60);
    const text = [monkey.examine(looker)].flat().join("\n");
    assert.ok(/bruising|severely bruised|wound/i.test(text), text);
  });

  await t.test("a singularity is not for pulling with the mind", async () => {
    const h = human(13);
    const ball = world.spawn<any>("/obj/singularity/energy_ball", at(15));
    ball.attackTk(h);
    assert.ok(heard(h, "shockingly dumb idea"));
    assert.equal(getOrgan(h, "brain"), null);
    ball.qdel();
  });
});
