// /atom - anything that exists on the map. Turfs, areas, objs, mobs.
// The visual vars are getters/setters so when you go `door.iconState = "open"` the
// network layer notices and tells everyone who can see it. Just like byond did by magic
import type { Appearance, Overlay } from "@vmstation/shared";
import { turnAround } from "@vmstation/shared";
import { Datum } from "./datum";
import type { Movable, ThrownThing } from "./movable";
import type { Turf } from "./turf";
import type { Mob } from "./mob";
import type { Item } from "./item";
import { world } from "./world";
import { dmiPath } from "./iconpaths";

/** NOJAUNT_1: jaunting and incorporeal movement can't enter (transit space, the Hilbert hotel, multicam rooms) */
export const NOJAUNT_1 = 1 << 0;

export class Atom extends Datum {
  override type = "/atom";

  /** Where we are. Turf for things on the floor, a mob/obj for things inside stuff, null for nullspace */
  loc: Atom | null = null;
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
    world.events.emit("opacityChanged", this);
  }
  invisibility = 0;
  /** Flags for what this atom can do. See engine/flags.ts */
  flags1 = 0;
  /** for stuff like windows that only block one side */
  flagsBorder = false;
  /** reqAccess on doors/lockers etc is per type, but lots of atoms use it so it lives here */
  resistanceFlags = 0;

  /** Bumped every time something visual changes. The netcode compares this */
  appearanceVersion = 0;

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
  private _overlays: Overlay[] = [];
  private _turn = 0;
  private _scaleY = 1;
  private _mouseOpacity = 1;
  private _maptext: string | null = null;
  private _lightRange = 0;
  private _lightPower = 1;
  private _lightColor = "#ffffff";

  get name() { return this._name; }
  set name(v: string) { if (v !== this._name) { this._name = v ?? ""; this.changed(); } }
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
  set plane(v: number) { if (v !== this._plane) { this._plane = v; this.changed(); } }
  get color() { return this._color; }
  set color(v: string | null) { if (v !== this._color) { this._color = typeof v === "string" ? v : null; this.changed(); } }
  get alpha() { return this._alpha; }
  set alpha(v: number) { if (v !== this._alpha) { this._alpha = v; this.changed(); } }

  /** atom_colours: a colour at each priority; the most important one shows */
  private atomColours: (string | null)[] | null = null;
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
  /** update_atom_colour() */
  updateAtomColour() {
    this.color = this.atomColours?.find((c) => c) ?? null;
  }
  get pixelX() { return this._pixelX; }
  set pixelX(v: number) { if (v !== this._pixelX) { this._pixelX = v || 0; this.changed(); } }
  get pixelY() { return this._pixelY; }
  set pixelY(v: number) { if (v !== this._pixelY) { this._pixelY = v || 0; this.changed(); } }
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
  get maptext() { return this._maptext; }
  set maptext(v: string | null) { if (v !== this._maptext) { this._maptext = v; this.changed(); } }
  get lightRange() { return this._lightRange; }
  set lightRange(v: number) { if (v !== this._lightRange) { this._lightRange = v || 0; this.lightChanged(); } }
  get lightPower() { return this._lightPower; }
  set lightPower(v: number) { if (v !== this._lightPower) { this._lightPower = v; this.lightChanged(); } }
  get lightColor() { return this._lightColor; }
  set lightColor(v: string) { if (v !== this._lightColor) { this._lightColor = v || "#ffffff"; this.lightChanged(); } }
  /** A light changed: ours, and the holder's too when we're carried (it shines from the holder, see appearance()) */
  lightChanged() {
    this.changed();
    if (this.loc && !this.loc.isTurf()) this.loc.changed();
  }
  get overlays() { return this._overlays; }

  /** Something visual changed, tell the netcode */
  changed() {
    this.appearanceVersion++;
  }

  /** Like tg's update_icon(). override updateIconState and buildOverlays, call this */
  updateIcon() {
    this.updateIconState();
    this._overlays = this.addedOverlays.length ? [...this.buildOverlays(), ...this.addedOverlays] : this.buildOverlays();
    this.changed();
  }
  /** add_overlay()/cut_overlay(): overlays other code puts on this atom, kept across icon updates */
  addedOverlays: Overlay[] = [];
  addOverlay(o: Overlay) {
    this.addedOverlays.push(o);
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
  /** set iconState based on whatever state you're in */
  updateIconState() {}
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
    if (this.pixelY) a.py = this.pixelY;
    if (this._overlays.length) a.overlays = this._overlays;
    if (this.turn) a.turn = this.turn;
    if (this.scaleY !== 1) a.scale = this.scaleY;
    if (this._resize !== 1) a.resize = this._resize;
    if (this.mouseOpacity !== 1) a.mouseOpacity = this.mouseOpacity;
    if (this.invisibility > 0) a.invisible = true;
    if (this.maptext) a.maptext = this.maptext;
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
    // Components without a class of their own (armour plates...) add their lines here
    world.events.emit("examineExtra", this, user, lines);
    return lines;
  }
  /** set true for named things like "Ian" so we don't say "a Ian" */
  properName = false;

  /**
   * CheckParts(): crafting hands the result the parts its recipe keeps. They go inside it, out of the hands of whoever
   * holds them; overrides call this first, then pick what they need from their contents
   */
  checkParts(parts: Atom[]): void {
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
  /** Clicked by a mob holding `item`. return true if you handled it */
  attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    return false;
  }
  /** Ghosts clicking stuff */
  attackGhost(user: Mob): boolean {
    return false;
  }
  /** Silicons clicking from afar */
  attackAI(user: Mob): boolean {
    return this.attackHand(user);
  }
  /** attack_hulk(): a hulk's punch (datums/mutations/hulk.dm). A true return replaces the unarmed attack */
  attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    world.events.emit("hulkAttacked", this, user);
    if (doesAttackAnimation) {
      user.changeNextMove(8);
      world.events.emit("logCombat", user, this, "punched", "hulk powers");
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
  /** Getting shot. return true if it hit */
  bulletAct(proj: Atom): boolean {
    return true;
  }
  /** Fire touching you */
  fireAct(temp: number, volume: number): void {}
  /** blob_act(): the blob (B, a blob structure) is eating or attacking this */
  /** GetVoice(): the name others hear speaking */
  getVoice(): string {
    return this.name;
  }
  /** get_alt_name(): appended to the voice, for speakers whose voice does not match their visible name */
  getAltName(): string {
    return "";
  }
  blobAct(B: Atom | null): unknown {
    return undefined;
  }
  /** rad_act(): a radiation wave passed through us */
  radAct(strength: number): void {}
  /** rad_insulation: how much of a passing wave gets through (1 = all of it) */
  radInsulation = 1;
  /** rad_flags: RAD_PROTECT_CONTENTS, RAD_NO_CONTAMINATE */
  radFlags = 0;
  /** temperature_expose: a gas reaction on your tile got hot enough to burn */
  temperatureExpose(air: unknown, temperature: number, volume: number): void {}
  /** EMP pulse. severity 1 = heavy, 2 = light */
  empAct(severity: number): void {}
  /** Acid */
  acidAct(power: number, volume: number): boolean {
    return false;
  }
  /** Set by the gravity generators (game/power/gravity.ts): has_gravity() where this stands */
  static gravityCheck: (A: Atom) => boolean = () => true;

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

  /** Clicking this atom while adjacent is allowed? override for things like reach-over tables */
  canReach(user: Mob): boolean {
    return true;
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

  /** Called when a mob tries to put something in us via clicking with it */
  allowDrop(): boolean {
    return false;
  }

  // ---- telling people about stuff ----
  /** "Bob hits the window!" to everyone who can see. selfMsg goes to `self` instead */
  visibleMessage(msg: string, selfMsg?: string, blindMsg?: string, self?: Mob | null, range = 7) {
    // mob/visible_message(): a mob's self_message goes to the mob itself
    world.visibleMessage(this, msg, selfMsg, blindMsg, self !== undefined ? self : this.isType("/mob") ? (this as unknown as Mob) : null, range);
  }
  audibleMessage(msg: string, range = 7) {
    world.audibleMessage(this, msg, range);
  }
  playSound(file: string | null | undefined, volume = 50, vary = false, extraRange = 0) {
    if (file) world.playSound(this, file, volume, vary, extraRange);
  }

  override destroy() {
    for (const c of [...this.contents]) c.qdel();
    world.forget(this);
    super.destroy();
  }
}

/** The priorities of an atom's colours (*_COLOUR_PRIORITY): an earlier one shows over a later one */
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
    .replace(/"/g, "&quot;");
}
