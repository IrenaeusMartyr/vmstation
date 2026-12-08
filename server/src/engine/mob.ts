// /mob - things that can be controlled by a player. Humans, ghosts, borgs, ian.
// this is the base, the details are in game/mobs/
import { dirTo, ChatType } from "@vmstation/shared";
import type { HudPacket } from "@vmstation/shared";
import { Movable, distance } from "./movable";
import type { Atom } from "./atom";
import type { Item } from "./item";
import type { Player } from "../net/player";
import type { Mind } from "../game/mind";
import { world } from "./world";
import { escapeHtml } from "./atom";
import { Trait } from "./traits";

/** How alive a mob is. Same numbers as the original stat defines */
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

export class Mob extends Movable {
  override type = "/mob";
  override density = true;

  /** The player controlling us. null = braindead / npc */
  client: Player | null = null;
  /** ckey of whoever last owned this mob, so we know whos body this is */
  ckey: string | null = null;
  /** The mind in this body (datums/mind.dm). Observers share their body's mind for re-entry */
  mind: Mind | null = null;
  /** logging[LOG_SAY]: this mob's spoken lines, oldest first, as log_talk() wrote them */
  sayLog: string[] = [];
  realName = "";
  stat: Stat = Stat.Conscious;
  intent: Intent = Intent.Help;
  /** possible_a_intents: the intents the intent hotkeys pick and cycle through. Null for mobs without any */
  possibleAIntents: Intent[] | null = null;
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
  /** t-ray scanner: until this ms timestamp we see underfloor pipes + cables within trayRange tiles */
  trayUntil = 0;
  trayRange = 3;
  /** pipes_shown: the pipe vision images of a ventcrawler (the pipes of the networks it is crawling through) */
  pipesShown = new Set<Atom>();
  /** Two hands, left then right. Index 0 = left */
  held: (Item | null)[] = [null, null];
  activeHand = 1;
  /** ms timestamp: can't click again until this */
  nextMove = 0;
  /** ms timestamp: can't move again until this */
  nextStep = 0;
  /** The direction key(s) currently held by the player */
  heldDir = 0;
  throwMode = false;
  /** How far we can see in the dark (tiles). 2 = normal humans */
  seeInDark = 2;
  /** lighting_alpha: 255 is normal darkness, night vision eyes see through some of it (192) */
  lightingAlpha = 255;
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
  // ---- languages (the original /datum/language_holder, kept on the mob) ----
  /** languages this mob knows */
  languages: string[] = ["galactic_common"];
  /** languages understood through the body but not spoken (synthetic shadow languages) */
  shadowLanguages: string[] = [];
  /** if set, the only language this mob can speak (slimes, drones, clockwork mobs) */
  onlySpeaksLanguage: string | null = null;
  /** The default language picked in the Language Menu */
  selectedLanguage: string | null = null;
  /** Can speak every language it knows, whatever its tongue says */
  omnitongue = false;
  /** Filled in by game/languages.ts: holder data per mob type and language properties */
  static languageInfo: {
    holderFor(type: string): { languages: string[]; shadow: string[]; onlySpeaks: string | null; all: boolean } | null;
    priority(id: string): number;
    flags(id: string): number;
    all(): string[];
  } | null = null;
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
  /** reset_perspective(): look through something else, or (null) through our own eyes */
  resetPerspective(A: Atom | null) {
    this.eye = A;
  }
  /** typing indicator */
  typing = false;
  /** Mobs that are pretending to be something else (holoparasites, changelings) */
  mobBiotypes: string[] = ["organic"];
  /** a list of the do_after() progress bars running on us */
  doAfters: DoAfter[] = [];
  /** Action buttons along the top of the hud (changeling powers, spells, flashlight toggles) */
  actions: MobAction[] = [];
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

