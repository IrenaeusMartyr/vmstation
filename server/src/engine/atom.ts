// /atom - anything that exists on the map. Turfs, areas, objs, mobs.
// The visual vars are getters/setters so when you go `door.iconState = "open"` the
// network layer notices and tells everyone who can see it. Just like byond did by magic
import type { Appearance, Overlay } from "@vmstation/shared";
import { turnAround } from "@vmstation/shared";
import { Datum } from "./datum";
import type { Movable, ThrownThing } from "./movable";
import type { Turf } from "./turf";
import type { Mob } from "./mob";
import type { SoundOptions } from "./sound";
import type { Item } from "./item";
import type { Rcd } from "../game/items/rcd";
import type { RcdVals } from "../game/rcd_defines";
import type { Mecha } from "../game/mecha/mecha";
import type { Projectile } from "../game/combat/weapons";
import { ReagentFlag } from "../game/reagents/reagent_flags";
import { world } from "./world";
import { gridsInUse, markAtom } from "./grids";
import { dmiPath, iconSize } from "./iconpaths";
import { initial } from "./typetree";
import { logCombat } from "../log";

/** NOJAUNT_1: jaunting and incorporeal movement can't enter (transit space, the Hilbert hotel, multicam rooms) */
export const NOJAUNT_1 = 1 << 0;

/** HEAR_1: what recursive_hear_check() uses to determine whether to add something to the hearer list */
export const HEAR_1 = 1 << 3;

/** ON_BORDER_1: a border object (windoors, directional windows) that only blocks its own edge of the tile */
export const ON_BORDER_1 = 1 << 9;

/** INVISIBILITY_ABSTRACT: never seen by anyone */
export const INVISIBILITY_ABSTRACT = 101;

/** PREVENT_CLICK_UNDER_1: dense things that stop clicks on what's drawn beneath them */
export const PREVENT_CLICK_UNDER_1 = 1 << 11;

/** HOLOGRAM_1: made by the holodeck */
export const HOLOGRAM_1 = 1 << 12;

/** TESLA_IGNORE_1: never targeted or hurt by tesla bolts */
export const TESLA_IGNORE_1 = 1 << 13;

/** COMBAT_MESSAGE_RANGE: how far combat messages carry */
export const COMBAT_MESSAGE_RANGE = 3;

/** REFLECT_NORMAL: a projectile a reflector can turn back */
export const REFLECT_NORMAL = 1 << 0;

/** bullet_act() results (__DEFINES/combat.dm) */
export const enum BulletAct {
  /** It's a successful hit, whatever that means in the context of the thing it's hitting */
  Hit = "HIT",
  /** It's a blocked hit, whatever that means in the context of the thing it's hitting */
  Block = "BLOCK",
  /** It pierces through the object regardless of the bullet being piercing by default */
  ForcePierce = "PIERCE",
  /** It hit us but it should hit something on the same turf too. Usually used for turfs */
  Turf = "TURF",
}

/** The reagent holder as atoms see it (game/reagents/holder.ts) */
interface ReagentHolderView {
  flags: number;
  list: { name: string; volume: number }[];
  readonly total: number;
}


/** set_light() brings a smaller range up to this, just barely brighter than the soft light around players */
const MINIMUM_USEFUL_LIGHT_RANGE = 1.4;

/** EMP_PROTECT_SELF, _CONTENTS and _WIRES */
export enum EmpProtect {
  Self = 1 << 0,
  Contents = 1 << 1,
  Wires = 1 << 2,
}

export class Atom extends Datum {
  override type = "/atom";

  /** Where we are. Turf for things on the floor, a mob/obj for things inside stuff, null for nullspace. A setter, so
   *  that every move, setLoc()'s or a direct assignment's, tells the sight and lighting grids (engine/grids.ts) */
  private _loc: Atom | null = null;
  get loc(): Atom | null {
    return this._loc;
  }
  set loc(v: Atom | null) {
    const old = this._loc;
    if (old === v) return;
    this._loc = v;
    if (old?.isTurf()) old.viewVersion++;
    if (v?.isTurf()) v.viewVersion++;
    if (gridsInUse()) {
      markAtom(old);
      markAtom(v);
    }
  }
  /** Stuff inside us */
  contents: Movable[] = [];

  desc: string | null = null;
  density = false;
  /** Blocks vision. Changes are announced (the AI camera net and lighting care) */
  protected _opacity = false;
  get opacity() { return this._opacity; }
  set opacity(v: boolean) {
    v = !!v;
    if (v === this._opacity) return;
    this._opacity = v;
    markAtom(this);
    world.events.emit("opacityChanged", this);
  }
  private _invisibility = 0;
  get invisibility() { return this._invisibility; }
  set invisibility(v: number) {
    if (v === this._invisibility) return;
    this._invisibility = v;
    this.viewChanged();
  }
  /** Flags for what this atom can do. See engine/flags.ts */
  flags1 = 0;
  /** for stuff like windows that only block one side */
  flagsBorder = false;
  /** reqAccess on doors/lockers etc is per type, but lots of atoms use it so it lives here */
  resistanceFlags = 0;

