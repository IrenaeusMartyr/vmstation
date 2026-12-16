// Sandbox mode: the panel spawns supplies, admins can turn spawning off, the airlock maker builds a door
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sandbox", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { pickMode } = await import("../src/game/gamemodes/game_mode");
  const { handleUIAction } = await import("../src/game/ui");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  await bootGame();
  const mode = pickMode("sandbox");
  assert.ok(mode.preSetup());
  mode.postSetup(false);
  assert.ok(SSshuttle.hostileEnvironments.size > 0, "no evacuation in sandbox");
  const lvl = world.loadSpaceLevel("sandbox test", "space", 10, 10, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  let admin = false;
  const windows: any[] = [];
  const p: any = { mob: h, userkey: "builder", prefs: { actionButtonsScreenLocs: {} }, isAdmin: () => admin, toChat: () => {}, openWindow: (w: any) => windows.push(w), closeWindow: () => {}, queueHud: () => {}, sendSound: () => {}, playSoundLocal: () => {}, updateWindow: () => {}, setViewRange: () => {} };
  h.client = p;
  const hsb = (act: string) => handleUIAction(p, "hsb:panel", "hsb", { hsb: act });

  await hsb("stack:/obj/item/stack/sheet/metal");
  const metal = at(5, 5).contents.find((c: any) => c.isType("/obj/item/stack/sheet/metal"));
  assert.equal(metal?.amount, 50, "50 metal");
  await hsb("hsbaaid");
  const id = at(5, 5).contents.find((c: any) => c.isType("/obj/item/card/id/gold"));
  assert.ok(id && id.access.length > 10 && id.assignment === "Sandbox", "all-access ID");
  await hsb("hsbsuit");
  assert.ok(h.slots.wear_suit?.isType("/obj/item/clothing/suit/space"), "suited up");
  // Only admins can turn spawning off, and dangerous canisters are theirs only
  await hsb("spawn:/obj/machinery/portable_atmospherics/canister/toxins");
  assert.ok(!at(5, 5).contents.some((c: any) => c.isType("/obj/machinery/portable_atmospherics/canister/toxins")), "no plasma for players");
  await hsb("hsbtobj");
  admin = true;
  await hsb("hsbtobj");
  await hsb("safespawn:/obj/item/crowbar");
  assert.ok(!at(5, 5).contents.some((c: any) => c.isType("/obj/item/crowbar")), "spawning disabled");
  await hsb("hsbtobj");

  // Airlock maker
  await hsb("hsbairlock");
  const assembly = at(5, 5).contents.find((c: any) => c.isType("/obj/structure/door_assembly"));
  assert.ok(assembly, "model airlock");
  await handleUIAction(p, "maker:airlock", "maker", { a: assembly.id, paint: "engineering" });
  await handleUIAction(p, "maker:airlock", "maker", { a: assembly.id, glass: 1 });
  await handleUIAction(p, "maker:airlock", "maker", { a: assembly.id, done: 1 });
  const door = at(5, 5).contents.find((c: any) => c.isType("/obj/machinery/door/airlock/engineering/glass"));
  assert.ok(door, "glass engineering airlock built");
});
