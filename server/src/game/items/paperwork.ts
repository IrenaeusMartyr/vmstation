// Paperwork, refactored (feature list: "the current writing system sucks").
// Paper is a tiny markdown document now: bold, italics, headers, a couple of fonts and sizes, signatures,
// and stamps that go exactly where you click on the page. books + the library computer live here too
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { FIRE_PROOF, ON_FIRE } from "../../engine/obj";
import { stars } from "../speech";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { addFingerprint } from "../forensics";
import { MAX_NAME_LEN } from "../mobs/naming";
import { prob, strippedInput } from "../util";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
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

/** Strips anything that isn't our tiny markdown dialect. No raw html allowed on paper, graffiti artists */
export function cleanPaperText(s: string) {
  return s.replace(/<[^>]*>/g, "").slice(0, MAX_LEN);
}

export class Paper extends Item implements UIHost {
  override type = "/obj/item/paper";
  /** The text, in markdown (+ {font=...}{size=...} tags, see the client paper renderer) */
  info = "";
  stamps: Stamp[] = [];
  /** Who signed it, for the record */
  signatures: string[] = [];
  /** An April Fools honker from the paper bin: it honks when read on April Fools */
  rigged = false;
  private spamFlag = false;
  uiKind = "paper";
  uiSize: [number, number] = [520, 640];

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  /** clearpaper(): the ink washed away */
  clearPaper(): void {
    this.info = "";
    this.stamps = [];
    this.signatures = [];
    this.updateIcon();
  }

  override updateIconState() {
    if (this.isType("/obj/item/paper/carbon")) return;
    if (this.resistanceFlags & ON_FIRE) this.iconState = "paper_onfire";
    else this.iconState = this.info.trim() ? "paper_words" : "paper";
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
      // Those who can't read see it starred out
      info: user.isLiterate() ? this.info : stars(this.info),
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
        log(LogCategory.Game, `${user.userkey} wrote on ${this.name}: ${text.slice(0, 200).replace(/\n/g, " ")}`);
        this.updateIcon();
        return true;
      }
      case "stamp": {
        if (!(held instanceof RubberStamp)) return false;
        const x = Math.max(0, Math.min(100, Number(params.x) || 50));
        const y = Math.max(0, Math.min(100, Number(params.y) || 50));
        this.stamps.push({ state: `paper_${held.iconState}`, x, y, rot: Math.round(Math.random() * 30 - 15) });
        user.toChat(`<span class='notice'>You stamp the paper with ${escapeHtml(held.name)}.</span>`);
        this.updateIcon();
        return true;
      }
    }
    return false;
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
    // Only rigged on April Fools (paperbin.ts), and the day doesn't change mid-round
    if (this.rigged && !this.spamFlag) {
      this.spamFlag = true;
      this.loc?.playSound("sound/items/bikehorn.ogg", 50, true);
      this.addTimer(() => (this.spamFlag = false), 20);
    }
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
    // Read on examining, from next to it (or as a ghost)
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) openUI(user, this);
    else l.push("<span class='warning'>You're too far away to read it!</span>");
    l.push(`<span class='notice'>Alt-click ${escapeHtml(this.name)} to fold it into a paper plane.</span>`);
    return l;
  }
  /** AltClick() (paperplane.dm): folded into a plane, by items/paperplane.ts */
  override altClick(user: Mob) {
    world.events.emit("foldPaper", this, user);
    return true;
  }
  /** fire_act(): it catches, and the writing is scorched */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    super.fireAct(exposedTemperature, exposedVolume);
    if (!(this.resistanceFlags & FIRE_PROOF)) {
      this.iconState = "paper_onfire";
      this.info = stars(this.info);
    }
  }
  override extinguish() {
    super.extinguish();
    this.updateIcon();
  }
}

export class RubberStamp extends Item {
  override type = "/obj/item/stamp";
}