  /** Bumped every time something visual changes. The netcode compares this */
  private _appearanceVersion = 0;
  get appearanceVersion() { return this._appearanceVersion; }
  set appearanceVersion(v: number) {
    this._appearanceVersion = v;
    this.viewChanged();
  }
  /** What a viewer is sent of this atom may have changed: its tile's viewVersion rises (Turf.viewVersion) */
  viewChanged() {
    if (this.isTurf()) this.viewVersion++;
    else if (this._loc?.isTurf()) this._loc.viewVersion++;
  }

  // ---- visual stuff (the netcode watches these) ----
  private _name = "";
  private _icon = "";
  private _iconState = "";
  private _dir = 2;
  private _layer = 2;
  private _plane = 0;
  private _color: string | null = null;
  private _alpha = 255;
  private _pixelX = 0;
  private _pixelY = 0;
  private _pixelZ = 0;
  private _overlays: Overlay[] = [];
  private _turn = 0;
  private _scaleY = 1;
  private _mouseOpacity = 1;
  private _mouseDragPointer = 0;
  private _maptext: string | null = null;
  private _lightRange = 0;
  private _lightPower = 1;
  private _lightColor = "#ffffff";

  get name() { return this._name; }
  /** A name is plain text: markup is taken out as it is set, so a name a player typed can't draw anything where it is shown */
  set name(v: string) {
    v = v == null ? "" : v.includes("<") || v.includes(">") ? v.replace(/[<>]/g, "") : v;
    if (v !== this._name) { this._name = v; this.changed(); }
  }
  get icon() { return this._icon; }
  set icon(v: string) {
    // map/typetree data has the .dmi on the end, client don't want it
    const clean = typeof v === "string" ? dmiPath(v) : "";
    if (clean !== this._icon) { this._icon = clean; this.changed(); }
  }
  get iconState() { return this._iconState; }
  set iconState(v: string) { if (v !== this._iconState) { this._iconState = v ?? ""; this.changed(); } }
  get dir() { return this._dir; }
  set dir(v: number) { if (v !== this._dir && v) { this._dir = v; this.changed(); } }
  get layer() { return this._layer; }
  set layer(v: number) { if (v !== this._layer) { this._layer = v; this.changed(); } }
  get plane() { return this._plane; }
  set plane(v: number) {
    if (v === this._plane) return;
    this._plane = v;
    this.changed();
    // The space plane is never dynamically lit
    if (this.isTurf()) markAtom(this);
  }
  get color() { return this._color; }
  set color(v: string | null) { if (v !== this._color) { this._color = typeof v === "string" ? v : null; this.changed(); } }
  get alpha() { return this._alpha; }
  set alpha(v: number) { if (v !== this._alpha) { this._alpha = v; this.changed(); } }

  /** atom_colours: a colour at each priority; the most important one shows */
  protected atomColours: (string | null)[] | null = null;
  /** add_atom_colour() */
  addAtomColour(colour: string, priority: ColourPriority) {
    (this.atomColours ??= [null, null, null, null])[priority] = colour;
    this.updateAtomColour();
  }
  /** remove_atom_colour(): only if it's still `colour`, when given */
  removeAtomColour(priority: ColourPriority, colour?: string) {
    if (!this.atomColours || (colour !== undefined && this.atomColours[priority] !== colour)) return;
    this.atomColours[priority] = null;
    this.updateAtomColour();
  }
  /** atom_colours = other.atom_colours.Copy() */
  copyAtomColours(other: Atom) {
    this.atomColours = other.atomColours ? [...other.atomColours] : null;
    this.updateAtomColour();
  }
  /** update_atom_colour() */
  updateAtomColour() {
    this.color = this.atomColours?.find((c) => c) ?? null;
  }
  get pixelX() { return this._pixelX; }
  set pixelX(v: number) { if (v !== this._pixelX) { this._pixelX = v || 0; this.changed(); } }
  get pixelY() { return this._pixelY; }
  set pixelY(v: number) { if (v !== this._pixelY) { this._pixelY = v || 0; this.changed(); } }
  /** pixel_z: height above the floor, drawn as pixel_y is */
  get pixelZ() { return this._pixelZ; }
  set pixelZ(v: number) { if (v !== this._pixelZ) { this._pixelZ = v || 0; this.changed(); } }
  get turn() { return this._turn; }
  set turn(v: number) { if (v !== this._turn) { this._turn = v; this.changed(); } }
  /** Vertical squish. Dwarves are 0.8. Feet stay on the floor */
  private _resize = 1;
  /** Uniform scale (resize / transform scale in the original) */
  get resize() { return this._resize; }
  set resize(v: number) { if (v !== this._resize) { this._resize = v; this.changed(); } }
  get scaleY() { return this._scaleY; }
  set scaleY(v: number) { if (v !== this._scaleY) { this._scaleY = v; this.changed(); } }
  get mouseOpacity() { return this._mouseOpacity; }
  set mouseOpacity(v: number) { if (v !== this._mouseOpacity) { this._mouseOpacity = v; this.changed(); } }
  /** mouse_drag_pointer: MOUSE_ACTIVE_POINTER (1) shows the thing itself under the cursor while it's dragged */
  get mouseDragPointer() { return this._mouseDragPointer; }
  set mouseDragPointer(v: number) { if (v !== this._mouseDragPointer) { this._mouseDragPointer = v; this.changed(); } }
  /** maptext_x and maptext_y: the text starts this far from the atom's bottom left corner. Without them it is centred
   *  on the atom, as the original's blocks of text are on a tile */
  maptextAt: { x: number; y: number } | null = null;
  get maptext() { return this._maptext; }
  set maptext(v: string | null) { if (v !== this._maptext) { this._maptext = v; this.changed(); } }
  get lightRange() { return this._lightRange; }
  set lightRange(v: number) {
    v = v > 0 ? Math.max(v, MINIMUM_USEFUL_LIGHT_RANGE) : v || 0;
    if (v === this._lightRange) return;
    this._lightRange = v;
    this.lightChanged();
  }
  get lightPower() { return this._lightPower; }
  set lightPower(v: number) { if (v !== this._lightPower) { this._lightPower = v; this.lightChanged(); } }
  get lightColor() { return this._lightColor; }
  set lightColor(v: string) { if (v !== this._lightColor) { this._lightColor = v || "#ffffff"; this.lightChanged(); } }
  /** A light changed: ours, and the holder's too when we're carried (it shines from the holder, see appearance()) */
  lightChanged() {
    this.changed();
    markAtom(this);
    if (this.loc && !this.loc.isTurf()) this.loc.changed();
  }
  get overlays() { return this._overlays; }

