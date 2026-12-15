// The lighting maths (client/src/game/lighting.ts) against the original's numbers, and the lighting test map
import { test } from "node:test";
import assert from "node:assert";
import { computeCorners, cornerAt, lumFalloff, lightRgb } from "../../client/src/game/lighting";

process.env.VMSTATION_ENV = "testing";

const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1 / 64 + 1e-6, `${msg}: ${a} vs ${b}`);

test("lighting corners", () => {
  // LUM_FALLOFF: 1 - sqrt(dx² + dy² + 1) / range, times power
  near(lumFalloff(0.5, 0.5, 4, 1), 1 - Math.sqrt(1.5) / 4, "a corner of the light's own tile");
  assert.equal(lumFalloff(4, 0, 4, 1), 0, "nothing at the edge of the range");
  near(lumFalloff(0.5, 0.5, 4, 0.5), (1 - Math.sqrt(1.5) / 4) / 2, "power scales it");
  assert.deepEqual(lightRgb("#FA8282").map((x) => Math.round(x * 255)), [250, 130, 130]);
  assert.deepEqual(lightRgb(undefined), [1, 1, 1], "no colour is white");

  // One white light in an open 21x21 room, at (10, 10)
  const open = new Set<string>();
  const none = new Set<string>();
  const g = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 4, power: 1 }], open, none);
  near(cornerAt(g, 10.5, 10.5)[0], 1 - Math.sqrt(1.5) / 4, "next to the light");
  near(cornerAt(g, 12.5, 10.5)[0], 1 - Math.sqrt(2.5 * 2.5 + 0.25 + 1) / 4, "further out");
  assert.equal(cornerAt(g, 15.5, 10.5)[0], 0, "out of range is dark");
  // Symmetric
  near(cornerAt(g, 7.5, 10.5)[0], cornerAt(g, 12.5, 10.5)[0], "left and right match");
  near(cornerAt(g, 10.5, 7.5)[0], cornerAt(g, 10.5, 12.5)[0], "up and down match");
  // Every value is on the 1/64 grid
  for (let ci = 0; ci < g.CW * g.CH; ci++) {
    const v = cornerAt(g, (ci % g.CW) + g.X0 - 0.5, g.YT + 0.5 - Math.floor(ci / g.CW))[0];
    assert.equal(Math.round(v * 64), v * 64);
  }

  // A wall between the light and a tile: the tile behind it stays dark, the wall face is lit through its neighbour
  const wall = new Set(["12,10", "12,9", "12,11"]);
  const w = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 5, power: 1 }], wall, none);
  assert.ok(cornerAt(w, 11.5, 10.5)[0] > 0, "the wall's near face is lit");
  assert.equal(cornerAt(w, 13.5, 10.5)[0], 0, "behind the wall is dark");

  // Coloured light keeps its colour; two lights add up and the brightest channel caps at 1
  const red = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 4, power: 1, color: "#ff0000" }], open, none);
  const [r, gg, b] = cornerAt(red, 10.5, 10.5);
  assert.ok(r > 0 && gg === 0 && b === 0, "red");
  const two = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 8, power: 2 }, { x: 11, y: 10, range: 8, power: 2 }], open, none);
  assert.equal(cornerAt(two, 10.5, 10.5)[0], 1, "capped at full brightness");
  const mixed = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 8, power: 3, color: "#ff8000" }], open, none);
  const [mr, mg] = cornerAt(mixed, 10.5, 10.5);
  assert.equal(mr, 1);
  near(mg, 128 / 255, "scaled down keeping the hue");

  // Turfs without dynamic lighting give no corners
  const fb = computeCorners(0, 20, 21, 21, [{ x: 10, y: 10, range: 2, power: 1 }], open, new Set(["10,10", "11,10", "10,11", "11,11", "9,9", "10,9", "11,9", "9,10", "9,11"]));
  assert.equal(cornerAt(fb, 10.5, 10.5)[0], 0);
});

