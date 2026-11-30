// Backpacks, boxes, belts, satchels... anything you can put stuff in.
// The original used a storage component with a hud strip. We use a little in-game window instead
import { populate } from "../objects/populate";
import { Item, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_SMALL } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { openUI, updateUIs, type UIHost } from "../ui";

export class Storage extends Item implements UIHost {
  override type = "/obj/item/storage";
  /** Biggest thing that fits */
  maxWClass = WEIGHT_CLASS_SMALL;
  /** Total size budget */
  maxCombinedWClass = 14;
  /** max number of items */
  storageSlots = 7;
  /** Only these types can go in (null = anything that fits) */
  canHold: string[] | null = null;
  cantHold: string[] | null = null;
  /** Stuff to put in us on spawn (PopulateContents in the original) */
  startingContents: Record<string, number> | null = null;
  rustleSound = true;
  uiKind = "storage";
  uiSize: [number, number] = [300, 180];

  override initialize() {
    super.initialize();
    this.applyStorageDefaults();
    this.populate();
  }

  /** The original set storage limits in ComponentInitialize, so the typetree can't see them. We hand-port the common ones */
  applyStorageDefaults() {
    if (this.isType("/obj/item/storage/backpack")) {
      this.maxWClass = WEIGHT_CLASS_NORMAL;
      this.maxCombinedWClass = 21;
      this.storageSlots = 21;
    } else if (this.isType("/obj/item/storage/belt/soulstone")) {
      this.canHold = ["/obj/item/soulstone"];
      this.storageSlots = 6;
    } else if (this.isType("/obj/item/storage/belt")) {
      this.maxWClass = WEIGHT_CLASS_NORMAL;
      this.storageSlots = 7;
    } else if (this.isType("/obj/item/storage/toolbox")) {
      this.maxWClass = WEIGHT_CLASS_NORMAL;
      this.maxCombinedWClass = 14;
      this.storageSlots = 7;
    } else if (this.isType("/obj/item/storage/box")) {
      this.maxWClass = WEIGHT_CLASS_SMALL;
      this.storageSlots = 7;
    } else if (this.isType("/obj/item/storage/pill_bottle")) {
      this.canHold = ["/obj/item/reagent_containers/pill", "/obj/item/dice"];
      this.storageSlots = 7;
    }
  }

  populate() {
    for (const [t, n] of Object.entries(this.startingContents ?? {})) for (let i = 0; i < (Number(n) || 1); i++) world.spawn(t, this);
    // The original PopulateContents (objects/populate.ts)
    populate(this);
    ;(this as any).populateContents?.();
  }

  /** used by the outfit code and anything that wants to cram stuff in */
  canInsert(item: Item, user: Mob | null, silent = false): boolean {
    if (item === this || item.holds(this)) return false;
    const say = (m: string) => !silent && user?.toChat(`<span class='warning'>${m}</span>`);
    if (this.contents.length >= this.storageSlots) {
      say(`${escapeHtml(this.name)} is full, make some space!`);
      return false;
    }
    if (this.canHold && !this.canHold.some((t) => item.isType(t))) {
      say(`${escapeHtml(this.name)} cannot hold ${escapeHtml(item.name)}!`);
      return false;
    }
    if (this.cantHold?.some((t) => item.isType(t))) {
      say(`${escapeHtml(this.name)} cannot hold ${escapeHtml(item.name)}!`);
      return false;
    }
    if (item.wClass > this.maxWClass) {
      say(`${escapeHtml(item.name)} is too big for ${escapeHtml(this.name)}!`);
      return false;
    }
    const used = this.contents.reduce((a, c) => a + ((c as Item).wClass ?? 1), 0);
    if (used + item.wClass > this.maxCombinedWClass) {
      say(`${escapeHtml(item.name)} won't fit in ${escapeHtml(this.name)}, make some space!`);
      return false;
    }
    // No bag of holding in a bag of holding. The universe thanks you
    if (item instanceof Storage && item.wClass >= this.wClass) {
      say(`${escapeHtml(item.name)} is too big for ${escapeHtml(this.name)}!`);
      return false;
    }
    return true;
  }

  storageInsert(item: Item, user: Mob | null, silent = false): boolean {
    if (!this.canInsert(item, user, silent || !user)) return false;
    if (user && !user.transferItemTo(item, this)) return false;
    if (!user) item.forceMove(this);
    item.layer = 20;
    if (this.rustleSound && !silent) this.playSound("sound/effects/rustle1.ogg", 50, true, -5);
    updateUIs(this);
    return true;
  }

  removeFromStorage(item: Item, user: Mob) {
    updateUIs(this);
    this.addTimer(() => updateUIs(this), 1);
    void user;
  }

  /** Click with an item = put it in */
  override attackBy(item: Item, user: Mob) {
    return this.storageInsert(item, user);
  }

