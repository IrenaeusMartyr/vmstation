// paperwork, refactored (feature list: "the current writing system sucks").
// paper is a tiny markdown document now: bold, italics, headers, a couple of fonts and sizes, signatures,
// and stamps that go exactly where you click on the page. books + the library computer live here too
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { Computer } from "../machinery/computer";
import { Structure } from "../objects/structures";
import type { UIHost } from "../ui";
import { openUI, updateUIs, registerUI } from "../ui";
import { db } from "../../database/db";
import { SSticker } from "../ticker";
import { log, LogCategory } from "../../log";

const MAX_LEN = 6000;

export interface Stamp {
  state: string; // paper_stamp-cap etc
  x: number; // 0-100 % across the page
  y: number; // 0-100 % down the page
  rot: number;
}

/** strips anything that isn't our tiny markdown dialect. no raw html allowed on paper, sorry graffiti artists */
export function cleanPaperText(s: string) {
  return s.replace(/<[^>]*>/g, "").slice(0, MAX_LEN);
}

export class Paper extends Item implements UIHost {
  override type = "/obj/item/paper";
  /** the text, in markdown (+ {font=...}{size=...} tags, see the client paper renderer) */
  info = "";
  stamps: Stamp[] = [];
  /** who signed it, for the record */
  signatures: string[] = [];
  uiKind = "paper";
  uiSize: [number, number] = [520, 640];

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  override updateIconState() {
    if (this.isType("/obj/item/paper/carbon")) return;
    this.iconState = this.info.trim() ? "paper_words" : "paper";
  }
  override buildOverlays(): Overlay[] {
    return this.stamps.slice(0, 4).map((s, i) => ({ icon: "icons/obj/bureaucracy", state: s.state, layer: 0.1 + i * 0.01 }));
  }

  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this) || user.isType("/mob/dead");
  }

  uiData(user: Mob) {
    const held = user.getActiveHeld();
    return {
      name: this.name,
      info: this.info,
      stamps: this.stamps,
      canWrite: !!held && held.isType("/obj/item/pen") && user.holds(this) || user.adjacent(this) && !!held?.isType("/obj/item/pen"),
      stamp: held instanceof RubberStamp ? `paper_${held.iconState}` : null,
      signName: user instanceof Human ? user.realName : user.name,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const held = user.getActiveHeld();
    switch (action) {
      case "save": {
        if (!held?.isType("/obj/item/pen")) return false;
        const text = cleanPaperText(String(params.text ?? ""));
        this.info = text;
        log(LogCategory.Game, `${user.ckey} wrote on ${this.name}: ${text.slice(0, 200).replace(/\n/g, " ")}`);
        this.updateIcon();
        return true;
      }
      case "stamp": {
        if (!(held instanceof RubberStamp)) return false;
        const x = Math.max(0, Math.min(100, Number(params.x) || 50));
        const y = Math.max(0, Math.min(100, Number(params.y) || 50));
        this.stamps.push({ state: `paper_${held.iconState}`, x, y, rot: Math.round(Math.random() * 30 - 15) });
        this.playSound("sound/items/stamp.ogg", 30, true);
        user.toChat(`<span class='notice'>You stamp the paper with ${escapeHtml(held.name)}.</span>`);
        this.updateIcon();
        return true;
      }
      case "rename": {
        if (!held?.isType("/obj/item/pen")) return false;
        const n = String(params.name ?? "").replace(/[<>]/g, "").slice(0, 40).trim();
        if (n) this.name = `paper - '${n}'`;
        return true;
      }
    }
    return false;
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen") || item instanceof RubberStamp) {
      openUI(user, this);
      return true;
    }
    if (item.heat > 0) {
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} burns ${escapeHtml(this.name)}!</span>`);
      world.spawn("/obj/effect/decal/cleanable/ash", this.getTurf());
      this.qdel();
      return true;
    }
    return false;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Use it in your hand (or with a pen) to read it.</span>");
    return l;
  }
  override fireAct() {
    this.qdel();
  }
}

export class RubberStamp extends Item {
  override type = "/obj/item/stamp";
}

/** books! written by players, saved to the library database, printed again next round */
export class Book extends Item implements UIHost {
  override type = "/obj/item/book";
  title = "";
  author = "";
  content = "";
  uiKind = "book";
  uiSize: [number, number] = [520, 640];
  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this);
  }
  uiData() {
    return { title: this.title || this.name, author: this.author, content: this.content };
  }
  uiAct() {
    return false;
  }
  override attackSelf(user: Mob) {
    if (!this.content) {
      user.toChat("<span class='notice'>This book is completely blank!</span>");
      return;
    }
    openUI(user, this);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} opens a book titled "${escapeHtml(this.title || this.name)}" and begins reading intently.</span>`);
  }
  /** binding paper into a book: use paper on a blank book (the original used a binder machine, this is it too) */
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Paper && !this.content) {
      this.content = item.info;
      this.author = user instanceof Human ? user.realName : user.name;
      user.unequip(item);
      item.qdel();
      user.toChat("<span class='notice'>You bind the paper into the book.</span>");
      return true;
    }
    if (item.isType("/obj/item/pen")) {
      const self = this;
      user.client?.openWindow({ id: `bookmeta:${this.id}`, kind: "bookmeta", title: "Edit book", width: 320, height: 200, data: { id: self.id, title: self.title, author: self.author } });
      return true;
    }
    return false;
  }
}