  /** Icon smoothing (icon_smoothing.dm): how the atom joins up with the types in canSmoothWith, or with its own type */
  smooth = 0;
  canSmoothWith: string[] | null = null;
  /** The corners it's drawn with, set by smooth_icon() */
  smoothCorners: Overlay[] | null = null;

  /** Something visual changed, tell the netcode */
  changed() {
    this.appearanceVersion++;
  }

  /** Like tg's update_icon(). override updateIconState and buildOverlays, call this */
  updateIcon() {
    this.updateIconState();
    const own = this.buildOverlays();
    this._overlays = this.smoothCorners || this.addedOverlays.length ? [...(this.smoothCorners ?? []), ...own, ...this.addedOverlays] : own;
    this.changed();
  }
  /** add_overlay()/cut_overlay(): overlays other code puts on this atom, kept across icon updates */
  addedOverlays: Overlay[] = [];
  addOverlay(o: Overlay) {
    this.addedOverlays.push(o);
    this.updateIcon();
  }
  /** copy_overlays(): everything drawn over `other` added over this one too, replacing this one's own if `cutOld` */
  copyOverlays(other: Atom, cutOld = false) {
    if (cutOld) this.addedOverlays = [];
    this.addedOverlays.push(...other.overlays);
    this.updateIcon();
  }
  /** cut_overlays(): every added overlay off */
  cutOverlays() {
    this.addedOverlays = [];
    this.updateIcon();
  }
  cutOverlay(o: Overlay) {
    const i = this.addedOverlays.indexOf(o);
    if (i < 0) return;
    this.addedOverlays.splice(i, 1);
    this.updateIcon();
  }
  /** flick(): play an icon state's animation once over this atom (for its full length unless `ms` is given) */
  flick(state: string, ms?: number) {
    world.fx({ kind: "flick", id: this.id, state, duration: ms }, this);
  }
  /** flick_overlay_view(): an overlay shown for this many deciseconds */
  flickOverlay(o: Overlay, duration: number) {
    this.addOverlay(o);
    this.addTimer(() => this.cutOverlay(o), duration);
  }
  /** set iconState based on whatever state you're in */
  updateIconState() {}
  /** COMSIG_ATOM_CANREACH: adds to `next` what someone must reach to reach what's inside */
  canReachReact(next: Atom[]) {
    next.push(this);
  }
  /** return the overlays this atom should have right now */
  buildOverlays(): Overlay[] {
    return [];
  }

  /** The thing the client actually draws */
  appearance(): Appearance {
    const a: Appearance = {
      name: this.name,
      icon: this.icon,
      state: this.iconState,
      dir: this.dir,
      layer: this.layer,
      plane: this.plane,
    };
    if (this.color) a.color = this.color;
    if (this.alpha !== 255) a.alpha = this.alpha;
    if (this.pixelX) a.px = this.pixelX;
    if (this.pixelY + this.pixelZ) a.py = this.pixelY + this.pixelZ;
    if (this._overlays.length) a.overlays = this._overlays;
    if (this.turn) a.turn = this.turn;
    if (this.scaleY !== 1) a.scale = this.scaleY;
    if (this._resize !== 1) a.resize = this._resize;
    if (this.mouseOpacity !== 1) a.mouseOpacity = this.mouseOpacity;
    if (this.mouseDragPointer === 1) a.dragPointer = true;
    if (this.invisibility > 0) a.invisible = true;
    if (this.maptext) {
      a.maptext = this.maptext;
      if (this.maptextAt) a.maptextAt = this.maptextAt;
    }
    if (this.opacity) a.opaque = true;
    if (this.lightRange > 0) a.light = { range: this.lightRange, power: this.lightPower, color: this.lightColor };
    // light_source top_atom: a light in something's direct contents (a held flashlight, a lit PDA in a pocket)
    // shines from its holder's tile. Anything deeper (a flashlight in a backpack) gives no light
    if (!this.isTurf()) {
      for (const c of this.contents) {
        if (c.lightRange <= 0 || c.lightPower === 0) continue;
        (a.lights ??= []).push({ range: c.lightRange, power: c.lightPower, color: c.lightColor });
      }
    }
    return a;
  }

