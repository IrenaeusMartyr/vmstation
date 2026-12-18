// Paperwork, refactored (feature list: "the current writing system sucks").
// Paper is a tiny markdown document now: bold, italics, headers, a couple of fonts and sizes, signatures,
// and stamps that go exactly where you click on the page. books + the library computer live here too
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { FIRE_PROOF, ON_FIRE } from "../../engine/obj";
import { MAX_MESSAGE_LEN } from "../speech";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { addFingerprint } from "../forensics";
import { MAX_NAME_LEN } from "../mobs/naming";
import { htmlDecode, pThem, pick, prob, rand, rejectBadText, sanitize, strippedInput, theName } from "../util";
import { addMoodEvent } from "../mood";
import { Living } from "../mobs/living";
import { Stack } from "./items";
import { Storage } from "./storage";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { Structure } from "../objects/structures";
import type { UIHost } from "../ui";
import { openUI, registerUI, updateUIs } from "../ui";
import { distance } from "../../engine/movable";
import { keyName } from "../investigate";
import { addToField, isCrayon, limitFields, rewritten, starsOnPaper, writesOnPaper, written } from "./paper_ink";
import { db } from "../../database/db";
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

/** Each heading level's markdown */
const HEADINGS: Record<string, string> = { h1: "# ", h2: "# ", h3: "## ", h4: "### ", h5: "### ", h6: "### " };

/**
 * The original's papers are HTML, and here a paper is the markdown the paper window renders (the client's
 * renderPaper(), which escapes any HTML). What the game itself puts on paper comes through here: the preset papers,
 * transcripts, records and the like, never what a player writes. Bold, italics, underlining, centring, headings,
 * rules, list items and coloured text carry over; other tags only break the line or go
 */