registerUI("bookmeta", (p, action, params) => {
  const b = world.get(Number(params.id));
  if (!(b instanceof Book) || !p.mob?.holds(b) || action !== "save") return;
  b.title = String(params.title ?? "").replace(/[<>]/g, "").slice(0, 60);
  b.author = String(params.author ?? "").replace(/[<>]/g, "").slice(0, 40);
  b.name = b.title || "book";
});

export class Bookcase extends Structure {
  override type = "/obj/structure/bookcase";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Book) {
      user.transferItemTo(item, this);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    const books = this.contents.filter((c) => c instanceof Book) as Book[];
    if (!books.length) return false;
    user.client?.openWindow({ id: `picker:bookcase${this.id}`, kind: "picker", title: "Bookcase", width: 300, height: 360, data: { ui: "bookcase", action: "take", arg: "id", extra: { shelf: this.id }, options: books.map((b) => ({ id: String(b.id), name: b.name })) } });
    return true;
  }
}
registerUI("bookcase", (p, action, params) => {
  const shelf = world.get(Number(params.shelf));
  const book = world.get(Number(params.id));
  if (!(shelf instanceof Bookcase) || !(book instanceof Book) || book.loc !== shelf || !p.mob?.adjacent(shelf)) return;
  book.forceMove(shelf.getTurf());
  p.mob.putInHands(book);
});

/** the library computer: search the archive (database), print books, upload a held book */
export class LibraryComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/libraryconsole";
  results: { id: number; title: string; author: string; category: string }[] = [];
  uiKind = "library";
  uiSize: [number, number] = [520, 520];
  uiData() {
    return { results: this.results };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "search") {
      this.results = (await db.searchBooks(String(params.q ?? "").slice(0, 60))).map((b: any) => ({ id: b.id, title: b.title, author: b.author, category: b.category }));
      updateUIs(this);
      return true;
    }
    if (action === "print") {
      const row = await db.getBook(Number(params.id));
      if (!row) return false;
      const b = world.spawn<Book>("/obj/item/book", this.getTurf());
      b.title = row.title;
      b.author = row.author;
      b.content = row.content;
      b.name = row.title;
      this.say("Printing complete.");
      return true;
    }
    if (action === "upload") {
      const held = user.getActiveHeld();
      if (!(held instanceof Book) || !held.content) {
        user.toChat("<span class='warning'>Hold a written book in your hand to upload it.</span>");
        return false;
      }
      await db.addBook(held.author || "Anonymous", held.title || "Untitled", held.content, String(params.category ?? "Any"), user.ckey ?? "", SSticker.roundId);
      this.say("Upload complete. Your book has been added to the archive.");
      log(LogCategory.Game, `${user.ckey} uploaded book "${held.title}"`);
      return true;
    }
    return false;
  }
}

/** the station manuals. the original opened the tg wiki in a browser popup, we open our own /wiki in an in-game window */
export class WikiManual extends Book {
  override type = "/obj/item/book/manual/wiki";
  pageLink = "";
  override attackSelf(user: Mob) {
    if (!this.pageLink) return super.attackSelf(user);
    const [page, hash] = this.pageLink.split("#");
    user.client?.openWindow({ id: `wiki:${this.id}`, kind: "iframe", title: this.title || this.name, width: 820, height: 640, data: { url: `/wiki/${encodeURIComponent(page)}${hash ? `#${encodeURIComponent(hash)}` : ""}` } });
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} opens ${escapeHtml(this.name)} and begins reading intently.</span>`);
  }
}

registerType("/obj/item/paper", Paper);
registerType("/obj/item/book/manual/wiki", WikiManual);
registerType("/obj/item/stamp", RubberStamp);
registerType("/obj/item/book", Book);
registerType("/obj/structure/bookcase", Bookcase);
registerType("/obj/machinery/computer/libraryconsole", LibraryComputer);
void ({} as Atom);
