// library machines: scanner, upload to the archive, visitor search, printing, binder, barcode scanner
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("library", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  const texts: (string | null)[] = [];
  prompts.text = async () => texts.shift() ?? null;
  prompts.choose = async (_u: any, _t: string, o: string[]) => (o.includes("Confirm") ? "Confirm" : o[0]);
  prompts.alert = async () => "Ok";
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
  assert.match(mgmt.uiData(u).html, /1\. View General Inventory/);
  await mgmt.uiAct(u, "switchscreen", { s: 5 });
  assert.match(mgmt.uiData(u).html, new RegExp(title));
  texts.push("A. Writer");
  await mgmt.uiAct(u, "setauthor", {});
  await mgmt.uiAct(u, "upload", {});
  // the visitor console finds it
  texts.push(title);
  await pub.uiAct(u, "settitle", {});
  await pub.uiAct(u, "search", {});
  assert.match(pub.uiData().html, /A\. Writer/);
  const id = pub.results.rows[0].id;
  const before = t.contents.filter((a: any) => a.isType("/obj/item/book")).length;
  await mgmt.uiAct(u, "targetid", { id });
  assert.equal(t.contents.filter((a: any) => a.isType("/obj/item/book")).length, before + 1, "printed a book");
  // Six seconds before the printer's ready again
  const said: string[] = [];
  mgmt.say = (m: string) => said.push(m);
  await mgmt.uiAct(u, "targetid", { id });
  assert.deepEqual(said, ["Printer unavailable. Please allow a short time before attempting to print."]);
  mgmt.cooldown = world.time - 100;

  // Checking a book out: sanitised twice on the way in
  texts.push("Tom & Jerry", "Reader");
  await mgmt.uiAct(u, "editbook", {});
  await mgmt.uiAct(u, "editmob", {});
  assert.equal(mgmt.bufferBook, "Tom &amp; Jerry");
  await mgmt.uiAct(u, "checkout", {});
  assert.equal(mgmt.checkouts[0].bookname, "Tom &amp;amp; Jerry");
  await mgmt.uiAct(u, "switchscreen", { s: 2 });
  assert.match(mgmt.uiData(u).html, /Checked out to: Reader/);

  // The forbidden lore, once emagged, on the next look at the main menu
  mgmt.emagAct(u);
  await mgmt.uiAct(u, "arccheckout", {});
  assert.ok(mgmt.arcanecheckout);
  mgmt.uiData(u);
  assert.ok(!mgmt.arcanecheckout);
  assert.ok(t.contents.some((a: any) => a.isType("/obj/item/melee/cultblade/dagger") || a.isType("/obj/item/clockwork/slab")));
  // newscaster post makes the book club channel
  const { newsNetwork } = await import("../src/game/machinery/newscaster");
  await mgmt.uiAct(u, "newspost", {});
  const club = newsNetwork.channels.find((c: any) => c.channelName === "Nanotrasen Book Club") as any;
  assert.ok(club);
  assert.equal(club.messages.at(-1).author, title, "the book's name as the author");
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
  u.putInHands(paper);
  await binder.attackBy(paper, u);
  assert.ok(binder.busy);
});
