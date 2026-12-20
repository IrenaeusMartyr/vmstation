// Backpacks, boxes, belts, satchels... anything you can put stuff in.
// The original used a storage component with a hud strip. We use a little in-game window instead
import { populate } from "../objects/populate";
import { Item, ABSTRACT, WEIGHT_CLASS_SMALL } from "../../engine/item";
import { NODROP, Stat, inRange, type Mob, ABOVE_HUD_LAYER } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Human, SlotName } from "../mobs/human";
import { distance, type Movable } from "../../engine/movable";
import { escapeHtml, pictureOf } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { updateUIs, type UIHost } from "../ui";
import path from "node:path";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { newlistContents, resolvedVars } from "../../engine/typetree";
import { ItemAction } from "../action";
import { beam } from "../effects/beam";
import type { Janicart } from "../objects/janitorial";
import { pick, rand } from "../util";

/** collection_mode: what a gathering bag picks up from a tile in one click */
export enum CollectMode {
  One,
  Everything,
  Same,
}

/** An item that may set off when someone reaches into the bag (on_found(): mousetraps) */
type Findable = Item & { onFound?(finder: Mob | null): boolean };

/** /datum/numbered_display: one box standing for every item of a kind, with how many there are */
export interface NumberedDisplay {
  sample: Item;
  number: number;
}

