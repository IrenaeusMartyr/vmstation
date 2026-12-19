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
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, setMousePointer: () => {}, closeWindow: () => {}, send: () => {} };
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
  await mech.attackBy(drill, h);
  assert.ok(mech.equipment.includes(drill) && !mech.selected, "drill attached");
  const laser = give("/obj/item/mecha_parts/mecha_equipment/weapon/energy/laser");
  await mech.attackBy(laser, h);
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
  await mech.attackBy(clamp, h);

  // Climb in: the action buttons
  await mech.mouseDrop(h, h);
  assert.equal(mech.occupant, h, "piloting");
  const button = (name: string) => h.actions.find((a: any) => a.name === name);
  for (const name of ["Eject From Mech", "Cycle Equipment", "Toggle Lights", "View Stats", "Toggle Strafing. Disabled when Alt is held."]) assert.ok(button(name), name);
  assert.ok(!button("Toggle Internal Airtank Usage"), "no internals on an open cockpit");
  button("Cycle Equipment").use(h);
  assert.equal(mech.selected, drill, "cycled to the drill");
  button("Toggle Lights").use(h);
  assert.ok(mech.lights && mech.lightRange > 0, "lights");

  // Walking: turning first, then stepping
  mech.dir = 2;
  mech.canMove = -1;
  h.relayMove(1);
  assert.equal(mech.dir, 1, "turned");
  const y = mech.y;
  mech.canMove = -1;
  h.relayMove(1);
  assert.equal(mech.y, y + 1, "walked north");

  // The clamp loads a crate
  mech.selected = clamp;
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(mech.x, mech.y + 1));
  await mech.clickAction(crate, mech.occupant);
  assert.ok(mech.cargo.includes(crate), "crate in the hold");

  // Damage: the facing is measured from north whichever way the mech faces (dir2angle(src) is no angle), so a hit
  // from the north is a backstab and one from the south hits the front armour
  mech.deflectChance = 0;
  mech.dir = 4;
  const hp = mech.objIntegrity;
  mech.takeDamage(20, "brute", "melee", false, 2);
  const front = hp - mech.objIntegrity;
  const hp2 = mech.objIntegrity;
  mech.takeDamage(20, "brute", "melee", false, 1);
  const back = hp2 - mech.objIntegrity;
  assert.ok(back > front, `back ${back} > front ${front}`);
  mech.setInternalDamage(1 << 1);
  assert.ok(mech.reportInternalDamage().includes("LIFE SUPPORT SYSTEM MALFUNCTION"));

  // Out, then maintenance: the ID console, wrench, crowbar, screwdriver gets the cell out
  mech.goOut();
  assert.equal(h.loc, mech.getTurf());
  assert.ok(!button("Eject From Mech") && !button("Toggle Lights"), "actions gone");
  mech.maintAccess = true;
  h.getAccess = () => [72, 73];
  const id = give("/obj/item/card/id");
  await mech.attackBy(id, h);
  await mech.topic(h, { maint_access: "1", id_card: String(id.id), user: String(h.id) });
  assert.equal(mech.state, 1, "bolts exposed");
  await mech.attackBy(give("/obj/item/wrench"), h);
  await mech.attackBy(give("/obj/item/crowbar"), h);
  const sd = give("/obj/item/screwdriver");
  h.intent = "help";
  await mech.attackBy(sd, h); // fixes the temperature controller first
  assert.ok(!(mech.internalDamage & 2), "temperature control repaired");
  await mech.attackBy(sd, h);
  assert.equal(mech.cell, null, "cell out");
  assert.equal(mech.state, 4);
});
