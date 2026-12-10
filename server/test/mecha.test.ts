// Mechs: build a ripley, climb in, the action buttons, walking, equipment, maintenance, damage
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ripley", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("mech test", "space", 30, 30, []);
  // A floored room with gravity (a space level's area is weightless, and mechs can't walk in zero gravity)
  const room = world.getArea("/area/ruin/powered");
  for (const t of lvl.turfs) if (t) (world.changeTurf(t, "/turf/open/floor/plasteel") as any).area = room;
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(10, 10));
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = (m: string) => chat.push(m);
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {} };
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(10, 10));
    h.dropItem?.(h.getActiveHeld());
    h.putInHands(i);
    return i;
  };

  // Built step by step in mech_construction.test.ts
  const mech = world.spawn<any>("/obj/mecha/working/ripley", at(10, 10));
  assert.ok(mech, "ripley built");
  // The MK-I has an open cockpit: no air tank
  assert.ok(!mech.enclosed && !mech.internalTank, "open cockpit");
  const mk2 = world.spawn<any>("/obj/mecha/working/ripley/mkii", at(20, 20));
  assert.ok(mk2.enclosed && mk2.internalTank && mk2.cabinAir, "the MK-II is sealed");

  // Equipment: attaching doesn't select; weapons don't fit a ripley
  const drill = give("/obj/item/mecha_parts/mecha_equipment/drill");
  mech.attackBy(drill, h);
  assert.ok(mech.equipment.includes(drill) && !mech.selected, "drill attached");
  const laser = give("/obj/item/mecha_parts/mecha_equipment/weapon/energy/laser");
  mech.attackBy(laser, h);
  assert.ok(!mech.equipment.includes(laser), "no guns on a ripley");
  // ...unless it has a concealed weapon bay, which also hides the gun
  const bayMech = world.spawn<any>("/obj/mecha/working/ripley", h.getTurf());
  const bay = give("/obj/item/mecha_parts/concealed_weapon_bay");
  bayMech.attackBy(bay, h);
  assert.equal(bay.loc, bayMech, "bay fitted");
  const bay2 = give("/obj/item/mecha_parts/concealed_weapon_bay");
  bayMech.attackBy(bay2, h);
  assert.notEqual(bay2.loc, bayMech, "only one bay");
  h.unequip(bay2);
  const hiddenGun = give("/obj/item/mecha_parts/mecha_equipment/weapon/energy/laser");
  bayMech.attackBy(hiddenGun, h);
  assert.ok(bayMech.equipment.includes(hiddenGun), "gun in the bay");
  assert.ok(!bayMech.examine(h).join(" ").includes(hiddenGun.name), "hidden from examine");
  bayMech.qdel();
  const clamp = give("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp");
  mech.attackBy(clamp, h);

  // Climb in: the action buttons
  await mech.mouseDrop(h, h);
  assert.equal(mech.occupant, h, "piloting");
  for (const id of ["mech_eject", "mech_cycle", "mech_lights", "mech_stats", "mech_strafe"]) assert.ok(h.actions.some((a: any) => a.id === id), id);
  assert.ok(!h.actions.some((a: any) => a.id === "mech_internals"), "no internals on an open cockpit");
  h.useAction("mech_cycle");
  assert.equal(mech.selected, drill, "cycled to the drill");
  h.useAction("mech_lights");
  assert.ok(mech.lights && mech.lightRange > 0, "lights");

  // Walking: turning first, then stepping
  mech.dir = 2;
  h.relayMove(1);
  assert.equal(mech.dir, 1, "turned");
  const y = mech.y;
  mech.canMoveAt = 0;
  h.relayMove(1);
  assert.equal(mech.y, y + 1, "walked north");

  // The clamp loads a crate
  mech.selected = clamp;
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(mech.x, mech.y + 1));
  await mech.clickAction(crate, mech.occupant);
  assert.ok(mech.cargo.includes(crate), "crate in the hold");

  // Damage: from behind hurts more than from the front, and enough of it can cause internal damage
  mech.deflectChance = 0;
  const hp = mech.objIntegrity;
  mech.mechTakeDamage(20, "brute", "melee", false, 1); // the front (it faces north)
  const front = hp - mech.objIntegrity;
  const hp2 = mech.objIntegrity;
  mech.mechTakeDamage(20, "brute", "melee", false, 2); // behind
  const back = hp2 - mech.objIntegrity;
  assert.ok(back > front, `back ${back} > front ${front}`);
  mech.setInternalDamage(1 << 1);
  assert.ok(mech.reportInternalDamage().includes("CLOSED LOOP"));

  // Out, then maintenance: the ID console, wrench, crowbar, screwdriver gets the cell out
  mech.goOut();
  assert.equal(h.loc, mech.getTurf());
  assert.ok(!h.actions.some((a: any) => a.id.startsWith("mech_")), "actions gone");
  mech.maintAccess = true;
  h.getAccess = () => [72, 73];
  mech.attackBy(give("/obj/item/card/id"), h);
  const { handleUIAction } = await import("../src/game/ui");
  await handleUIAction({ mob: h } as any, `mechmaint:${mech.id}`, "maint_access", { mech: mech.id });
  assert.equal(mech.state, 1, "bolts exposed");
  mech.attackBy(give("/obj/item/wrench"), h);
  mech.attackBy(give("/obj/item/crowbar"), h);
  const sd = give("/obj/item/screwdriver");
  h.intent = "help";
  mech.attackBy(sd, h); // fixes the temperature controller first
  assert.ok(!(mech.internalDamage & 2), "temperature control repaired");
  mech.attackBy(sd, h);
  assert.equal(mech.cell, null, "cell out");
  assert.equal(mech.state, 4);
});