/** generate_hold_desc(): "a pill", "an ore", one to a line */
export function generateHoldDesc(canHold: readonly string[]): string {
  const desc = canHold.map((t) => {
    const name = String(resolvedVars(t).name ?? t);
    return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${escapeHtml(name)}`;
  });
  return `\n\t<span class='notice'>${desc.join("\n\t")}</span>`;
}

let componentsCache: Record<string, Record<string, unknown>> | null = null;
function storageComponents() {
  if (!componentsCache) {
    try {
      componentsCache = readJson(path.join(DATA, "storage_components.json")) as Record<string, Record<string, unknown>>;
    } catch {
      componentsCache = {};
    }
  }
  return componentsCache;
}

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
  /** exception_hold: these fit whatever their size (katanas in a fedora) */
  exceptionHold: string[] | null = null;
  /** Stuff to put in us on spawn (PopulateContents in the original) */
  startingContents: Record<string, number> | null = null;
  rustleSound = true;
  /** emp_shielded: an EMP doesn't reach what's inside */
  empShielded = false;
  /** STR.silent: no "you put X into Y" messages or rustling (syndicate duffel bags) */
  silentStorage = false;
  /** STR.locked: nothing can see inside or use it (lockboxes, secure briefcases, safes) */
  locked = false;
  /** allow_big_nesting: storage of any size fits inside */
  allowBigNesting = false;
  /** click_gather: used on things lying about, it picks them up */
  clickGather = false;
  /** allow_quick_empty: used in hand, it tips everything out at your feet */
  allowQuickEmpty = false;
  /** allow_quick_gather: a button switches what one click gathers */
  allowQuickGather = false;
  collectionMode = CollectMode.Everything;
  /** insert_preposition: you put things "in" a bag, but "on" a tray */
  insertPreposition = "in";
  /** display_numerical_stacking: things of a kind share one box with a count */
  displayNumericalStacking = false;
  /** attack_hand_interact: a click with an empty hand opens it while you carry it */
  attackHandInteract = true;
  /** can_hold_description: what the can_hold list allows, for the examine link */
  canHoldDescription = "";
  /** modeswitch_action: the gathering mode button */
  private modeswitchAction: ItemAction | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [300, 180];

  override initialize() {
    super.initialize();
    this.applyStorageDefaults();
    this.populate();
  }

  /**
   * The original set storage limits on the storage component in ComponentInitialize(), where the typetree can't
   * see them. data/storage_components.json has every one of those blocks, extracted from the original; each
   * type's settings apply on top of its parents' (they call ..() first)
   */
  /** Settings a storage component subtype adds of its own */
  protected applyComponentVars(_c: Record<string, unknown>) {}

  applyStorageDefaults() {
    const chain: string[] = [];
    for (let t = this.type; t.startsWith("/obj/item/storage"); t = t.slice(0, t.lastIndexOf("/"))) chain.unshift(t);
    for (const t of chain) {
      const c = storageComponents()[t];
      if (!c) continue;
      if (c.max_items !== undefined) this.storageSlots = Number(c.max_items);
      if (c.max_w_class !== undefined) this.maxWClass = Number(c.max_w_class);
      if (c.max_combined_w_class !== undefined) this.maxCombinedWClass = Number(c.max_combined_w_class);
      if (c.can_hold) this.canHold = c.can_hold as string[];
      if (c.cant_hold) this.cantHold = c.cant_hold as string[];
      if (c.rustle_sound !== undefined) this.rustleSound = !!c.rustle_sound;
      if (c.silent !== undefined) this.silentStorage = !!c.silent;
      if (c.locked !== undefined) this.locked = !!c.locked;
      if (c.allow_big_nesting !== undefined) this.allowBigNesting = !!c.allow_big_nesting;
      if (c.click_gather !== undefined) this.clickGather = !!c.click_gather;
      if (c.allow_quick_empty !== undefined) this.allowQuickEmpty = !!c.allow_quick_empty;
      if (c.allow_quick_gather !== undefined) this.allowQuickGather = !!c.allow_quick_gather;
      if (c.display_numerical_stacking !== undefined) this.displayNumericalStacking = !!c.display_numerical_stacking;
      if (c.insert_preposition !== undefined) this.insertPreposition = String(c.insert_preposition);
      this.applyComponentVars(c);
    }
    if (this.canHold) this.canHoldDescription = generateHoldDesc(this.canHold);
    this.updateActions();
  }

  /** update_actions(): the gathering mode button, for bags that have one */
  updateActions() {
    this.modeswitchAction?.qdel();
    this.modeswitchAction = null;
    if (!this.allowQuickGather) return;
    const A = new ItemAction(this);
    A.name = "Switch gathering mode";
    A.desc = "Switches the gathering mode of a storage object.";
    this.modeswitchAction = A;
    if (this.loc?.isType("/mob")) A.grant(this.loc as Mob);
  }

  /** action_trigger() */
  uiActionClick(user: Mob) {
    this.gatherModeSwitch(user);
  }

  /** gather_mode_switch() */
  gatherModeSwitch(user: Mob) {
    this.collectionMode = (this.collectionMode + 1) % 3;
    switch (this.collectionMode) {
      case CollectMode.Same:
        user.toChat(`${escapeHtml(this.name)} now picks up all items of a single type at once.`);
        break;
      case CollectMode.Everything:
        user.toChat(`${escapeHtml(this.name)} now picks up all items in a tile at once.`);
        break;
      case CollectMode.One:
        user.toChat(`${escapeHtml(this.name)} now picks up one item at a time.`);
        break;
    }
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== SLOT_IN_BACKPACK) this.modeswitchAction?.grant(user);
  }

  override dropped(user: Mob) {
    this.modeswitchAction?.remove(user);
    super.dropped(user);
  }

  /** signal_on_pickup(): whoever stands by with it open loses the view */
  override pickup(user: Mob) {
    super.pickup(user);
    this.updateActions();
    for (const M of [...this.viewers]) if (M.viewingStorage === this && inRange(M, this, 1)) this.closeStorage(M);
  }

  override destroy() {
    this.modeswitchAction?.qdel();
    this.modeswitchAction = null;
    super.destroy();
  }

  populate() {
    // contents = newlist(...): made with the atom (the vendor's explorer webbing and its shelter capsule)
    for (const path of newlistContents(this.type)) world.spawn(path, this);
    for (const [t, n] of Object.entries(this.startingContents ?? {})) for (let i = 0; i < (Number(n) || 1); i++) world.spawn(t, this);
    // The original PopulateContents (objects/populate.ts)
    populate(this);
    ;(this as any).populateContents?.();
  }

  /** A slave storage (the blue paradox bag) shows and fills its master's contents */
  storageMaster: Storage | null = null;
  /** Slave storages sharing our contents, whose viewers see what we hold */
  readonly storageSlaves = new Set<Storage>();
  /** canreach_react(): what's inside is reached through the bag itself, or through any bag that shares its contents */
  override canReachReact(next: Atom[]) {
    const master = this.realLocation();
    next.push(master, ...master.storageSlaves);
  }
  /** real_location(): where the items actually are */
  realLocation(): Storage {
    return this.storageMaster ?? this;
  }

  /** The atom the storage belongs to, by name in its messages */
  protected hostName(): string {
    return this.name;
  }

  /** can_be_inserted(): whether it fits, telling the user why not unless silent */
  canInsert(item: Item, user: Mob | null, silent = false, force = false): boolean {
    if (!(item instanceof Item) || item.itemFlags & ABSTRACT) return false;
    if (item === this || item.holds(this)) return false;
    if (item.loc === this.realLocation()) return false;
    const host = escapeHtml(this.hostName());
    const say = (m: string) => !silent && user?.toChat(`<span class='warning'>${m}</span>`);
    if (this.locked && !force) {
      if (user) say(`${host} seems to be locked!`);
      return false;
    }
    if (this.realLocation().contents.length >= this.storageSlots) {
      say(`${host} is full, make some space!`);
      return false;
    }
    if (this.canHold?.length && !this.canHold.some((t) => item.isType(t))) {
      say(`${host} cannot hold ${escapeHtml(item.name)}!`);
      return false;
    }
    if (this.cantHold?.some((t) => item.isType(t))) {
      say(`${host} cannot hold ${escapeHtml(item.name)}!`);
      return false;
    }
    if (item.wClass > this.maxWClass && !this.exceptionHold?.some((t) => item.isType(t))) {
      say(`${escapeHtml(item.name)} is too big for ${host}!`);
      return false;
    }
    const sum = this.realLocation().contents.reduce((a, c) => a + (c instanceof Item ? c.wClass : 0), item.wClass);
    if (sum > this.maxCombinedWClass) {
      say(`${escapeHtml(item.name)} won't fit in ${host}, make some space!`);
      return false;
    }
    // No bag of holding in a bag of holding. The universe thanks you
    if (item instanceof Storage && item.wClass >= this.wClass && !this.allowBigNesting) {
      say(`${escapeHtml(this.name)} cannot hold ${escapeHtml(item.name)} as it's a storage item of the same size!`);
      return false;
    }
    if (item.itemFlags & NODROP) {
      say(`${escapeHtml(item.name)} is stuck to your hand, you can't put it in ${host}!`);
      return false;
    }
    return true;
  }

  /** signal_insertion_attempt(): checked, then put in; without a user nothing is said */
  storageInsert(item: Item, user: Mob | null, silent = false, force = false): boolean {
    if (!this.canInsert(item, user, true, force) || item === this) return false;
    return this.handleItemInsertion(item, silent, user);
  }

  /** _insert_physical_item(): into the bag itself */
  protected insertPhysicalItem(item: Item): boolean {
    const R = this.realLocation();
    if (item.loc !== R) item.forceMove(R);
    return true;
  }

  /** handle_item_insertion(): out of the user's hands and in, with the feedback; no checks */
  handleItemInsertion(item: Item, preventWarning: boolean, user: Mob | null): boolean {
    if (this.silentStorage) preventWarning = true;
    let moved = false;
    if (user) {
      // temporarilyRemoveItemFromInventory()
      if (item.itemFlags & NODROP) return false;
      if (user.isHolding(item) || item.loc === user) user.unequip(item);
      moved = true;
    }
    item.pulledBy?.stopPulling();
    if (!this.insertPhysicalItem(item)) {
      if (moved && user) {
        if (!user.putInActiveHand(item)) item.forceMove(this.getTurf());
      } else if (!item.destroyed) item.forceMove(this.getTurf());
      return false;
    }
    item.layer = ABOVE_HUD_LAYER;
    if (user) {
      world.events.emit("touched", this, user, null);
      if (!preventWarning) this.mobItemInsertionFeedback(user, item);
    }
    this.updateIcon();
    updateUIs(this);
    return true;
  }

  /** mob_item_insertion_feedback(): the rustle, and who sees what went in */
  mobItemInsertionFeedback(M: Mob, item: Item) {
    if (this.silentStorage) return;
    if (this.rustleSound) this.playSound("rustle", 50, true, -5);
    const host = escapeHtml(this.hostName());
    const what = escapeHtml(item.name);
    for (const viewing of world.mobsInView(M)) {
      if (viewing === M) viewing.toChat(`<span class='notice'>You put ${what} ${this.insertPreposition}to ${host}.</span>`);
      else if (inRange(M, viewing, 1) || item.wClass >= 3) viewing.toChat(`<span class='notice'>${escapeHtml(M.name)} puts ${what} ${this.insertPreposition}to ${host}.</span>`);
    }
  }

  removeFromStorage(item: Item, user: Mob) {
    updateUIs(this);
    this.addTimer(() => updateUIs(this), 100);
    void user;
  }

  /** COMSIG_TRY_STORAGE_TAKE_TYPE (signal_take_type()): up to amount of a type taken out to the destination */
  takeType(type: string, destination: Atom, amount = Infinity, checkAdjacent = false, force = false, user: Mob | null = null, inserted?: Item[]) {
    if (!force && checkAdjacent && (!user || !user.canReach(destination) || !user.canReach(this))) return false;
    const taking = this.realLocation().contents.filter((c): c is Item => c instanceof Item && c.isType(type)).slice(0, amount);
    for (const I of taking) {
      I.forceMove(destination);
      inserted?.push(I);
    }
    updateUIs(this);
    return true;
  }

  /** attackby(): put it in; a full bag swallows the click, anything else that won't fit is hit with it */
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/hand_labeler") && (item as Item & { mode?: boolean }).mode) return false;
    if (user.isType("/mob/living/silicon/robot")) return true;
    if (!this.canInsert(item, user)) return this.realLocation().contents.length >= this.storageSlots;
    this.handleItemInsertion(item, false, user);
    return true;
  }

  /** on_attack_hand(): carried, a click opens it (or closes it again); in a pocket it comes out into the hand */
  override attackHand(user: Mob) {
    if (!this.attackHandInteract) return super.attackHand(user);
    if (user.viewingStorage === this && this.loc === user) {
      this.closeStorage(user);
      return true;
    }
    if (this.rustleSound) this.playSound("rustle", 50, true, -5);
    if (user.isType("/mob/living/carbon/human")) {
      const H = user as Human;
      for (const slot of ["l_store", "r_store"] as const) {
        if (H.getSlot(slot) === this && !H.getActiveHeld()) {
          H.unequip(this);
          H.putInHands(this);
          return true;
        }
      }
    }
    if (this.loc === user) {
      if (this.locked) user.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
      else this.openStorage(user, true);
      return true;
    }
    return super.attackHand(user);
  }

  /** attack_self(): locked, or tipped out when it can be */
  override attackSelf(user: Mob): void {
    if (this.locked) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
    if (user.getActiveHeld() === this && this.allowQuickEmpty) this.quickEmpty(user);
  }

  /** canUseStorage(): the living with an arm */
  static canUseStorage(M: Mob): boolean {
    return M.isType("/mob/living") && (M as Mob & { getNumArms(): number }).getNumArms() > 0;
  }

  /** quick_empty(): everything out onto the floor, scattered */
  quickEmpty(M: Mob) {
    if (!Storage.canUseStorage(M) || !M.adjacent(this) || M.incapacitated()) return;
    if (this.locked) return void M.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
    world.events.emit("touched", this, M, null);
    M.toChat(`<span class='notice'>You start dumping out ${escapeHtml(this.name)}.</span>`);
    const T = this.getTurf();
    if (T) this.massRemoveFromStorage(T, [...this.realLocation().contents]);
  }

  /** mass_remove_from_storage(): out they come until something goes off */
  massRemoveFromStorage(target: Atom, things: Atom[], triggerOnFound = true) {
    for (const I of things) {
      if (!(I instanceof Item) || I.loc !== this) continue;
      I.forceMove(target);
      I.pixelX = rand(-10, 10);
      I.pixelY = rand(-10, 10);
      if (triggerOnFound && (I as Findable).onFound?.(null)) break;
    }
    updateUIs(this);
  }

  /** rummage_if_nodrop: a storage item stuck on someone can still be emptied from the strip panel */
  private get rummageIfNodrop() {
    return this.isType("/obj/item/storage");
  }

  override canStrip(stripper: Mob, owner: Mob): boolean {
    return super.canStrip(stripper, owner) || this.rummageIfNodrop;
  }

  override doStrip(stripper: Mob, owner: Mob): boolean {
    if (this.itemFlags & NODROP && this.rummageIfNodrop) {
      this.doQuickEmpty();
      return true;
    }
    return super.doStrip(stripper, owner);
  }

  /** do_quick_empty(): everything out at once, onto the floor beneath unless told where */
  doQuickEmpty(target: Atom | null = null) {
    const T = target ?? this.getTurf();
    if (!T) return;
    for (const I of [...this.realLocation().contents]) if (I instanceof Item) I.forceMove(T);
    updateUIs(this);
  }

  /** emptyStorage() */
  emptyStorage() {
    this.doQuickEmpty();
  }

  /** preattack_intercept(): a gathering bag used on something lying about picks it up, or everything there */
  override preAttack(target: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    if (!(target instanceof Item) || !this.clickGather || target instanceof Storage || resolvedVars(target.type).pocketStorageComponentPath) return super.preAttack(target, user, params);
    if (this.locked) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
      return true;
    }
    if (this.collectionMode === CollectMode.One) {
      if (this.canInsert(target, user)) this.handleItemInsertion(target, false, user);
      return true;
    }
    const loc = target.loc;
    if (!loc?.isTurf()) return true;
    let things = [...loc.contents];
    if (this.collectionMode === CollectMode.Same) things = things.filter((t) => t.isType(target.type));
    if (!things.length) {
      user.toChat(`<span class='warning'>You failed to pick up anything with ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    this.handleMassPickup(things, loc);
    user.toChat(`<span class='notice'>You put everything you could ${this.insertPreposition} ${escapeHtml(this.name)}.</span>`);
    return true;
  }

  /** handle_mass_pickup(): each kind that won't go in is tried only once; a full bag stops */
  handleMassPickup(things: Atom[], thingLoc: Atom) {
    const rejections = new Set<string>();
    for (const I of things) {
      if (!(I instanceof Item) || I.loc !== thingLoc) continue;
      if (rejections.has(I.type)) continue;
      if (!this.canInsert(I, null, true)) {
        if (this.realLocation().contents.length >= this.storageSlots) break;
        rejections.add(I.type);
        continue;
      }
      this.handleItemInsertion(I, true, null);
    }
  }

  /** mousedrop_receive(): the held item dragged onto it goes in */
  override mouseDrop(from: Atom, user: Mob): boolean {
    if (!(from instanceof Item) || !(user.isType("/mob/living/carbon") || user.isType("/mob/living/simple_animal/drone"))) return false;
    if (user.incapacitated() || from !== user.getActiveHeld()) return false;
    if (from instanceof Storage || !this.canInsert(from, null)) return false;
    return this.handleItemInsertion(from, false, user);
  }

  /** playsound(parent, "rustle", 50, 1, -5) */
  rustle() {
    if (this.rustleSound) this.playSound("rustle", 50, true, -5);
  }
  /** on_alt_click(): open it wherever it is, as long as you can reach it */
  override altClick(user: Mob) {
    if (!user.isType("/mob/living") || !user.canReach(this)) return false;
    if (this.locked) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
      return true;
    }
    this.userShowToMob(user);
    this.playSound("rustle", 50, true, -5);
    return true;
  }

  /** Mobs looking into us. Original storage is drawn on the hud, not in a window */
  viewers = new Set<Mob>();
  /** show_to(): `force` opens it without the reach and consciousness checks */
  openStorage(user: Mob, force = false) {
    if (!force && !this.uiCanUse(user)) return;
    if (this.locked) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
      return;
    }
    // Reaching in sets off whatever is waiting there
    if (user.viewingStorage !== this && user.stat === Stat.Conscious) {
      for (const I of [...this.realLocation().contents]) if ((I as Findable).onFound?.(user)) return;
    }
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
    const cols = Math.max(1, Math.min(this.storageSlots, 7));
    if (this.displayNumericalStacking) {
      const shown = [...this.numericalDisplay().values()];
      const rows = Math.max(1, Math.ceil(shown.length / cols));
      return { id: this.id, name: this.name, cols, rows, items: shown.map((d) => ({ ...d.sample.hudItem(), maptext: undefined, count: d.number > 1 ? d.number : undefined })) };
    }
    const items = this.realLocation().contents.filter((c): c is Item => c instanceof Item);
    const rows = Math.max(1, Math.ceil(items.length / cols));
    return { id: this.id, name: this.name, cols, rows, items: items.map((c) => ({ ...c.hudItem(), maptext: undefined })) };
  }
  /** _process_numerical_display(): one box for each type and name */
  protected numericalDisplay(): Map<string, NumberedDisplay> {
    const out = new Map<string, NumberedDisplay>();
    for (const I of this.realLocation().contents) {
      if (!(I instanceof Item) || I.destroyed) continue;
      const key = `${I.type}-${I.name}`;
      const d = out.get(key);
      if (d) d.number++;
      else out.set(key, { sample: I, number: 1 });
    }
    return out;
  }
  refreshViewers() {
    for (const m of [...this.viewers]) {
      if (m.destroyed || m.viewingStorage !== this) this.viewers.delete(m);
      else m.updateHud();
    }
    for (const S of this.storageSlaves) {
      S.refreshViewers();
      updateUIs(S);
    }
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.refreshViewers();
    // on_enter_storage(): the sabre's sheath and the like
    if (thing instanceof Item) thing.onEnterStorage(this);
    world.events.emit("storageInserted", this, thing);
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    this.refreshViewers();
    if (thing instanceof Item) thing.onExitStorage(this);
    world.events.emit("storageRemoved", this, thing);
  }

  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user.holds(this) || user.adjacent(this));
  }
  uiTitle() {
    return this.name;
  }
  /** The contents are laid out on the hud; only kinds with a window of their own (a keypad, a pod launcher) have data */
  uiData(): Record<string, unknown> {
    return {};
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean {
    return false;
  }

  /**
   * mousedrop_onto(): dragged onto you it opens; dragged anywhere else it empties into what that offers as a dumping
   * location. A storage item always swallows the drag (COMPONENT_NO_MOUSEDROP)
   */
  mouseDragTo(over: Atom, M: Mob) {
    world.events.emit("touched", this, M, null);
    if (M.loc?.isType("/obj/mecha")) return true; // stops inventory actions in a mech
    if (over === M) this.userShowToMob(M);
    if (!M.incapacitated()) void this.dumpContentAt(over, M);
    return true;
  }

  /** user_show_to_mob(): open it for someone who can reach it, or anyone when forced */
  userShowToMob(M: Mob, force = false) {
    world.events.emit("touched", this, M, null);
    if (this.locked && !force) {
      M.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
      return false;
    }
    if (force || M.canReach(this, null, true)) this.openStorage(M, true);
    return true;
  }

  /** attack_ghost(): ghosts look inside anything (show_to_ghost) */
  override attackGhost(user: Mob) {
    this.userShowToMob(user, true);
    return true;
  }

  /** dump_content_at(): tipped into whatever the destination's get_dumping_location() offers */
  async dumpContentAt(destObject: Atom, M: Mob): Promise<boolean> {
    const dumpDestination = destObject.getDumpingLocation();
    if ((M.adjacent(this) || M.holds(this)) && dumpDestination && M.adjacent(dumpDestination)) {
      if (this.locked) {
        M.toChat(`<span class='warning'>${escapeHtml(this.name)} seems to be locked!</span>`);
        return false;
      }
      if (await dumpDestination.storageContentsDumpAct(this, M)) {
        this.playSound("rustle", 50, true, -5);
        return true;
      }
    }
    return false;
  }

  /** get_dumping_location(): other storage takes it inside */
  override getDumpingLocation(): Atom | null {
    return this;
  }

  /**
   * component_storage_contents_dump_act(): as much of the other storage as fits comes across. The do_after loop's
   * callback moves everything on its first check, so it is all over at once
   */
  override async storageContentsDumpAct(srcObject: Atom, user: Mob): Promise<boolean> {
    if (!(srcObject instanceof Storage)) return false;
    this.handleMassItemInsertion([...srcObject.contents], srcObject, user);
    user.toChat(`<span class='notice'>You dump as much of ${escapeHtml(srcObject.name)}'s contents ${this.insertPreposition}to ${escapeHtml(this.name)} as you can.</span>`);
    updateUIs(this);
    updateUIs(srcObject);
    this.refreshViewers();
    srcObject.refreshViewers();
    return true;
  }

  /** handle_mass_item_insertion(): each in turn, setting off what waits to be found unless you're looking inside */
  handleMassItemInsertion(things: Atom[], srcObject: Storage, user: Mob) {
    for (const I of things) {
      if (!(I instanceof Item) || I.loc !== srcObject) continue;
      if (user.viewingStorage !== srcObject && (I as Findable).onFound?.(user)) break;
      if (this.canInsert(I, user)) this.handleItemInsertion(I, true, user);
    }
  }

  /** on_move(): whoever can no longer reach it stops seeing inside */
  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    for (const L of [...this.viewers]) if (L.isType("/mob/living") && L.viewingStorage === this && !L.canReach(this)) this.closeStorage(L);
    this.refreshViewers();
  }

  /** emp_act(): passed on to everything inside, unless shielded */
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.empShielded) return;
    for (const A of [...this.realLocation().contents]) A.empAct(severity);
  }

  /** on_deconstruct(): drop_all_on_deconstruct */
  override deconstruct(disassembled = true) {
    this.doQuickEmpty();
    super.deconstruct(disassembled);
  }

  /** set_locked(): locking it closes it on everyone */
  setLocked(state: boolean) {
    this.locked = state;
    if (this.locked) this.closeAll();
  }

  /** close_all() */
  closeAll() {
    let closed = false;
    for (const M of [...this.viewers]) {
      if (M.viewingStorage !== this) continue;
      this.closeStorage(M);
      closed = true;
    }
    return closed;
  }

  /** contents_explosion(): everything inside takes the same blast */
  override exAct(severity: number) {
    for (const c of [...this.contents]) c.exAct(severity);
    super.exAct(severity);
  }
}