  /** Empty hand click while its in your hand or worn opens it, on the floor picks it up */
  override attackHand(user: Mob) {
    if (user.holds(this)) {
      this.openStorage(user);
      return true;
    }
    return super.attackHand(user);
  }

  /** Mobs looking into us. Original storage is drawn on the hud, not in a window */
  viewers = new Set<Mob>();
  openStorage(user: Mob) {
    if (!this.uiCanUse(user)) return;
    user.viewingStorage = this;
    this.viewers.add(user);
    user.updateHud();
  }
  closeStorage(user: Mob) {
    if (user.viewingStorage === this) user.viewingStorage = null;
    this.viewers.delete(user);
    user.updateHud();
  }
  /** Original orient2hud: up to 7 columns, as many rows as it takes */
  storageHud(user: Mob) {
    if (!this.uiCanUse(user)) {
      this.viewers.delete(user);
      return null;
    }
    const items = this.contents.filter((c): c is Item => c instanceof Item);
    const cols = Math.max(1, Math.min(this.storageSlots, 7));
    const rows = Math.max(1, Math.ceil(items.length / cols));
    return { id: this.id, name: this.name, cols, rows, items: items.map((c) => ({ id: c.id, name: c.name, icon: c.icon, state: c.iconState, overlays: c.overlays.length ? c.overlays : undefined })) };
  }
  refreshViewers() {
    for (const m of [...this.viewers]) {
      if (m.destroyed || m.viewingStorage !== this) this.viewers.delete(m);
      else m.updateHud();
    }
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.refreshViewers();
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    this.refreshViewers();
  }
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    this.refreshViewers();
  }

  override attackSelf(user: Mob) {
    this.openStorage(user);
  }

  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user.holds(this) || user.adjacent(this));
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    return {
      slots: this.storageSlots,
      items: this.contents.map((c) => ({ id: c.id, name: c.name, icon: c.icon, state: c.iconState, overlays: c.overlays.length ? c.overlays : undefined })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const item = this.contents.find((c) => c.id === Number(params.id)) as Item | undefined;
    if (!item) return false;
    if (action === "take") {
      const held = user.getActiveHeld();
      if (held) {
        // Using your held thing on an item in the bag (like a pen on paper)
        import("../click").then((m) => m.meleeAttackChain(held, user, item, { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 }));
        return true;
      }
      user.putInActiveHand(item);
    } else if (action === "examine") user.examinate(item);
    else if (action === "use") item.attackSelf(user);
    return true;
  }

  /** storage mousedrop_onto: dragged onto you it opens, onto a floor, table or another bag it empties there */
  mouseDragTo(to: Atom, user: Mob) {
    if (!user.adjacent(this) && !user.holds(this)) return false;
    if (to === user) {
      this.openStorage(user);
      return true;
    }
    // get_dumping_location(): turfs and tables take it on the floor, other bags take it inside
    const dest = to instanceof Storage ? to : to.isTurf() ? to : to.isType("/obj/structure/table") ? to.getTurf() : null;
    if (!dest || dest === this || !user.adjacent(to)) return false;
    void this.dumpInto(dest, user);
    return true;
  }
  async dumpInto(dest: Atom, user: Mob) {
    if (!this.contents.length) return;
    if (dest instanceof Storage) {
      // Bag to bag takes a moment, and only what fits goes across
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} dumps the contents of ${escapeHtml(this.name)} into ${escapeHtml(dest.name)}.</span>`, `<span class='notice'>You start dumping the contents of ${escapeHtml(this.name)} into ${escapeHtml(dest.name)}...</span>`);
      if (!(await user.doAfter(Math.min(40, this.contents.length * 5), dest))) return;
      for (const c of [...this.contents]) if (c instanceof Item && dest.canInsert(c, null, true)) dest.storageInsert(c, null, true);
      updateUIs(dest);
    } else {
      for (const c of [...this.contents]) c.forceMove(dest);
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} dumps the contents of ${escapeHtml(this.name)} onto ${escapeHtml(dest.name)}.</span>`, `<span class='notice'>You dump the contents of ${escapeHtml(this.name)} onto ${escapeHtml(dest.name)}.</span>`);
    }
    updateUIs(this);
    user.updateHud();
  }

  /** Dump everything out (the original "empty" verb on boxes) */
  contextVerbs() {
    return [{ name: "dump", label: "Empty Contents" }];
  }
  runContextVerb(user: Mob, name: string) {
    if (name !== "dump" || !user.adjacent(this)) return;
    const t = user.getTurf();
    for (const c of [...this.contents]) c.forceMove(t);
    updateUIs(this);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} empties ${escapeHtml(this.name)}.</span>`);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>It holds ${this.contents.length}/${this.storageSlots} items.</span>`);
    return l;
  }

  override exAct(severity: number) {
    for (const c of [...this.contents]) c.exAct(Math.min(3, severity + 1));
    super.exAct(severity);
  }
}

registerType("/obj/item/storage", Storage);
void ({} as Atom);