export function paperFromHtml(html: string): string {
  // What closes each open <font> or <span>: coloured ink, or nothing
  const closers: string[] = [];
  let out = "";
  for (const token of html.replace(/<!--[\s\S]*?-->/g, "").split(/(<[^>]*>)/)) {
    const tag = /^<(\/?)([a-z][a-z0-9]*)([^>]*)>$/i.exec(token);
    if (!tag) {
      // Text: HTML's newlines are only spaces, and a literal asterisk mustn't turn into markup
      out += htmlDecode(token.replace(/\s*\n\s*/g, " ")).replace(/\*/g, "\u2217");
      continue;
    }
    const [, close, name, attrs] = tag;
    const t = name.toLowerCase();
    if (t === "b" || t === "strong") out += "**";
    else if (t === "i" || t === "em") out += "*";
    else if (t === "u") out += "__";
    else if (t === "center") out += close ? "{/center}" : "{center}";
    else if (t in HEADINGS) out += close ? "\n" : `\n${HEADINGS[t]}`;
    else if (t === "br") out += "\n";
    else if (t === "hr") out += "\n---\n";
    else if (t === "li") out += close ? "" : "\n- ";
    else if (t === "p" || t === "div" || t === "tr" || t === "ul" || t === "ol" || t === "table") out += "\n";
    else if (t === "td" || t === "th") out += close ? "" : " ";
    else if (t === "font" || t === "span") {
      if (close) out += closers.pop() ?? "";
      else {
        const colour = /color\s*[=:]\s*['"]?\s*(#?\w+)/i.exec(attrs)?.[1] ?? null;
        closers.push(colour ? "{/ink}" : "");
        if (colour) out += `{ink=${colour};Verdana}`;
      }
    }
  }
  out += closers.reverse().join("");
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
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
    // What the type or the map wrote on it is the original's HTML
    if (/<[a-z/!]/i.test(this.info)) this.info = paperFromHtml(this.info);
    this.pixelY = rand(-8, 8);
    this.pixelX = rand(-9, 9);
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
    return user.holds(this) || user.adjacent(this) || user.isType("/mob/dead") || user.isType("/mob/living/silicon");
  }

  /** attack_ai(): silicons read what they look at, starred out unless they look from right next to it */
  override attackAI(user: Mob): boolean {
    openUI(user, this);
    return true;
  }

  /** Those who can't read see it starred out, and silicons looking from afar */
  private readableBy(user: Mob): boolean {
    if (user.isType("/mob/living/silicon")) return distance(this, user.eye ?? user) < 2;
    return user.isLiterate();
  }

  /** With a pen or a crayon in hand, next to it, able to read and write, and it isn't on fire */
  private canWrite(user: Mob): boolean {
    return !(this.resistanceFlags & ON_FIRE) && writesOnPaper(user.getActiveHeld()) && user.isLiterate() && !user.isBlind() && (user.holds(this) || user.adjacent(this));
  }

  /** log_paper(), and the words show on the sheet */
  private changeInfo(user: Mob, info: string, wrote: string) {
    this.info = limitFields(info).slice(0, MAX_LEN);
    log(LogCategory.Game, `${keyName(user)} writing to paper ${wrote.slice(0, 200).replace(/\n/g, " ")}`);
    this.updateIcon();
  }

  uiData(user: Mob) {
    const held = user.getActiveHeld();
    return {
      name: this.name,
      info: this.readableBy(user) ? this.info : starsOnPaper(this.info),
      stamps: this.stamps,
      canWrite: this.canWrite(user),
      // A crayon's only good for adding to what is there
      crayon: isCrayon(held),
      stamp: held instanceof RubberStamp ? `paper_${held.iconState}` : null,
      signName: user instanceof Human ? user.realName : user.name,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const held = user.getActiveHeld();
    switch (action) {
      case "save": {
        if (!this.canWrite(user) || !writesOnPaper(held)) return false;
        const text = cleanPaperText(String(params.text ?? ""));
        if (isCrayon(held)) this.changeInfo(user, this.info + written(text, held, user.realName || user.name), text);
        else this.changeInfo(user, rewritten(this.info, text, held, user.realName || user.name), text);
        return true;
      }
      case "field": return this.writeInField(user, Number(params.field));
      case "stamp": {
        if (!(held instanceof RubberStamp)) return false;
        const x = Math.max(0, Math.min(100, Number(params.x) || 50));
        const y = Math.max(0, Math.min(100, Number(params.y) || 50));
        this.stamps.push({ state: `paper_${held.iconState}`, x, y, rot: Math.round(Math.random() * 30 - 15) });
        user.toChat("<span class='notice'>You stamp the paper with your rubber stamp.</span>");
        this.updateIcon();
        return true;
      }
    }
    return false;
  }

  /** Topic(write): a field is filled in without touching the rest */
  private async writeInField(user: Mob, field: number): Promise<boolean> {
    if (!Number.isInteger(field) || field < 0 || !this.canWrite(user)) return false;
    const tool = user.getActiveHeld();
    const text = cleanPaperText((await prompts.text(user, "Write", "Enter what you want to write:", MAX_MESSAGE_LEN)) ?? "");
    if (!text || !this.canWrite(user) || user.getActiveHeld() !== tool || !writesOnPaper(tool)) return false;
    const info = addToField(this.info, field, written(text, tool, user.realName || user.name));
    if (info === null) return false;
    this.changeInfo(user, info, text);
    updateUIs(this);
    return true;
  }

  /** attack(): aimed at the mouth, it wipes off lipstick (cosmetics.dm) */
  override async attack(M: Mob, user: Mob) {
    if (user.zoneSelected !== "mouth") return super.attack(M, user);
    if (!(M instanceof Human)) return;
    const name = escapeHtml(M.name), sheet = theName(escapeHtml(this.name));
    if (M === user) user.toChat(`<span class='notice'>You wipe off the lipstick with ${sheet}.</span>`);
    else {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} begins to wipe ${name}'s lipstick off with ${sheet}.</span>`, `<span class='notice'>You begin to wipe off ${name}'s lipstick...</span>`);
      if (!(await user.doAfter(10, M))) return;
      user.visibleMessage(`${escapeHtml(user.name)} wipes ${name}'s lipstick off with ${sheet}.`, `<span class='notice'>You wipe off ${name}'s lipstick.</span>`);
    }
    M.lipStyle = null;
    M.updateIcon();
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
    if (this.resistanceFlags & ON_FIRE || user.isBlind()) return false;
    if (writesOnPaper(item)) {
      if (user.isLiterate()) openUI(user, this);
      else user.toChat("<span class='warning'>You don't know how to read or write!</span>");
      return true;
    }
    if (item instanceof RubberStamp) {
      openUI(user, this);
      return true;
    }
    if (item.isHot()) {
      this.light(item, user);
      return true;
    }
    addFingerprint(this, user);
    return false;
  }
  /** Set alight with something hot, which the clumsy may miss with */
  private light(P: Item, user: Mob) {
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(10)) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} accidentally ignites ${pThem(user)}self!</span>`, "<span class='userdanger'>You miss the paper and accidentally light yourself on fire!</span>");
      user.dropItem(P);
      user.adjustFireStacks(1);
      user.igniteMob();
      return;
    }
    // to prevent issues as a result of telepathically lighting a paper
    if (!user.adjacent(this)) return;
    user.dropItem(this);
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} lights ${escapeHtml(this.name)} ablaze with ${escapeHtml(P.name)}!</span>`, `<span class='danger'>You light ${escapeHtml(this.name)} on fire!</span>`);
    this.fireAct(0, 0);
    addFingerprint(this, user);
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
      this.info = starsOnPaper(this.info);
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

/** Books (lib_items.dm and random_books.dm). Written by players, saved to the library database, printed again next round */
const IOU = "There once was a book from Nantucket<br>But the database failed us, so f*$! it.<br>I tried to be good to you<br>Now this is an I.O.U<br>If you're feeling entitled, well, stuff it!<br><br><font color='gray'>~</font>";

/** create_random_books(): books from the library archive, or sometimes an apology when there are none to be had */
async function createRandomBooks(amount: number, location: Atom | null, failLoud = false, category: string | null = null): Promise<void> {
  if (!Number.isFinite(amount) || amount < 1 || !location) return;
  const any = await db.listBooks("", "", "Any", 0, 1).catch(() => null);
  if (location.destroyed) return;
  if (!any?.rows.length) {
    if (failLoud || prob(5)) world.spawn<Paper>("/obj/item/paper", location).info = IOU;
    return;
  }
  if (prob(25)) category = null;
  const rows = (await db.listBooks("", "", category ?? "Any", 0, 100_000).catch(() => null))?.rows ?? [];
  for (let i = 0; i < amount && rows.length; i++) {
    const [row] = rows.splice(Math.floor(Math.random() * rows.length), 1);
    const full = row.content ? row : await db.getBook(row.id).catch(() => null);
    if (!full || location.destroyed) continue;
    const B = world.spawn<Book>("/obj/item/book", location);
    B.author = full.author;
    B.title = full.title;
    B.content = full.content;
    B.name = `Book: ${full.title}`;
    B.iconState = `book${rand(1, 8)}`;
  }
}

/** /obj/item/book/manual/random's banned_books; only these three, their subtypes can come up */
const BANNED_BOOKS = new Set(["/obj/item/book/manual/random", "/obj/item/book/manual/nuclear", "/obj/item/book/manual/wiki"]);

export class Book extends Item implements UIHost {
  override type = "/obj/item/book";
  /** dat of the manuals written in code: the page as the original's HTML */
  dat = "";
  /** dat of every other book: what was written or bound into it, in paper's markup */
  content = "";
  /** due_date: game time in deciseconds */
  dueDate = 0;
  /** who wrote the thing; a pen or the library computer changes it, nothing sets it by itself */
  author = "";
  /** unique: not treated as a normal book, it can't be copied or written in */
  unique = false;
  /** the real name of the book */
  title = "";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/book/manual/random")) {
      const newtype = pick(subtypesOf("/obj/item/book/manual").filter((t) => !BANNED_BOOKS.has(t)));
      if (newtype) world.spawn(newtype, this.loc);
      this.qdel(); // INITIALIZE_HINT_QDEL
    } else if (this.isType("/obj/item/book/random")) {
      const v = resolvedVars(this.type) as { amount?: number; category?: string | null };
      void createRandomBooks(Number(v.amount ?? 1), this.loc, true, v.category ?? null);
      this.qdel();
    }
  }

  uiKind = "book";
  uiSize: [number, number] = [520, 640];
  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this);
  }
  uiData(): Record<string, unknown> {
    return { title: this.title, author: this.author, content: this.content, dat: this.dat };
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>) {
    return false;
  }

  /** the reader's side of attack_self(): who sees them reading, and what it does for them */
  protected readBy(user: Mob) {
    user.visibleMessage(`${escapeHtml(user.name)} opens a book titled "${escapeHtml(this.title)}" and begins reading intently.`);
    addMoodEvent(user, "book_nerd", "/datum/mood_event/book_nerd");
  }

  override attackSelf(user: Mob) {
    if (!user.canRead(this)) return;
    if (!this.dat && !this.content) {
      user.toChat("<span class='notice'>This book is completely blank!</span>");
      return;
    }
    openUI(user, this);
    this.readBy(user);
  }

  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isType("/obj/item/pen")) {
      if (user.isBlind()) {
        user.toChat("<span class='warning'> As you are trying to write on the book, you suddenly feel very stupid!</span>");
        return true;
      }
      if (this.unique) {
        user.toChat("<span class='warning'>These pages don't seem to take the ink well! Looks like you can't modify it.</span>");
        return true;
      }
      const literate = user.isLiterate();
      if (!literate) {
        user.toChat(`<span class='notice'>You scribble illegibly on the cover of ${escapeHtml(theName(this.name))}!</span>`);
        return true;
      }
      const canUse = () => user instanceof Living && user.canUseTopic(this, true, literate);
      const choice = await prompts.choose(user, "What would you like to change?", ["Title", "Contents", "Author", "Cancel"]);
      if (!canUse()) return true;
      if (choice === "Title") {
        const newtitle = rejectBadText(strippedInput(await prompts.text(user, "", "Write a new title:", MAX_MESSAGE_LEN)));
        if (!canUse()) return true;
        if ((newtitle?.length ?? 0) > 20) user.toChat("That title won't fit on the cover!");
        else if (!newtitle) user.toChat("That title is invalid.");
        else {
          // kept as typed: this book's words are escaped where they are shown
          this.name = htmlDecode(newtitle);
          this.title = this.name;
        }
      } else if (choice === "Contents") {
        const content = strippedInput(await prompts.text(user, "", "Write your book's contents (HTML NOT allowed):", 8192), 8192);
        if (!canUse()) return true;
        if (!content) user.toChat("The content is invalid.");
        else this.content += htmlDecode(content);
      } else if (choice === "Author") {
        const newauthor = strippedInput(await prompts.text(user, "", "Write the author's name:", MAX_MESSAGE_LEN));
        if (!canUse()) return true;
        if (!newauthor) user.toChat("The name is invalid.");
        else this.author = htmlDecode(newauthor);
      }
      return true;
    }
    // the library's barcode scanner (game/items/library.ts)
    if (I.isType("/obj/item/barcodescanner")) {
      world.events.emit("bookScanned", this, I, user);
      return true;
    }
    if (I.isType("/obj/item/kitchen/knife") || I.isTool("wirecutter")) {
      user.toChat(`<span class='notice'>You begin to carve out ${escapeHtml(this.title)}...</span>`);
      if (await user.doAfter(30, this)) {
        user.toChat(`<span class='notice'>You carve out the pages from ${escapeHtml(this.title)}! You didn't want to read it anyway.</span>`);
        const B = world.spawn<Item & { title: string }>("/obj/item/storage/book", null);
        B.name = this.name;
        B.title = this.title;
        B.iconState = this.iconState;
        if (user.isHolding(this)) {
          this.qdel();
          user.putInHands(B);
        } else {
          B.forceMove(this.dropLocation());
          this.qdel();
        }
      }
      return true;
    }
    return super.attackBy(I, user);
  }
}