/**
 * The bluespace storage component's dump_content_at(): from up to eight tiles away on the same level. Its sounds are
 * played on the component datum, which has no turf, so neither the pshoom nor the buzz is ever heard
 */
export async function bluespaceDumpContentAt(S: Storage, dest: Atom, M: Mob): Promise<boolean> {
  if (!(M.adjacent(S) || M.holds(S))) return false;
  const dumpingLocation = dest.getDumpingLocation();
  const bagT = S.getTurf();
  const destT = dumpingLocation?.getTurf();
  if (!dumpingLocation || !bagT || !destT) return false; // runtimes on the missing turf
  if (bagT.z === destT.z && distance(M, dumpingLocation) < BLUESPACE_DUMPING_RANGE) {
    if (await dumpingLocation.storageContentsDumpAct(S, M)) {
      beam(M, dumpingLocation, "rped_upgrade", "icons/effects/beam", 500);
      return true;
    }
  }
  M.toChat(`The ${escapeHtml(S.name)} buzzes.`);
  return false;
}
const BLUESPACE_DUMPING_RANGE = 8;

/** /obj/item/storage/belt: toolbelts and security belts show what they're holding */
export class Belt extends Storage {
  override type = "/obj/item/storage/belt";
  /** If this is true, the belt will gain overlays based on what it's holding */
  contentOverlays = false;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.contentOverlays) for (const I of this.contents) if (I instanceof Item) o.push(...I.getBeltOverlay());
    return o;
  }

  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    if (this.contentOverlays) this.updateIcon();
  }

  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (this.contentOverlays && !this.destroyed) this.updateIcon();
  }
}

