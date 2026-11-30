// Disposals: the pneumatic tube network under the floor. Bins flush a holder down the trunk, it zooms pipe to pipe
// (junctions pick a way, mail sorters read the package's tag), and pops out at an outlet, back up a bin, or out of a
// broken pipe. Plus package wrapping and the destination tagger so cargo can actually deliver mail.
// Ported from modules/recycling/disposal/*.dm and sortingmachinery.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Structure, Closet } from "./structures";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { hideUnderfloor } from "../atmos/machines";
import { Subsystem, Master } from "../../controllers/master";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { Intent } from "../../engine/mob";
import { prob } from "../util";

// Byond dirs. DOWN is the original's "just came out of a bin" marker
const N = 1, S = 2, E = 4, W = 8, DOWN = 32;
const CARDINALS = [N, S, E, W];
const LEFT: Record<number, number> = { [N]: W, [W]: S, [S]: E, [E]: N }; // turn(dir, 90)
const RIGHT: Record<number, number> = { [N]: E, [E]: S, [S]: W, [W]: N }; // turn(dir, -90)
const FLIP: Record<number, number> = { [N]: S, [S]: N, [E]: W, [W]: E };
const DISP_DIR_LEFT = 1, DISP_DIR_RIGHT = 2, DISP_DIR_FLIP = 4, DISP_DIR_NONE = 8;
/** Play an icon state once (the original flick()) */
function flickState(a: Atom, state: string, ms: number) {
  world.fx({ kind: "flick", id: a.id, state, duration: ms }, a);
}

/** Original GLOB.TAGGERLOCATIONS (1-based in the original, the sortType numbers on the map match these) */
export const TAGGER_LOCATIONS = ["Disposals", "Cargo Bay", "QM Office", "Engineering", "CE Office", "Atmospherics", "Security", "HoS Office", "Medbay",
  "CMO Office", "Chemistry", "Research", "RD Office", "Robotics", "HoP Office", "Library", "Chapel", "Theatre", "Bar", "Kitchen", "Hydroponics",
  "Janitor Closet", "Genetics", "Testing Range", "Toxins", "Dormitories", "Virology", "Xenobiology", "Law Office", "Detective's Office"];

// ---- the stuff in transit ----
export class DisposalHolder extends Obj {
  override type = "/obj/structure/disposalholder";
  active = false;
  /** Steps left before giving up (pipe loops) */
  count = 1000;
  destinationTag = 0;
  tomail = false;
  hasMob = false;
  override initialize() {
    super.initialize();
    this.invisibility = 101;
  }
  /** Suck up everything in the bin. Original newHolderDestination + init: bins and chutes tag everything for
   * Disposals (1) so the trash finds its way to the disposals room; a tagged package overrides that */
  fill(from: Atom) {
    if (from.isType("/obj/machinery/disposal/bin") || from.isType("/obj/machinery/disposal/deliveryChute")) this.destinationTag = 1;
    else if (from.contents.some((c) => c.isType("/obj/item/smallDelivery"))) this.tomail = true;
    this.hasMob = from.contents.some((c) => c instanceof Living);
    for (const c of [...from.contents]) {
      if (c === this || !(c instanceof Movable) || c.isType("/obj/effect") || c.isType("/obj/item/projectile")) continue;
      c.forceMove(this);
      const tag = Number((c as Movable & { sortTag?: number }).sortTag ?? 0);
      if (tag && !this.hasMob) this.destinationTag = tag;
    }
  }
  /** The next pipe in our direction that has an opening facing us */
  findPipe(t: Turf | null): DisposalPipe | null {
    if (!t) return null;
    const back = FLIP[this.dir];
    return t.contents.find((c): c is DisposalPipe => c instanceof DisposalPipe && !!(c.dpdir & back)) ?? null;
  }
  merge(other: DisposalHolder) {
    for (const c of [...other.contents]) if (c instanceof Movable) c.forceMove(this);
    if (other.hasMob) this.hasMob = true;
    other.qdel();
  }
  /** Someone inside banging on the pipes */
  relaymove(user: Mob) {
    if (user.incapacitated() || Date.now() < (this as unknown as { lastClang?: number }).lastClang! + 1000) return;
    (this as unknown as { lastClang: number }).lastClang = Date.now();
    this.audibleMessage("CLONG, clong!", 5);
    this.playSound("sound/effects/clang.ogg", 50, false);
  }
  override exAct() {}
}