  // ---- where am i ----
  /** The turf we're on, even if we're inside a backpack inside a locker inside a mech */
  getTurf(): Turf | null {
    let cur: Atom | null = this;
    while (cur && !cur.isTurf()) cur = cur.loc;
    return cur as Turf | null;
  }
  isTurf(): this is Turf {
    return false;
  }
  get x() { return this.getTurf()?.x ?? 0; }
  get y() { return this.getTurf()?.y ?? 0; }
  get z() { return this.getTurf()?.z ?? 0; }

  /** HandleTurfChange(): the turf we're on was ChangeTurfed; by default our contents hear about it */
  handleTurfChange(T: Turf) {
    for (const A of [...this.contents]) A.handleTurfChange(T);
  }

  /** HasProximity(): something crossed one of the proximity monitor checkers we receive for */
  hasProximity(_AM: Movable) {}

  /** is `thing` somewhere inside us, however deep */
  holds(thing: Atom): boolean {
    let cur: Atom | null = thing.loc;
    while (cur) {
      if (cur === this) return true;
      cur = cur.loc;
    }
    return false;
  }

  // ---- interactions. override these! ----
  /** What you see when you shift click */
  examine(user: Mob): string[] {
    const article = /^[aeiou]/i.test(this.name) ? "an" : "a";
    const lines = [`That's ${this.properName ? "" : article + " "}<b>${escapeHtml(this.name)}</b>.`];
    if (this.desc) lines.push(escapeHtml(this.desc));
    const R = this.reagentHolder();
    if (R) {
      if (R.flags & ReagentFlag.Transparent) {
        lines.push("It contains:");
        if (R.list.length) {
          // Show each individual reagent, or just the total volume
          if (user.canSeeReagents()) for (const r of R.list) lines.push(`${r.volume} units of ${escapeHtml(r.name)}`);
          else lines.push(`${R.list.reduce((t, r) => t + r.volume, 0)} units of various reagents`);
        } else lines.push("Nothing.");
      } else if (R.flags & ReagentFlag.AmountVisible) {
        if (R.total) lines.push(`<span class='notice'>It has ${R.total} unit${R.total === 1 ? "" : "s"} left.</span>`);
        else lines.push("<span class='danger'>It's empty.</span>");
      }
    }
    // Components without a class of their own (armour plates...) add their lines here
    world.events.emit("examineExtra", this, user, lines);
    return lines;
  }
  /** reagents: the holder, for those that have one */
  protected reagentHolder(): ReagentHolderView | null {
    return (this as { reagents?: ReagentHolderView | null }).reagents ?? null;
  }
  /** is_open_container(): convenience to see if a container is open for chemistry handling */
  isOpenContainer(): boolean {
    return this.isRefillable() && this.isDrainable();
  }
  /** is_injectable(): can droppers and syringes add to it */
  isInjectable(_user: Mob | null = null, _allowmobs = true): boolean {
    return !!((this.reagentHolder()?.flags ?? 0) & (ReagentFlag.Injectable | ReagentFlag.Refillable));
  }
  /** is_drawable(): can a syringe draw from it */
  isDrawable(_user: Mob | null = null, _allowmobs = true): boolean {
    return !!((this.reagentHolder()?.flags ?? 0) & (ReagentFlag.Drawable | ReagentFlag.Drainable));
  }
  /** is_refillable(): can its reagents be refilled */
  isRefillable(): boolean {
    return !!((this.reagentHolder()?.flags ?? 0) & ReagentFlag.Refillable);
  }
  /** is_drainable(): can it be drained of reagents */
  isDrainable(): boolean {
    return !!((this.reagentHolder()?.flags ?? 0) & ReagentFlag.Drainable);
  }
  /** set true for named things like "Ian" so we don't say "a Ian" */
  properName = false;

  /** singularity_pull(): COMSIG_ATOM_SING_PULL; what each kind of thing does about it is its own override */
  singularityPull(S: Atom, currentSize: number): void {
    world.events.emit("singularityPull", this, S, currentSize);
  }

  /** COMSIG_ATOM_GET_EXAMINE_NAME from the blood decal: an item with blood on it (game/forensics.ts) */
  static bloodStained: (A: Atom) => boolean = () => false;

  /** gender == PLURAL: "some" rather than "a" */
  protected examinePlural(): boolean {
    const own = (this as { gender?: string }).gender;
    if (own !== undefined) return own === "plural";
    return (initial<{ $raw?: string }>(this.type, "gender"))?.$raw === "PLURAL";
  }

