// /mob - things that can be controlled by a player. Humans, ghosts, borgs, ian.
// this is the base, the details are in game/mobs/
import { ChatType, dirTo, turnDir, NORTH, SOUTH, EAST, WEST, UP, DOWN } from "@vmstation/shared";
import type { HudPacket, Overlay } from "@vmstation/shared";
import { Movable, distance } from "./movable";
import type { Atom } from "./atom";
import type { Item } from "./item";
import { getStepMultiz, type Turf } from "./turf";
import type { Player } from "../net/player";
import type { Mind } from "../game/mind";
import { world } from "./world";
import { initial } from "./typetree";
import { escapeHtml } from "./atom";
import { fullscreenPacket, showsWhenDead, type Fullscreen, type FullscreenScreen } from "./fullscreen";
import { TimerFlag } from "./datum";

/** A click as the client sends it: the button, the modifier keys and the pixel within the icon */
export interface ClickParams {
  button: "left" | "right" | "middle";
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  px: number;
  py: number;
  /** BYOND's DblClick: the second click of a double click */
  dbl?: boolean;
  /** Passed on by the click catcher: a click on empty space, which IsObscured() doesn't stop */
  catcher?: boolean;
  [key: string]: unknown;
}

/** Something that takes a mob's clicks before ClickOn() looks at them (a targeted spell, a turret's controls) */
export interface ClickIntercept {
  interceptClickOn(user: Mob, params: ClickParams, A: Atom): boolean;
  /** ranged_mousepointer: the pointer while it takes the clicks */
  readonly rangedMousepointer?: string | null;
}

/** ABOVE_HUD_LAYER: what is held, worn or in an open bag is drawn over the hud */
export const ABOVE_HUD_LAYER = 20;
/** CLICK_CD_MELEE: the delay after hitting something */
export const CLICK_CD_MELEE = 8;
/** CLICK_CD_HANDCUFFED: everything is slow in cuffs */
export const CLICK_CD_HANDCUFFED = 10;
/** CLICK_CD_RANGE */
export const CLICK_CD_RANGE = 4;
/** CLICK_CD_BREAKOUT: after starting to break out of restraints */
export const CLICK_CD_BREAKOUT = 100;
/** CLICK_CD_RESIST: after resisting */
export const CLICK_CD_RESIST = 20;
/** CLICK_CD_CLICK_ABILITY: after a ranged ability takes a click */
export const CLICK_CD_CLICK_ABILITY = 6;

/** How alive a mob is. Same numbers as the original stat defines */
/** The sight flags */
export const BLIND = 1;
export const SEE_MOBS = 4;
export const SEE_OBJS = 8;
export const SEE_TURFS = 16;
/** can see self, no matter what */
export const SEE_SELF = 32;
/** can see through opaque objects */
export const SEE_THRU = 512;
export const SEE_BLACKNESS = 1024;
/** lighting_alpha */
export const LIGHTING_PLANE_ALPHA_VISIBLE = 255;
export const LIGHTING_PLANE_ALPHA_NV_TRAIT = 245;
export const LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE = 192;
export const LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE = 128;
export const LIGHTING_PLANE_ALPHA_INVISIBLE = 0;
/** SEE_INVISIBLE_LIVING: what the living see; ghosts are above it */
export const SEE_INVISIBLE_LIVING = 25;

export enum Stat {
  Conscious = 0,
  SoftCrit = 1,
  Unconscious = 2,
  Dead = 3,
}

/** What clicking someone with an empty hand does. The values go over the wire as is */
/** One /datum/client_colour on a mob (game/client_colour.ts) */
export interface ClientColour {
  readonly type: string;
  /** client.color as BYOND's twelve-number matrix, null for none */
  readonly colour: number[] | null;
  readonly priority: number;
}

/** HUD_STYLE_STANDARD, HUD_STYLE_REDUCED and HUD_STYLE_NOHUD */
export enum HudStyle {
  Standard = 1,
  Reduced = 2,
  NoHud = 3,
}

export enum Intent {
  Help = "help",
  Disarm = "disarm",
  Grab = "grab",
  Harm = "harm",
}

/** show_message() message types */
export enum MessageType {
  /** MSG_VISUAL: needs eyes */
  Visual = 1,
  /** MSG_AUDIBLE: needs ears */
  Audible = 2,
}

/** status_flags: which status effects can be inflicted on a mob */
export enum StatusFlag {
  CanStun = 1 << 0,
  CanKnockdown = 1 << 1,
  CanUnconscious = 1 << 2,
  CanPush = 1 << 3,
  Godmode = 1 << 4,
}

export class Mob extends Movable {
  override type = "/mob";
  override density = true;
  /** status_flags */
  statusFlags = StatusFlag.CanStun | StatusFlag.CanKnockdown | StatusFlag.CanUnconscious | StatusFlag.CanPush;

