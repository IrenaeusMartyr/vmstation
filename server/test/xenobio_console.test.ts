// The xenobiology camera console (xenobio_camera.dm) on the advanced camera console base: the eye kept to its area,
// the camera's buttons with the console's, picking up and placing slimes with the click shortcuts' refusals,
// monkeys placed and recycled through a linked recycler, scans, and what's left when the console goes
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
  // The buttons: the camera's own, then the console's in the original's order and names
  assert.deepEqual(u.actions.map((a: any) => a.id).filter((id: string) => id.startsWith("camera_") || id.startsWith("xeno_")),
    ["camera_off", "camera_jump", "xeno_pickup", "xeno_place", "xeno_feed", "xeno_recycle", "xeno_scan", "xeno_potion", "xeno_help"]);
  assert.equal(u.actions.find((a: any) => a.id === "xeno_feed").name, "Feed Slimes");

  // The eye stays in its own area (or xenobiology-compatible ones)
  const eye = con.eyeobj;
  const elsewhere = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.area !== t.area && !x.area.xenobiologyCompatible) as any;
  eye.setEyeLoc(elsewhere);
  assert.equal(eye.getTurf(), t, "kept to its area");

  // Shift-clicking a slime: refused when storage is full, or when a player's in it
  con.maxSlimes = 0;
  chat.length = 0;
  world.events.emit("remoteClick", u, s, { shift: true }, { handled: false });
  assert.deepEqual(chat, ["<span class='warning'>Slime storage is full.</span>"]);
  con.maxSlimes = 5;
  s.userkey = "someone";
  world.events.emit("remoteClick", u, s, { shift: true }, { handled: false });
  assert.equal(chat.at(-1), "<span class='warning'>The slime wiggled free!</span>");
  s.userkey = null;

  // Recycling a downed monkey through a linked recycler, the message naming the console's pronoun
  const recycler = world.spawn<any>("/obj/machinery/monkey_recycler", t);
  const tool = world.spawn<any>("/obj/item/multitool", t);
  tool.buffer = recycler;
  con.connectedRecycler = null;
  assert.ok(con.multitoolAct(u, tool));
  assert.equal(con.connectedRecycler, recycler);
  const monkey = t.contents.find((a: any) => a.isType("/mob/living/carbon/monkey"));
  monkey.death();
  let seen = "";
  monkey.visibleMessage = (m: string) => (seen = m);
  world.events.emit("remoteClick", u, monkey, { ctrl: true }, { handled: false });
  assert.ok(monkey.destroyed && seen.endsWith("vanishes as it's reclaimed for recycling!"), seen);
  assert.equal(con.monkeys, recycler.cubeProduction);

  // Walking away ends it
  u.forceMove(elsewhere);
  con.checkEye(u);
  assert.equal(u.eye, null);
  assert.ok(!u.actions.some((a: any) => a.id.startsWith("xeno_")));

  // Destroyed: its slimes dropped, its potion gone
  con.storedSlimes.push(s);
  s.forceMove(con);
  const potion = world.spawn<any>("/obj/item/slimepotion/slime/docility", con);
  con.currentPotion = potion;
  con.qdel();
  assert.equal(s.loc, t);
  assert.ok(potion.destroyed);
});