  /** Sends a chat message from someone, with a runechat bubble */
  hearMessage(html: string, type: ChatType, speaker: Atom | null, bubble?: string, tts?: string) {
    this.client?.toChat(html, type, speaker?.id, bubble, tts);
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

  emote(act: string, intentional = true) {
    world.emotes.run(this, act, intentional);
  }

  canSpeak(): boolean {
    return this.stat === Stat.Conscious;
  }

  /** We heard someone talk. Living overrides to deal with deafness, languages etc */
  hear(speaker: Atom, html: string, raw: string, language: string | null, radio: string | null) {
    this.hearMessage(html, radio ? ChatType.Radio : ChatType.Say, radio ? null : speaker, radio ? undefined : raw);
  }

  override initialize() {
    super.initialize();
    // initial_language_holder from the typetree
    const h = Mob.languageInfo?.holderFor(this.type);
    if (h) {
      this.languages = [...h.languages];
      this.shadowLanguages = [...h.shadow];
      this.onlySpeaksLanguage = h.onlySpeaks;
      if (h.all) this.grantAllLanguages(true);
    }
  }

  /** "known", "shadowed" or false, like language_holder/has_language */
  hasLanguage(id: string): "known" | "shadowed" | false {
    if (this.languages.includes(id)) return "known";
    if (this.shadowLanguages.includes(id)) return "shadowed";
    return false;
  }

  /** Do we understand this language */
  understands(language: string | null): boolean {
    return !language || !!this.hasLanguage(language) || this.stat === Stat.Dead;
  }

  /** Could our body produce this language at all (tongues, soul vessels). See Carbon */
  couldSpeakLanguage(_id: string): boolean {
    return true;
  }

  /** atom/movable/can_speak_in_language */
  canSpeakLanguage(id: string): boolean {
    if (!this.hasLanguage(id)) return false;
    if (this.omnitongue) return true;
    return this.couldSpeakLanguage(id) && (!this.onlySpeaksLanguage || this.onlySpeaksLanguage === id);
  }

  /** atom/movable/get_default_language: the selected one, otherwise the highest priority we can speak */
  defaultLanguage(): string | null {
    if (this.selectedLanguage) {
      if (this.canSpeakLanguage(this.selectedLanguage)) return this.selectedLanguage;
      this.selectedLanguage = null;
    }
    let best: string | null = null;
    let bestPri = -Infinity;
    for (const id of this.languages) {
      if (!this.canSpeakLanguage(id)) continue;
      const pri = Mob.languageInfo?.priority(id) ?? 0;
      if (best === null || pri > bestPri) {
        best = id;
        bestPri = pri;
      }
    }
    return best;
  }

  grantLanguage(id: string, shadow = false) {
    const list = shadow ? this.shadowLanguages : this.languages;
    if (!list.includes(id)) list.push(id);
  }

  removeLanguage(id: string, shadow = false) {
    if (shadow) this.shadowLanguages = this.shadowLanguages.filter((x) => x !== id);
    else this.languages = this.languages.filter((x) => x !== id);
  }

  grantAllLanguages(omnitongue = false) {
    for (const id of Mob.languageInfo?.all() ?? []) this.grantLanguage(id);
    if (omnitongue) this.omnitongue = true;
  }

  // ---- clicking ----
  /** next_move_modifier: multiplies click delays (DNA vault arm muscles halve them) */
  nextMoveModifier = 1;
  changeNextMove(deciseconds: number) {
    this.nextMove = Date.now() + deciseconds * this.nextMoveModifier * 100;
  }

  canClick() {
    return Date.now() >= this.nextMove;
  }

  /** is there stuff that stops us doing anything (stunned, cuffed, dead...) */
  incapacitated(ignoreRestraints = false): boolean {
    return this.stat !== Stat.Conscious;
  }

  /** Cuffed? */
  restrained(): boolean {
    return false;
  }

  /** Can we take a step right now */
  canMove(): boolean {
    return this.stat === Stat.Conscious && !this.buckledTo;
  }

  /** The player pressed a direction. Walk, or wiggle in whatever we're stuck in */
  relayMove(dir: number) {
    const now = Date.now();
    // camera_advanced remote control: the keys move the remote eye instead of us
    const remote = this.remoteControl ?? (this.eye as (Atom & { remoteMove?(user: Mob, dir: number): void }) | null);
    if (remote?.remoteMove) {
      remote.remoteMove(this, dir);
      this.nextStep = now + 50;
      return;
    }
    // Watching a camera? Walking snaps your view back to yourself
    if (this.eye && this.eye.isType("/obj/machinery/camera")) {
      this.eye = null;
      return;
    }
    if (this.loc && !this.loc.isTurf()) {
      // In a locker, a mech, a vent... let it decide
      // It can say how long until the next move (crawling through pipes is as quick as walking)
      const delay = (this.loc as any).relaymove?.(this, dir);
      this.nextStep = now + (typeof delay === "number" ? delay : 500);
      return;
    }
    // Ethereal jaunt and friends: drift through walls like a ghost
    if ((this as { traits?: Set<Trait> }).traits?.has(Trait.Jaunting)) {
      const dest = (this.loc as any).getStep?.(dir);
      this.dir = dir;
      if (dest) {
        this.glideMs = 100;
        this.setLoc(dest, true);
      }
      this.nextStep = now + 100;
      return;
    }
    // Riding something that drives (vehicles): it moves, we come along
    const ride = this.buckledTo as { drive?(m: Mob, dir: number): boolean } | null;
    if (ride?.drive && this.stat === Stat.Conscious && !this.incapacitated()) {
      ride.drive(this, dir);
      this.nextStep = now + 50;
      return;
    }
    // Space movement and anything else that wants a say (game/mobs/spacemove.ts)
    const pre = { blocked: false };
    world.events.emit("preMove", this, dir, pre);
    if (pre.blocked) {
      this.nextStep = now + 200;
      return;
    }
    if (!this.canMove()) {
      // Can't move but we can still turn to look around if we're not out cold
      if (this.stat === Stat.Conscious && !this.buckledTo) this.dir = dir;
      return;
    }
    const delay = Math.max(0.5, this.movementDelay());
    // Keep the walking cadence: while a key is held, the next step is due a whole delay after this one was due,
    // not after the tick that happened to run it
    const due = this.nextStep && now - this.nextStep < delay * 100 ? Math.max(this.nextStep, now - 50) : now;
    this.nextStep = due + delay * 100;
    this.glideMs = this.nextStep - now;
    this.step(dir);
  }

  /** deciseconds per tile */
  movementDelay(): number {
    return this.moveIntent === "walk" ? 4 : 1;
  }

  /** Face toward something */
  faceAtom(target: Atom) {
    const me = this.getTurf();
    const t = target.getTurf();
    if (!me || !t || this.buckledTo) return;
    if (t === me) return;
    const dx = t.x - me.x;
    const dy = t.y - me.y;
    // Byond faces the dominant axis, not diagonals
    const d = Math.abs(dx) >= Math.abs(dy) ? dirTo(me.x, 0, t.x, 0) : dirTo(0, me.y, 0, t.y);
    if (d) this.dir = d;
  }

  /** mob/attack_tk(): mobs can't be telekinetically grabbed or attacked */
  override attackTk(_user: Mob) {}

  /** do_attack_animation(): wiggle at something we hit, with the item or an effect icon (ATTACK_EFFECT_SMASH etc) over it */
  doAttackAnimation(target: Atom, item?: Item | null, visualEffectIcon?: string | null) {
    if (visualEffectIcon && !item) world.fx({ kind: "attack", id: this.id, target: target.id, icon: "icons/effects/effects", state: visualEffectIcon }, this);
    else world.fx({ kind: "attack", id: this.id, target: target.id, icon: item?.icon, state: item?.iconState }, this);
  }

  /** examine something (shift click) */
  examinate(target: Atom) {
    if (this.isBlind() && !target.holds?.(this) && target.loc !== this) {
      this.toChat("<span class='notice'>Something is there but you can't see it.</span>");
      return;
    }
    const lines = target.examine(this);
    world.events.emit("examinate", this, target, lines);
    this.toChat(`<div class='examine'>${lines.join("<br>")}</div>`, ChatType.Examine);
  }

  isBlind() {
    return false;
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
    item.layer = 20;
    item.pickup(this);
    item.equipped(this, this.handSlotName(hand));
    world.events.emit("itemEquipped", item, this, this.handSlotName(hand));
    this.updateInhands();
    this.updateHud();
    return true;
  }

  putInActiveHand(item: Item, playSound = false) {
    return this.putInHand(item, this.activeHand, playSound);
  }

  /** Active hand first, then the other one */
  putInHands(item: Item, dropIfFull = true): boolean {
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

  /** Drop something on the floor */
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
    item.layer = 3;
    item.dropped(this);
    return true;
  }

  /** Drop it and send it somewhere else (a table, a bag) */
  transferItemTo(item: Item, dest: Atom): boolean {
    if (!this.isHolding(item) && item.loc !== this) return false;
    if (item.itemFlags & NODROP) return false;
    this.unequip(item);
    item.forceMove(dest);
    item.layer = 3;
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

  /** An item hit us (melee). Living mobs override with damage */
  attackedBy(item: Item, user: Mob) {}

  override attackBy(item: Item, user: Mob): boolean | Promise<boolean> {
    if (user.intent === Intent.Harm || item.force > 0) {
      item.attack(this, user);
      return true;
    }
    return false;
  }

  // ---- doing things that take time ----
  /** The do_after() progress bar. Resolves false if we moved, the target moved, or we got knocked out */
  doAfter(deciseconds: number, target: Atom | null = null, opts: { needHands?: boolean; ignoreMove?: boolean; extraChecks?: () => boolean } = {}): Promise<boolean> {
    return new Promise((resolve) => {
      const d: DoAfter = {
        end: Date.now() + deciseconds * 100,
        start: Date.now(),
        target,
        userLoc: this.loc,
        targetLoc: target?.loc ?? null,
        heldItem: this.getActiveHeld(),
        resolve,
        needHands: opts.needHands ?? true,
        ignoreMove: opts.ignoreMove ?? false,
        extraChecks: opts.extraChecks ?? null,
      };
      this.doAfters.push(d);
      world.doAfters.add(this);
      this.client?.sendProgress(target?.id ?? this.id, deciseconds * 100);
    });
  }

  /** Called by the do-after subsystem every tick */
  tickDoAfters(now: number) {
    for (const d of [...this.doAfters]) {
      let fail = this.destroyed || this.incapacitated();
      if (!d.ignoreMove && this.loc !== d.userLoc) fail = true;
      if (d.target && (d.target.destroyed || (d.target.loc !== d.targetLoc && d.target.loc !== this))) fail = true;
      if (d.needHands && this.getActiveHeld() !== d.heldItem) fail = true;
      if (!fail && d.extraChecks && !d.extraChecks()) fail = true;
      if (fail || now >= d.end) {
        this.doAfters.splice(this.doAfters.indexOf(d), 1);
        if (fail) this.client?.sendProgress(d.target?.id ?? this.id, 0);
        d.resolve(!fail);
      }
    }
    if (!this.doAfters.length) world.doAfters.delete(this);
  }

  addAction(a: MobAction) {
    this.actions = [...this.actions.filter((x) => x.id !== a.id), a];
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

  /** The action buttons as the HUD draws them */
  actionButtons(): NonNullable<HudPacket["actions"]> {
    return this.actions.map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.state, bg: a.bg, unavailable: a.isAvailable ? !a.isAvailable(this) : false, desc: a.desc, theme: a.theme }));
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

  /** Become a ghost, leaving this body behind */
  ghostize(canReenter = true): Mob | null {
    return world.ghostize(this, canReenter);
  }

  /** ckey swap: put `player` in this mob */
  possessedBy(player: Player) {}

  /** How far until stuff is "in view" for this mob (half the view width) */
  viewRange() {
    return 7;
  }

  /** Can you see `target` with your eyes (not just in the view box) */
  canSee(target: Atom): boolean {
    return world.inView(this, target);
  }

  /** adjacent and nothing blocking (like windows on diagonals) */
  adjacent(target: Atom): boolean {
    return world.adjacent(this, target);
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
export interface MobAction {
  id: string;
  name: string;
  icon: string;
  state: string;
  /** Optional background (bg_changeling, bg_spell...) */
  bg?: string;
  /** IsAvailable(): an unavailable button is tinted red */
  isAvailable?(m: Mob): boolean;
  /** desc and buttontooltipstyle: the button's tooltip */
  desc?: string;
  theme?: string;
  use(m: Mob): void;
}

export interface DoAfter {
  end: number;
  start: number;
  target: Atom | null;
  userLoc: Atom | null;
  targetLoc: Atom | null;
  heldItem: Item | null;
  resolve: (ok: boolean) => void;
  needHands: boolean;
  ignoreMove: boolean;
  /** Checked every tick (use_tool's tool_check_callback) */
  extraChecks: (() => boolean) | null;
}

export const NODROP = 1 << 1;
/** NOBLUDGEON: hitting with it is not an attack (no "hit by" message) */
export const NOBLUDGEON = 1 << 7;

export function inRange(a: Atom, b: Atom, range: number) {
  return a.z === b.z && distance(a, b) <= range;
}
