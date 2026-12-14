// Investigate logs (admin_investigate.dm): key_name and AREACOORD formatting, the per-subject log lines written by
// the machines that call investigate_log, and the admin Investigate verb listing and browsing them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("investigate logs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { runVerb } = await import("../src/game/verbs");
  const { prompts } = await import("../src/game/input");
  const { hallucinate } = await import("../src/game/hallucination");
  const { investigateLog, investigateLines, keyName, areaCoord, InvestigateSubject } = await import("../src/game/investigate");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");

  const p: any = new Player("ck_admin", "ck_admin", "id_admin", null, "superadmin" as any);
  const chat: string[] = [];
  const windows: any[] = [];
  p.toChat = (m: string) => chat.push(m);
  p.openWindow = (w: any) => windows.push(w);
  const h: any = world.spawn("/mob/living/carbon/human", floor);
  h.userkey = "ck_admin";
  h.realName = "Ada Admin";
  h.name = "Ada Admin";
  h.client = p;
  p.mob = h;

  // key_name(): key and real name, [DC] without a client, *no key* without a key, [name] for other atoms
  assert.equal(keyName(h), "ck_admin/(Ada Admin)");
  h.client = null;
  assert.equal(keyName(h), "ck_admin[DC]/(Ada Admin)");
  h.client = p;
  const npc: any = world.spawn("/mob/living/carbon/human", floor);
  npc.realName = "Nobody";
  assert.equal(keyName(npc), "*no key*/(Nobody)");
  const crowbar: any = world.spawn("/obj/item/crowbar", floor);
  assert.equal(keyName(crowbar), `[${crowbar.name}]`);
  assert.equal(keyName("someuserkey"), "someuserkey");
  assert.equal(keyName(null), "*null*");
  assert.equal(areaCoord(crowbar), `${floor.area.name} (${floor.x}, ${floor.y}, ${floor.z})`);
  assert.equal(areaCoord(null), "nonexistent location");

  // The line format: time, ref, coordinates, the source's name and the message
  investigateLog(crowbar, "was looked at.", InvestigateSubject.Wires);
  const wires = investigateLines(InvestigateSubject.Wires)!;
  assert.match(wires.at(-1)!, new RegExp(`^\\d\\d:\\d\\d:\\d\\d \\[${crowbar.id}\\] \\(${floor.x},${floor.y},${floor.z}\\) \\|\\| ${crowbar.name} was looked at\\.<br>$`));

  // The gravity generator logs its breaker under gravity
  const gen: any = world.spawn("/obj/machinery/gravity_generator/main", floor);
  gen.uiAct(h, "toggle");
  const gravity = investigateLines(InvestigateSubject.Gravity)!;
  assert.ok(gravity.some((l) => l.endsWith(`was toggled <font color='red'>OFF</font> by ck_admin/(Ada Admin).<br>`)), "breaker toggled");
  assert.ok(gravity.some((l) => l.includes("is now discharging.")), "set_power");

  // A supermatter shard logs its creation
  world.spawn("/obj/machinery/power/supermatter_crystal/shard", floor);
  assert.ok(investigateLines(InvestigateSubject.Supermatter)!.some((l) => l.endsWith("has been created.<br>")));

  // A hallucination is logged on the target when it ends, natural or forced
  hallucinate(h, "dangerflash", false);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(investigateLines(InvestigateSubject.Hallucinations)!.some((l) => l.includes("Ada Admin was afflicted with a hallucination of type /datum/hallucination/dangerflash by hallucination status.")));

  // The verb: messages, then the subjects with logs, then the empty ones
  let offered: string[] = [];
  let answer: string | null = "gravity";
  prompts.choose = async (_u, _t, options) => {
    offered = options;
    return answer;
  };
  runVerb(p, "investigate_show", {});
  await new Promise((r) => setImmediate(r));
  assert.equal(offered[0], "notes, memos, watchlist");
  const dash = offered.indexOf("---");
  assert.ok(dash > 0, "the separator");
  for (const s of ["wires", "gravity", "supermatter", "hallucinations"]) assert.ok(offered.indexOf(s) > 0 && offered.indexOf(s) < dash, `${s} present`);
  assert.ok(offered.indexOf("telesci (empty)") > dash, "telesci empty");
  const w = windows.at(-1);
  assert.equal(w.id, "investigategravity");
  assert.equal(w.width, 800);
  assert.equal(w.height, 300);
  assert.ok(w.data.html.includes("was toggled"));

  // An empty subject has no file to browse
  answer = "telesci (empty)";
  runVerb(p, "investigate_show", {});
  await new Promise((r) => setImmediate(r));
  assert.ok(chat.at(-1)!.includes("No telesci logfile was found."));

  // The separator does nothing
  const before = windows.length;
  answer = "---";
  runVerb(p, "investigate_show", {});
  await new Promise((r) => setImmediate(r));
  assert.equal(windows.length, before);
});
