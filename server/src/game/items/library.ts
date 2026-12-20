// The library machines, ported from code/modules/library/lib_machines.dm and the barcode scanner
// in lib_items.dm: the visitor console (archive search), the librarian's book inventory management
// console, the book scanner and the book binder. Their windows are the original browse() pages.
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Computer } from "../machinery/computer";
import { Machinery } from "../machinery/machinery";
import type { UIHost } from "../ui";
import { openUI, updateUIs } from "../ui";
import { db } from "../../database/db";
import { SSticker } from "../ticker";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";
import { religion } from "../religion/religion";
import { newsNetwork } from "../machinery/newscaster";
import { Book, Paper } from "./paperwork";
import { addFingerprint } from "../forensics";

/** Milliseconds between prints */
const PRINTER_COOLDOWN = 6000;
const MAX_NAME_LEN = 42;
const SEARCH_CATEGORIES = ["Any", "Fiction", "Non-Fiction", "Adult", "Reference", "Religion"];
const UPLOAD_CATEGORIES = ["Fiction", "Non-Fiction", "Adult", "Reference", "Religion", "Technical"];
const e = escapeHtml;
/** sanitize(): HTML-encoded */
const sanitize = (text: string | null) => e(text ?? "");
/** A number as BYOND prints it, to six significant digits */
const num2text = (n: number) => String(Number(n.toPrecision(6)));

