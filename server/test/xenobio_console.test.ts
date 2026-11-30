// the xenobiology camera console: remote eye, picking up and placing slimes, monkeys, potions
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("xenobiology console", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", t);
  const chat: string[] = [];
  u.toChat = (m: string) => chat.push(m);
  const cam = world.spawn<any>("/obj/machinery/camera", t);
  cam.status = true;
  const con = world.spawn<any>("/obj/machinery/computer/camera_advanced/xenobio", t);
  con.stat = 0;
  con.attackHand(u);
  assert.ok(u.eye && u.eye === con.eyeobj, "remote eye");
  assert.ok(u.actions.some((a: any) => a.id === "xeno_pickup"));
  const s = world.spawn<any>("/mob/living/simple_animal/slime", t);
  world.events.emit("remoteClick", u, s, { shift: true }, { handled: false });
  assert.ok(con.storedSlimes.includes(s) && s.loc === con, "shift-click picks up a slime");
  world.events.emit("remoteClick", u, t, { shift: true }, { handled: false });
  assert.equal(s.loc, t, "shift-click on the floor places it");
  con.attackBy(world.spawn<any>("/obj/item/reagent_containers/food/snacks/monkeycube", t), u);
  assert.equal(con.monkeys, 1);
  world.events.emit("remoteClick", u, t, { ctrl: true }, { handled: false });
  assert.equal(con.monkeys, 0);
  assert.ok(t.contents.some((a: any) => a.isType("/mob/living/carbon/monkey")), "a monkey was placed");
  chat.length = 0;
  world.events.emit("remoteClick", u, s, { ctrl: true }, { handled: false });
  assert.ok(chat.some((m) => m.includes("Slime scan results")));
  con.removeEyeControl(u);
  assert.equal(u.eye, null);
});