export class DisposalPipe extends Structure {
  override type = "/obj/structure/disposalpipe";
  dpdir = 0;
  initializeDirs = 0;
  level = 1;
  override initialize() {
    super.initialize();
    this.computeDirs();
    hideUnderfloor(this);
  }
  computeDirs() {
    let flags = this.initializeDirs;
    if ([5, 6, 9, 10].includes(this.dir)) flags = 0; // Bent pipes: the diagonal dir already IS both openings
    if (flags === DISP_DIR_NONE) return void (this.dpdir = 0);
    let d = this.dir;
    if (flags & DISP_DIR_LEFT) d |= LEFT[this.dir] ?? 0;
    if (flags & DISP_DIR_RIGHT) d |= RIGHT[this.dir] ?? 0;
    if (flags & DISP_DIR_FLIP) d |= FLIP[this.dir] ?? 0;
    this.dpdir = d;
  }
  nextDir(h: DisposalHolder): number {
    return this.dpdir & ~FLIP[h.dir];
  }
  /** Move the holder on. Returns the pipe it went into, or null if it fell out */
  transfer(h: DisposalHolder): DisposalPipe | null {
    return this.transferToDir(h, this.nextDir(h));
  }
  transferToDir(h: DisposalHolder, dir: number): DisposalPipe | null {
    // a pipe with more than one way out (shouldn't happen on straights) picks the first
    h.dir = CARDINALS.find((c) => dir & c) ?? 0;
    const t = h.dir ? this.getTurf()?.getStep(h.dir) ?? null : null;
    const p = h.findPipe(t);
    if (p) {
      const other = p.contents.find((c): c is DisposalHolder => c instanceof DisposalHolder && !c.active);
      if (other) h.merge(other);
      h.forceMove(p);
      return p;
    }
    h.forceMove(this.getTurf());
    return null;
  }
  /** Spit the holder's contents out here, flinging them in `dir` (or randomly if 0) */
  expel(h: DisposalHolder, t: Turf | null, dir: number) {
    t ??= this.getTurf();
    if (!t) return;
    // a pipe ending under an intact floor pops the tile
    if (t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating")) t.changeTurf("/turf/open/floor/plating");
    this.playSound("sound/machines/hiss.ogg", 50, false);
    const range = dir ? 10 : 5;
    let target: Turf | null = null;
    if (dir) {
      let cur: Turf | null = t;
      for (let i = 0; i < range && cur; i++) cur = cur.getStep(dir) ?? cur;
      target = cur;
    } else target = world.turfAt(t.x + Math.floor(Math.random() * 11) - 5, t.y + Math.floor(Math.random() * 11) - 5, t.z);
    for (const c of [...h.contents]) if (c instanceof Movable) {
      c.forceMove(t);
      if (target) c.throwAt(target, range, 1, null);
    }
    h.qdel();
  }
  override qdel() {
    const h = this.contents.find((c): c is DisposalHolder => c instanceof DisposalHolder);
    if (h) {
      h.active = false;
      this.expel(h, this.getTurf(), 0);
    }
    super.qdel();
  }
  async welderAct(user: Mob, tool: Item) {
    if (this instanceof DisposalTrunk && this.linked) return user.toChat("<span class='warning'>You need to deconstruct disposal machinery above this pipe!</span>"), true;
    user.toChat(`<span class='notice'>You start slicing ${escapeHtml(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 30, 50)) || this.destroyed) return true;
    user.toChat(`<span class='notice'>You slice ${escapeHtml(this.name)}.</span>`);
    for (const d of CARDINALS) if (this.dpdir & d) {
      const b = world.spawn<DisposalPipe>("/obj/structure/disposalpipe/broken", this.getTurf());
      b.dir = d;
    }
    this.qdel();
    return true;
  }
}

/** Original junction: from the main line pick either side branch (50/50), from a side branch go out the main dir */
export class DisposalJunction extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/junction";
  override nextDir(h: DisposalHolder) {
    if (FLIP[h.dir] !== this.dir) return this.dir;
    const mask = this.dpdir & ~this.dir;
    const first = CARDINALS.find((c) => mask & c) ?? 0;
    return prob(50) ? first : mask & ~first;
  }
}

/** Sorting junctions: matching stuff goes out the side, everything else carries on */
export class DisposalSorter extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/sorting";
  sortType: number | string = 0;
  sortTypes = new Set<number>();
  override initialize() {
    super.initialize();
    for (const n of String(this.sortType).split(";").map(Number)) if (n) this.sortTypes.add(n);
  }
  override nextDir(h: DisposalHolder) {
    const sortdir = this.dpdir & ~(this.dir | FLIP[this.dir]);
    if (h.dir !== sortdir && this.check(h)) return sortdir;
    return this.dir;
  }
  check(h: DisposalHolder): boolean {
    if (this.isType("/obj/structure/disposalpipe/sorting/wrap")) return h.tomail;
    return this.sortTypes.has(h.destinationTag);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof DestTagger && this.isType("/obj/structure/disposalpipe/sorting/mail")) {
      if (!item.currTag) return true;
      const name = TAGGER_LOCATIONS[item.currTag - 1];
      if (this.sortTypes.has(item.currTag)) {
        this.sortTypes.delete(item.currTag);
        user.toChat(`<span class='notice'>Removed "${name}" filter.</span>`);
      } else {
        this.sortTypes.add(item.currTag);
        user.toChat(`<span class='notice'>Added "${name}" filter.</span>`);
      }
      this.playSound("sound/machines/twobeep_high.ogg", 100, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.isType("/obj/structure/disposalpipe/sorting/mail")) {
      if (this.sortTypes.size) l.push("It is tagged with the following tags:", ...[...this.sortTypes].map((t) => `\t${TAGGER_LOCATIONS[t - 1] ?? t}.`));
      else l.push("It has no sorting tags set.");
    }
    return l;
  }
}

/** The end of a line: under a bin or an outlet */
export class DisposalTrunk extends DisposalPipe {
  override type = "/obj/structure/disposalpipe/trunk";
  linked: DisposalBin | DisposalOutlet | null = null;
  lateInitialize() {
    this.getLinked();
  }
  getLinked() {
    const t = this.getTurf();
    this.linked = (t?.contents.find((c) => c instanceof DisposalBin || c instanceof DisposalOutlet) as DisposalBin | DisposalOutlet | undefined) ?? null;
    if (this.linked) this.linked.trunk = this;
  }
  override nextDir(h: DisposalHolder) {
    return h.dir === DOWN ? this.dir : 0;
  }
  override transfer(h: DisposalHolder) {
    if (h.dir === DOWN) return super.transfer(h);
    if (this.linked && !this.linked.destroyed) this.linked.expel(h);
    return null;
  }
}

// ---- moving holders along ----
const moving = new Set<DisposalHolder>();
class DisposalsSubsystem extends Subsystem {
  name = "Disposals";
  override wait = 1;
  fire() {
    for (const h of [...moving]) {
      // a couple of tiles per fire, about like the original's one tile per tick
      for (let i = 0; i < 2 && h.active; i++) {
        const cur = h.loc;
        if (!(cur instanceof DisposalPipe) || h.destroyed) {
          h.active = false;
          break;
        }
        const next = cur.transfer(h);
        if (!next && h.active) {
          h.active = false;
          cur.expel(h, h.getTurf(), h.dir);
        }
        if (--h.count <= 0) h.active = false;
      }
      if (!h.active) moving.delete(h);
    }
  }
}
export const SSdisposals = new DisposalsSubsystem();
Master.add(SSdisposals);

export function launch(h: DisposalHolder, trunk: DisposalTrunk) {
  h.forceMove(trunk);
  h.active = true;
  h.dir = DOWN;
  moving.add(h);
}

// ---- bins ----
export class DisposalBin extends Machinery {
  override type = "/obj/machinery/disposal";
  trunk: DisposalTrunk | null = null;
  flushing = false;
  /** 0-100. The pump charges it back up after a flush */
  pressure = 100;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  lateInitialize() {
    if (!this.trunk) {
      const t = this.getTurf()?.contents.find((c): c is DisposalTrunk => c instanceof DisposalTrunk);
      if (t) {
        this.trunk = t;
        t.linked = this;
      }
    }
  }
  canTakeIn(): boolean {
    return !this.flushing && !(this.stat & BROKEN);
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.canTakeIn() || user.intent === Intent.Harm) return super.attackBy(item, user);
    if (!user.transferItemTo(item, this)) return true;
    user.visibleMessage(`${escapeHtml(user.name)} places ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.`, `<span class='notice'>You place ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`, undefined, user);
    this.updateIcon();
    return true;
  }
  /** Dragging someone (or yourself) into the bin */
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!this.canTakeIn()) return false;
    if (dropped instanceof Item && user.adjacent(this) && user.adjacent(dropped) && !dropped.anchored) {
      dropped.forceMove(this);
      return true;
    }
    if (!(dropped instanceof Living) || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts ${dropped === user ? "climbing into" : `stuffing ${escapeHtml(dropped.name)} into`} ${escapeHtml(this.name)}.</span>`);
    if (!(await user.doAfter(dropped === user ? 10 : 20, dropped, { needHands: false }))) return true;
    dropped.forceMove(this);
    log(LogCategory.Attack, `${user.ckey} put ${dropped.ckey ?? "npc"}/${dropped.name} into a disposal bin`);
    return true;
  }
  override attackHand(user: Mob) {
    if (user.loc === this || this.flushing) return true;
    if (user.intent === Intent.Disarm || !this.contents.length) {
      if (!this.contents.length) user.toChat("<span class='notice'>It's empty.</span>");
      this.eject();
      return true;
    }
    if (this.pressure < 100) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is still pressurizing (${Math.floor(this.pressure)}%).</span>`);
      return true;
    }
    this.flush();
    return true;
  }
  eject() {
    for (const c of [...this.contents]) if (c instanceof Movable && !(c instanceof DisposalHolder)) c.forceMove(this.getTurf());
    this.updateIcon();
  }
  /** Wriggling out */
  relaymove(user: Mob) {
    if (this.flushing) return;
    user.forceMove(this.getTurf());
    this.updateIcon();
  }
  flush() {
    if (this.stat & NOPOWER || this.flushing) return;
    this.flushing = true;
    flickState(this, "disposal-flush", 1500);
    this.addTimer(() => {
      this.playSound("sound/machines/disposalflush.ogg", 50, false);
      this.addTimer(() => {
        if (this.destroyed) return;
        const h = world.spawn<DisposalHolder>("/obj/structure/disposalholder", this);
        h.fill(this);
        this.flushing = false;
        this.pressure = 0;
        SSdisposalsBins.add(this);
        this.updateIcon();
        if (!this.trunk || this.trunk.destroyed) return this.expel(h); // No trunk: it all comes right back out
        launch(h, this.trunk);
      }, 5);
    }, 10);
  }
  /** Stuff coming back up the pipe into us (or the no-trunk case) */
  expel(h: DisposalHolder) {
    h.active = false;
    const t = this.getTurf();
    this.playSound("sound/machines/hiss.ogg", 50, false);
    for (const c of [...h.contents]) if (c instanceof Movable && t) {
      c.forceMove(t);
      const tgt = world.turfAt(t.x + Math.floor(Math.random() * 11) - 5, t.y + Math.floor(Math.random() * 11) - 5, t.z);
      if (tgt) c.throwAt(tgt, 5, 1, null);
    }
    h.qdel();
  }
  override updateIconState() {
    this.iconState = this.stat & BROKEN ? "disposal-broken" : "disposal";
  }
  override buildOverlays() {
    if (this.stat & (NOPOWER | BROKEN)) return [];
    const o = [];
    if (this.contents.some((c) => !(c instanceof DisposalHolder))) o.push({ icon: this.icon, state: "dispover-full" });
    o.push({ icon: this.icon, state: this.pressure < 100 ? "dispover-charge" : "dispover-ready" });
    return o;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The pressure gauge reads ${Math.floor(this.pressure)}%.</span>`);
    return l;
  }
}
/** Bins recharging their pressure */
const SSdisposalsBins = new Set<DisposalBin>();
class BinPressure extends Subsystem {
  name = "Disposal pressure";
  override wait = 10;
  fire() {
    for (const b of SSdisposalsBins) {
      if (b.destroyed) SSdisposalsBins.delete(b);
      else if (!(b.stat & NOPOWER)) {
        b.pressure = Math.min(100, b.pressure + 10); // Ten seconds to full, roughly the original pump
        if (b.pressure >= 100) {
          SSdisposalsBins.delete(b);
          b.updateIcon();
        }
      }
    }
  }
}
Master.add(new BinPressure());