/** The manual bookcases' stock (lib_items.dm) */
const MANUAL_SHELVES: Record<string, string[]> = {
  "/obj/structure/bookcase/manuals/medical": ["/obj/item/book/manual/wiki/medical_cloning"],
  "/obj/structure/bookcase/manuals/engineering": ["/obj/item/book/manual/wiki/engineering_construction", "/obj/item/book/manual/wiki/engineering_hacking", "/obj/item/book/manual/wiki/engineering_guide", "/obj/item/book/manual/wiki/engineering_singulo_tesla", "/obj/item/book/manual/wiki/robotics_cyborgs"],
  "/obj/structure/bookcase/manuals/research_and_development": ["/obj/item/book/manual/wiki/research_and_development"],
};
/** allowed_books: the things a bookcase takes */
const ALLOWED_BOOKS = ["/obj/item/book", "/obj/item/spellbook", "/obj/item/storage/book"];

export class Bookcase extends Structure {
  override type = "/obj/structure/bookcase";
  /** 0: a loose frame, 1: bolted down and waiting for its shelf, 2: shelved */
  state = 0;
  /** Initialize(mapload): one placed by a map is built, bolted down and takes in the books on its tile */
  private mapped = false;

  override initialize() {
    super.initialize();
    if (world.mapload) {
      this.mapped = true;
      this.state = 2;
      this.iconState = "book-0";
      this.anchored = true;
    }
    for (const [path, books] of Object.entries(MANUAL_SHELVES)) if (this.isType(path)) for (const b of books) if (typeExists(b)) world.spawn(b, this);
    const random = this.isType("/obj/structure/bookcase/random");
    if (random) void this.fillRandom();
    if (this.mapped || random || this.contents.length) this.updateIcon();
  }
  /** the books a map leaves on a bookcase's tile go on its shelf */
  lateInitialize() {
    if (!this.mapped) return;
    for (const b of [...(this.getTurf()?.contents ?? [])]) if (b instanceof Book) b.forceMove(this);
    this.updateIcon();
  }
  /** /obj/structure/bookcase/random: a couple of books from the library archive, and on the reference shelves the odd manual */
  private async fillRandom() {
    const v = resolvedVars(this.type) as { bookCount?: number; category?: string | null; refBookProb?: number };
    let count = Number(v.bookCount ?? 2);
    if (!count) return;
    count += pick([-1, -1, 0, 1, 1]);
    if (this.isType("/obj/structure/bookcase/random/reference")) while (count > 0 && prob(Number(v.refBookProb ?? 20))) {
      count--;
      world.spawn("/obj/item/book/manual/random", this);
    }
    await createRandomBooks(count, this, false, v.category ?? null);
    if (!this.destroyed) this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.anchored ? "<span class='notice'>It's secured in place with <b>bolts</b>.</span>" : "<span class='notice'>The <i>bolts</i> on the bottom are unsecured.</span>");
    if (this.state === 0) l.push("<span class='notice'>There's a <b>small crack</b> visible on the back panel.</span>");
    else if (this.state === 1) l.push("<span class='notice'>There's space inside for a <i>wooden</i> shelf.</span>");
    else if (this.state === 2) l.push("<span class='notice'>There's a <b>small crack</b> visible on the shelf.</span>");
    return l;
  }

  override updateIconState() {
    this.iconState = `book-${Math.min(5, this.contents.length)}`;
  }

  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (this.state === 0) {
      if (I.isTool("wrench")) {
        if (await I.useTool(this, user, 20, 50)) {
          user.toChat("<span class='notice'>You wrench the frame into place.</span>");
          this.anchored = true;
          this.state = 1;
        }
      }
      if (I.isTool("crowbar")) {
        if (await I.useTool(this, user, 20, 50)) {
          user.toChat("<span class='notice'>You pry the frame apart.</span>");
          this.deconstruct(true);
        }
      }
      return true;
    }
    if (this.state === 1) {
      if (I instanceof Stack && I.isType("/obj/item/stack/sheet/mineral/wood")) {
        if (I.getAmount() >= 2) {
          I.use(2);
          user.toChat("<span class='notice'>You add a shelf.</span>");
          this.state = 2;
          this.iconState = "book-0";
        }
      }
      if (I.isTool("wrench")) {
        I.playToolSound(this, 100);
        user.toChat("<span class='notice'>You unwrench the frame.</span>");
        this.anchored = false;
        this.state = 0;
      }
      return true;
    }
    if (ALLOWED_BOOKS.some((t) => I.isType(t))) {
      if (!user.transferItemTo(I, this)) return true;
      this.updateIcon();
      return true;
    }
    if (I instanceof Storage) {
      for (const T of [...I.realLocation().contents]) {
        if (!(T instanceof Item) || !(T.isType("/obj/item/book") || T.isType("/obj/item/spellbook"))) continue;
        T.forceMove(this);
        I.removeFromStorage(T, user);
      }
      user.toChat(`<span class='notice'>You empty ${escapeHtml(theName(I.name))} into ${escapeHtml(theName(this.name))}.</span>`);
      this.updateIcon();
      return true;
    }
    if (I.isType("/obj/item/pen")) {
      if (!user.isLiterate()) {
        user.toChat(`<span class='notice'>You scribble illegibly on the side of ${escapeHtml(theName(this.name))}!</span>`);
        return true;
      }
      const newname = strippedInput(await prompts.text(user, "", "What would you like to title this bookshelf?", MAX_MESSAGE_LEN));
      if (!(user instanceof Living) || !user.canUseTopic(this, true)) return true;
      if (newname) this.name = `bookcase (${sanitize(newname)})`;
      return true;
    }
    if (I.isTool("crowbar")) {
      if (this.contents.length) user.toChat("<span class='warning'>You need to remove the books first!</span>");
      else {
        I.playToolSound(this, 100);
        user.toChat("<span class='notice'>You pry the shelf out.</span>");
        world.spawn("/obj/item/stack/sheet/mineral/wood", this.dropLocation(), { amount: 2 });
        this.state = 1;
        this.iconState = "bookempty";
      }
      return true;
    }
    return super.attackBy(I, user);
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Living) || !this.contents.length) return false;
    const books = this.contents.filter((c): c is Item => c instanceof Item);
    user.client?.openWindow({ id: `picker:bookcase${this.id}`, kind: "picker", title: "Which book would you like to remove from the shelf?", width: 300, height: 360, data: { ui: "bookcase", action: "take", arg: "id", extra: { shelf: this.id }, options: books.map((b) => ({ id: String(b.id), name: b.name })) } });
    return true;
  }

  /** the choice made at attack_hand()'s list of what's on the shelf */
  take(user: Living, choice: Item) {
    if (choice.loc !== this) return;
    if (!user.mobilityItem || user.stat !== Stat.Conscious || user.restrained() || !user.adjacent(this)) return;
    if (user instanceof Human) {
      if (!user.getActiveHeld()) user.putInHands(choice);
    } else choice.forceMove(this.dropLocation());
    this.updateIcon();
  }

  override deconstruct(_disassembled = true) {
    world.spawn("/obj/item/stack/sheet/mineral/wood", this.loc, { amount: 4 });
    for (const B of [...this.contents]) if (B instanceof Book) B.forceMove(this.getTurf());
    this.qdel();
  }
}
registerUI("bookcase", (p, action, params) => {
  const shelf = world.get(Number(params.shelf));
  const choice = world.get(Number(params.id));
  if (action === "take" && shelf instanceof Bookcase && choice instanceof Item && p.mob instanceof Living) shelf.take(p.mob, choice);
});