  /** Moves through space under its own power */
  spacewalk = false;
  /** Goes along when the shuttle it's on leaves */
  moveOnShuttle = true;
  /** mob/shuttleRotate(): pixel offsets aren't the shuttle's to turn, and whoever is buckled turns with their seat */
  override shuttleRotate(rotation: number) {
    if (!this.buckledTo) this.dir = turnDir(this.dir, rotation);
  }
  /** The player controlling us. null = braindead / npc */
  client: Player | null = null;
  /** faction: the sides this mob is on; mobs that share one leave each other alone */
  faction: string[] = ["neutral"];
  /** faction_check_mob(): a faction in common, or with exactMatch, the same factions (each other's REF ones aside) */
  factionCheckMob(target: Mob, exactMatch = false): boolean {
    if (exactMatch) {
      // If they don't have our ref faction, ours is left out, or there would never be an exact match
      const factionSrc = this.faction.filter((f) => f !== factionRef(this) || target.faction.includes(f));
      const factionTarget = target.faction.filter((f) => f !== factionRef(target) || factionSrc.includes(f));
      return factionCheck(factionSrc, factionTarget, true);
    }
    return factionCheck(this.faction, target.faction, false);
  }
  /** key: who plays this mob, connected or not. Nobody's once they have moved on to another; `@` and their key while they are an admin ghost */
  userkey: string | null = null;
  /** LAssailant: the carbon who last grabbed, batoned or stuffed us somewhere */
  lAssailant: Mob | null = null;
  /** The mind in this body (datums/mind.dm). Observers share their body's mind for re-entry */
  mind: Mind | null = null;
  /** logging[LOG_SAY]: this mob's spoken lines, oldest first, as log_talk() wrote them */
  sayLog: string[] = [];
  realName = "";
  stat: Stat = Stat.Conscious;
  intent: Intent = Intent.Help;
  /** A player on help intent, who strikes nothing with a held item or a kick. The original only asks this of some
   *  objects. Mobs without a player hit whatever their own routine sends them at */
  get playerOnHelpIntent(): boolean {
    return this.intent === Intent.Help && !!this.client;
  }
  /** possible_a_intents: the intents the intent hotkeys pick and cycle through. Null for mobs without any */
  possibleAIntents: Intent[] | null = null;
  /** What a_intent_change() overrides do once the intent has changed (a hivebot's alert light) */
  intentChanged() {}
  /** hud_used.hud_version: the standard, reduced or hidden HUD, cycled with F12 */
  hudVersion: HudStyle = HudStyle.Standard;
  /** client_colours: highest priority first; the first is the client's colour */
  clientColours: ClientColour[] = [];
  /** hud_used.hotkey_ui_hidden: the buttons the hotkeys stand in for are off the HUD */
  hotkeyUiHidden = false;
  /**
   * Which body part you target: "chest", "head", "eyes", "mouth", "l_arm" and so on. The typetree
   * declares the mob var as null, but the original zone selector starts on the chest and copies
   * that onto the mob, so a null here always reads back as the chest.
   */
  private _zone: string = "chest";
  get zoneSelected(): string {
    return this._zone;
  }
  set zoneSelected(z: string | null) {
    this._zone = z || "chest";
  }
  moveIntent: "run" | "walk" = "run";
  /** t-ray scanner: until this world.time we see underfloor pipes + cables within trayRange tiles */
  trayUntil = 0;
  trayRange = 3;
  /** pipes_shown: the pipe vision images of a ventcrawler (the pipes of the networks it is crawling through) */
  pipesShown = new Set<Atom>();
  /** Two hands, left then right. Index 0 = left */
  held: (Item | null)[] = [null, null];
  activeHand = 1;
  /** next_move: the world.time it can click again */
  nextMove = 0;
  /** last_bumped: the world.time it last bumped a door open */
  lastBumped = 0;
  /** client.move_delay: the world.time it can step again */
  nextStep = 0;
  /** The direction key(s) currently held by the player */
  heldDir = 0;
  throwMode = false;
  /** throw_item(): mobs that can throw override this; the signal goes out either way */
  throwItem(target: Atom | null) {
    world.events.emit("mobThrow", this, target);
  }
  /** How far we can see in the dark (tiles). 2 = normal humans */
  seeInDark = 2;
  /** lighting_alpha: 255 is normal darkness, night vision eyes see through some of it (192) */
  lightingAlpha = 255;
  /** The alpha of the camera static plane master on this mob's HUD */
  cameraStaticAlpha = 255;
  /** Bitflags SEE_TURFS / SEE_MOBS / SEE_OBJS for xray-ish vision */
  sight = 0;
  /** Lets ghosts see invisible stuff */
  seeInvisible = 0;
  /** update_sight() for a corpse: the dead see through walls (SEE_TURFS|SEE_MOBS|SEE_OBJS) and see ghosts
   *  (SEE_INVISIBLE_OBSERVER), from wherever their body lies */
  viewSeeInvisible() {
    return this.stat === Stat.Dead && !this.isType("/mob/dead") ? Math.max(this.seeInvisible, 60) : this.seeInvisible;
  }
  viewSight() {
    return this.stat === Stat.Dead && !this.isType("/mob/dead") ? this.sight | 4 | 8 | 16 : this.sight;
  }
  /** for mobs that are an AI eye / camera: where the view is centered. null = on us */
  eye: Atom | null = null;
  /** remote_control: something the movement keys steer instead of us, wherever the view is */
  remoteControl: (Atom & { remoteMove(user: Mob, dir: number): void }) | null = null;
  /** machine: the machine being used (set_machine); its check_eye() runs every Life() */
  machine: (Atom & { checkEye?(user: Mob): void; onUnsetMachine?(user: Mob): void }) | null = null;
  /** set_machine() */
  setMachine(O: Mob["machine"]) {
    if (this.machine) this.unsetMachine();
    this.machine = O;
  }
  /** unset_machine() */
  unsetMachine() {
    const M = this.machine;
    this.machine = null;
    M?.onUnsetMachine?.(this);
  }
  /** reset_perspective(): look through something else; with nothing, through our own eyes on a turf and through
   *  what holds us otherwise. Looking at ourselves or the turf we stand on is our own eyes again */
  resetPerspective(A: Atom | null = null) {
    if (A) {
      if (A.isTurf()) this.eye = A !== this.loc ? A : null;
      else if (A instanceof Movable) this.eye = A !== this ? A : null;
    } else this.eye = this.loc && !this.loc.isTurf() ? this.loc : null;
  }

  /** The remote view fullscreen of the thing we look through (get_remote_view_fullscreens()) */
  protected updateRemoteView() {
    const eye = this.eye;
    if (eye && eye !== this) eye.getRemoteViewFullscreens(this);
    else this.clearFullscreen("remote_view", 0);
  }
  /** typing indicator */
  typing = false;
  /** Mobs that are pretending to be something else (holoparasites, changelings) */
  mobBiotypes: string[] = ["organic"];
  /** a list of the do_after() progress bars running on us */
  doAfters: DoAfter[] = [];
  /** Action buttons along the top of the hud (changeling powers, spells, flashlight toggles) */
  actions: MobAction[] = [];
  /** research_scanner: how many research scanners (science goggles) are switched on; examine shows research prospects */
  researchScanner = 0;
  /** Ui windows we have open, by id */
  openWindows = new Map<string, Atom | null>();

  isMob(): this is Mob {
    return true;
  }

  // ---- talking to the player ----
  /** to_chat(). html must already be safe! Escape player text with escapeHtml */
  toChat(html: string, type: ChatType = ChatType.Info) {
    this.client?.toChat(html, type);
  }

  /** show_message(): a message seen or heard. Only the living lose the senses for it */
  showMessage(msg: string, _type = 0, _altMsg = "", _altType = 0, chat?: ChatType): void {
    this.toChat(msg, chat);
  }

  /** Sends a chat message from someone (runechat is game/runechat.ts) */
  hearMessage(html: string, type: ChatType, speaker: Atom | null) {
    void speaker;
    this.client?.toChat(html, type);
  }