/** Cargo's chute: stuff pushed in from the front gets flushed right away */
export class DeliveryChute extends DisposalBin {
  override type = "/obj/machinery/disposal/deliveryChute";
  override updateIconState() {
    this.iconState = "intake";
  }
  override buildOverlays() {
    return [];
  }
  override attackHand() {
    return false;
  }
  override bumpedBy(thing: Movable) {
    if (thing.anchored || this.flushing || thing instanceof DisposalHolder) return;
    // Only from the front, like the original (it checks the dir you came from)
    const from = thing.getTurf();
    if (from && from !== this.getTurf()) {
      const fx = Math.sign(from.x - this.x), fy = Math.sign(from.y - this.y);
      const dirFrom = (fy > 0 ? N : fy < 0 ? S : 0) | (fx > 0 ? E : fx < 0 ? W : 0);
      if (dirFrom !== this.dir) return;
    }
    thing.forceMove(this);
    this.pressure = 100;
    this.flush();
  }
}

export class DisposalOutlet extends Structure {
  override type = "/obj/structure/disposaloutlet";
  trunk: DisposalTrunk | null = null;
  lastEject = 0;
  lateInitialize() {
    const t = this.getTurf()?.contents.find((c): c is DisposalTrunk => c instanceof DisposalTrunk);
    if (t) {
      this.trunk = t;
      t.linked = this;
    }
  }
  expel(h: DisposalHolder) {
    h.active = false;
    flickState(this, "outlet-open", 1500);
    const loud = Date.now() - this.lastEject > 3000;
    if (loud) {
      this.lastEject = Date.now();
      this.playSound("sound/machines/warning-buzzer.ogg", 50, false);
    }
    this.addTimer(() => {
      if (loud) this.playSound("sound/machines/hiss.ogg", 50, false);
      const t = this.getTurf();
      if (!t) return;
      let target: Turf = t;
      for (let i = 0; i < 10; i++) target = target.getStep(this.dir) ?? target;
      for (const c of [...h.contents]) if (c instanceof Movable) {
        c.forceMove(t);
        c.throwAt(target, 2, 1, null);
      }
      h.qdel();
    }, 20);
  }
}