/** The library computer: search the archive (database), print books, upload a held book */
/** The station manuals. The original opened the tg wiki in a browser popup, we open its page on our own /wiki */
export class WikiManual extends Book {
  override type = "/obj/item/book/manual/wiki";
  pageLink = "";
  override attackSelf(user: Mob) {
    if (!this.pageLink) return super.attackSelf(user);
    if (!user.canRead(this)) return;
    const [page, hash] = this.pageLink.split("#");
    user.client?.send("open:link", { url: `/wiki/${encodeURIComponent(page)}${hash ? `#${encodeURIComponent(hash)}` : ""}` });
    this.readBy(user);
  }
}

/** /obj/item/paper/construction: comes in six colours */
class ConstructionPaper extends Paper {
  override type = "/obj/item/paper/construction";
  override initialize() {
    super.initialize();
    this.color = pick(["#ff0000", "#33cc33", "#ffb366", "#551a8b", "#ff80d5", "#4d94ff"]);
  }
}

/** /obj/item/paper/natural */
class NaturalPaper extends Paper {
  override type = "/obj/item/paper/natural";
  override initialize() {
    super.initialize();
    this.color = "#FFF5ED";
  }
}

registerType("/obj/item/paper", Paper);
registerType("/obj/item/paper/natural", NaturalPaper);
registerType("/obj/item/paper/construction", ConstructionPaper);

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