  // ---- speech ----
  /** You say something out loud. Subclasses do language, radios, accents */
  say(message: string) {
    message = message.trim().slice(0, 1024);
    if (!message) return;
    if (this.stat === Stat.Dead) {
      this.deadsay(message);
      return;
    }
    world.speech.say(this, message);
  }

  deadsay(message: string) {
    world.speech.deadchat(this, message);
  }

  /** emote(): intentional when the player asked for it, rather than it happening to them */
  emote(act: string, intentional = false, message = "") {
    world.emotes.run(this, act, intentional, message);
  }

  canSpeak(): boolean {
    return this.stat === Stat.Conscious;
  }

  /** We heard someone talk. Living overrides to deal with deafness, languages etc */
  hear(speaker: Atom, html: string, raw: string, language: string | null, radio: string | null) {
    void raw;
    this.hearMessage(html, radio ? ChatType.Radio : ChatType.Say, radio ? null : speaker);
  }

  /** Do we understand this language */
  understands(language: string | null): boolean {
    return !language || !!this.hasLanguage(language) || this.stat === Stat.Dead;
  }

  // ---- clicking ----
  /** next_move_modifier: multiplies click delays (DNA vault arm muscles halve them) */
  nextMoveModifier = 1;
  changeNextMove(deciseconds: number) {
    this.nextMove = world.time + deciseconds * this.nextMoveModifier;
  }

  canClick() {
    return world.time >= this.nextMove;
  }

  /** is_literate() */
  isLiterate(): boolean {
    return false;
  }

  /** can_read(): not blind and able to read, and told why not */
  canRead(O: Atom): boolean {
    if (this.isBlind()) {
      this.toChat(`<span class='warning'>As you are trying to read ${escapeHtml(O.name)}, you suddenly feel very stupid!</span>`);
      return false;
    }
    if (!this.isLiterate()) {
      this.toChat(`<span class='notice'>You try to read ${escapeHtml(O.name)}, but can't comprehend any of it.</span>`);
      return false;
    }
    return true;
  }

  /** is there stuff that stops us doing anything (stunned, cuffed, dead...) */
  incapacitated(ignoreRestraints = false, _ignoreGrab = false): boolean {
    return this.stat !== Stat.Conscious;
  }

  /** restrained(): cuffed, or (for carbons) held in an aggressive grab unless ignoreGrab */
  restrained(_ignoreGrab = false): boolean {
    return false;
  }

  private grip = 0;
  /** grab_state: how hard we hold what we pull */
  get grabState(): number {
    return this.grip;
  }
  set grabState(state: number) {
    this.grip = state;
    this.gripChanged();
  }
  /** The grip on what we pull was set */
  protected gripChanged(): void {}
  /** set_pull_offsets() and reset_pull_offsets(): where whoever we pull is drawn */
  setPullOffsets(_M: Mob, _grabState?: number): void {}
  resetPullOffsets(_M: Mob, _override = false): void {}
  /** update_mobility(): what we can do now, and whether we lie down */
  updateMobility(): void {}