// ---- mail ----
/** Wraps small things into parcels and closets/crates into big packages */
export class PackageWrap extends Stack {
  override type = "/obj/item/stack/packageWrap";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Movable) || target.anchored) return;
    if (target instanceof Item) {
      if (target === this || target.isType("/obj/item/smallDelivery") || (target.isType("/obj/item/storage") && !target.isType("/obj/item/storage/box"))) return;
      if (user.isHolding(target)) {
        if (!user.dropItem(target)) return;
      } else if (!target.loc?.isTurf()) return;
      if (!this.use(1)) return;
      const p = world.spawn<SmallDelivery>("/obj/item/smallDelivery", target.getTurf());
      const size = Math.max(1, Math.min(5, Math.round(target.wClass)));
      p.name = `${["tiny", "tiny", "small", "normal-sized", "bulky", "huge"][size]} parcel`;
      p.wClass = size;
      p.iconState = `deliverypackage${size}`;
      target.forceMove(p);
      user.putInHands(p);
      return;
    }
    if (target instanceof Closet) {
      if (target.opened) return;
      const icon = (target as Closet & { deliveryIcon?: string | null }).deliveryIcon;
      if (icon === null || icon === "") return void user.toChat("<span class='warning'>You can't wrap this!</span>");
      if (!this.use(3)) return void user.toChat("<span class='warning'>You need more paper!</span>");
      const p = world.spawn<BigDelivery>("/obj/structure/bigDelivery", target.getTurf());
      if (icon) p.iconState = icon;
      target.forceMove(p);
      log(LogCategory.Game, `${user.ckey} wrapped ${target.name}`);
    }
  }
}