  /** get_examine_name(): "\\a [src]", or the atom's article; the blood decal makes it "a blood-stained" */
  getExamineName(_user: Mob): string {
    const article = initial<string>(this.type, "article");
    if (Atom.bloodStained(this)) return `${this.examinePlural() ? "some" : "a"} blood-stained ${escapeHtml(this.name)}`;
    if (article) return `${article} ${escapeHtml(this.name)}`;
    return this.aName();
  }

  /** "\\a [src]": a, an or some, or nothing for a proper name; escaped */
  aName(): string {
    if (this.properName || /^[A-Z]/.test(this.name)) return escapeHtml(this.name);
    if (this.examinePlural()) return `some ${escapeHtml(this.name)}`;
    return `${/^[aeiou]/i.test(this.name) ? "an" : "a"} ${escapeHtml(this.name)}`;
  }

  /** "\\the [src]" (or "\\The"): nothing in front of a proper name; not escaped */
  theName(capital = false): string {
    if (this.properName || /^[A-Z]/.test(this.name)) return this.name;
    return `${capital ? "The" : "the"} ${this.name}`;
  }

  /** get_examine_string(): the icon, then "That's " if asked, then the examine name */
  getExamineString(user: Mob, thats = false): string {
    return `${this.iconHtml()} ${thats ? "That's " : ""}${this.getExamineName(user)}`;
  }

  /** icon2html(): the atom's current icon and state, drawn inline by the client */
  iconHtml(): string {
    return `<span data-icon='${escapeHtml(this.icon ?? "")}' data-state='${escapeHtml(this.iconState ?? "")}'></span>`;
  }

  /**
   * CheckParts(): crafting hands the result the parts its recipe keeps. They go inside it, out of the hands of whoever
   * holds them; overrides call this first, then pick what they need from their contents
   */
  checkParts(parts: Atom[], _recipe?: unknown): void {
    for (const A of parts) {
      const M = A as Atom & { forceMove?(dest: Atom | null): void };
      if (!M.forceMove) continue;
      const holder = M.loc as (Mob & { transferItemTo?(item: Item, dest: Atom): boolean }) | null;
      if (holder?.isMob?.() && holder.transferItemTo?.(M as unknown as Item, this)) continue;
      M.forceMove(this);
    }
  }

  /** handle_ricochet(): a projectile bounced off this; true if it was sent on a new course */
  handleRicochet(_P: Movable): boolean {
    return false;
  }