  /** can_buckle() and can_unbuckle(): whether we can be buckled to things, and let go of, at all */
  canBeBuckled(): boolean {
    return true;
  }
  canBeUnbuckled(): boolean {
    return true;
  }
  /** mob/buckle_mob(): most mobs are dense, so whoever is next to us steps onto our tile first */
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (M.buckledTo) return false;
    const T = this.getTurf();
    if (T && M.loc !== T) {
      const density = this.density;
      this.density = false;
      const stepped = M.step(dirTo(M.x, M.y, T.x, T.y));
      this.density = density;
      if (!stepped) return false;
    }
    return super.buckleMob(M, force, checkLoc, user);
  }
  override postBuckleMob(M: Mob) {
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0) + M.mobBucklingHeight(this);
    if (M.layer < this.layer) M.layer = this.layer + 0.1;
  }
  override postUnbuckleMob(M: Mob) {
    M.layer = Number(initial(M.type, "layer") ?? 4);
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0);
  }
  /** get_mob_buckling_height(): how high up we sit on another mob */
  mobBucklingHeight(_seat: Mob): number {
    return 9;
  }

  /** Can we take a step right now */
  canMove(): boolean {
    return this.stat === Stat.Conscious && !this.buckledTo;
  }

  /** user_movement_hooks: worn things that hear about every step the player chooses to take (the flight pack) */
  userMovementHooks: { interceptUserMove(direct: number, user: Mob, newLoc: Atom | null, oldLoc: Atom | null): void }[] = [];

  /** control_object: the object an admin possessed (Possess Obj), which their movement keys move */
  controlObject: Movable | null = null;
  /** name_archive: the real name kept while possessing an object */
  nameArchive = "";

  /** client/Move(): nothing mid-transformation; a possessed object moves (Move_object()), otherwise the mob does */
  clientMove(dir: number) {
    if (this.notransform) return;
    const O = this.controlObject;
    if (!O) return this.relayMove(dir);
    this.nextStep = world.time + 0.5;
    if (!this.loc || !dir) return;
    if (O.density) {
      O.step(dir);
      if (!this.controlObject) return;
      O.dir = dir;
    } else {
      const T = O.getTurf()?.getStep(dir) ?? null;
      O.forceMove(T);
    }
  }

  /** client/Move(): a mob that isn't living just moves; Living has the rest */
  relayMove(dir: number) {
    this.nextStep = world.time + 0.5;
    if (!this.loc || !dir) return;
    this.step(dir);
  }

  /** deciseconds per tile */
  movementDelay(): number {
    return 0;
  }

  /** face_atom(): turn toward what was clicked; something on our own tile is faced by where it's drawn */
  faceAtom(A: Atom) {
    if (this.buckledTo || this.stat !== Stat.Conscious || !A || !this.x || !this.y || !A.x || !A.y) return;
    const dx = A.x - this.x;
    const dy = A.y - this.y;
    if (!dx && !dy) {
      // Wall items are graphically shifted but on the floor
      if (A.pixelY > 16) this.dir = NORTH;
      else if (A.pixelY < -16) this.dir = SOUTH;
      else if (A.pixelX > 16) this.dir = EAST;
      else if (A.pixelX < -16) this.dir = WEST;
      return;
    }
    if (Math.abs(dx) < Math.abs(dy)) this.dir = dy > 0 ? NORTH : SOUTH;
    else this.dir = dx > 0 ? EAST : WEST;
  }

  // ---- clicking (_onclick/click.dm) ----
  /** notransform: mid-transformation or cinematic; no clicks, no steps */
  notransform = false;
  /** next_click: a world.time; one decisecond between any two clicks, over and above next_move */
  nextClick = 0;
  /** click_intercept: takes every click first (a targeted spell, a turret's controls) */
  clickIntercept: ClickIntercept | null = null;

  /** check_click_intercept(): the client's intercept (buildmode, the camera consoles), then the mob's */
  checkClickIntercept(params: ClickParams, A: Atom): boolean {
    if (this.client?.clickIntercept?.interceptClickOn(this, params, A)) return true;
    return !!this.clickIntercept?.interceptClickOn(this, params, A);
  }

  /** ClickOn(): the modified clicks, then use what's in hand on it (or the hand itself) if it's in reach, or at range */
  clickOn(A: Atom, params: ClickParams) {
    const now = world.time;
    if (now <= this.nextClick) return;
    this.nextClick = now + 1;
    if (this.checkClickIntercept(params, A)) return;
    if (this.notransform) return;
    // COMSIG_MOB_CLICKON
    const cancel = { cancelled: false };
    world.events.emit("mobClickOn", this, A, params, cancel);
    if (cancel.cancelled) return;
    if (params.shift && params.button === "middle") return void this.shiftMiddleClickOn(A);
    if (params.shift && params.ctrl) return this.ctrlShiftClickOn(A);
    if (params.button === "middle") return this.middleClickOn(A);
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return this.altClickOn(A);
    if (params.ctrl) return this.ctrlClickOn(A);

    if (this.incapacitated(true)) return;
    this.faceAtom(A);
    if (this.nextMove > world.time) return;
    if (!params.catcher && A.isObscured()) return;
    if (this.loc?.isType("/obj/mecha")) return void (this.loc as Atom & { clickAction(A: Atom, user: Mob, params: ClickParams): unknown }).clickAction(A, this, params);
    if (this.restrained()) {
      this.changeNextMove(CLICK_CD_HANDCUFFED);
      this.restrainedClickOn(A);
      return;
    }
    if (this.throwMode) return this.throwItem(A);

    const W = this.getActiveHeld();
    if (W && W === A) {
      W.useInHand(this);
      this.updateInhands();
      return;
    }
    // These are always reachable: the user itself, its loc and its inventory
    if (this.directAccess().includes(A)) {
      if (W) W.meleeAttackChain(this, A, params);
      else {
        if (A instanceof Mob) this.changeNextMove(CLICK_CD_MELEE);
        this.unarmedAttack(A, false);
      }
      return;
    }
    // Can't reach anything else from inside lockers or other weirdness
    if (!this.loc?.allowClick()) return;
    // Standard reach, turf to turf or into storage
    if (this.canReach(A, W)) {
      if (W) W.meleeAttackChain(this, A, params);
      else {
        if (A instanceof Mob) this.changeNextMove(CLICK_CD_MELEE);
        this.unarmedAttack(A, true);
      }
    } else if (W) {
      world.events.emit("itemAfterAttack", W, A, this, false);
      W.afterAttack(A, this, false, params);
    } else this.rangedAttack(A, params);
  }

  /** DblClickOn(): ignored by default; the first click of the pair already went through ClickOn() */
  dblClickOn(_A: Atom, _params: ClickParams) {}
  /** CanMobAutoclick(): the deciseconds between the clicks of a held press, 0 for none; carbons ask the item in the active hand */
  canMobAutoclick(_object: Atom, _params: Record<string, number>): number {
    return 0;
  }
  /** canMobMousedown(): what takes the mouse press; carbons hand it to the item in the active hand */
  canMobMousedown(_object: Atom | null, _params: Record<string, number>): Item | null {
    return null;
  }

  /** UnarmedAttack(): touching something with no item in hand. proximity is false when done from afar (telekinesis) */
  unarmedAttack(A: Atom, _proximity: boolean) {
    if (A instanceof Mob) this.changeNextMove(CLICK_CD_MELEE);
  }

  /** RangedAttack(): clicking something out of reach with an empty hand (laser eyes, telekinesis) */
  rangedAttack(A: Atom, params: ClickParams) {
    world.events.emit("mobAttackRanged", this, A, params);
  }

  /** RestrainedClickOn(): clicking while cuffed */
  restrainedClickOn(_A: Atom) {}

  /** MiddleClickOn() */
  middleClickOn(_A: Atom) {}

  /** ShiftClickOn(): examine, for most mobs */
  shiftClickOn(A: Atom) {
    A.shiftClick(this);
  }

  /** CtrlClickOn(): pull, for most mobs */
  ctrlClickOn(A: Atom) {
    A.ctrlClick(this);
  }

  /** AltClickOn() */
  altClickOn(A: Atom) {
    A.altClick(this);
  }

  /** CtrlShiftClickOn() */
  ctrlShiftClickOn(A: Atom) {
    A.ctrlShiftClick(this);
  }

  /** ShiftMiddleClickOn(): point at it */
  shiftMiddleClickOn(A: Atom) {
    return this.pointed(A);
  }

  /** TurfAdjacent(): whether alt-clicking lists that tile; the AI and ghosts see every tile */
  turfAdjacent(T: Turf): boolean {
    return T.adjacent(this);
  }

  /** DirectAccess(): our own contents are always in reach, as well as ourselves and our loc */
  override directAccess(): Atom[] {
    return [...super.directAccess(), ...this.contents];
  }

  /** pointed(): a pointer over something on a tile we can see */
  pointed(A: Atom): boolean {
    if (!this.loc?.isTurf() || !world.inView(this.loc, A)) return false;
    if (A.isType("/obj/effect/temp_visual/point")) return false;
    const tile = A.getTurf();
    if (!tile) return false;
    // The pointer sits on the tile with the pointee's pixel offsets
    world.spawn("/obj/effect/temp_visual/point", tile, { pixel_x: A.pixelX, pixel_y: A.pixelY, invisibility: this.invisibility });
    return true;
  }

  /** mob/attack_tk(): mobs can't be telekinetically grabbed or attacked */
  override attackTk(_user: Mob) {}

  /** do_attack_animation(): wiggle at something we hit, with the item or an effect icon (ATTACK_EFFECT_SMASH etc) over it */
  doAttackAnimation(target: Atom, item?: Item | null, visualEffectIcon?: string | null) {
    if (visualEffectIcon && !item) world.fx({ kind: "attack", id: this.id, target: target.id, icon: "icons/effects/effects", state: visualEffectIcon, effect: true }, this);
    else world.fx({ kind: "attack", id: this.id, target: target.id, icon: item?.icon, state: item?.iconState }, this);
  }

  /** examinate(): examine something (shift click). The blind feel for it first (tgstation#52727 and #53313) */
  examinate(target: Atom) {
    if (!this.isBlind()) return this.showExamine(target);
    void this.blindExamineCheck(target).then((ok) => ok && this.showExamine(target));
  }

  /** blind_examine_check(): whether a blind mob gets to examine it. Only the living are ever blind */
  protected async blindExamineCheck(_target: Atom): Promise<boolean> {
    return true;
  }

  /** examinate()'s examine text */
  private showExamine(target: Atom) {
    const lines = target.examine(this);
    world.events.emit("examinate", this, target, lines);
    this.toChat(`<div class='examine'>${lines.join("<br>")}</div>`, ChatType.Examine);
  }

  isBlind() {
    return false;
  }
  /** SSmobs keeps the living and the dead by z level for playsound(); a camera or a blob's overmind hears nothing */
  get hearsSurroundings(): boolean {
    return this.isType("/mob/living") || this.isType("/mob/dead");
  }
  /** can_hear() */
  canHear(): boolean {
    return true;
  }

  // ---- the fullscreen overlays (_onclick/hud/fullscreen.dm) ----
  /** screens: the fullscreen overlay of each category */
  readonly screens = new Map<string, FullscreenScreen>();
  /** The screens clear_fullscreen() is still animating out */
  private readonly fadingScreens = new Map<FullscreenScreen, string>();

  /** overlay_fullscreen(): a severity of 0 or none leaves a screen of the same type as it was */
  overlayFullscreen(category: string, type: Fullscreen, severity: number | null = null) {
    const screen = this.screens.get(category);
    if (screen && screen.type === type && (!severity || severity === screen.severity)) return screen;
    // A different type needs to be recreated
    if (screen && screen.type !== type) this.clearFullscreen(category, 0);
    const next: FullscreenScreen = { type, severity };
    this.screens.set(category, next);
    this.updateHud();
    return next;
  }

  /** clear_fullscreen(): faded out over the given deciseconds (on the client's time), or gone at once */
  clearFullscreen(category: string, animated = 10) {
    const screen = this.screens.get(category);
    if (!screen) return;
    this.screens.delete(category);
    if (animated) {
      screen.fade = animated;
      this.fadingScreens.set(screen, category);
      this.addTimer(() => {
        this.fadingScreens.delete(screen);
        this.updateHud();
      }, animated, TimerFlag.ClientTime);
    }
    this.updateHud();
  }

  /** clear_fullscreens() */
  clearFullscreens() {
    for (const category of [...this.screens.keys()]) this.clearFullscreen(category);
  }

  /** The screens as the client draws them; reload_fullscreen() drops what isn't shown to the dead */
  fullscreenData(): NonNullable<HudPacket["fullscreens"]> {
    const out: NonNullable<HudPacket["fullscreens"]> = [];
    const dead = this.stat === Stat.Dead;
    for (const [screen, category] of this.fadingScreens) if (!dead || showsWhenDead(screen)) out.push(fullscreenPacket(category, screen));
    for (const [category, screen] of this.screens) if (!dead || showsWhenDead(screen)) out.push(fullscreenPacket(category, screen));
    return out;
  }

  // ---- hands & inventory ----
  getActiveHeld(): Item | null {
    return this.held[this.activeHand] ?? null;
  }
  getInactiveHeld(): Item | null {
    return this.held[1 - this.activeHand] ?? null;
  }
  hasHands() {
    return false;
  }
  /** can_hold_items() */
  /** IsAdvancedToolUser(): guns, RPDs, wall frames and other fiddly things */
  isAdvancedToolUser(): boolean {
    return false;
  }
  canHoldItems() {
    return false;
  }
  isHolding(item: Item) {
    return this.held.includes(item);
  }
  handSlotName(i: number) {
    return i === 0 ? "l_hand" : "r_hand";
  }

  swapHand() {
    // Both hands are on a two-handed weapon
    const held = this.getActiveHeld() as (Item & { wielded?: unknown }) | null;
    if (held?.wielded) return this.toChat(`<span class='warning'>Your other hand is too busy holding ${escapeHtml(held.name)}.</span>`);
    this.activeHand = 1 - this.activeHand;
    this.updateHud();
  }

  /** Put something in a specific hand. Returns false if its full or we have no hands */
  putInHand(item: Item, hand: number, playSound = false): boolean {
    if (!this.hasHands() || this.held[hand]) return false;
    // Missing arms and the like get a veto (game/mobs/limbs.ts)
    const veto = { blocked: false };
    world.events.emit("tryPutInHand", this, hand, veto);
    if (veto.blocked) return false;
    if (item.anchored) return false;
    const holder = item.holder;
    if (holder && holder !== this) return false;
    if (holder === this) this.unequip(item, true);
    else if (item.loc && !item.loc.isTurf()) {
      // Pulling it out of a container
      (item.loc as any).removeFromStorage?.(item, this);
    }
    if (item.pulledBy) item.pulledBy.stopPulling();
    item.forceMove(this);
    this.held[hand] = item;
    item.layer = ABOVE_HUD_LAYER;
    whileEquipping(item, () => {
      item.pickup(this);
      item.equipped(this, this.handSlotName(hand));
    });
    world.events.emit("itemEquipped", item, this, this.handSlotName(hand));
    this.updateInhands();
    this.updateHud();
    return true;
  }

  putInActiveHand(item: Item, playSound = false) {
    return this.putInHand(item, this.activeHand, playSound);
  }

  /** put_in_hands(): a stack merges into a held stack of its kind first, unless told not to; then the active hand,
   * then the other one */
  putInHands(item: Item, dropIfFull = true, mergeStacks = true): boolean {
    const merged = item.mergeIntoHands(this, mergeStacks);
    if (merged !== false) return merged === true;
    if (this.putInHand(item, this.activeHand) || this.putInHand(item, 1 - this.activeHand)) return true;
    if (dropIfFull) {
      const t = this.getTurf();
      if (t) item.forceMove(t);
    }
    return false;
  }

  /** Something left our contents. if it was in a hand (someone forceMove'd it away), let go of it, or
   * we end up holding a ghost of an item that's actually across the station */
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (this.isEquipped(thing)) this.unequip(thing as unknown as Item, true);
  }
  isEquipped(thing: Movable): boolean {
    return this.held.includes(thing as unknown as Item);
  }

  /** spin(): turn clockwise every `speed` deciseconds for `spintime` */
  spin(spintime: number, speed: number) {
    if (spintime < 1 || speed < 1) return;
    const CLOCKWISE: Record<number, number> = { 1: 4, 4: 2, 2: 8, 8: 1 };
    let D = this.dir;
    const step = () => {
      if (this.destroyed) return;
      D = CLOCKWISE[D] ?? D;
      this.dir = D;
      spintime -= speed;
      if (spintime >= speed) this.addTimer(step, speed);
    };
    if (spintime >= speed) this.addTimer(step, speed);
  }

  /** Take an item off us (hands or worn). Doesn't move it anywhere. Returns slot it was in */
  unequip(item: Item, silent = false): string | null {
    // An empty hand isn't holding anything to take off
    if (!item) return null;
    const hi = this.held.indexOf(item);
    if (hi >= 0) {
      this.held[hi] = null;
      if (!silent) item.dropped(this);
      world.events.emit("itemUnequipped", item, this);
      this.updateInhands();
      this.updateHud();
      return this.handSlotName(hi);
    }
    return null;
  }

  /** get_item_by_slot(): what's worn in a slot; nothing for mobs without any */
  getSlot(_slot: string): Item | null {
    return null;
  }

  /** can_equip(): whether an item could go in a slot; nowhere for most mobs */
  canEquip(_item: Item, _slot: string, _silent = false): boolean {
    return false;
  }

  /** equip_to_slot(): put an item in a slot */
  equipToSlot(_item: Item, _slot: string, _force = false): boolean {
    return false;
  }

  /** dropItemToGround(): held or just inside them, it ends up on the floor */
  dropItemToGround(item: Item): boolean {
    if (this.isHolding(item) || item.loc !== this) return this.dropItem(item);
    if (item.itemFlags & NODROP) return false;
    item.forceMove(this.getTurf());
    item.dropped(this);
    return true;
  }

  // ---- the strip panel (mob.dm) ----
  /** show_inv(): show someone our inventory */
  showInv(_user: Mob): void {}

  /** stripPanelUnequip(): we try to take something off someone, from a slot or (with a hand index) their hands */
  async stripPanelUnequip(_what: Item, _who: Mob, _slot: string, _hand: number | null): Promise<void> {}

  /** stripPanelEquip(): we try to put what we hold on someone */
  async stripPanelEquip(_who: Mob, _slot: string, _hand: number | null): Promise<void> {}

  /** Drop something on the floor */
  /** drop_all_held_items() */
  dropAllHeld() {
    for (const h of this.held) if (h) this.dropItem(h);
  }

  dropItem(item: Item | null): boolean {
    if (!item || !this.isHolding(item)) return false;
    if (item.itemFlags & NODROP) {
      this.toChat(`<span class='warning'>${escapeHtml(item.name)} is stuck to your hand!</span>`);
      return false;
    }
    // Silently, so dropped() runs once, after it lands
    this.unequip(item, true);
    const t = this.getTurf();
    if (t) item.forceMove(t);
    else item.qdel();
    item.resetLayer();
    item.dropped(this);
    return true;
  }

  /** Drop it and send it somewhere else (a table, a bag) */
  transferItemTo(item: Item, dest: Atom): boolean {
    if (!this.isHolding(item) && item.loc !== this) return false;
    if (item.itemFlags & NODROP) return false;
    this.unequip(item);
    item.forceMove(dest);
    item.resetLayer();
    return true;
  }

  updateInhands() {
    this.updateIcon();
  }

  /** What's the access on our id card */
  getAccess(): number[] {
    return [];
  }
  /** Silicons, admin ghosts */
  hasUnlimitedAccess(): boolean {
    return false;
  }
  /** has_unlimited_silicon_privilege: silicons, bots, drones and admin ghosts */
  hasUnlimitedSiliconPrivilege: boolean | number = false;
  /** can_see_reagents(): dead guys and silicons can always see reagents */
  canSeeReagents(): boolean {
    return this.stat === Stat.Dead || !!this.hasUnlimitedSiliconPrivilege;
  }

  /** An item hit us (melee). Living mobs override with damage */
  attackedBy(item: Item, user: Mob) {}

  // ---- doing things that take time ----
  /** do_after(): delayed by do_after_coefficent(); ends on moving, losing consciousness, a stun, the target moving away or a change in hand */
  doAfter(deciseconds: number, target: Atom | null = null, opts: { needHands?: boolean; ignoreMove?: boolean; extraChecks?: () => boolean } = {}): Promise<boolean> {
    return this.startDoAfter(DoAfterKind.After, deciseconds * this.doAfterCoefficient(), target, opts);
  }

  /** do_mob(): no delay modifier; ends on either of them moving or going, a change in hand, or being incapacitated */
  doMob(target: Atom, deciseconds = 30, opts: { uninterruptible?: boolean; extraChecks?: () => boolean } = {}): Promise<boolean> {
    return this.startDoAfter(DoAfterKind.Mob, deciseconds, target, { needHands: true, ignoreMove: !!opts.uninterruptible, extraChecks: opts.extraChecks, uninterruptible: opts.uninterruptible });
  }

  /** do_after_coefficent(): what a do_after's delay is multiplied by */
  doAfterCoefficient(): number {
    return 1;
  }

  /** IsStun() || IsParalyzed(), which end a living mob's do_after */
  protected doAfterStunned(): boolean {
    return false;
  }

  private startDoAfter(kind: DoAfterKind, deciseconds: number, target: Atom | null, opts: { needHands?: boolean; ignoreMove?: boolean; extraChecks?: () => boolean; uninterruptible?: boolean }): Promise<boolean> {
    return new Promise((resolve) => {
      const d: DoAfter = {
        id: ++lastDoAfter,
        kind,
        end: world.time + deciseconds,
        start: world.time,
        target,
        userLoc: this.loc,
        // do_after only follows a target that isn't a turf
        targetLoc: target && (kind === DoAfterKind.Mob || !target.isTurf()) ? target.loc : null,
        heldItem: this.getActiveHeld(),
        resolve,
        needHands: opts.needHands ?? true,
        ignoreMove: opts.ignoreMove ?? false,
        uninterruptible: opts.uninterruptible ?? false,
        extraChecks: opts.extraChecks ?? null,
      };
      this.doAfters.push(d);
      world.doAfters.add(this);
      this.client?.sendProgress(target?.id ?? this.id, deciseconds * 100, d.id);
    });
  }

  /** Called by the do-after subsystem every tick */
  tickDoAfters(now: number) {
    for (const d of [...this.doAfters]) {
      const fail = d.kind === DoAfterKind.Mob ? this.doMobFails(d) : this.doAfterFails(d);
      if (fail || now >= d.end) {
        this.doAfters.splice(this.doAfters.indexOf(d), 1);
        if (fail) this.client?.sendProgress(d.target?.id ?? this.id, 0, d.id);
        d.resolve(!fail);
      }
    }
    if (!this.doAfters.length) world.doAfters.delete(this);
  }

  /** do_after()'s checks */
  private doAfterFails(d: DoAfter): boolean {
    if (this.destroyed || this.stat !== Stat.Conscious || (!d.ignoreMove && this.loc !== d.userLoc) || (d.extraChecks && !d.extraChecks())) return true;
    if (this.doAfterStunned()) return true;
    const Tloc = d.targetLoc;
    if (Tloc && !Tloc.destroyed && (!d.target || d.target.destroyed || Tloc !== d.target.loc)) {
      if (d.userLoc !== Tloc || Tloc !== this) return true;
    }
    if (d.needHands) {
      // you can still need a hand even when it's empty: the hand is used to pull something out
      if (d.heldItem && !this.getActiveHeld()) return true;
      if (this.getActiveHeld() !== d.heldItem) return true;
    }
    return false;
  }

  /** do_mob()'s checks */
  private doMobFails(d: DoAfter): boolean {
    if (this.destroyed || !d.target || d.target.destroyed) return true;
    if (d.uninterruptible) return false;
    return this.loc !== d.userLoc || d.target.loc !== d.targetLoc || this.getActiveHeld() !== d.heldItem || this.incapacitated() || (!!d.extraChecks && !d.extraChecks());
  }

  /** Grant(): the button's id among the same-named buttons, and its remembered place from the client's preferences */
  addAction(a: MobAction) {
    if (equippingItem.item && !a.sourceItem) a.sourceItem = equippingItem.item;
    const others = this.actions.filter((x) => x.id !== a.id);
    let bitfield = 0;
    let counter = 0;
    for (const A of others) {
      if (A.name === a.name && A.buttonId) {
        counter += 1;
        bitfield |= A.buttonId;
      }
    }
    bitfield = ~bitfield;
    let bitflag = 1;
    for (let i = 1; i <= counter + 1; i++) {
      if (bitfield & bitflag) {
        a.buttonId = bitflag;
        break;
      }
      bitflag *= 2;
    }
    this.actions = [...others, a];
    const C = this.client;
    if (C) {
      const saved = C.prefs.actionButtonsScreenLocs[`${a.name}_${a.buttonId}`] ?? null;
      // even if it's not defaultly locked we should remember we locked it before (the original's precedence: the id
      // makes it the remembered place either way)
      a.locked = (C.prefs.buttonsLocked || a.buttonId) ? !!saved : false;
      a.moved = a.buttonId ? saved : null;
    }
    this.updateHud();
  }
  removeAction(id: string) {
    this.actions = this.actions.filter((x) => x.id !== id);
    this.updateHud();
  }
  useAction(id: string) {
    const a = this.actions.find((x) => x.id === id);
    // Trigger(): nothing happens while IsAvailable() says no
    if (a && this.canClick() && (!a.isAvailable || a.isAvailable(this))) a.use(this);
  }

  // ---- life ----
  /** Runs every 2 seconds like tg's Life() */
  life(seconds: number) {}

  /** dies. Living overrides */
  death(gibbed = false) {
    this.stat = Stat.Dead;
  }

  /** hud_used.action_buttons_hidden */
  actionButtonsHidden = false;
  /** hud_used.hide_actions_toggle: where it was dragged to, and whether it's locked (prefs.buttons_locked when the HUD is made) */
  hideActionsToggle: { moved: string | null; locked: boolean } | null = null;
  hideToggle() {
    return (this.hideActionsToggle ??= { moved: null, locked: !!this.client?.prefs.buttonsLocked });
  }

  /** update_action_buttons(): the buttons at their dragged places or in rows along the top, none while hidden */
  actionButtons(): NonNullable<HudPacket["actions"]> {
    if (this.actionButtonsHidden) return [];
    return this.actions.map((a, i) => ({
      id: a.id, name: a.name, icon: a.icon, state: a.state, bg: a.bg, unavailable: a.isAvailable ? !a.isAvailable(this) : false, maptext: a.maptext,
      loc: a.moved || buttonNumberToScreenCoords(i + 1),
      cooldown: a.cooldown?.(this) ?? undefined,
      ...(a.look?.() ?? {}),
    }));
  }
  /** The hide/show toggle after the last button, or where it was dragged; off the screen with no buttons showing */
  actionToggleData(): HudPacket["actionToggle"] {
    const T = this.hideToggle();
    if (!this.actionButtonsHidden && !this.actions.length) return null;
    return { loc: T.moved || buttonNumberToScreenCoords(this.actionButtonsHidden ? 1 : this.actions.length + 1), hidden: this.actionButtonsHidden };
  }

  /** Hud stuff the player needs. Subclasses add health, slots etc */
  hudData(): HudPacket {
    return { kind: "none" };
  }

  override onLocChanged(old: Atom | null) {
    super.onLocChanged(old);
    // Original COMSIG_MOVABLE_MOVED + area/Entered: footsteps and ambience listen for this
    world.events.emit("mobMoved", this, old);
    // Walking away from a bag closes it (original hides storage on mob Move)
    if (this.viewingStorage) this.updateHud();
  }

  /** The storage item whose contents are laid out on our hud (original storage show_to) */
  viewingStorage: (Atom & { storageHud(user: Mob): HudPacket["storage"] }) | null = null;
  storageView(): HudPacket["storage"] {
    const s = this.viewingStorage;
    if (!s) return null;
    const v = s.destroyed ? null : s.storageHud(this);
    if (!v) this.viewingStorage = null;
    return v;
  }

  /** update_mouse_pointer(): a readied ability's pointer, or the exosuit's or sealed vehicle's we're in, or the default */
  updateMousePointer() {
    if (!this.client) return;
    const M = this.loc?.isType("/obj/mecha") || this.loc?.isType("/obj/vehicle/sealed") ? (this.loc as Atom & { mousePointer?: string | null }) : null;
    this.client.setMousePointer(this.clickIntercept?.rangedMousepointer ?? M?.mousePointer ?? null);
  }

  updateHud() {
    this.client?.queueHud();
  }

  /** stat panel tabs. Living adds health, ghosts add the orbit list etc */
  /** The alt-clicked turf whose contents show in the stat panel */
  listedTurf: import("./turf").Turf | null = null;
  /** bumped on every alt click, so the stat panel switches to the listed turf each time */
  listedTurfSeq = 0;
  statTabs(): { name: string; lines: [string, string][] }[] {
    return [];
  }

  /** zMove(): up or down a level, where the turfs allow it */
  zMove(dir: number, feedback = false): boolean {
    if (dir !== UP && dir !== DOWN) return false;
    const target = getStepMultiz(this, dir);
    if (!target) {
      if (feedback) this.toChat("<span class='warning'>There's nothing in that direction!</span>");
      return false;
    }
    if (!this.canZMove(dir, target)) {
      if (feedback) this.toChat("<span class='warning'>You couldn't move there!</span>");
      return false;
    }
    this.forceMove(target);
    return true;
  }

  /** canZMove(): can this mob move between levels at all */
  canZMove(_direction: number, _target: Turf | null): boolean {
    return false;
  }

  /** Become a ghost, leaving this body behind */
  ghostize(canReenter = true): Mob | null {
    return world.ghostize(this, canReenter);
  }

  /** userkey swap: put `player` in this mob */
  possessedBy(player: Player) {}

  /** getBackSlot(): the slot equip_to_best_slot() looks in for a backpack */
  getBackSlot(): string {
    return "back";
  }
  /** getBeltSlot(): the slot equip_to_best_slot() looks in for a belt */
  getBeltSlot(): string {
    return "belt";
  }

  /** How far until stuff is "in view" for this mob (half the view width) */
  viewRange() {
    return 7;
  }

  /** Can you see `target` with your eyes (not just in the view box) */
  canSee(target: Atom): boolean {
    return world.inView(this, target);
  }

  override examine(user: Mob): string[] {
    const lines = super.examine(user);
    if (this.stat === Stat.Dead) lines.push(`<span class='deadsay'>${this.name} is limp and unresponsive.</span>`);
    return lines;
  }

  override destroy() {
    for (const h of this.held) h?.qdel();
    this.held = [null, null];
    if (this.client) this.ghostize(false);
    super.destroy();
  }
}

