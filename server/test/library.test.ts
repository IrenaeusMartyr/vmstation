// library machines: scanner, upload to the archive, visitor search, printing, binder, barcode scanner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("library", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const u = world.spawn<any>("/mob/living/carbon/human", t);
  u.toChat = () => {};
  const scanner = world.spawn<any>("/obj/machinery/libraryscanner", t);
  const mgmt = world.spawn<any>("/obj/machinery/computer/bookmanagement", t);
  const pub = world.spawn<any>("/obj/machinery/computer/libraryconsole", t);
  const book = world.spawn<any>("/obj/item/book", t);
  const title = `Test Tome ${Date.now()}`;
  book.title = title; book.name = title; book.content = "# Chapter one";
  u.putInHands(book);
  scanner.attackBy(book, u);
  assert.equal(book.loc, scanner);
  scanner.uiAct(u, "scan");
  assert.equal(scanner.cache, book);
  assert.match(mgmt.uiData().html, /1\. View General Inventory/);
  await mgmt.uiAct(u, "switchscreen", { s: 5 });
  assert.match(mgmt.uiData().html, new RegExp(title));
  await mgmt.uiAct(u, "setauthor", { value: "A. Writer" });
  await mgmt.uiAct(u, "upload", {});
  // the visitor console finds it
  await pub.uiAct(u, "settitle", { value: title });
  await pub.uiAct(u, "search", {});
  assert.match(pub.uiData().html, /A\. Writer/);
  const id = pub.results.rows[0].id;
  const before = t.contents.filter((a: any) => a.isType("/obj/item/book")).length;
  await mgmt.uiAct(u, "targetid", { id });
  assert.equal(t.contents.filter((a: any) => a.isType("/obj/item/book")).length, before + 1, "printed a book");
  // newscaster post makes the book club channel
  const { newsNetwork } = await import("../src/game/machinery/newscaster");
  await mgmt.uiAct(u, "newspost", {});
  assert.ok(newsNetwork.channels.some((c: any) => c.name === "Nanotrasen Book Club"));
  // barcode scanner adds books to the inventory
  const bc = world.spawn<any>("/obj/item/barcodescanner", t);
  mgmt.attackBy(bc, u);
  bc.mode = 3;
  const b2 = world.spawn<any>("/obj/item/book", t);
  b2.attackBy(bc, u);
  assert.ok(mgmt.inventory.includes(b2));
  // the binder binds paper into a book
  const binder = world.spawn<any>("/obj/machinery/bookbinder", t);
  const paper = world.spawn<any>("/obj/item/paper", t);
  paper.info = "bound text";
  binder.attackBy(paper, u);
  assert.ok(binder.busy);
});