  /** Empty hand click */
  attackHand(user: Mob): boolean {
    return false;
  }
  /** COMSIG_PARENT_ATTACKBY: what's attached to it (fingerprints, contamination, item-on-item recipes) hears of the hit
   *  before attackby() does; true is COMPONENT_NO_AFTERATTACK */
  attackBySignal(I: Item, user: Mob): boolean {
    world.events.emit("touched", this, user, I);
    const out = { handled: false };
    world.events.emit("itemUsedOn", I, user, this, out);
    return out.handled;
  }
  /** attackby(): hit with an item. True if handled, which stops afterattack() */
  attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    return false;
  }
  /** atom/attack_hand()'s signal: fingerprints, then COMSIG_ATOM_ATTACK_HAND for what's attached to it (clothing
   *  pockets); true is COMPONENT_NO_ATTACK_HAND */
  attackHandSignal(user: Mob): boolean {
    world.events.emit("touched", this, user, null);
    const out = { handled: false };
    world.events.emit("preAttackHand", this, user, out);
    return out.handled;
  }
  /** attack_paw(): a monkey's (or an alien's) hand; COMSIG_ATOM_ATTACK_PAW can stop it */
  attackPaw(user: Mob): boolean {
    const out = { handled: false };
    world.events.emit("attackPaw", this, user, out);
    return out.handled;
  }
  /** attack_alien(): by default the same as a monkey's paw */
  attackAlien(user: Mob): void {
    this.attackPaw(user);
  }
  /** attack_larva(): baby aliens can't do much */
  attackLarva(_user: Mob): void {}
  /** attack_slime(): nothing happens here; true when the glomp landed */
  attackSlime(_user: Mob): boolean {
    return false;
  }
  /** attack_animal(): a simple animal's unarmed attack; true when it landed */
  attackAnimal(_user: Mob): boolean {
    return false;
  }
  /** attack_drone(): defaults to attack_hand; overridden where drones shouldn't do what humans do */
  attackDrone(user: Mob): void {
    if (this.attackHandSignal(user)) return;
    this.attackHand(user);
  }

  /** tool_act(): the tool's behaviour picks the act; true blocks the rest of the attack */
  toolAct(user: Mob, I: Item, toolType: string): boolean | Promise<boolean> {
    switch (toolType) {
      case "crowbar":
        return this.crowbarAct(user, I);
      case "multitool":
        return this.multitoolAct(user, I);
      case "screwdriver":
        return this.screwdriverAct(user, I);
      case "wrench":
        return this.wrenchAct(user, I);
      case "wirecutter":
        return this.wirecutterAct(user, I);
      case "welder":
        return this.welderAct(user, I);
      case "analyzer":
        return this.analyzerAct(user, I);
    }
    return false;
  }
  crowbarAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  multitoolAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  screwdriverAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  wrenchAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  wirecutterAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  welderAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }
  analyzerAct(_user: Mob, _I: Item): boolean | Promise<boolean> {
    return false;
  }

  // ---- modified clicks (_onclick/click.dm) ----
  /** ShiftClick(): examine, if you're looking through your own eyes */
  shiftClick(user: Mob) {
    world.events.emit("clickShift", this, user);
    if (!user.eye || user.eye === user || user.eye === user.loc) user.examinate(this);
  }
  /** CtrlClick(): pull it (or let go, if it's out of reach) */
  ctrlClick(user: Mob) {
    world.events.emit("clickCtrl", this, user);
    if (user.isType("/mob/living")) (user as Mob & { pulled(AM: Atom): void }).pulled(this);
  }
  /** buckle_message_cooldown: the world.time before which whoever is stuck here isn't told again */
  private buckleMessageCooldown = 0;
  /** relaymove()'s default: whoever is buckled to this, or inside it, tried to move */
  refuseMove(user: Mob): void {
    if (this.buckleMessageCooldown > world.time) return;
    this.buckleMessageCooldown = world.time + 50;
    user.toChat(`<span class='warning'>You can't move while buckled to ${escapeHtml(this.name)}!</span>`);
  }
  /** AltClick(): list the contents of its tile in the stat panel, if that tile is in reach */
  altClick(user: Mob) {
    const out = { handled: false };
    world.events.emit("preAltClick", this, user, out);
    if (out.handled) return;
    this.altClickNoInteract(user);
  }
  /** AltClickNoInteract(): just the tile listing */
  altClickNoInteract(user: Mob) {
    const T = this.getTurf();
    if (!T || !user.turfAdjacent(T)) return;
    user.listedTurf = T;
    user.listedTurfSeq++;
    if (user.client) user.client.statTick = 19;
  }
  /** CtrlShiftClick(): COMSIG_CLICK_CTRL_SHIFT */
  ctrlShiftClick(user: Mob) {
    world.events.emit("ctrlShiftClick", user, this);
  }
  /** get_turf_pixel(): the turf it appears to be on, going by its pixel offsets and the size of its icon */
  getTurfPixel(): Turf | null {
    const T = this.getTurf();
    if (!T) return null;
    const size = iconSize(this.icon);
    const roughX = Math.round((this.pixelX + (size.width / 32 - 1) * 16) / 32);
    const roughY = Math.round((this.pixelY + (size.height / 32 - 1) * 16) / 32);
    return world.turfAt(T.x + roughX, T.y + roughY, T.z) ?? null;
  }
  /** IsObscured(): something with PREVENT_CLICK_UNDER_1, dense and drawn above it, on the tile it appears to be on */
  isObscured(): boolean {
    if (!this.loc?.isTurf()) return false;
    const T = this.getTurfPixel();
    if (!T) return false;
    for (const AM of T.contents) if (AM.flags1 & PREVENT_CLICK_UNDER_1 && AM.density && AM.layer > this.layer) return true;
    return false;
  }
  /** AllowClick(): can a mob inside this reach things outside? Only from a turf */
  allowClick(): boolean {
    return false;
  }

  /**
   * update_remote_sight(): looking through this changes the viewer's sight (a mob with night vision loses it through
   * a normal camera); true overrides every other sight update
   */
  updateRemoteSight(_user: Mob): boolean {
    return false;
  }

  /** get_dumping_location(): where a storage item dragged onto this empties out; nowhere by default */
  getDumpingLocation(): Atom | null {
    return null;
  }
  /** storage_contents_dump_act(): a storage item's contents emptied into this; whether it took them */
  async storageContentsDumpAct(_srcObject: Atom, _user: Mob): Promise<boolean> {
    return false;
  }

  /** Ghosts clicking stuff */
  attackGhost(user: Mob): boolean {
    return false;
  }
  /** attack_ai(): silicons clicking from afar. Nothing, as in the original, unless the kind says otherwise (machines,
   *  items, bots, cyborgs and the few structures that answer): not a hand, so the AI doesn't knock on windows */
  attackAI(_user: Mob): boolean {
    return false;
  }

  // ---- the AI's and cyborgs' modified clicks (_onclick/ai.dm, _onclick/cyborg.dm) ----
  /** AICtrlClick() */
  aiCtrlClick(_user: Mob) {}
  /** AIAltClick(): an ordinary alt click */
  aiAltClick(user: Mob) {
    this.altClick(user);
  }
  /** AIShiftClick() */
  aiShiftClick(_user: Mob) {}
  /** AICtrlShiftClick() */
  aiCtrlShiftClick(_user: Mob) {}
  /** attack_robot(): a cyborg's empty-handed click, which is an AI click unless overridden */
  attackRobot(user: Mob): boolean {
    return this.attackAI(user);
  }
  /** BorgCtrlShiftClick(): forwarded to the ordinary click unless overridden */
  borgCtrlShiftClick(user: Mob) {
    this.ctrlShiftClick(user);
  }
  /** BorgShiftClick() */
  borgShiftClick(user: Mob) {
    this.shiftClick(user);
  }
  /** BorgCtrlClick() */
  borgCtrlClick(user: Mob) {
    this.ctrlClick(user);
  }
  /** BorgAltClick() */
  borgAltClick(user: Mob) {
    this.altClick(user);
  }
  /** attack_hulk(): a hulk's punch (datums/mutations/hulk.dm). A true return replaces the unarmed attack */
  attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    world.events.emit("hulkAttacked", this, user);
    if (doesAttackAnimation) {
      user.changeNextMove(8);
      logCombat(user, this, "punched", "hulk powers");
      user.doAttackAnimation(this, null, "smash");
    }
    return false;
  }
  /** attack_tk(): a telekinetic click, by default the user's unarmed attack from a distance (_onclick/telekinesis.dm) */
  attackTk(user: Mob): void {
    world.events.emit("attackTk", this, user);
  }
  /** attack_self_tk(): using a telekinetically held thing on itself */
  attackSelfTk(_user: Mob): void {}
  /** emag'd. return true if something happened */
  emagAct(user: Mob | null): boolean {
    return false;
  }
  /**
   * ex_act(): caught in an explosion. Severity 1 is devastation, 2 heavy and 3 light; `target` is what the explosion
   * was aimed at (a planted charge's target). The base proc passes the explosion on to the contents.
   */
  exAct(severity: number, target?: Atom): void {
    this.contentsExplosion(severity, target);
    // COMSIG_ATOM_EX_ACT
    world.events.emit("atomExAct", this, severity, target);
  }
  /** contents_explosion(): pass an explosion on to what's inside, for the atoms that do */
  contentsExplosion(_severity: number, _target?: Atom): void {}

  /** GetAllContents(): this atom and everything inside it, all the way down */
  getAllContents(): Atom[] {
    const out: Atom[] = [this];
    for (let i = 0; i < out.length; i++) out.push(...out[i].contents);
    return out;
  }
  /** prevent_content_explosion(): true if an explosion right on top of this mustn't reach its contents */
  preventContentExplosion(): boolean {
    return false;
  }
  /** bullet_act(): COMSIG_ATOM_BULLET_ACT, then the projectile's on_hit() */
  bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    world.events.emit("bulletAct", this, P, defZone);
    return P.onHit(this, 0);
  }
  /** Fire touching you */
  fireAct(temp: number, volume: number): boolean | void {}
  /** blob_act(): the blob (B, a blob structure) is eating or attacking this */
  /** GetVoice(): the name others hear speaking */
  getVoice(): string {
    return this.name;
  }
  /** get_alt_name(): appended to the voice, for speakers whose voice does not match their visible name */
  getAltName(): string {
    return "";
  }
  /** mech_melee_attack(): a mech's punch; nothing happens to most things */
  mechMeleeAttack(_M: Mecha): unknown {
    return undefined;
  }
  /** blob_act(): COMSIG_ATOM_BLOB_ACT */
  blobAct(B: Atom | null): unknown {
    world.events.emit("atomBlobAct", this, B);
    return undefined;
  }
  /** rad_act(): a radiation wave passed through us (COMSIG_ATOM_RAD_ACT) */
  radAct(strength: number): void {
    if (world.events.listenerCount("atomRadAct")) world.events.emit("atomRadAct", this, strength);
  }
  /** rad_insulation: how much of a passing wave gets through (1 = all of it) */
  radInsulation = 1;
  /** rad_flags: RAD_PROTECT_CONTENTS, RAD_NO_CONTAMINATE */
  radFlags = 0;
  /** temperature_expose: a gas reaction on your tile got hot enough to burn */
  temperatureExpose(air: unknown, temperature: number, volume: number): void {}
  /** empprotection.dm: what an EMP can't reach of it */
  get empProtection(): number {
    return 0;
  }
  /** emp_act(): an EMP, 1 heavy or 2 light, pulses its wires. Gives back what of it is protected */
  empAct(severity: number): number | void {
    world.events.emit("empAct", this, severity);
    const protection = this.empProtection;
    if (!(protection & EmpProtect.Wires)) (this as { wires?: { empPulse?(): void } }).wires?.empPulse?.();
    return protection;
  }
  /** singularity_act(): eaten by a singularity of current_size; what it's worth to it (nothing, and untouched, here) */
  singularityAct(_currentSize = 0, _S: Atom | null = null): number {
    return 0;
  }
  /** acid_act(): splashed with acid of acidpwr strength (COMSIG_ATOM_ACID_ACT, which nothing listens to) */
  acidAct(_acidpwr: number, _acidVolume: number, _bodyzoneHit: string | null = null): boolean {
    return false;
  }
  /** rcd_vals(): what an RCD in its mode would do to us (the mode it passes on, the delay and the matter), or false */
  rcdVals(_user: Mob, _rcd: Rcd): RcdVals | false {
    return false;
  }
  /** rcd_act(): the RCD's done its work on us. True when something was built or taken apart */
  rcdAct(_user: Mob, _rcd: Rcd, _passedMode: number): boolean {
    return false;
  }
  /** get_remote_view_fullscreens(): the vision impairment of whoever looks through this (an unfocused camera) */
  getRemoteViewFullscreens(_user: Mob) {}
  /** Set by the gravity generators (game/power/gravity.ts): has_gravity() where this stands */
  static gravityCheck: (A: Atom) => boolean = () => true;
  /** has_gravity()'s strength where an atom is, set by power/gravity.ts */
  static gravityLevelOf: (A: Atom) => number = () => 1;

  /**
   * hitby(): something thrown hit this. Returns true when it was dealt with (caught or blocked). A dense thing
   * without gravity sends it bouncing back off after a moment
   */
  hitby(AM: Movable, _skipcatch = false, _hitpush = true, _blocked = false, _TT: ThrownThing | null = null): boolean {
    if (this.density && !Atom.gravityCheck(this)) this.addTimer(() => this.hitbyReact(AM), 2);
    return false;
  }
  /** hitby_react(): what hit us steps back the way it came */
  hitbyReact(AM: Movable) {
    if (!AM.destroyed && AM.loc?.isTurf()) AM.step(turnAround(AM.dir));
  }
  /** Mob bumped into us */
  bumpedBy(thing: Movable): void {}

  /** Adjacent(): within touching range of neighbor. Only turfs and movables have a position to touch from */
  adjacent(_neighbor: Atom): boolean {
    return false;
  }

  /** intercept_zImpact(): catch something falling onto our turf (stairs do) */
  interceptZImpact(_AM: Movable, _levels = 1): boolean {
    return false;
  }

  /** Can `mover` pass through us going from `from`? */
  canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    return !this.density;
  }
  /** Can `mover` leave our tile in that direction? (border objects like windoors) */
  checkExit(mover: Movable, target: Turf): boolean {
    return true;
  }

  // ---- contents ----
  /** Something entered us */
  entered(thing: Movable, oldLoc: Atom | null) {}
  /** Something left us */
  exited(thing: Movable, newLoc: Atom | null) {}
  /** handle_atom_del(): something inside this is being deleted */
  handleAtomDel(_A: Atom): void {}

  /** AllowDrop(): whether things dropped inside us stay here (otherwise they go where we'd drop them) */
  allowDrop(): boolean {
    return false;
  }
  /** drop_location(): where something dropped by or out of us ends up */
  dropLocation(): Atom | null {
    const L = this.loc;
    if (!L) return null;
    return L.allowDrop() ? L : L.dropLocation();
  }

  // ---- telling people about stuff ----
  /** "Bob hits the window!" to everyone who can see. selfMsg goes to `self` instead */
  /** `shown` is told of each mob in sight that was given `msg` itself, not the blind message */
  visibleMessage(msg: string, selfMsg?: string, blindMsg?: string, self?: Mob | null, range = 7, shown?: (m: Mob) => void) {
    // mob/visible_message(): a mob's self_message goes to the mob itself
    world.visibleMessage(this, msg, selfMsg, blindMsg, self !== undefined ? self : this.isType("/mob") ? (this as unknown as Mob) : null, range, shown);
  }
  /** `shown` is told of each mob in range that was given the message */
  audibleMessage(msg: string, range = 7, deafMsg?: string, shown?: (m: Mob) => void) {
    world.audibleMessage(this, msg, range, deafMsg, shown);
  }
  playSound(file: string | null | undefined, volume = 50, vary = false, extraRange = 0, opts?: SoundOptions) {
    if (file) world.playSound(this, file, volume, vary, extraRange, opts);
  }

  override destroy() {
    for (const c of [...this.contents]) c.qdel();
    world.forget(this);
    super.destroy();
  }
}

