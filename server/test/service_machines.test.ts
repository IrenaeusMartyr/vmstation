// The ticket machine, PDA painter, augment manipulator and the labor camp teleporter set
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("service machines and the labor camp teleporter", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sm = await import("../src/game/machinery/service_machines");
  const gl = await import("../src/game/machinery/gulag");
  const { dataCore, DataRecord } = await import("../src/game/datacore");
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
    return h;
  };
  const u = human(0, "hop");

  // Mapped machines get their own classes
  for (const [path, cls] of [["/obj/machinery/ticket_machine", sm.TicketMachine], ["/obj/machinery/pdapainter", sm.PdaPainter], ["/obj/machinery/computer/prisoner/gulag_teleporter_computer", gl.GulagConsole], ["/obj/machinery/gulag_teleporter", gl.GulagTeleporter]] as const) {
    assert.ok(world.spawn<any>(path, at(4)) instanceof cls, path);
  }

  // Tickets: take one, the button calls it
  const tm = world.spawn<any>("/obj/machinery/ticket_machine", at(1));
  tm.mapId = "test_tickets";
  tm.attackHand(u);
  const ticket = u.held.find((i: any) => i instanceof sm.TicketStub);
  assert.ok(ticket && ticket.name === "Ticket #1", "a ticket");
  const btn = world.spawn<any>("/obj/machinery/button/ticket_machine", at(1));
  assert.ok(btn.device.isType("/obj/item/assembly/control/ticket_machine"));
  btn.device.mapId = "test_tickets";
  btn.attackHand(u);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tm.currentNumber, 1, "now serving 1");
  assert.equal(tm.maptext, "1");
  // A second press does nothing until someone else takes a ticket
  btn.device.cooldown = false;
  btn.attackHand(u);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tm.currentNumber, 1);

  // The PDA painter repaints a PDA
  const painter = world.spawn<any>("/obj/machinery/pdapainter", at(2));
  const pda = world.spawn<any>("/obj/item/pda", at(0));
  u.putInHands(pda);
  painter.attackBy(pda, u);
  assert.equal(painter.stored, pda, "loaded");
  const { prompts } = await import("../src/game/input");
  const choose = prompts.choose;
  const settle = () => new Promise((r) => setTimeout(r, 10));
  let offered: string[] = [];
  const answer = (style: string) => {
    (prompts as any).choose = async (_user: any, _question: string, options: string[]) => ((offered = options), style);
  };
  u.forceMove(at(1));
  answer("pda-medical");
  painter.attackHand(u);
  await settle();
  assert.ok(offered.includes("pda-medical"), "lists the medical scheme");
  assert.equal(pda.iconState, "pda-medical", "painted");
  assert.ok(!painter.stored && pda.loc === at(2), "ejected");

  // The augment manipulator restyles a robotic arm, and the style shows once attached
  const aug = world.spawn<any>("/obj/machinery/aug_manipulator", at(2));
  const arm = world.spawn<any>("/obj/item/bodypart/l_arm/robot", at(0));
  u.putInHands(arm);
  aug.attackBy(arm, u);
  answer("security");
  aug.attackHand(u);
  await settle();
  (prompts as any).choose = choose;
  assert.equal(arm.icon, "icons/mob/augmentation/augments_security", "restyled");
  const { attachLimb } = await import("../src/game/mobs/limbs");
  const patient = human(3, "patient");
  patient.getBodypart("l_arm").dropLimb();
  attachLimb(patient, arm, u);
  assert.equal(patient.getBodypart("l_arm").icon, "icons/mob/augmentation/augments_security", "attached with its style");

  // The labor camp: a console beside the teleporter, a beacon somewhere, a reclaimer for their things
  const cons = world.spawn<any>("/obj/machinery/computer/prisoner/gulag_teleporter_computer", at(1));
  const tele = world.spawn<any>("/obj/machinery/gulag_teleporter", world.turfAt(here.x + 1, here.y + 1, here.z) as any);
  const beacon = world.spawn<any>("/obj/structure/gulag_beacon", at(4));
  for (const a of [...world.atoms.values()]) if (a instanceof gl.GulagReclaimer) a.qdel();
  const rec = world.spawn<any>("/obj/machinery/gulag_item_reclaimer", at(3));
  cons.teleporter = cons.findTeleporter();
  cons.beacon = beacon;
  assert.equal(cons.teleporter, tele, "found the teleporter");
  const crook = human(0, "crook");
  crook.realName = crook.name = "Crook McCrookface";
  const record = new DataRecord();
  record.fields = { name: crook.realName, criminal: "*Arrest*" };
  dataCore.security.push(record);
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(0));
  crook.putInHands(toolbox);
  tele.openMachine();
  tele.closeMachine(crook);
  assert.equal(tele.occupant, crook);
  const id = world.spawn<any>("/obj/item/card/id/prisoner", at(1));
  u.putInHands(id);
  cons.attackBy(id, u);
  assert.equal(cons.containedId, id, "ID inserted");
  u.getAccess = () => [3, 1, 2, 63];
  cons.allowedUser = () => true;
  assert.ok(cons.uiData().prisoner.name === "Crook McCrookface", "prisoner listed");
  cons.teleport(u);
  assert.equal(crook.getTurf(), beacon.getTurf(), "sent to the camp");
  assert.equal(id.goal, 200, "default goal");
  assert.ok(crook.slots.w_uniform?.isType("/obj/item/clothing/under/rank/prisoner"), "in prison orange");
  assert.equal(crook.slots.wear_id, id, "wearing the prisoner ID");
  assert.equal(record.fields.criminal, "Incarcerated");
  assert.ok(rec.stored.get(crook)?.includes(toolbox) && toolbox.loc === rec, "the reclaimer holds their things");

  // Meeting the quota gets them back, along with the pay
  id.points = 250;
  crook.forceMove(at(3));
  assert.deepEqual(rec.uiData(crook), { mobs: [{ name: crook.realName, mob: crook.id }], can_reclaim: true });
  rec.uiAct(crook, "release_items", { mobref: crook.id });
  assert.ok(toolbox.loc === at(3) && !rec.stored.has(crook), "items returned");
  assert.ok(at(3).contents.some((c: any) => c.isType("/obj/item/holochip") && c.credits === 250), "paid out");
});
