// The AI's multicamera mode (multicam.dm), its HUD buttons (_onclick/hud/ai.dm) and the crew monitor (crew.dm)
import { before, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

let world: any;
let Player: any;
let hudAction: any;
let ai: any;
let p: any;
let sent: { type: string; payload: any }[] = [];

const frames = () => sent.filter((m) => m.type === "frame").map((m) => m.payload);
const flush = () => {
  sent = [];
  p.flush();
  return frames()[0] ?? {};
};

before(async () => {
  const { bootGame } = await import("../src/game/index");
  ({ world } = await import("../src/engine/world"));
  ({ Player } = await import("../src/net/player"));
  ({ hudAction } = await import("../src/game/hud"));
  await bootGame();
  const { Camera } = await import("../src/game/machinery/camera");
  const camera: any = [...world.instancesOf(Camera)].find((c: any) => c.z === world.stationZ && c.canUse() && c.getTurf().area.type.includes("hallway"));
  ai = world.spawn("/mob/living/silicon/ai", camera.getTurf());
  p = new Player("aitest", "aitest", "dev:aitest", null, null);
  p.conn = { send: (type: string, payload: any) => sent.push({ type, payload: JSON.parse(JSON.stringify(payload ?? null)) }), leave: () => {} };
  world.players.add(p);
  p.setMob(ai);
});

test("the buttons sit where the original's do", () => {
  const objs = ai.hudData().screenObjs;
  assert.equal(objs.length, 18);
  assert.deepEqual(objs.filter((o: any) => o.id.includes("multicam")).map((o: any) => [o.state, o.loc]), [["multicam", "WEST+13,SOUTH+1:6"], ["new_cam", "WEST+14,SOUTH+1:6"]]);
});

test("a new window is three by three over the eye, and shows only in multicamera mode", () => {
  ai.useAction("add_multicam");
  assert.equal(ai.multicamScreens.size, 1);
  assert.deepEqual(flush().pictures, [], "nothing on the screen yet");
  ai.useAction("multicam");
  assert.ok(ai.multicamOn);
  assert.ok(ai.eye.isType("/obj/effect/landmark/ai_multicam_room"), "looking at the room");
  const f = flush();
  assert.equal(f.eye.z, ai.eye.z);
  const [w] = f.pictures;
  assert.deepEqual([w.width, w.height, w.w, w.h, w.highlighted], [3, 3, 3, 3, false]);
  assert.equal(w.x0, ai.x - 1 + world.stationZ * 1000, "laid out away from the view");
  assert.ok(f.add.some((a: any) => a.turf && a.x === ai.x + world.stationZ * 1000 && a.y === ai.y), "the tiles come with the frame");
  assert.ok(!f.add.some((a: any) => a.z === world.stationZ && (Math.abs(a.y - ai.y) > 1 || Math.abs(a.x - world.stationZ * 1000 - ai.x) > 1)), "and nothing outside the window");
});

test("static hides what no camera sees", () => {
  const [P] = ai.multicamScreens;
  const dark = world.level(world.stationZ).turfs.find((t: any) => t?.area.type.includes("maintenance") && t.isType("/turf/open/floor") && P.obscures(t) && t.x > 20 && t.y > 20);
  const before = P.center;
  P.setViewCenter(dark);
  const f = flush();
  const middle = f.pictures[0].static[4];
  assert.equal(middle, "1");
  assert.ok(!(f.add ?? []).some((a: any) => a.id === dark.id), "a covered tile is never sent");
  P.setViewCenter(before);
  flush();
});

test("the highlighted window follows the eye", () => {
  const [P] = ai.multicamScreens;
  hudAction(p, { action: "picture", id: P.id, button: "select" });
  assert.ok(P.highlighted);
  assert.ok(ai.masterMulticam === P);
  const t = world.turfAt(ai.x + 2, ai.y, ai.z);
  ai.aiEye.setEyeLoc(t);
  assert.equal(P.block().x0, t.x - 1);
  assert.ok(P.aiEye.getTurf() === t, "its own eye goes along");
});

test("its buttons resize and close it, and the tab drags it", () => {
  const [P] = ai.multicamScreens;
  hudAction(p, { action: "picture", id: P.id, button: "expand" });
  assert.equal(P.width, 4);
  hudAction(p, { action: "picturedrag", id: P.id, loc: "3:10,4:-120" });
  assert.equal(P.screenLoc, "3:10,4:-120");
  hudAction(p, { action: "picturedrag", id: P.id, loc: "javascript" });
  assert.equal(P.screenLoc, "3:10,4:-120", "only a real screen_loc");
  for (let i = 0; i < 6; i++) ai.useAction("add_multicam");
  assert.equal(ai.multicamScreens.size, 6, "six at most");
  hudAction(p, { action: "picture", id: P.id, button: "close" });
  assert.equal(ai.multicamScreens.size, 5);
  assert.ok(P.aiEye.destroyed);
  assert.equal(ai.masterMulticam, null);
});

test("leaving multicamera mode looks through the eye again", () => {
  ai.useAction("multicam");
  assert.ok(!ai.multicamOn);
  assert.ok(ai.eye === ai.aiEye);
  assert.deepEqual(flush().pictures, []);
});

test("the crew monitor lists suit sensors in order of job, and the AI can track from it", async () => {
  const captain = world.spawn("/mob/living/carbon/human", ai.getTurf());
  const clown = world.spawn("/mob/living/carbon/human", ai.getTurf());
  for (const [H, name, job] of [[clown, "Honk", "Clown"], [captain, "Cap", "Captain"]] as const) {
    const U = world.spawn("/obj/item/clothing/under/rank/captain", H);
    H.equipToSlot(U, "w_uniform");
    U.sensorMode = 3;
    const id = world.spawn("/obj/item/card/id", H);
    id.registeredName = name;
    id.assignment = job;
    H.equipToSlot(id, "wear_id");
    H.name = name;
  }
  sent = [];
  ai.useAction("crew_monitor");
  const win = sent.find((m) => m.type === "ui:open")!.payload;
  assert.equal(win.kind, "crewmonitor");
  assert.ok(win.data.linkAllowed);
  const mine = win.data.sensors.filter((s: any) => ["Cap", "Honk"].includes(s.name));
  assert.deepEqual(mine.map((s: any) => [s.name, s.ijob]), [["Cap", 0], ["Honk", 66]]);
  assert.deepEqual(mine[0].vitals, [0, 0, 0, 0]);
  assert.equal(mine[0].canTrack, true);
  const { handleUIAction } = await import("../src/game/ui");
  await handleUIAction(p, win.id, "select_person", { name: "Honk" });
  assert.ok(ai.cameraFollow === clown, "tracking");
});