test("lighting test map", async () => {
  process.env.VMSTATION_MAP = "LightingTest";
  process.env.VMSTATION_NO_LAVALAND = "1";
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.level(world.stationZ)!;
  assert.equal(lvl.name, "LightingTest", "the test map is the station");
  // Its lights are on and powered, and their colours come through to the client
  const lights = [...world.atoms.values()].filter((a) => a.z === world.stationZ && a.isType("/obj/machinery/light") && a.lightRange > 0);
  assert.ok(lights.length >= 6, `lights on (${lights.length})`);
  const lit = [...world.atoms.values()].filter((a) => a.z === world.stationZ && a.lightRange > 0 && a.lightColor && a.lightColor.toLowerCase() !== "#ffffff");
  assert.ok(lit.length >= 1, "some coloured lights");
  // The dark room really is dark: no lights in it
  const dark = [...world.areas.values()].find((a) => a.name === "Dark Room");
  assert.ok(dark && !dark.turfs.some((t) => t.contents.some((c) => c.lightRange > 0)), "the dark room has no lights");
  // Desk lamps start lit (on = TRUE, update_brightness() in Initialize)
  const lamp = [...world.atoms.values()].find((a) => a.isType("/obj/item/flashlight/lamp") && a.z === world.stationZ);
  assert.ok(lamp && lamp.lightRange > 0, "the lamps are on");
  // A glowstick cracks into its colour; a flare burns red and hot
  const t = dark!.turfs.find((x) => !x.density)!;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = () => {};
  const stick = world.spawn<any>("/obj/item/flashlight/glowstick/red", t);
  assert.equal(stick.lightRange, 0, "not until it's cracked");
  stick.attackSelf(h);
  assert.ok(stick.lightRange === 4 && stick.lightColor.toUpperCase() === "#FA8282", `cracked red (${stick.lightColor})`);
  const flare = world.spawn<any>("/obj/item/flashlight/flare", t);
  flare.attackSelf(h);
  assert.ok(flare.lightRange === 7 && flare.heat > 0 && flare.damtype === "fire", "a lit flare");
  flare.fuel = 1;
  flare.process();
  assert.ok(!flare.on && flare.lightRange === 0 && flare.iconState === "flare-empty", "burnt out");
});

test("the lighting packet covers the lights that reach what the player sees, seen or not", async () => {
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const lvl = world.loadSpaceLevel("light packet", "space", 40, 40, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // Open space is lit everywhere and takes no light: make it a place where lamps matter
  at(18, 20).area.dynamicLighting = true;
  // A wall between us and a lamp around the corner, near enough that it lights the wall's far corners
  for (let y = 10; y <= 30; y++) world.changeTurf(at(22, y), "/turf/closed/wall");
  const lamp = world.spawn<any>("/obj/item/flashlight/lamp", at(25, 20));
  assert.ok(lamp.lightRange > 0);
  const p = new Player("lightpacket", "lightpacket", "id_lp", null, null) as any;
  p.send = () => {};
  p.inLobby = false;
  const h = world.spawn<any>("/mob/living/carbon/human", at(18, 20));
  p.setMob(h);
  const f = p.buildFrame();
  assert.ok(!f.add.some((s: any) => s.id === lamp.id), "the lamp itself is out of sight");
  const L = f.lighting;
  assert.ok(L.sources.some((s: any) => s.x === 25 && s.y === 20), "but its light reaches what is in sight, so it is in the lighting data");
  const bit = (x: number, y: number) => L.opaque[(L.y0 - y) * L.w + (x - L.x0)];
  assert.equal(bit(22, 20), "1", "the wall is opaque");
  assert.equal(bit(25, 20), "0");
  // One whose light stops short of anything in sight is not (a modified client could follow it through the wall)
  const far = world.spawn<any>("/obj/item/flashlight/flare", at(33, 20));
  Object.assign(far, { lightRange: 3, lightPower: 1 });
  assert.ok(!(p.buildFrame()?.lighting ?? L).sources.some((s: any) => s.x === 33), "a light behind the wall, out of reach");
  // A light carried by someone shines from them
  const torch = world.spawn<any>("/obj/item/flashlight", at(18, 21));
  h.putInHands(torch);
  torch.attackSelf(h);
  const f2 = p.buildFrame();
  assert.ok(f2.lighting.sources.some((s: any) => s.x === 18 && s.y === 20 && s.range === torch.lightRange), "the held flashlight");
});