/** a browse() link: data-act is the action, data-p its params */
function link(label: string, act: string, params: Record<string, unknown> = {}) {
  return `<a href='#' data-act='${e(act)}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
}

// ---- the library visitor console (/obj/machinery/computer/libraryconsole) ----
export class LibraryConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/libraryconsole";
  screenstate = 0;
  title = "";
  category = "Any";
  author = "";
  searchPage = 0;
  results: { rows: any[]; count: number } | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  uiData() {
    let dat = "";
    if (this.screenstate === 0) {
      dat += "<h2>Search Settings</h2><br>";
      dat += `${link(`Filter by Title: ${this.title}`, "settitle")}<br>`;
      dat += `${link(`Filter by Category: ${this.category}`, "setcategory")}<br>`;
      dat += `${link(`Filter by Author: ${this.author}`, "setauthor")}<br>`;
      dat += `${link("[Start Search]", "search")}<br>`;
    } else {
      const r = this.results;
      if (!r) dat += "<font color=red><b>ERROR</b>: Unable to contact External Archive. Please contact your system administrator for assistance.</font><br>";
      else {
        dat += "<table><tr><td>AUTHOR</td><td>TITLE</td><td>CATEGORY</td><td>SS<sup>13</sup>BN</td></tr>";
        if (r.count > 20) {
          const pages: string[] = [];
          for (let i = 0; i * 20 < r.count; i++) pages.push(link(i === this.searchPage ? `<b>[${i + 1}]</b>` : `[${i + 1}]`, "bookpagecount", { page: i }));
          dat += `<b>Page: </b>${pages.join(" | ")}`;
        }
        for (const b of r.rows) dat += `<tr><td>${e(b.author)}</td><td>${e(b.title)}</td><td>${e(b.category)}</td><td>${b.id}</td></tr>`;
        dat += "</table><br>";
      }
      dat += `${link("[Go Back]", "back")}<br>`;
    }
    return { html: dat };
  }
  private async refresh() {
    this.results = await db.listBooks(this.author, this.title, this.category, this.searchPage * 20, 20).catch(() => null);
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "settitle": {
        const newtitle = await prompts.text(user, "", "Enter a title to search for:", MAX_MESSAGE_LEN);
        this.title = newtitle ? sanitize(newtitle) : "";
        break;
      }
      case "setcategory": {
        const newcategory = await prompts.choose(user, "Choose a category to search for:", SEARCH_CATEGORIES);
        this.category = newcategory ? sanitize(newcategory) : "Any";
        break;
      }
      case "setauthor": {
        const newauthor = await prompts.text(user, "", "Enter an author to search for:", MAX_MESSAGE_LEN);
        this.author = newauthor ? sanitize(newauthor) : "";
        break;
      }
      // The page stays where it was from the last search
      case "search": this.screenstate = 1; await this.refresh(); break;
      case "bookpagecount": this.searchPage = Math.max(0, Math.floor(Number(params.page) || 0)); await this.refresh(); break;
      case "back": this.screenstate = 0; break;
      default: return false;
    }
    addFingerprint(this, user);
    return true;
  }
}

// ---- the librarian's console (/obj/machinery/computer/bookmanagement) ----
interface Borrow { bookname: string; mobname: string; getdate: number; duedate: number; id: number }
export class BookManagement extends Computer implements UIHost {
  override type = "/obj/machinery/computer/bookmanagement";
  screenstate = 0;
  arcanecheckout = false;
  bufferBook = "";
  bufferMob = "";
  uploadCategory = "Fiction";
  checkouts: Borrow[] = [];
  inventory: Book[] = [];
  checkoutperiod = 5;
  page = 1;
  cooldown = 0;
  archive: any[] | null = null;
  nextBorrow = 1;
  /** The scanner it found for uploads, kept once found */
  scanner: LibraryScanner | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];

  findScanner(range = 9): LibraryScanner | null {
    const t = this.getTurf();
    if (!t) return null;
    for (const a of [...world.instancesOf(LibraryScanner)]) {
      if (a.z === t.z && Math.max(Math.abs(a.x - t.x), Math.abs(a.y - t.y)) <= range) return a;
    }
    return null;
  }

  uiData(user: Mob) {
    const back = `${link("(Return to main menu)", "switchscreen", { s: 0 })}<br>`;
    let dat = "";
    switch (this.screenstate) {
      case 0:
        dat += `${link("1. View General Inventory", "switchscreen", { s: 1 })}<br>`;
        dat += `${link("2. View Checked Out Inventory", "switchscreen", { s: 2 })}<br>`;
        dat += `${link("3. Check out a Book", "switchscreen", { s: 3 })}<br>`;
        dat += `${link("4. Connect to External Archive", "switchscreen", { s: 4 })}<br>`;
        dat += `${link("5. Upload New Title to Archive", "switchscreen", { s: 5 })}<br>`;
        dat += `${link("6. Upload Scanned Title to Newscaster", "switchscreen", { s: 6 })}<br>`;
        dat += `${link("7. Print Corporate Materials", "switchscreen", { s: 7 })}<br>`;
        if (this.emagged) dat += `${link("8. Access the Forbidden Lore Vault", "switchscreen", { s: 8 })}<br>`;
        if (this.arcanecheckout) {
          this.printForbiddenLore(user);
          this.arcanecheckout = false;
        }
        break;
      case 1:
        dat += "<h3>Inventory</h3><br>";
        for (const b of this.inventory) dat += `${e(b.name)} ${link("(Delete)", "delbook", { id: b.id })}<br>`;
        dat += back;
        break;
      case 2:
        dat += "<h3>Checked Out Books</h3><br>";
        for (const b of this.checkouts) {
          const taken = Math.round((world.time - b.getdate) / 60_000);
          const due = (b.duedate - world.time) / 60_000;
          const dueText = due <= 0 ? `<font color=red><b>(OVERDUE)</b> ${num2text(due)}</font>` : String(Math.round(due));
          dat += `"${b.bookname}", Checked out to: ${b.mobname}<br>--- Taken: ${taken} minutes ago, Due: in ${dueText} minutes<br>`;
          dat += `${link("(Check In)", "checkin", { id: b.id })}<br><br>`;
        }
        dat += back;
        break;
      case 3:
        dat += "<h3>Check Out a Book</h3><br>";
        dat += `Book: ${this.bufferBook} ${link("[Edit]", "editbook")}<br>`;
        dat += `Recipient: ${this.bufferMob} ${link("[Edit]", "editmob")}<br>`;
        // The original adds the period's minutes to deciseconds for the due date
        dat += `Checkout Date : ${num2text(world.time / 60_000)}<br>`;
        dat += `Due Date: ${num2text((world.time + this.checkoutperiod * 100) / 60_000)}<br>`;
        dat += `(Checkout Period: ${this.checkoutperiod} minutes) (${link("+", "increasetime")}/${link("-", "decreasetime")})`;
        dat += `${link("(Commit Entry)", "checkout")}<br>`;
        dat += back;
        break;
      case 4: {
        dat += "<h3>External Archive</h3>";
        if (!this.archive) dat += "<font color=red><b>ERROR</b>: Unable to contact External Archive. Please contact your system administrator for assistance.</font>";
        else {
          const pages = Math.max(1, Math.ceil(this.archive.length / 250));
          const p = Math.min(Math.max(1, this.page), pages);
          dat += `${link("(Order book by SS<sup>13</sup>BN)", "orderbyid")}<br><br>`;
          dat += "<table><tr><td>AUTHOR</td><td>TITLE</td><td>CATEGORY</td><td></td></tr>";
          for (const b of this.archive.slice((p - 1) * 250, p * 250)) dat += `<tr><td>${e(b.author)}</td><td>${e(b.title)}</td><td>${e(b.category)}</td><td>${link("[Order]", "targetid", { id: b.id })}</td></tr>`;
          dat += `<tr><td>${link("&lt;&lt;&lt;&lt;", "page", { page: Math.max(1, p - 1) })}</td><td></td><td></td><td>${link("&gt;&gt;&gt;&gt;", "page", { page: Math.min(pages, p + 1) })}</td></tr></table>`;
        }
        dat += `<br>${back}`;
        break;
      }
      case 5: {
        dat += "<h3>Upload a New Title</h3>";
        this.scanner ??= this.findScanner();
        const s = this.scanner;
        if (!s) dat += "<font color=red>No scanner found within wireless network range.</font><br>";
        else if (!s.cache) dat += "<font color=red>No data found in scanner memory.</font><br>";
        else {
          if (!s.cache.author) s.cache.author = "Anonymous";
          dat += "<tt>Data marked for upload...</tt><br>";
          dat += `<tt>Title: </tt>${s.cache.name}<br>`;
          dat += `<tt>Author: </tt>${link(s.cache.author, "setauthor")}<br>`;
          dat += `<tt>Category: </tt>${link(this.uploadCategory, "setcategory")}<br>`;
          dat += `${link("[Upload]", "upload")}<br>`;
        }
        dat += back;
        break;
      }
      case 6: {
        dat += "<h3>Post Title to Newscaster</h3>";
        this.scanner ??= this.findScanner();
        const s = this.scanner;
        if (!s) dat += "<font color=red>No scanner found within wireless network range.</font><br>";
        else if (!s.cache) dat += "<font color=red>No data found in scanner memory.</font><br>";
        else dat += `<tt>Post ${s.cache.name} to station newscasters?</tt>${link("[Post]", "newspost")}<br>`;
        dat += back;
        break;
      }
      case 7:
        dat += "<h3>NTGanda(tm) Universal Printing Module</h3>What would you like to print?<br>";
        dat += `${link("[Bible]", "printbible")}<br>${link("[Poster]", "printposter")}<br>`;
        dat += back;
        break;
      case 8:
        dat += "<h3>Accessing Forbidden Lore Vault v 1.3</h3>";
        dat += "Are you absolutely sure you want to proceed? EldritchRelics Inc. takes no responsibilities for loss of sanity resulting from this action.<p>";
        dat += `${link("Yes.", "arccheckout")}<br>${link("No.", "switchscreen", { s: 0 })}<br>`;
        break;
    }
    return { html: dat };
  }

  override emagAct(_user: Mob | null) {
    if (!this.density || this.emagged) return false;
    this.emagged = true;
    return true;
  }

  printForbiddenLore(user: Mob) {
    if (prob(50)) {
      world.spawn("/obj/item/melee/cultblade/dagger", this.getTurf());
      user.toChat("<span class='warning'>Your sanity barely endures the seconds spent in the vault's browsing window. The only thing to remind you of this when you stop browsing is a sinister dagger sitting on the desk. You don't even remember where it came from...</span>");
    } else {
      world.spawn("/obj/item/clockwork/slab", this.getTurf());
      user.toChat("<span class='warning'>Your sanity barely endures the seconds spent in the vault's browsing window. The only thing to remind you of this when you stop browsing is a strange metal tablet sitting on the desk. You don't even remember where it came from...</span>");
    }
    user.visibleMessage(`${e(user.name)} stares at the blank screen for a few moments, their expression frozen in fear. When they finally awaken from it, they look a lot older.`);
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "page":
        if (this.screenstate === 4) this.page = Math.floor(Number(params.page) || 0);
        break;
      case "switchscreen":
        this.screenstate = Math.min(8, Math.max(0, Math.floor(Number(params.s) || 0)));
        if (this.screenstate === 4 && !this.archive) this.archive = (await db.listBooks("", "", "Any", 0, 100_000).catch(() => null))?.rows ?? null;
        break;
      // The lore comes out when the main menu shows next
      case "arccheckout":
        if (this.emagged) this.arcanecheckout = true;
        this.screenstate = 0;
        break;
      case "increasetime": this.checkoutperiod++; break;
      case "decreasetime": this.checkoutperiod = Math.max(1, this.checkoutperiod - 1); break;
      case "editbook": this.bufferBook = sanitize(await prompts.text(user, "", "Enter the book's title:", MAX_MESSAGE_LEN)).slice(0, MAX_MESSAGE_LEN); break;
      case "editmob": this.bufferMob = sanitize(await prompts.text(user, "", "Enter the recipient's name:", MAX_NAME_LEN)).slice(0, MAX_NAME_LEN); break;
      // Sanitised again on the way in, as the original
      case "checkout":
        this.checkouts.push({ id: this.nextBorrow++, bookname: sanitize(this.bufferBook), mobname: sanitize(this.bufferMob), getdate: world.time, duedate: world.time + this.checkoutperiod * 60_000 });
        break;
      case "checkin": this.checkouts = this.checkouts.filter((b) => b.id !== Number(params.id)); break;
      case "delbook": this.inventory = this.inventory.filter((b) => b.id !== Number(params.id)); break;
      case "setauthor": {
        const newauthor = sanitize(await prompts.text(user, "", "Enter the author's name: ", MAX_MESSAGE_LEN)).slice(0, MAX_MESSAGE_LEN);
        if (newauthor && this.scanner?.cache) this.scanner.cache.author = newauthor;
        break;
      }
      case "setcategory": {
        const newcategory = await prompts.choose(user, "Choose a category: ", UPLOAD_CATEGORIES);
        if (newcategory) this.uploadCategory = newcategory;
        break;
      }
      case "upload": {
        const b = this.scanner?.cache;
        if (!b) break;
        if ((await prompts.choose(user, "Are you certain you wish to upload this title to the Archive?", ["Confirm", "Abort"])) !== "Confirm") break;
        const ok = await db.addBook(b.author, b.name, b.content, this.uploadCategory, user.userkey ?? "", SSticker.roundId).then(() => true, () => false);
        if (!ok) {
          await prompts.alert(user, "Database error encountered uploading to Archive", "", ["Ok"]);
          return true;
        }
        log(LogCategory.Game, `${user.userkey ?? user.name} has uploaded the book titled ${b.name}, ${b.content.length} signs`);
        this.archive = null;
        await prompts.alert(user, "Upload Complete. Uploaded title will be unavailable for printing for a short period", "", ["Ok"]);
        break;
      }
      // The book's name goes in as the article's author
      case "newspost": {
        const b = this.scanner?.cache;
        if (!b) break;
        if (!newsNetwork.channels.some((c) => c.channelName === "Nanotrasen Book Club")) newsNetwork.createChannel("Nanotrasen Book Club", "Library", false);
        newsNetwork.submitArticle(b.content, b.name, "Nanotrasen Book Club");
        await prompts.alert(user, "Upload complete. Your uploaded title is now available on station newscasters.", "", ["Ok"]);
        break;
      }
      case "orderbyid": {
        if (this.cooldown > world.time) {
          this.say("Printer unavailable. Please allow a short time before attempting to print.");
          break;
        }
        const orderid = await prompts.num(user, "", "Enter your order:");
        if (orderid && Number.isInteger(orderid)) await this.printBook(orderid);
        break;
      }
      case "targetid": await this.printBook(Number(params.id)); break;
      case "printbible":
        if (this.cooldown < world.time) {
          const B = world.spawn<Item & { deityName?: string }>("/obj/item/storage/book/bible", this.loc);
          // The chaplain's choice of holy book
          if (religion.bibleIconState && religion.bibleItemState) {
            B.iconState = religion.bibleIconState;
            B.itemState = religion.bibleItemState;
            B.name = religion.bibleName ?? B.name;
            B.deityName = religion.deity ?? B.deityName;
          }
          this.cooldown = world.time + PRINTER_COOLDOWN;
        } else this.say("Printer currently unavailable, please wait a moment.");
        break;
      case "printposter":
        if (this.cooldown < world.time) {
          world.spawn("/obj/item/poster/random_official", this.loc);
          this.cooldown = world.time + PRINTER_COOLDOWN;
        } else this.say("Printer currently unavailable, please wait a moment.");
        break;
      default: return false;
    }
    addFingerprint(this, user);
    return true;
  }

  /** targetid: a book from the archive by its SS13BN */
  async printBook(id: number) {
    if (this.cooldown > world.time) return this.say("Printer unavailable. Please allow a short time before attempting to print.");
    this.cooldown = world.time + PRINTER_COOLDOWN;
    const row = await db.getBook(id).catch(() => null);
    if (!row) return this.say("PRINTER ERROR! Failed to print document (0x0000000F)");
    const b = world.spawn<Book>("/obj/item/book", this.getTurf());
    b.name = `Book: ${row.title}`;
    b.title = row.title;
    b.author = row.author;
    b.content = row.content;
    b.iconState = `book${rand(1, 8)}`;
    this.visibleMessage(`${e(this.name)}'s printer hums as it produces a completely bound book. How did it do that?`);
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof BarcodeScanner) {
      item.computer = this;
      user.toChat(`${e(item.name)}'s associated machine has been set to ${e(this.name)}.`);
      this.audibleMessage(`${e(this.name)} lets out a low, short blip.`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
}

// ---- the book scanner (/obj/machinery/libraryscanner) ----
export class LibraryScanner extends Machinery implements UIHost {
  override type = "/obj/machinery/libraryscanner";
  /** the last scanned book */
  cache: Book | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  uiData() {
    let dat = this.cache ? "<font color=#005500>Data stored in memory.</font><br>" : "No data stored in memory.<br>";
    dat += link("[Scan]", "scan");
    dat += this.cache ? `       ${link("[Clear Memory]", "clear")}<br><br>${link("[Remove Book]", "eject")}` : "<br>";
    return { html: dat };
  }
  uiAct(user: Mob, action: string) {
    if (action === "scan") {
      const B = this.contents.find((c): c is Book => c instanceof Book);
      if (B) this.cache = B;
    } else if (action === "clear") this.cache = null;
    else if (action === "eject") for (const b of this.contents.filter((c) => c instanceof Book)) b.forceMove(this.getTurf());
    else return false;
    addFingerprint(this, user);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof Book) {
      user.transferItemTo(item, this);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override attackHand(user: Mob) {
    user.setMachine(this);
    openUI(user, this);
    return true;
  }
}

// ---- the book binder (/obj/machinery/bookbinder) ----
export class BookBinder extends Machinery {
  override type = "/obj/machinery/bookbinder";
  busy = false;
  override async attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof Paper) {
      this.bindBook(user, item);
      return true;
    }
    if (await this.defaultUnfastenWrench(user, item)) return true;
    return super.attackBy(item, user, params);
  }
  bindBook(user: Mob, p: Paper) {
    if (this.stat) return;
    if (this.busy) {
      user.toChat("<span class='warning'>The book binder is busy. Please wait for completion of previous operation.</span>");
      return;
    }
    if (!user.transferItemTo(p, this)) return;
    user.visibleMessage(`${e(user.name)} loads some paper into ${e(this.name)}.`, `You load some paper into ${e(this.name)}.`);
    this.audibleMessage(`${e(this.name)} begins to hum as it warms up its printing drums.`);
    this.busy = true;
    this.addTimer(() => {
      this.busy = false;
      if (p.destroyed) return;
      if (this.stat) {
        p.forceMove(this.getTurf());
        return;
      }
      this.visibleMessage(`${e(this.name)} whirs as it prints and binds a new book.`);
      const b = world.spawn<Book>("/obj/item/book", this.getTurf());
      b.content = p.info;
      b.name = `Print Job #${rand(100, 999)}`;
      b.iconState = `book${rand(1, 7)}`;
      p.qdel();
    }, rand(200, 400) * 100);
  }
}