/** The priorities of an atom's colours (*_COLOUR_PRIORITY): an earlier one shows over a later one */
/** A colour matrix (atom.color = list(...)): twenty numbers, sent to the client as a colour it knows to apply as one */
export function colourMatrix(values: readonly number[]): string {
  return `matrix:${values.join(",")}`;
}

export enum ColourPriority {
  /** Rare effects like greentext colouring mobs, and admins' edits */
  Admin = 0,
  /** The revenant's purple, the black of an electrocution */
  Temporary = 1,
  /** Colour splashed onto an atom (paint on a turf) */
  Washable = 2,
  /** Colour inherent to the atom (blob colour) */
  Fixed = 3,
}

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

/**
 * new /mutable_appearance(other): another atom with everything drawn over it, as overlays for this one to wear. They
 * keep their own order, spread between `layer` and `layer + depth`
 */
export function pictureOf(other: Atom, { px = 0, py = 0, dir = 0, layer = 0, depth = 0.1 }: { px?: number; py?: number; dir?: number; layer?: number; depth?: number } = {}): Overlay[] {
  const base: Overlay = { icon: other.icon, state: other.iconState, layer: 0 };
  if (other.color) base.color = other.color;
  const parts = [base, ...other.overlays].sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  return parts.map((part, i) => ({ ...part, dir: dir || part.dir, px: (part.px ?? 0) + px, py: (part.py ?? 0) + py, layer: layer + ((i + 1) / (parts.length + 1)) * depth }));
}
