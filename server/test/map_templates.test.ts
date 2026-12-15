// The admins' map verbs (map_template_loadverb.dm, verify.dm, mapping.dm's admin_away(), explosion.dm's
// check_bomb_impacts()), files sent in pieces, and the PDA painter's Eject PDA
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.VMSTATION_ENV = "testing";

test("map templates, away missions and bomb impacts", async () => {
  const { bootGame } = await import("../src/game");
  bootGame();
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const { mapTemplates, parseMap } = await import("../src/admin/map_templates");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { theGateway } = await import("../src/game/machinery/gateway");

  const lvl = world.loadSpaceLevel("templates", "space", 60, 60, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const admin = world.spawn<any>("/mob/living/carbon/human", at(30, 30));
  const said: string[] = [];
  const windows: any[] = [];
  const { Player } = await import("../src/net/player");
  const p: any = new Player("mapper", "Mapper", "mapper-discord", null, null);
  Object.assign(p, { send: () => {}, inLobby: false, checkRights: () => true, isAdmin: () => true, toChat: (m: string) => said.push(m), openWindow: (w: any) => windows.push(w), closeWindow: () => {} });
  p.setMob(admin);
  // A verb asks its questions after it returns
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const verb = async (name: string) => {
    void runVerb(p, name, {});
    await settle();
  };
  const real = { ...prompts };
  const answers: unknown[] = [];
  const ask = async () => answers.shift() ?? null;
  Object.assign(prompts, { choose: ask, alert: ask, num: ask });

  // Every template by the name the original gives it
  const names = mapTemplates();
  for (const n of ["small_asteroid_1.json", "shelter_alpha", "emergency_box"]) assert.ok(names.has(n), n);
  assert.ok(names.size > 100, `${names.size} templates`);

  // Place: the floor goes on top of what's there and things on it stay; the area is the template's
  const wrench = world.spawn<any>("/obj/item/wrench", at(30, 31));
  let preview = 0;
  Object.assign(prompts, { alert: async () => ((preview = p.images.size), "Yes") });
  answers.push("shelter_alpha");
  await verb("map_template_load");
  assert.equal(preview, 25, "the spot is shown in green first");
  assert.equal(p.images.size, 0, "and then not");
  assert.ok(at(30, 30).area.isType("/area/survivalpod"), `area ${at(30, 30).area.type}`);
  assert.equal(wrench.loc, at(30, 31), "what was there stays");
  assert.ok([...at(30, 30).baseturfs].includes("/turf/open/space"), "space is underneath");
  // Too near the edge it doesn't fit
  admin.forceMove(at(2, 2));
  answers.push("shelter_alpha");
  await verb("map_template_load");
  assert.ok(said.some((m) => m === "Failed to place map"));
  admin.forceMove(at(30, 45));

  // Upload: a file comes in pieces, and a broken map is reported on
  Object.assign(prompts, { file: real.file, alert: ask });
  const upload = async (name: string, text: string, ...then: string[]) => {
    answers.push(...then);
    void runVerb(p, "map_template_upload", {});
    for (let i = 0; i < text.length; i += 64) void handleUIAction(p, "inputprompt", "filepiece", { v: text.slice(i, i + 64), name });
    void handleUIAction(p, "inputprompt", "file", { v: "" });
    await settle();
  };
  const small = (turf: string, extra: object[] = []) => JSON.stringify({ name: "small", size: [2, 1, 1], keys: { aa: [...extra, { type: turf }, { type: "/area/space" }] }, levels: [["aa aa"]] });
  assert.equal(parseMap("{}"), null);
  await upload("thing.dmm", small("/turf/open/floor/plating"));
  assert.ok(said.at(-1)!.includes("must end in"), said.at(-1));
  await upload("broken.json", "not a map", "Normal");
  assert.ok(said.at(-1)!.includes("failed to parse"));
  await upload("lost.json", small("/turf/nowhere"), "Normal", "Oh Darn");
  assert.ok(windows.at(-1).data.html.includes("Not loadable") && windows.at(-1).data.html.includes("no turf"), "the report");
  assert.ok(!mapTemplates().has("lost.json"));
  await upload("odd.json", small("/turf/open/floor/plating", [{ type: "/obj/no/such" }]), "Normal", "Upload Anyways");
  assert.ok(mapTemplates().has("odd.json"), "loadable despite the errors");
  await upload("good.json", small("/turf/open/floor/plating", [{ type: "/obj/item/crowbar" }]), "Normal");
  answers.push("good.json", "Yes");
  await verb("map_template_load");
  assert.ok(at(29, 45).isType("/turf/open/floor/plating") && at(29, 45).contents.some((c: any) => c.isType("/obj/item/crowbar")), "placed");

  // A shuttle template registers as it loads
  const before = SSshuttle.shuttles.size;
  admin.forceMove(at(15, 15));
  answers.push("mining_box", "Yes");
  await verb("map_template_load");
  assert.equal(SSshuttle.shuttles.size, before + 1, "another mining shuttle");
  assert.ok(!admin.destroyed && p.mob === admin, "whoever stood there is unharmed");

  // Check Bomb Impact paints the ranges
  admin.forceMove(at(48, 48));
  answers.push("No", "Small Bomb");
  await verb("check_bomb_impacts");
  assert.deepEqual([at(48, 48).maptext, at(49, 48).maptext, at(50, 48).maptext, at(51, 48).maptext], ["Dev", "Heavy", "Light", null]);

  // Load Away Mission tunes the station's gateway to it at once
  answers.push(...(theGateway ? [] : ["Yes"]), "RandomZLevels/challenge.json");
  const levels = world.levels.length;
  await verb("admin_away");
  assert.ok(world.levels.length > levels, "a new level");
  if (theGateway) {
    assert.equal(theGateway.awaygate?.z, world.levels[levels].z);
    assert.ok(theGateway.wait <= Date.now());
  }

  // The PDA painter's verb
  const painter = world.spawn<any>("/obj/machinery/pdapainter", at(49, 47));
  const pda = world.spawn<any>("/obj/item/pda", at(48, 48));
  pda.forceMove(painter);
  painter.stored = pda;
  assert.deepEqual(painter.contextVerbs(admin).map((v: any) => v.label), ["Eject PDA"]);
  painter.runContextVerb(admin, "ejectpda");
  assert.equal(pda.loc, painter.loc);
  Object.assign(prompts, real);
  admin.client = null;
});