// ---- the barcode scanner (/obj/item/barcodescanner) ----
const SCAN_MODES = ["Scan book to local buffer.", "Scan book to local buffer and set associated computer buffer to match.",
  "Scan book to local buffer, attempt to check in scanned book.", "Scan book to local buffer, attempt to add book to general inventory."];
export class BarcodeScanner extends Item {
  override type = "/obj/item/barcodescanner";
  computer: BookManagement | null = null;
  book: Book | null = null;
  mode = 0;
  override attackSelf(user: Mob) {
    this.mode = (this.mode + 1) % 4;
    user.toChat(`${e(this.name)} Status Display:`);
    user.toChat(` - Mode ${this.mode} : ${SCAN_MODES[this.mode]}`);
    user.toChat(this.computer ? "<font color=green>Computer has been associated with this unit.</font>" : "<font color=red>No associated computer found. Only local scans will function properly.</font>");
    user.toChat("\n");
  }
}

// book/attackby(barcodescanner): what the scanner does to a book
world.events.on("bookScanned", (book: Book, scanner: BarcodeScanner, user: Mob) => {
  if (!scanner.computer) return user.toChat(`${e(scanner.name)}'s screen flashes: 'No associated computer found!'`);
  scanner.book = book;
  const c = scanner.computer;
  if (scanner.mode === 0) user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer.'`);
  else if (scanner.mode === 1) {
    c.bufferBook = book.name;
    user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer. Book title stored in associated computer buffer.'`);
  } else if (scanner.mode === 2) {
    const b = c.checkouts.find((x) => x.bookname === book.name);
    if (b) {
      c.checkouts = c.checkouts.filter((x) => x !== b);
      user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer. Book has been checked in.'`);
    } else user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer. No active check-out record found for current title.'`);
  } else {
    if (c.inventory.includes(book)) return user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer. Title already present in inventory, aborting to avoid duplicate entry.'`);
    c.inventory.push(book);
    user.toChat(`${e(scanner.name)}'s screen flashes: 'Book stored in buffer. Title added to general inventory.'`);
  }
  updateUIs(c);
});

registerType("/obj/machinery/computer/libraryconsole", LibraryConsole);
registerType("/obj/machinery/computer/bookmanagement", BookManagement);
registerType("/obj/machinery/libraryscanner", LibraryScanner);
registerType("/obj/machinery/bookbinder", BookBinder);
registerType("/obj/item/barcodescanner", BarcodeScanner);