/** An action button. use() runs when clicked */
/** AB_MAX_COLUMNS */
const AB_MAX_COLUMNS = 10;
/** ButtonNumberToScreenCoords(): rows of ten along the top of the screen */
function buttonNumberToScreenCoords(number: number): string {
  const row = Math.floor((number - 1) / AB_MAX_COLUMNS);
  const col = ((number - 1) % AB_MAX_COLUMNS) + 1;
  const coordCol = `+${col - 1}`;
  const coordColOffset = 4 + 2 * col;
  const coordRow = row ? `${-row}` : "+0";
  return `WEST${coordCol}:${coordColOffset},NORTH${coordRow}:-6`;
}

/** The item being picked up or equipped: the buttons its class grants meanwhile are that item's own */
export const equippingItem: { item: Atom | null } = { item: null };
/** Runs an item's pickup()/equipped() with it as the source of any button granted */
export function whileEquipping(item: Atom, fn: () => void) {
  const before = equippingItem.item;
  equippingItem.item = item;
  try {
    fn();
  } finally {
    equippingItem.item = before;
  }
}

export interface MobAction {
  id: string;
  name: string;
  icon: string;
  state: string;
  /** Optional background (bg_changeling, bg_spell...) */
  bg?: string;
  /** IsAvailable(): an unavailable button is tinted red */
  isAvailable?(m: Mob): boolean;
  desc?: string;
  use(m: Mob): void;
  /** The button's id among the owner's buttons of the same name, what its remembered place is saved under */
  buttonId?: number;
  /** moved: the screen_loc it was dragged to */
  moved?: string | null;
  /** The item whose own class granted this button while it was being picked up or equipped */
  sourceItem?: Atom;
  locked?: boolean;
  /** button.maptext: text over the button, such as the seconds left on a cooldown */
  maptext?: string;
  /** A recharge under way: the deciseconds of it left and in all. A departure: the client shows it by draining the
   *  unavailable tint from the bottom up, where the original's button just turns back */
  cooldown?(m: Mob): { left: number; total: number } | null;
  /** An item action's button is the item as it looks (item_action/ApplyIcon()): its colour and overlays too */
  look?(): { color?: Overlay["color"]; overlays?: Overlay[] } | null;
}

