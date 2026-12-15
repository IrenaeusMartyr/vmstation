// Every window the server opens has a renderer on the client, and the atmospherics devices' windows do what
// their tgui interfaces ask for
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

const here = path.dirname(new URL(import.meta.url).pathname);
const filesIn = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? filesIn(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : []));
const kindsIn = (dir: string, pattern: RegExp) => new Set(filesIn(path.join(here, dir)).flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(pattern)].map((m) => m[1])));

test("window kinds", () => {
  const drawn = kindsIn("../../client/src/game", /registerWindow\(\s*"([^"]+)"/g);
  const opened = kindsIn("../src", /(?:uiKind(?:: string)? = |\bkind: )"([a-z_]+)"(?=;|, title)/g);
  assert.ok(opened.size > 60, `windows found (${opened.size})`);
  assert.deepEqual([...opened].filter((k) => !drawn.has(k)), [], "each has its renderer");
});

test("atmospherics windows", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const lvl = world.loadSpaceLevel("window test", "space", 20, 20, []);
  const at = (x: number, y: number) => world.changeTurf(world.turfAt(x, y, lvl.z) as any, "/turf/open/floor/plasteel") as any;
  const user = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  user.toChat = () => {};
  const make = (type: string) => {
    const M = world.spawn<any>(type, at(5, 6));
    M.stat = 0;
    return M;
  };
  const asked: string[] = [];
  prompts.num = async (_u: any, _title: any, prompt: any) => (asked.push(String(prompt)), 50);

  const pump = make("/obj/machinery/atmospherics/components/binary/pump");
  await pump.uiAct(user, "pressure", { pressure: "input" });
  assert.deepEqual(pump.uiData(), { on: false, pressure: 50, max_pressure: 4500 });
  assert.equal(asked.pop(), "New output pressure (0-4500 kPa):");
  await pump.uiAct(user, "pressure", { pressure: "max" });
  assert.equal(pump.targetPressure, 4500);
  assert.equal(await pump.uiAct(user, "pressure", { pressure: "nonsense" }), false);

  const mixer = make("/obj/machinery/atmospherics/components/trinary/mixer");
  await mixer.uiAct(user, "node2", { concentration: 0.1 });
  assert.deepEqual([mixer.uiData().node1_concentration, mixer.uiData().node2_concentration], [40, 60]);

  const filter = make("/obj/machinery/atmospherics/components/trinary/filter");
  await filter.uiAct(user, "filter", { mode: "plasma" });
  assert.deepEqual(filter.uiData().filter_types.filter((f: any) => f.selected).map((f: any) => f.name), ["Plasma"]);

  const freezer = make("/obj/machinery/atmospherics/components/unary/thermomachine/freezer");
  await freezer.uiAct(user, "target", { adjust: -20 });
  assert.ok(Math.abs(freezer.targetTemperature - 273.15) < 1, `20 degrees down (${freezer.targetTemperature})`);

  const can = make("/obj/machinery/portable_atmospherics/canister/proto/default");
  assert.equal(can.uiData().isPrototype, true);
  await can.uiAct(user, "timer", { change: "increase" });
  assert.equal(can.uiData().timer_is_not_default, true, "the valve timer");

  const rpd = world.spawn<any>("/obj/item/pipe_dispenser", user);
  const data = rpd.uiData();
  assert.ok(data.preview_rows.every((row: any[]) => row.length <= 2) && data.icon, "previews in rows of two");
  await rpd.uiAct(user, "category", { category: 1 });
  assert.ok(rpd.uiData().categories[0].cat_name === "Disposal Pipes" && rpd.uiData().icon.includes("disposal"));

  // Out of reach when the answer comes: nothing happens
  prompts.num = async () => (user.forceMove(at(15, 15)), 10);
  assert.equal(await pump.uiAct(user, "pressure", { pressure: "input" }), false);
  assert.equal(pump.targetPressure, 4500);
});
