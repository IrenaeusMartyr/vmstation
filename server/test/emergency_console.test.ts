// The emergency shuttle console's early launch (shuttle/emergency.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("emergency shuttle console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle, ShuttleMode } = await import("../src/game/shuttle/emergency");
  const { ACCESS } = await import("../src/game/access");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const con = world.spawn<any>("/obj/machinery/computer/emergency_shuttle", here);
  SSshuttle.mode = ShuttleMode.Docked;
  SSshuttle.timer = world.time + 180000;
  const head = (name: string, heads = true) => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.toChat = () => {};
    const id = { access: heads ? [ACCESS.heads] : [], registeredName: name, assignment: "Captain" };
    h.getIdCard = () => id;
    return h;
  };
  // Not a head: refused
  assert.equal(con.uiAct(head("Assistant", false), "authorize"), false);
  con.uiAct(head("Alice"), "authorize");
  con.uiAct(head("Alice"), "authorize");
  assert.equal(con.authorized.length, 1, "one name, one authorisation");
  const bob = head("Bob");
  con.uiAct(bob, "authorize");
  con.uiAct(bob, "repeal");
  assert.equal(con.authorized.length, 1, "repealed");
  con.uiAct(bob, "authorize");
  con.uiAct(head("Carol"), "authorize");
  assert.ok(SSshuttle.timer - world.time <= 10000, "launching in ten seconds");
  SSshuttle.fire();
  assert.equal(SSshuttle.mode, ShuttleMode.Igniting);
  assert.ok(con.enginesStarted);
  assert.equal(con.uiAct(head("Dave"), "abort"), false, "past the point of no return");
  // An emag on a fresh docking
  const con2 = world.spawn<any>("/obj/machinery/computer/emergency_shuttle", here);
  SSshuttle.mode = ShuttleMode.Docked;
  SSshuttle.timer = world.time + 180000;
  con2.emagAct(null);
  assert.ok(con2.consoleEmagged && SSshuttle.timer - world.time <= 10000, "emagged launch");
  assert.ok(con2.uiData().html.includes("SYSTEM ERROR"));
  assert.equal(con2.authorized.length, 10, "ten made-up heads of staff");
  assert.deepEqual(SSshuttle.emergency!.movementForce, { KNOCKDOWN: 60, THROW: 20 }, "seatbelts won't save anyone");
  // Stranded, the console forgets them all and its emag
  SSshuttle.mode = ShuttleMode.Stranded;
  con2.process();
  assert.equal(con2.authorized.length, 0);
  assert.equal(con2.consoleEmagged, false);
});