/** Which of the original's helpers a timed action is */
export const enum DoAfterKind {
  /** do_after() */
  After,
  /** do_mob() */
  Mob,
}

let lastDoAfter = 0;

export interface DoAfter {
  /** Which progress bar is its own */
  id: number;
  kind: DoAfterKind;
  end: number;
  start: number;
  target: Atom | null;
  userLoc: Atom | null;
  targetLoc: Atom | null;
  heldItem: Item | null;
  resolve: (ok: boolean) => void;
  needHands: boolean;
  ignoreMove: boolean;
  /** do_mob's uninterruptible: only either of them going away stops it */
  uninterruptible: boolean;
  /** Checked every tick (use_tool's tool_check_callback) */
  extraChecks: (() => boolean) | null;
}

/** item_flags BEING_REMOVED: someone is already working their way out of it */
export const BEING_REMOVED = 1 << 0;
export const NODROP = 1 << 1;
/** NOBLUDGEON: hitting with it is not an attack (no "hit by" message) */
export const NOBLUDGEON = 1 << 7;

export function inRange(a: Atom, b: Atom, range: number) {
  return a.z === b.z && distance(a, b) <= range;
}

/** "[REF(mob)]" as a faction: the one every living mob is in alone, and that its minions and allies join */
export function factionRef(m: Atom): string {
  return `ref_${m.id}`;
}

/** faction_check(): whether two faction lists share one, or with exactMatch, whether all of the first is shared */
export function factionCheck(factionA: string[], factionB: string[], exactMatch: boolean): boolean {
  const matches = factionA.filter((f) => factionB.includes(f)).length;
  if (exactMatch) return matches > 0 && matches === factionA.length;
  return matches > 0;
}
