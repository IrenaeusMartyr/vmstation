// Airlock assemblies (door_assembly.dm, airlock_electronics.dm, airlock.dm deconstruct): wrench, wire, glass,
// electronics and screwdriver make the airlock with the electronics' access; a welded, unpowered airlock with its panel
// open crowbars back into a wired assembly and gives its electronics back
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("door assembly", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  const eng = world.spawn<any>("/mob/living/carbon/human", floor);
  eng.doAfter = async () => true;
  eng.doMob = async () => true;
  const a = world.spawn<any>("/obj/structure/door_assembly/door_assembly_eng", floor);
  const use = async (path: string, edit?: (i: any) => void) => {
    const i = world.spawn<any>(path, floor);
    edit?.(i);
    eng.putInHand(i, eng.activeHand);
    await a.attackBy(i, eng);
    if (!i.destroyed && eng.holds(i)) eng.unequip(i, true);
  };
  await use("/obj/item/wrench");
  assert.ok(a.anchored, "anchored");
  await use("/obj/item/stack/cable_coil", (c) => (c.amount = 30));
  assert.equal(a.state, 1, "wired");
  assert.equal(a.name, "wired engineering airlock assembly");
  await use("/obj/item/stack/sheet/rglass", (g) => (g.amount = 5));
  assert.ok(a.glass && a.heatProofFinished, "reinforced glass windows, heat-proofed");
  await use("/obj/item/electronics/airlock", (e) => { e.accesses = [10]; e.unresSides = 1; });
  assert.equal(a.state, 2, "electronics in");
  await use("/obj/item/screwdriver");
  const door = floor.contents.find((c: any) => c.isType("/obj/machinery/door/airlock/engineering/glass")) as any;
  assert.ok(door, "a glass engineering airlock built");
  assert.deepEqual(door.reqAccess, [10]);
  assert.equal(door.unresSides, 1, "unrestricted from the north");
  assert.ok(door.heatProof, "heat-proof");
  assert.ok(a.destroyed);
  // Back apart: panel open, welded shut, no power, crowbar
  door.panelOpen = true;
  door.welded = true;
  door.density = true;
  door.hasPower = () => false;
  const bar = world.spawn<any>("/obj/item/crowbar", floor);
  eng.putInHand(bar, eng.activeHand);
  await door.tryToCrowbar(bar, eng);
  assert.ok(door.destroyed, "the airlock came apart");
  const back = floor.contents.find((c: any) => c.isType("/obj/structure/door_assembly/door_assembly_eng")) as any;
  assert.ok(back && back.state === 1 && back.glass && back.anchored, "a wired, glassed, secured assembly again");
  const ae = floor.contents.find((c: any) => c.isType("/obj/item/electronics/airlock")) as any;
  assert.ok(ae && ae.accesses.includes(10), "the electronics came back out");
});
