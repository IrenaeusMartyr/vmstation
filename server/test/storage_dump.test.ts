// The storage component's dumping against storage.dm, atoms.dm, turf.dm, bin.dm and bluespace.dm: a bag dragged onto
// the floor, a table, another bag or a disposal bin empties there (never through a window), the bag of holding's
// rift, the RPED's machine-parts-only storage and exchange_parts() (first better part, vending's silent
// display_parts), the janicart taking a trash bag, the smuggler's satchel hiding under the floor, the clean toolbox
// hitting harder with telecrystals inside, and the wallet's flat icon in chat
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("storage dumping", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { prompts } = await import("../src/game/input");
  const { Machinery } = await import("../src/game/machinery/machinery");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.() || c.isType("/obj/item") || c.isType("/obj/machinery"));
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)));
  const east = here.getStep(4);
  const west = here.getStep(8);
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const said = (s: string) => chat.some((m) => m.includes(s));
  const fill = (box: any) => [world.spawn<any>("/obj/item/pen", box), world.spawn<any>("/obj/item/pen", box)];

  // ---- onto the floor: two seconds, then scattered there ----
  const box = world.spawn<any>("/obj/item/storage/box", null);
  H.putInHands(box);
  let pens = fill(box);
  H.doAfter = async () => true;
  assert.equal(box.mouseDragTo(east, H), true, "a bag always swallows the drag");
  await new Promise((r) => setImmediate(r));
  assert.ok(said("You start dumping out the contents..."));
  assert.ok(pens.every((p) => p.loc === east), "out on the floor");

  // onto a table: the floor beneath it
  pens = fill(box);
  const table = world.spawn<any>("/obj/structure/table", west);
  assert.equal(await box.dumpContentAt(table, H), true);
  assert.ok(pens.every((p) => p.loc === west), "under the table");

  // through a window: nowhere
  pens = fill(box);
  const win = world.spawn<any>("/obj/structure/window", west);
  assert.equal(await box.dumpContentAt(win, H), false, "windows take nothing");
  assert.ok(pens.every((p) => p.loc === box));
  win.qdel();

  // into another bag, as much as fits
  const other = world.spawn<any>("/obj/item/storage/box", here);
  chat.length = 0;
  assert.equal(await box.dumpContentAt(other, H), true);
  assert.ok(pens.every((p) => p.loc === other), "across");
  assert.ok(said("You dump as much of"), "told");

  // into a disposal bin
  const bin = world.spawn<any>("/obj/machinery/disposal/bin", east);
  pens = fill(box);
  assert.equal(await box.dumpContentAt(bin, H), true);
  assert.ok(pens.every((p) => p.loc === bin), "binned");

  // locked: refused
  pens = fill(box);
  box.setLocked(true);
  chat.length = 0;
  assert.equal(await box.dumpContentAt(east, H), false);
  assert.ok(said("seems to be locked"));
  box.setLocked(false);

  // ---- EMPs reach the contents unless shielded; explosions hit them as hard ----
  let pulsed = 0;
  pens[0].empAct = () => void pulsed++;
  box.empAct(1);
  assert.equal(pulsed, 1);
  box.empShielded = true;
  box.empAct(1);
  assert.equal(pulsed, 1, "shielded");
  let sev = 0;
  pens[0].exAct = (s: number) => void (sev = s);
  box.exAct(2);
  assert.equal(sev, 2, "the same blast");
  box.qdel();

  // ---- the RPED ----
  const rped = world.spawn<any>("/obj/item/storage/part_replacer", null);
  H.putInHands(rped);
  assert.ok(rped.clickGather && rped.allowQuickEmpty && rped.displayNumericalStacking && rped.storageSlots === 50 && rped.maxCombinedWClass === 100, "rped settings");
  chat.length = 0;
  const pen = world.spawn<any>("/obj/item/pen", here);
  assert.equal(rped.canInsert(pen, H), false);
  assert.ok(said("only accepts machine parts"));
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", here);
  assert.ok(beaker.getPartRating() > 0 && rped.canInsert(beaker, H), "beakers are parts");
  // swapping a better part into a machine with its panel open
  const heater = world.spawn<any>("/obj/machinery/chem_heater", east);
  const parts = Machinery.componentPartsOf(heater);
  const laser = parts.find((p: any) => p.isType("/obj/item/stock_parts/micro_laser"));
  assert.ok(laser, "it has a laser");
  const better = world.spawn<any>("/obj/item/stock_parts/micro_laser/ultra", rped);
  const best = world.spawn<any>("/obj/item/stock_parts/micro_laser/quadultra", rped);
  chat.length = 0;
  heater.exchangeParts(H, rped);
  assert.ok(said("It contains the following parts:") && !said("replaced"), "closed: just lists them");
  heater.panelOpen = true;
  heater.exchangeParts(H, rped);
  assert.ok(parts.includes(better) && !parts.includes(best), "the first better one, not the best");
  assert.equal(laser.loc, rped, "the old part goes into the RPED");
  assert.ok(said("Micro-laser replaced with"), "told");
  assert.ok(Math.abs(heater.heaterCoefficient - 0.3) < 1e-9, "refreshed");

  // the bluespace RPED from afar
  const bs = world.spawn<any>("/obj/item/storage/part_replacer/bluespace", null);
  assert.ok(bs.worksFromDistance && bs.storageSlots === 400 && bs.maxWClass === 4, "bluespace settings");

  // vending: display_parts() is dropped, so a closed panel says nothing
  const vendor = world.spawn<any>("/obj/machinery/vending/cola", west);
  chat.length = 0;
  vendor.exchangeParts(H, rped);
  assert.equal(chat.length, 0, "vending lists nothing");

  // ---- the bag of holding ----
  const boh = world.spawn<any>("/obj/item/storage/backpack/holding", null);
  H.dropAll?.();
  H.putInHands(boh);
  const boh2 = world.spawn<any>("/obj/item/storage/backpack/holding", here);
  let asked = "";
  prompts.alert = async (_u: any, p: string) => ((asked = p), "Abort");
  assert.equal(boh.handleItemInsertion(boh2, false, H), false);
  await new Promise((r) => setImmediate(r));
  assert.ok(asked.includes("extremely dire consequences"), "asked first");
  assert.ok(!boh.destroyed && boh2.loc === here, "aborted");
  prompts.alert = async () => "Proceed";
  H.canUseTopic = () => true;
  boh.handleItemInsertion(boh2, false, H);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.ok(boh.destroyed && boh2.destroyed, "both gone");
  const tear = [...world.instancesOf(Machinery as any)].length >= 0 && [...world.atoms.values()].find((a: any) => a.type === "/obj/singularity/boh_tear");
  assert.ok(tear, "a tear in reality");
  tear.qdel();

  // ---- the janicart ----
  const cart = world.spawn<any>("/obj/structure/janitorialcart", west);
  const trash = world.spawn<any>("/obj/item/storage/bag/trash", null);
  H.putInHands(trash);
  await cart.attackBy(trash, H);
  assert.ok(cart.mybag === trash && trash.loc === cart, "hung on the cart");
  const borgBag = world.spawn<any>("/obj/item/storage/bag/trash/bluespace/cyborg", null);
  const cart2 = world.spawn<any>("/obj/structure/janitorialcart", west);
  H.putInHands(borgBag);
  chat.length = 0;
  await cart2.attackBy(borgBag, H);
  assert.ok(said("You are unable to fit your") && !cart2.mybag, "a cyborg's won't");

  // ---- the smuggler's satchel ----
  const sat = world.spawn<any>("/obj/item/storage/backpack/satchel/flat", east);
  assert.equal(sat.contents.length, 2, "two pieces of contraband");
  sat.hide(true);
  assert.ok(sat.invisibility === 60 && sat.anchored && sat.iconState === "satchel-flat2" && sat.hasTrait(Trait.TRayVisible), "hidden");
  sat.hide(false);
  assert.ok(!sat.invisibility && !sat.anchored && sat.iconState === "satchel-flat" && !sat.hasTrait(Trait.TRayVisible), "shown");
  assert.equal(world.spawn<any>("/obj/item/storage/backpack/satchel/flat/empty", east).contents.length, 0, "the empty one");

  // ---- the clean toolbox ----
  const tb = world.spawn<any>("/obj/item/storage/toolbox/mechanical/old/clean", here);
  const tc = world.spawn<any>("/obj/item/stack/telecrystal", null);
  tc.amount = 5;
  tc.forceMove(tb);
  tb.calcDamage();
  assert.ok(tb.force === 24 && tb.throwforce === 27, "telecrystals add up");

  // ---- the wallet's flat icon ----
  const wallet = world.spawn<any>("/obj/item/storage/wallet", here);
  world.spawn<any>("/obj/item/card/id", wallet);
  const ex = wallet.getExamineString(H);
  assert.ok(ex.includes("data-overlays=") && ex.includes("wallet_overlay"), `flat icon: ${ex}`);
});