abstract class Delivery {
  static tag(pkg: Movable & { sortTag: number; name: string }, item: Item, user: Mob): boolean {
    if (item instanceof DestTagger) {
      if (pkg.sortTag !== item.currTag) {
        pkg.sortTag = item.currTag;
        user.toChat(`<span class='notice'>*${TAGGER_LOCATIONS[item.currTag - 1] ?? "untagged"}*</span>`);
        pkg.playSound("sound/machines/twobeep_high.ogg", 100, true);
      }
      return true;
    }
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `label${pkg.id}`, kind: "textinput", title: "Label", width: 300, height: 170, data: { ui: "delivery", action: "label", arg: "text", extra: { p: pkg.id }, prompt: "What would you like to label the package?", maxLength: 42 } });
      return true;
    }
    return false;
  }
  static unwrap(pkg: Movable) {
    const t = pkg.getTurf();
    for (const c of [...pkg.contents]) if (c instanceof Movable) c.forceMove(t);
    pkg.playSound("sound/items/poster_ripped.ogg", 50, true);
    pkg.qdel();
  }
}
registerUI("delivery", (p, _a, params) => {
  const pkg = world.get(Number(params.p));
  const txt = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if ((pkg instanceof SmallDelivery || pkg instanceof BigDelivery) && p.mob?.adjacent(pkg) && txt) pkg.name = `${pkg.isType("/obj/item") ? "parcel" : "large parcel"} (${txt})`;
});

