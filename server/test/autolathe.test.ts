// The autolathe against autolathe.dm and wires/autolathe.dm: parts, inserting sheets and material items, printing,
// a category cost made from a chosen material, search, the wires (with cut shock doing nothing), disks, deconstruction
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("autolathe", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { Autolathe } = await import("../src/game/machinery/autolathe");
  const { prompts } = await import("../src/game/input");
  const M = await import("../src/game/materials");
  const W = await import("../src/game/wires");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const a = spots[0];
  const b = a.getStep(4)?.density ? a.getStep(8) : a.getStep(4);
  const h = world.spawn<any>("/mob/living/carbon/human", b);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const lathe = world.spawn<any>("/obj/machinery/autolathe", a);
  assert.ok(lathe instanceof Autolathe, "L25");
  lathe.stat &= ~2;
  assert.equal(lathe.matContainer.maxAmount, 225000, "three matter bins");
  assert.equal(lathe.prodCoeff, 1);
  assert.ok(lathe.storedResearch.researchedDesigns.has("crowbar") && lathe.storedResearch.researchedDesigns.has("tool_box"), "L29");
  assert.ok(!lathe.storedResearch.researchedDesigns.has("rcd"), "not hacked");

  // Sheets go in on help intent; things not made of anything are turned away
  const hold = (path: string, amount?: number) => {
    const I = world.spawn<any>(path, b, amount === undefined ? undefined : { amount });
    h.putInActiveHand(I);
    return I;
  };
  h.intent = Intent.Help;
  const metal = hold("/obj/item/stack/sheet/metal", 10);
  await lathe.attackBy(metal, h);
  await new Promise((r) => setTimeout(r, 50));
  const iron = M.getMaterialRef("/datum/material/iron")!;
  assert.equal(lathe.matContainer.materials.get(iron), 20000);
  assert.equal(lathe.matContainer.totalAmount, 20000);
  assert.ok(chat.some((m) => m.includes("You insert 10 metal sheets into autolathe.")), chat.join("|"));
  const paper = hold("/obj/item/paper");
  await lathe.attackBy(paper, h);
  assert.ok(chat.some((m) => m.includes("does not contain sufficient amounts")), "L48");
  const glass = hold("/obj/item/stack/sheet/glass", 5);
  await lathe.attackBy(glass, h);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(lathe.matContainer.getMaterialAmount("/datum/material/glass"), 10000);

  // The window, its categories and a print: the crowbar comes out made of what it cost
  lathe.screen = 1;
  assert.ok(lathe.uiData(h).html.includes("Autolathe Menu:"), "L56");
  await lathe.uiAct(h, "topic", { category: "Tools", menu: 2 });
  const page = lathe.uiData(h).html;
  assert.ok(page.includes("Browsing Tools:") && page.includes("Crowbar") && page.includes("50 iron "), page.slice(0, 400));
  await lathe.uiAct(h, "topic", { make: "crowbar", multiplier: "2" });
  assert.ok(lathe.busy, "L61");
  assert.equal(lathe.iconState, "autolathe_n");
  await new Promise((r) => setTimeout(r, 3000));
  assert.ok(!lathe.busy, "L64");
  const crowbars = a.contents.filter((c: any) => c.isType("/obj/item/crowbar"));
  assert.equal(crowbars.length, 2);
  assert.deepEqual(crowbars[0].materials, { "/datum/material/iron": 50 });
  assert.equal(lathe.matContainer.materials.get(iron), 19900);

  // A toolbox costs "rigid material": pick one, and it's made of it
  const asked: string[][] = [];
  prompts.choose = (async (_u: any, _t: string, options: string[]) => {
    asked.push(options);
    return "glass";
  }) as any;
  await lathe.uiAct(h, "topic", { make: "tool_box", multiplier: "1" });
  assert.deepEqual(asked[0].sort(), ["glass", "iron"]);
  await new Promise((r) => setTimeout(r, 2500));
  const box = a.contents.find((c: any) => c.isType("/obj/item/storage/toolbox"));
  assert.ok(box, "toolbox printed");
  const glassMat = M.getMaterialRef("/datum/material/glass")!;
  assert.equal(M.customMaterialsOf(box)!.get(glassMat), 500);
  assert.ok(!M.customMaterialsOf(box)!.has(iron), "its iron taken off");
  assert.equal(box.color, glassMat.color);
  assert.equal(lathe.matContainer.getMaterialAmount(glassMat), 9500);

  // Not enough
  chat.length = 0;
  await lathe.uiAct(h, "topic", { make: "metal", multiplier: "50" });
  assert.ok(chat.some((m) => m.includes("Not enough materials")), "not enough");

  // Search
  lathe.busy = false;
  await lathe.uiAct(h, "topic", { search: "to_search", menu: 3, to_search: "CROW" });
  assert.ok(lathe.matchingDesigns.some((d: any) => d.id === "crowbar"), "L95");
  assert.ok(lathe.uiData(h).html.includes("Search results:"), "L96");

  // The wires: pulsing hack opens the hacked designs (for six seconds); cutting the shock wire does nothing
  lathe.panelOpen = true;
  const wires = lathe.wires!;
  wires.pulse(W.WIRE_HACK, h);
  assert.ok(lathe.hacked && lathe.storedResearch.researchedDesigns.has("rcd"), "L102");
  wires.cut(W.WIRE_SHOCK, h);
  assert.ok(!lathe.shocked, "the duplicate WIRE_HACK case");
  wires.cut(W.WIRE_DISABLE, h);
  assert.ok(lathe.disabled, "L106");
  assert.ok(lathe.uiData(h).html.includes("linkOff"), "disabled: no links");
  wires.cut(W.WIRE_DISABLE, h);
  wires.cut(W.WIRE_SHOCK, h);
  wires.pulse(W.WIRE_SHOCK, h);
  assert.ok(lathe.shocked, "L110");
  assert.deepEqual(wires.getStatus(), ["The red light is off.", "The blue light is on."]);
  await new Promise((r) => setTimeout(r, 6500));
  assert.ok(!lathe.hacked && !lathe.storedResearch.researchedDesigns.has("rcd") && !lathe.shocked, "reset");
  lathe.panelOpen = false;

  // A hacked autolathe starts hacked
  const hacked = world.spawn<any>("/obj/machinery/autolathe/hacked", spots[20]);
  assert.ok(hacked.hacked && hacked.storedResearch.researchedDesigns.has("flamethrower"), "L118");

  // Design disks load their designs
  h.doAfter = async () => true;
  h.doMob = async () => true;
  const disk = hold("/obj/item/disk/design_disk/golem_shell");
  assert.deepEqual(disk.blueprints.map((d: any) => d?.id), ["golem"]);
  await lathe.attackBy(disk, h);
  assert.ok(lathe.storedResearch.researchedDesigns.has("golem"), "L124");

  // The examine line
  const lines = lathe.examine(h);
  assert.ok(lines.some((l: string) => l.includes("Storing up to <b>225000</b>") && l.includes("<b>100%</b>")), lines.join("|"));
  assert.ok(lines.some((l: string) => l.includes("It has 19900 units of iron stored.")), "L129");

  // Taken apart, the sheets come out
  lathe.onDeconstruction();
  const sheets = a.contents.filter((c: any) => c.isType("/obj/item/stack/sheet/metal"));
  assert.equal(sheets.reduce((n: number, s: any) => n + s.amount, 0), 9);
});