/** books! Written by players, saved to the library database, printed again next round */
const IOU = "There once was a book from Nantucket<br>But the database failed us, so f*$! it.<br>I tried to be good to you<br>Now this is an I.O.U<br>If you're feeling entitled, well, stuff it!<br><br><font color='gray'>~</font>";
export class Book extends Item implements UIHost {
  override type = "/obj/item/book";
  override initialize() {
    super.initialize();
    // A random book is a placeholder for a few real ones from the archive
    if (this.isType("/obj/item/book/random")) {
      const v = resolvedVars(this.type) as { amount?: number; category?: string | null };
      const t = this.loc;
      this.addTimer(() => this.qdel(), 0);
      void db.listBooks("", "", v.category ?? "Any", 0, 100_000).then(async (res) => {
        if (!t) return;
        if (!res?.rows.length) {
          const p = world.spawn<Item & { info?: string }>("/obj/item/paper", t);
          p.info = IOU;
          return;
        }
        for (let i = 0; i < Number(v.amount ?? 1); i++) {
          const row = res.rows[Math.floor(Math.random() * res.rows.length)];
          const full = row.content ? row : await db.getBook(row.id).catch(() => null);
          if (!full) continue;
          const b = world.spawn<Book>("/obj/item/book", t);
          b.title = full.title;
          b.author = full.author;
          b.content = full.content;
          b.name = `Book: ${full.title}`;
        }
      }).catch(() => {});
    }
  }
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
  override attackBy(item: Item, user: Mob) {
    // the library's barcode scanner (game/items/library.ts)
    if (item.isType("/obj/item/barcodescanner")) {
      world.events.emit("bookScanned", this, item, user);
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

/** The manual bookcases' stock (lib_items.dm) */
const MANUAL_SHELVES: Record<string, string[]> = {
  "/obj/structure/bookcase/manuals/medical": ["/obj/item/book/manual/wiki/medical_cloning"],
  "/obj/structure/bookcase/manuals/engineering": ["/obj/item/book/manual/wiki/engineering_construction", "/obj/item/book/manual/wiki/engineering_hacking", "/obj/item/book/manual/wiki/engineering_guide", "/obj/item/book/manual/wiki/engineering_singulo_tesla", "/obj/item/book/manual/wiki/robotics_cyborgs"],
  "/obj/structure/bookcase/manuals/research_and_development": ["/obj/item/book/manual/wiki/research_and_development"],
};
export class Bookcase extends Structure {
  override type = "/obj/structure/bookcase";
  override initialize() {
    super.initialize();
    for (const [path, books] of Object.entries(MANUAL_SHELVES)) if (this.isType(path)) for (const b of books) if (typeExists(b)) world.spawn(b, this);
    if (this.isType("/obj/structure/bookcase/random")) void this.fillRandom();
    this.updateIcon();
  }
  /** Mapped bookcases take in the books left on their tile */
  lateInitialize() {
    for (const b of [...(this.getTurf()?.contents ?? [])]) if (b instanceof Book) b.forceMove(this);
    this.updateIcon();
  }
  /** create_random_books(): a couple of books from the library archive, or an apology */
  async fillRandom() {
    const v = resolvedVars(this.type) as { bookCount?: number; category?: string | null; refBookProb?: number };
    let count = Number(v.bookCount ?? 2) + [-1, -1, 0, 1, 1][Math.floor(Math.random() * 5)];
    // Reference shelves get the odd manual too
    if (this.isType("/obj/structure/bookcase/random/reference")) while (count > 0 && Math.random() * 100 < Number(v.refBookProb ?? 20)) {
      count--;
      if (typeExists("/obj/item/book/manual/random")) world.spawn("/obj/item/book/manual/random", this);
    }
    if (count < 1) return this.updateIcon();
    const res = await db.listBooks("", "", v.category ?? "Any", 0, 100_000).catch(() => null);
    if (this.destroyed) return;
    if (!res?.rows.length) {
      if (Math.random() < 0.05) {
        const p = world.spawn<Item & { info?: string }>("/obj/item/paper", this);
        p.info = IOU;
      }
      return this.updateIcon();
    }
    for (let i = 0; i < count; i++) {
      const row = res.rows[Math.floor(Math.random() * res.rows.length)];
      const full = row.content ? row : await db.getBook(row.id).catch(() => null);
      if (!full || this.destroyed) continue;
      const b = world.spawn<Book>("/obj/item/book", this);
      b.title = full.title;
      b.author = full.author;
      b.content = full.content;
      b.name = `Book: ${full.title}`;
    }
    this.updateIcon();
  }
  override updateIconState() {
    if (this.isType("/obj/structure/bookcase")) this.iconState = `book-${Math.min(5, this.contents.filter((c) => c instanceof Item).length)}`;
  }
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

/** The library computer: search the archive (database), print books, upload a held book */
/** The station manuals. The original opened the tg wiki in a browser popup, we open our own /wiki in an in-game window */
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

/** The paper the verb works on: one held */
const heldPaper = (m: Mob | null | undefined): Paper | null => (m?.held.find((I): I is Paper => I instanceof Paper) ?? null);
addVerb({
  name: "rename_paper",
  label: "Rename paper",
  category: "Object",
  available: (p) => heldPaper(p.mob) !== null,
  run: async (p) => {
    const user = p.mob;
    const P = heldPaper(user);
    if (!user || !P || user.incapacitated() || !user.isLiterate()) return;
    if (user instanceof Human && user.hasTrait(Trait.Clumsy) && prob(25)) {
      user.toChat("<span class='warning'>You cut yourself on the paper! Ahhhh! Ahhhhh!</span>");
      user.damageoverlaytemp = 9001;
      user.updateDamageHud();
      return;
    }
    const nName = strippedInput(await prompts.text(user, "Paper Labelling", "What would you like to label the paper?", MAX_NAME_LEN), MAX_NAME_LEN);
    if (P.loc === user && user.stat === Stat.Conscious) P.name = `paper${nName ? `- '${nName}'` : ""}`;
    addFingerprint(P, user);
  },
});
registerType("/obj/item/book/manual/wiki", WikiManual);
registerType("/obj/item/stamp", RubberStamp);
registerType("/obj/item/book", Book);
registerType("/obj/structure/bookcase", Bookcase);
void ({} as Atom);
