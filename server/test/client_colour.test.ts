// modules/client/client_colour.dm: client colours by priority, the monochrome quirk and trance, and glasses colours
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("client colours", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { addClientColour, removeClientColour } = await import("../src/game/client_colour");
  await bootGame();

  const floor = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const H = world.spawn<any>("/mob/living/carbon/human", floor);
  const log: string[] = [];
  H.toChat = (m: string) => log.push(m);
  const prefs: any = { usesGlassesColour: false };
  H.client = new Proxy({ prefs }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });

  // The monochrome matrix from list(rgb(77,77,77), rgb(150,150,150), rgb(28,28,28), rgb(0,0,0)); trance ranks below it
  addClientColour(H, "/datum/client_colour/monochrome/trance");
  addClientColour(H, "/datum/client_colour/glass_colour/green");
  assert.equal(H.clientColours[0].type, "/datum/client_colour/monochrome/trance", "priority 1 over the glasses' 0");
  addClientColour(H, "/datum/client_colour/monochrome");
  assert.equal(H.clientColours[0].type, "/datum/client_colour/monochrome");
  assert.deepEqual(H.clientColours[0].colour.map((v: number) => Math.round(v * 255)), [77, 77, 77, 150, 150, 150, 28, 28, 28, 0, 0, 0]);
  removeClientColour(H, "/datum/client_colour/monochrome");
  assert.equal(H.clientColours[0].type, "/datum/client_colour/monochrome/trance", "only that exact type goes");
  removeClientColour(H, "/datum/client_colour/monochrome/trance");
  removeClientColour(H, "/datum/client_colour/glass_colour/green");
  assert.equal(H.clientColours.length, 0);

  // A colour multiplies: green glasses are #aaffaa
  addClientColour(H, "/datum/client_colour/cursed_heart_blood");
  assert.deepEqual(H.clientColours[0].colour, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "red");
  removeClientColour(H, "/datum/client_colour/cursed_heart_blood");

  // Glasses colour the view only for wearers who want it; alt-click flips the preference
  const shades = world.spawn<any>("/obj/item/clothing/glasses/sunglasses", floor);
  assert.equal(shades.glassColourType, "/datum/client_colour/glass_colour/gray");
  assert.ok(shades.examine(H).some((l: string) => l.includes("Alt-click to toggle its colors.")));
  H.equipToSlot(shades, "glasses", true);
  assert.equal(H.clientColours.length, 0, "uses_glasses_colour starts off");
  shades.altClick(H);
  assert.ok(prefs.usesGlassesColour && log.includes("You will now see glasses colors."));
  assert.equal(H.clientColours[0]?.type, "/datum/client_colour/glass_colour/gray");
  H.unequip(shades);
  assert.equal(H.clientColours.length, 0, "taken off, the colour goes");
  H.equipToSlot(shades, "glasses", true);
  assert.equal(H.clientColours.length, 1, "put back on, it returns");
  shades.altClick(H);
  assert.ok(!prefs.usesGlassesColour && log.includes("You will no longer see glasses colors."));
  assert.equal(H.clientColours.length, 0);
});