/** /obj/item/storage/bag/trash: fuller and fuller to look at */
export class TrashBag extends Storage {
  override type = "/obj/item/storage/bag/trash";
  /** insertable: whether it hooks onto a janitorial cart */
  insertable = true;

  /** janicart_insert(): the cart takes it as its bag, even when it fails to go in */
  janicartInsert(user: Mob, J: Janicart) {
    if (this.insertable) {
      J.putInCart(this, user);
      J.mybag = this;
      J.updateIcon();
    } else user.toChat(`<span class='warning'>You are unable to fit your ${escapeHtml(this.name)} into the ${escapeHtml(J.name)}.</span>`);
  }

  override initialize() {
    this.insertable = resolvedVars(this.type).insertable !== 0 && resolvedVars(this.type).insertable !== false;
    super.initialize();
    this.updateIcon();
  }

  override updateIconState() {
    const base = String(resolvedVars(this.type).iconState ?? "trashbag");
    const n = this.contents.length;
    this.iconState = n === 0 ? base : n < 12 ? `${base}1` : n < 21 ? `${base}2` : `${base}3`;
  }

  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.updateIcon();
  }

  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (!this.destroyed) this.updateIcon();
  }
}

/**
 * /obj/item/storage/bag/tray: what's on it shows. Hitting someone with it calls quick_empty() without a user,
 * which runtimes before the contents scatter, so it only hits.
 */