export class SmallDelivery extends Item {
  override type = "/obj/item/smallDelivery";
  sortTag = 0;
  override attackSelf(user: Mob) {
    const inside = this.contents.find((c): c is Item => c instanceof Item);
    user.toChat(`<span class='notice'>You tear open the parcel.</span>`);
    user.dropItem(this);
    Delivery.unwrap(this);
    if (inside) user.putInHands(inside);
  }
  override attackBy(item: Item, user: Mob) {
    return Delivery.tag(this, item, user) || super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.sortTag) l.push(`There's a sticker on it that says "${TAGGER_LOCATIONS[this.sortTag - 1]}".`);
    return l;
  }
}

export class BigDelivery extends Structure {
  override type = "/obj/structure/bigDelivery";
  sortTag = 0;
  override attackHand(user: Mob) {
    user.toChat(`<span class='notice'>You tear open the parcel.</span>`);
    Delivery.unwrap(this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    return Delivery.tag(this, item, user) || super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.sortTag) l.push(`There's a sticker on it that says "${TAGGER_LOCATIONS[this.sortTag - 1]}".`);
    return l;
  }
}

export class DestTagger extends Item {
  override type = "/obj/item/destTagger";
  currTag = 0;
  override attackSelf(user: Mob) {
    user.client?.openWindow({ id: `picker:tagger${this.id}`, kind: "picker", title: "TagMaster 2.2", width: 280, height: 460, data: { ui: "desttagger", action: "set", arg: "tag", extra: { t: this.id }, options: TAGGER_LOCATIONS.map((n, i) => ({ id: String(i + 1), name: `${n}${this.currTag === i + 1 ? " (current)" : ""}` })) } });
  }
}
registerUI("desttagger", (p, _a, params) => {
  const t = world.get(Number(params.t));
  const n = Number(params.tag);
  if (t instanceof DestTagger && p.mob && t.loc === p.mob && n >= 1 && n <= TAGGER_LOCATIONS.length) {
    t.currTag = n;
    p.mob.toChat(`<span class='notice'>Destination set to ${TAGGER_LOCATIONS[n - 1]}.</span>`);
  }
});

registerType("/obj/structure/disposalholder", DisposalHolder);
registerType("/obj/structure/disposalpipe", DisposalPipe);
registerType("/obj/structure/disposalpipe/junction", DisposalJunction);
registerType("/obj/structure/disposalpipe/sorting", DisposalSorter);
registerType("/obj/structure/disposalpipe/trunk", DisposalTrunk);
registerType("/obj/machinery/disposal", DisposalBin);
registerType("/obj/machinery/disposal/deliveryChute", DeliveryChute);
registerType("/obj/structure/disposaloutlet", DisposalOutlet);
registerType("/obj/item/stack/packageWrap", PackageWrap);
registerType("/obj/item/smallDelivery", SmallDelivery);
registerType("/obj/structure/bigDelivery", BigDelivery);
registerType("/obj/item/destTagger", DestTagger);