export class Tray extends Storage {
  override type = "/obj/item/storage/bag/tray";

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    for (const I of this.contents) o.push(...pictureOf(I));
    return o;
  }

  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    this.updateIcon();
  }

  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (!this.destroyed) this.updateIcon();
  }
}

registerType("/obj/item/storage", Storage);
/** /obj/item/storage/belt/military/snack: whoever sponsored the team */
class SnackRig extends Belt {
  override type = "/obj/item/storage/belt/military/snack";
  override initialize() {
    super.initialize();
    const sponsor = pick(["DonkCo", "Waffle Co.", "Roffle Co.", "Gorlax Marauders", "Tiger Cooperative"]);
    this.desc = `A set of snack-tical webbing worn by athletes of the ${sponsor} VR sports division.`;
  }
}

/** The first aid kits that come in more than one look */
const KIT_LOOKS: Record<string, string[]> = {
  fire: ["ointment", "firefirstaid"],
  toxin: ["antitoxin", "antitoxfirstaid", "antitoxfirstaid2"],
  o2: ["o2", "o2second"],
  brute: ["brute", "brute2"],
};
class FirstAidKit extends Storage {
  override type = "/obj/item/storage/firstaid";
  override initialize() {
    super.initialize();
    for (const [kit, looks] of Object.entries(KIT_LOOKS)) if (this.isType(`/obj/item/storage/firstaid/${kit}`)) this.iconState = pick(looks);
  }
}

registerType("/obj/item/storage/firstaid", FirstAidKit);
registerType("/obj/item/storage/belt", Belt);
registerType("/obj/item/storage/belt/military/snack", SnackRig);
registerType("/obj/item/storage/bag/trash", TrashBag);
registerType("/obj/item/storage/bag/tray", Tray);

/** SLOT_IN_BACKPACK: equip_in_one_of_slots() puts the item in whatever is on the back */
export const SLOT_IN_BACKPACK = "in_backpack";

/**
 * equip_in_one_of_slots(): the first of the labelled slots that takes the item, returning its label. If none
 * does, the item is deleted unless told otherwise.
 */
export function equipInOneOfSlots(H: Human, item: Item, slots: readonly (readonly [string, SlotName | typeof SLOT_IN_BACKPACK])[], qdelOnFail = true): string | null {
  for (const [label, slot] of slots) {
    if (slot === SLOT_IN_BACKPACK) {
      const back = H.slots.back;
      if (back instanceof Storage && back.storageInsert(item, null, true)) return label;
    } else if (H.equipToSlot(item, slot)) return label;
  }
  if (qdelOnFail) item.qdel();
  return null;
}
