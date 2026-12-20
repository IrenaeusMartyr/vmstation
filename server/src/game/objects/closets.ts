// Lockers (crates_lockers/closets.dm): things and people go in when they close and come out when they open. They can
// be locked, welded shut, bolted down, cut apart, stuffed with a body, dived into and broken out of. The plain, secure,
// freezer, cell, personal, infinite and cardboard kinds are here; crates are in crates.ts and body bags in body_bags.ts
import type { Overlay } from "@vmstation/shared";
import { dirTo } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Fullscreen } from "../../engine/fullscreen";
import { hasIconState } from "../../engine/iconpaths";
import { Item } from "../../engine/item";
import { CLICK_CD_BREAKOUT, Intent, NODROP, SEE_MOBS, SEE_OBJS, Stat, type Mob } from "../../engine/mob";
import { distance, Movable } from "../../engine/movable";
import { NODECONSTRUCT_1, type ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { PROCESS_KILL } from "../../controllers/master";
import { SSobj } from "../../controllers/subsystems";
import { log, LogCategory } from "../../log";
import { allStationAccess } from "../access";
import { addFingerprint } from "../forensics";
import { newStack, type Stack } from "../items/items";
import { recursiveOrganCheck } from "../medical/organs";
import { Carbon } from "../mobs/human";
import { Living, MobSize } from "../mobs/living";
import { hasGravity } from "../power/gravity";
import { displayTimeText, pick, prob, rand } from "../util";
import { populate } from "./populate";
import { Structure } from "./structures";
import type { Paper } from "../items/paperwork";

/** OBJ_LAYER and BELOW_OBJ_LAYER: shut, and open underneath what came out of it */
const OBJ_LAYER = 3;
const BELOW_OBJ_LAYER = 2.9;

/** An ID card, or something holding one (GetID()) */
type IdHolder = Item & { getId?(): Item | null };
/** What can be pushed out of by the container inside it (relay_container_resist()) */
type ContainerHolder = Movable & { relayContainerResist?(user: Living, container: Movable): void };

export class Closet extends Structure {
  override type = "/obj/structure/closet";
  override density = true;
  /** The door's overlay, when it isn't the icon state's own */
  iconDoor: string | null = null;
  /** The open overlay follows iconDoor too */
  iconDoorOverride = false;
  /** Has a lock, with its lights */
  secure = false;
  opened = false;
  welded = false;
  locked = false;
  large = true;
  /** Never solid: you can always pass over it */
  wallMounted: boolean | number = false;
  breakoutTime = 120000;
  messageCooldown = 0;
  canWeldShut = true;
  /** Lies down, so nothing dense can be on top of it when it opens or shuts */
  horizontal = false;
  /** Objects that aren't items can go in, and dense ones */
  allowObjects = false;
  allowDense = false;
  denseWhenOpen = false;
  /** The biggest mob it takes, and how many people fit together inside */
  maxMobSize: number = MobSize.Human;
  mobStorageCapacity = 3;
  /** So that nobody can pack hundreds of items in and open it where it would lag everyone */
  storageCapacity = 30;
  cuttingTool = "/obj/item/weldingtool";
  openSound = "sound/machines/click.ogg";
  closeSound = "sound/machines/click.ogg";
  materialDrop: string | null = "/obj/item/stack/sheet/metal";
  materialDropAmount = 2;
  /** The icon it has once wrapped in paper; null can't be wrapped */
  deliveryIcon: string | null = "deliverycloset";
  anchorable = true;
  iconWelded: string | null = "welded";

  override initialize() {
    super.initialize();
    // Placed shut by the map: it takes in whatever the map put on the same tile
    if (world.mapload && !this.opened) this.addTimer(() => this.takeContents(), 100);
    this.populateContents();
    if (!this.destroyed) this.updateIcon();
  }
  /** PopulateContents() */
  populateContents() {
    populate(this);
  }
  override destroy() {
    this.dumpContents();
    super.destroy();
  }

  // ---- looks ----
  override updateIconState() {
    this.layer = this.opened ? BELOW_OBJ_LAYER : OBJ_LAYER;
  }
  override buildOverlays(): Overlay[] {
    const out: Overlay[] = [];
    const add = (state: string | null) => {
      if (state && hasIconState(this.icon, state)) out.push({ icon: this.icon, state, layer: 0.1 * (out.length + 1) });
    };
    if (this.opened) {
      add(`${this.iconDoorOverride ? this.iconDoor : this.iconState}_open`);
      return out;
    }
    add(`${this.iconDoor || this.iconState}_door`);
    if (this.welded) add(this.iconWelded);
    if (this.secure && !this.broken) add(this.locked ? "locked" : "unlocked");
    return out;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.welded) l.push("<span class='notice'>It's welded shut.</span>");
    if (this.anchored) l.push("<span class='notice'>It is <b>bolted</b> to the ground.</span>");
    if (this.opened) l.push("<span class='notice'>The parts are <b>welded</b> together.</span>");
    else if (this.secure) l.push(`<span class='notice'>Alt-click to ${this.locked ? "unlock" : "lock"}.</span>`);
    if (user instanceof Living && user.hasTrait(Trait.Skittish)) l.push(`<span class='notice'>Ctrl-Shift-click ${e(this.name)} to jump inside.</span>`);
    return l;
  }
  /** get_remote_view_fullscreens(): the dead, or those who can't see through it, look out impaired */
  override getRemoteViewFullscreens(user: Mob) {
    if (user.stat === Stat.Dead || !(user.sight & (SEE_OBJS | SEE_MOBS))) user.overlayFullscreen("remote_view", Fullscreen.Impaired, 1);
  }

  // ---- opening and closing ----
  override canPass(_mover: Movable, _target: Turf, _from: Turf | null): boolean {
    return !!this.wallMounted || !this.density;
  }
  override allowDrop() {
    return true;
  }
  /** Someone standing on a crate, or too big to move, is in the way of its lid */
  private somethingLarge(): boolean {
    return !!this.getTurf()?.contents.some((L) => L instanceof Living && (L.anchored || (this.horizontal && L.mobSize > MobSize.Tiny && L.density)));
  }
  canOpen(user: Atom | null): boolean {
    if (this.welded || this.locked) return false;
    if (!this.somethingLarge()) return true;
    (user as Mob | null)?.toChat?.(`<span class='danger'>There's something large on top of ${e(this.name)}, preventing it from opening.</span>`);
    return false;
  }
  canClose(user: Atom | null): boolean {
    if (this.getTurf()?.contents.some((c) => c instanceof Closet && c !== this && !c.wallMounted)) return false;
    if (!this.somethingLarge()) return true;
    (user as Mob | null)?.toChat?.(`<span class='danger'>There's something too large in ${e(this.name)}, preventing it from closing.</span>`);
    return false;
  }
  /** dump_contents(): everything inside out onto the floor */
  dumpContents() {
    const L = this.dropLocation();
    for (const AM of [...this.contents] as Movable[]) {
      AM.forceMove(L);
      // you keep some momentum when getting out of a thrown closet
      if (this.throwing) AM.step(this.dir);
    }
    this.throwing?.finalize(false);
  }
  takeContents() {
    for (const AM of [...(this.dropLocation()?.contents ?? [])] as Movable[]) if (AM !== this && this.insert(AM) === -1) break;
  }
  /** insert(): -1 once it's full, otherwise whether it went in */
  insert(AM: Movable): number | boolean {
    if (this.contents.length >= this.storageCapacity) return -1;
    if (!this.insertionAllowed(AM)) return false;
    AM.forceMove(this);
    return true;
  }
  /** insertion_allowed(): the living (tiny ones as items, and not too many), items, and objects only if it allows them */
  insertionAllowed(AM: Movable): boolean {
    if (AM.isType("/mob")) {
      // let's not put ghosts or camera mobs inside closets...
      if (!(AM instanceof Living)) return false;
      if (AM.anchored || AM.buckledTo || AM.incorporealMove || AM.buckledMobs.length) return false;
      // Tiny mobs are treated as items
      if (AM.mobSize > MobSize.Tiny) {
        if (this.horizontal && AM.density) return false;
        if (AM.mobSize > this.maxMobSize) return false;
        let mobsStored = 0;
        for (const M of this.contents) if (M instanceof Living && ++mobsStored >= this.mobStorageCapacity) return false;
      }
      AM.stopPulling();
      return true;
    }
    if (AM.isType("/obj/structure/closet") || !AM.isType("/obj")) return false;
    if ((!this.allowDense && AM.density) || AM.anchored || AM.buckledMobs.length) return false;
    if (AM instanceof Item && !(AM.itemFlags & NODROP)) return true;
    return this.allowObjects || AM.isType("/obj/effect/dummy/chameleon");
  }
  open(user: Atom | null = null): boolean {
    if (this.opened || !this.canOpen(user)) return false;
    this.playSound(this.openSound, 15, true, -3);
    this.opened = true;
    if (!this.denseWhenOpen) this.density = false;
    this.climbTime *= 0.5; // it's faster to climb onto an open thing
    this.dumpContents();
    this.updateIcon();
    return true;
  }
  close(user: Atom | null = null): boolean {
    if (!this.opened || !this.canClose(user)) return false;
    this.takeContents();
    this.playSound(this.closeSound, 15, true, -3);
    this.climbTime = initial<number>(this.type, "climbTime") ?? 20;
    this.opened = false;
    this.density = true;
    this.updateIcon();
    return true;
  }
  toggle(user: Mob | null): boolean {
    return this.opened ? this.close(user) : this.open(user);
  }
  /** bust_open(): the lock and the welds give way for good */
  bustOpen() {
    this.welded = false;
    this.locked = false;
    this.broken = true;
    this.open();
  }
  /** togglelock() */
  toggleLock(user: Mob, silent = false): void {
    if (!this.secure) return;
    if (this.broken) return void user.toChat(`<span class='warning'>${e(this.name)} is broken!</span>`);
    if (!this.allowed(user)) {
      if (!silent) user.toChat("<span class='notice'>Access Denied</span>");
      return;
    }
    if (user instanceof Carbon) addFingerprint(this, user);
    this.locked = !this.locked;
    const un = this.locked ? "" : "un";
    user.visibleMessage(`<span class='notice'>${e(user.name)} ${un}locks ${e(this.name)}.</span>`, `<span class='notice'>You ${un}lock ${e(this.name)}.</span>`);
    this.updateIcon();
  }

  // ---- hands ----
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (user instanceof Living && user.lying && distance(this, user) > 0) return false;
    if (!this.toggle(user)) this.toggleLock(user);
    return false;
  }
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  override attackRobot(user: Mob): boolean {
    return user.adjacent(this) ? this.attackHand(user) : false;
  }
  /** attack_self_tk(): toggled from a distance as if by hand */
  override attackSelfTk(user: Mob) {
    this.attackHand(user);
  }
  override altClick(user: Mob) {
    super.altClick(user);
    if (!(user instanceof Living) || !user.canUseTopic(this, true) || !this.loc?.isTurf()) return true;
    if (!this.opened && this.secure) this.toggleLock(user);
    return true;
  }
  override ctrlShiftClick(user: Mob) {
    if (!(user instanceof Living) || !user.hasTrait(Trait.Skittish)) return super.ctrlShiftClick(user);
    if (user.canUseTopic(this, true) && user.loc?.isTurf()) this.diveInto(user);
  }
  contextVerbs(_user: Mob): { name: string; label: string }[] {
    return [{ name: "toggleopen", label: "Toggle Open" }];
  }
  runContextVerb(user: Mob, name: string): void {
    if (name !== "toggleopen" || !(user instanceof Living) || !user.canUseTopic(this, true) || !this.loc?.isTurf()) return;
    if (user instanceof Carbon || user.isType("/mob/living/silicon") || user.isType("/mob/living/simple_animal/drone")) this.toggle(user);
    else user.toChat("<span class='warning'>This mob type can't use this verb.</span>");
  }
  /** dive_into(): open it, hop in, pull the door shut and lock it behind you */
  diveInto(user: Living) {
    const here = this.getTurf();
    if (!here) return;
    if (!this.opened) {
      if (this.locked) this.toggleLock(user, true);
      if (!this.open(user)) return void user.toChat("<span class='warning'>It won't budge!</span>");
    }
    const from = user.getTurf();
    if (from && from !== here) user.step(dirTo(from.x, from.y, here.x, here.y));
    if (user.getTurf() !== here) return;
    user.resting = true; // so people can jump into crates without slamming the lid on their head
    const shut = this.close(user);
    user.resting = false;
    if (!shut) return void user.toChat(`<span class='warning'>You can't get ${e(this.name)} to close!</span>`);
    this.toggleLock(user);
    here.visibleMessage(`<span class='warning'>${e(user.name)} dives into ${e(this.name)}!</span>`);
  }

  // ---- items ----
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (this.contents.includes(user)) return false;
    // No afterattack once it has been used on it
    return (await this.toolInteract(W, user)) || (await super.attackBy(W, user, params));
  }
  /** tool_interact(): whether the item did something to it, rather than being a thing to hit it with */
  protected async toolInteract(W: Item, user: Mob): Promise<boolean> {
    const name = e(this.name), who = e(user.name), tool = e(W.name);
    if (this.opened) {
      if (!W.isType(this.cuttingTool)) {
        const L = this.dropLocation();
        if (L) user.transferItemTo(W, L);
        return true;
      }
      if (W.isTool("welder")) {
        if (!W.toolStartCheck(user, 0)) return true;
        user.toChat(`<span class='notice'>You begin cutting ${name} apart...</span>`);
        if (!(await W.useTool(this, user, 4000, 50)) || !this.opened) return true;
        user.visibleMessage(`<span class='notice'>${who} slices apart ${name}.</span>`, `<span class='notice'>You cut ${name} apart with ${tool}.</span>`, "<span class='italics'>You hear welding.</span>");
      } else user.visibleMessage(`<span class='notice'>${who} cut apart ${name}.</span>`, `<span class='notice'>You cut ${name} apart with ${tool}.</span>`);
      this.deconstruct(true);
      return true;
    }
    if (W.isTool("welder") && this.canWeldShut) {
      if (!W.toolStartCheck(user, 0)) return true;
      user.toChat(`<span class='notice'>You begin ${this.welded ? "unwelding" : "welding"} ${name}...</span>`);
      if (!(await W.useTool(this, user, 4000, 50)) || this.opened) return true;
      this.welded = !this.welded;
      this.afterWeld(this.welded);
      user.visibleMessage(`<span class='notice'>${who} ${this.welded ? "welds shut" : "unwelded"} ${name}.</span>`, `<span class='notice'>You ${this.welded ? "weld" : "unwelded"} ${name} with ${tool}.</span>`, "<span class='italics'>You hear welding.</span>");
      log(LogCategory.Game, `${user.userkey ?? "npc"} ${this.welded ? "welded" : "unwelded"} ${this.name} at ${this.x},${this.y}`);
      this.updateIcon();
      return true;
    }
    if (W.isTool("wrench") && this.anchorable) {
      if (!this.anchored && this.loc?.isType("/turf/open/space")) return true;
      this.setAnchored(!this.anchored);
      W.playToolSound(this, 75);
      const did = `${this.anchored ? "anchored" : "unanchored"} ${name} ${this.anchored ? "to" : "from"} the ground.`;
      user.visibleMessage(`<span class='notice'>${who} ${did}</span>`, `<span class='notice'>You ${did}</span>`, "<span class='italics'>You hear a ratchet.</span>");
      return true;
    }
    if (user.intent === Intent.Harm || !(W as IdHolder).getId?.()) return false;
    this.toggleLock(user);
    return true;
  }
  /** after_weld() */
  protected afterWeld(_welded: boolean) {}
  /** MouseDrop_T(): stuffing someone or something into an open closet */
  override async mouseDrop(O: Atom, user: Mob): Promise<boolean> {
    if (!(O instanceof Movable) || O.anchored) return false;
    if (!(user instanceof Living) || user.incapacitated() || user.lying) return false;
    if (!user.adjacent(this) || !user.adjacent(O)) return false;
    // try to climb onto it
    if (user === O) return super.mouseDrop(O, user);
    if (!this.opened || !O.loc?.isTurf()) return false;
    const isMob = O instanceof Living;
    if (!isMob && !(O instanceof Item)) return false;
    const T = this.getTurf();
    addFingerprint(this, user);
    const what = `${e(O.name)} into ${e(this.name)}.</span>`, who = e(user.name);
    user.visibleMessage(`<span class='warning'>${who} ${isMob ? "tries to " : ""}stuff ${what}`, `<span class='warning'>You ${isMob ? "try to " : ""}stuff ${what}`, "<span class='italics'>You hear clanging.</span>");
    if (!isMob) {
      O.forceMove(T);
      return true;
    }
    const stoodAt = this.loc;
    if (await user.doMob(O, 4000, { extraChecks: () => this.loc === stoodAt })) {
      user.visibleMessage(`<span class='notice'>${who} stuffs ${what}`, `<span class='notice'>You stuff ${what}`, "<span class='italics'>You hear a loud metal bang.</span>");
      if (!O.isType("/mob/living/silicon")) O.paralyze(4000);
      O.forceMove(T);
      this.close();
    }
    return true;
  }

  // ---- from the inside ----
  relaymove(user: Mob, _direction = 0): unknown {
    if (user.stat || !this.loc?.isTurf() || !(user instanceof Living)) return;
    if (!this.locked) return void this.containerResist(user);
    if (this.messageCooldown > world.time) return;
    this.messageCooldown = world.time + 5000;
    user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
  }
  /** container_resist(): straight out if it isn't held shut, and otherwise two minutes of pushing */
  async containerResist(user: Living): Promise<void> {
    if (this.opened) return;
    const inside = this.loc instanceof Movable ? (this.loc as ContainerHolder) : null;
    if (!inside && !this.welded && !this.locked) return void this.open();
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = world.time + CLICK_CD_BREAKOUT;
    if (inside) return void inside.relayContainerResist?.(user, this);
    const name = e(this.name);
    user.visibleMessage(
      `<span class='warning'>${name} begins to shake violently!</span>`,
      `<span class='notice'>You lean on the back of ${name} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`,
      `<span class='italics'>You hear banging from ${name}.</span>`,
    );
    if (await user.doAfter(this.breakoutTime, this)) {
      if (user.stat !== Stat.Conscious || user.loc !== this || this.opened || (!this.locked && !this.welded)) return;
      // we check after a while whether there is a point of resisting anymore and whether the user is capable of resisting
      user.visibleMessage(`<span class='danger'>${e(user.name)} successfully broke out of ${name}!</span>`, `<span class='notice'>You successfully break out of ${name}!</span>`);
      this.bustOpen();
    } else if (user.loc === this) user.toChat(`<span class='warning'>You fail to break out of ${name}!</span>`); // not after having got out already
  }

  // ---- damage ----
  override deconstruct(_disassembled = true) {
    if (this.destroyed) return;
    if (this.materialDrop && this.materialDropAmount && !(this.flags1 & NODECONSTRUCT_1)) newStack(this.materialDrop, this.loc, this.materialDropAmount);
    this.qdel();
  }
  override objBreak() {
    if (!this.broken && !(this.flags1 & NODECONSTRUCT_1)) this.bustOpen();
  }
  /** emag_act(): a secure closet's lock is scrambled and breaks open for good */
  override emagAct(user: Mob | null) {
    if (!this.secure || this.broken) return false;
    user?.visibleMessage(`<span class='warning'>Sparks fly from ${e(this.name)}!</span>`, `<span class='warning'>You scramble ${e(this.name)}'s lock, breaking it open!</span>`, "<span class='italics'>You hear a faint electrical spark.</span>");
    this.playSound("sparks", 50, true);
    this.broken = true;
    this.locked = false;
    this.updateIcon();
    return true;
  }
  /** emp_act(): what's inside too; the lock may flip, and the door may open or ask for some other access */
  override empAct(severity: number) {
    super.empAct(severity);
    for (const O of [...this.contents]) if (O.isType("/obj")) O.empAct(severity);
    if (!this.secure || this.broken) return;
    if (prob(50 / severity)) {
      this.locked = !this.locked;
      this.updateIcon();
    }
    if (!prob(20 / severity) || this.opened) return;
    if (this.locked) this.reqAccess = [pick(allStationAccess())];
    else this.open();
  }
  /** contents_explosion(): everything inside takes the blast as it is */
  override contentsExplosion(severity: number, target?: Atom) {
    for (const A of [...this.contents]) A.exAct(severity, target);
  }
  /** singularity_act(): it spills before it goes */
  override singularityAct(currentSize = 0, S: Atom | null = null): number {
    this.dumpContents();
    return super.singularityAct(currentSize, S);
  }
}
registerType("/obj/structure/closet", Closet);

// ---- secure_closets.dm ----

/** /obj/structure/closet/secure_closet: weak blows don't dent it */
export class SecureCloset extends Closet {
  override type = "/obj/structure/closet/secure_closet";
  override runObjArmor(amount: number, damageType: "brute" | "burn", flag: ArmorType | null, attackDir = 0, armourPenetration = 0): number {
    if (flag === "melee" && amount < 20) return 0;
    return super.runObjArmor(amount, damageType, flag, attackDir, armourPenetration);
  }
}
registerType("/obj/structure/closet/secure_closet", SecureCloset);

/** freezer.dm: organs inside don't decay, and it shrugs off the first explosion, like a certain archaeologist's fridge */
export class FreezerCloset extends SecureCloset {
  override type = "/obj/structure/closet/secure_closet/freezer";
  private jones = false;
  override initialize() {
    super.initialize();
    recursiveOrganCheck(this);
  }
  override destroy() {
    recursiveOrganCheck(this);
    super.destroy();
  }
  override open(user: Atom | null = null): boolean {
    // so the organs don't start to decay when someone fails to open it
    if (this.opened || !this.canOpen(user)) return false;
    recursiveOrganCheck(this);
    return super.open(user);
  }
  /** close() doesn't say that it closed, so the hand that shut it goes on to turn the lock */
  override close(user: Atom | null = null): boolean {
    if (super.close(user)) recursiveOrganCheck(this);
    return false;
  }
  override exAct(severity: number, target?: Atom) {
    if (this.jones) super.exAct(severity, target);
    else this.jones = true;
  }
}
registerType("/obj/structure/closet/secure_closet/freezer", FreezerCloset);

/** security.dm: a cell's locker, with the id its door timer looks for */
export class BrigCloset extends SecureCloset {
  override type = "/obj/structure/closet/secure_closet/brig";
  mapId: string | number | null = null;
}
registerType("/obj/structure/closet/secure_closet/brig", BrigCloset);

/** personal.dm: the first ID swiped claims it */
export class PersonalCloset extends SecureCloset {
  override type = "/obj/structure/closet/secure_closet/personal";
  registeredName: string | null = null;
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    const id = (W as IdHolder).getId?.() as (Item & { registeredName?: string | null }) | null | undefined;
    if (!id) return super.attackBy(W, user, params);
    if (this.broken) user.toChat("<span class='danger'>It appears to be broken.</span>");
    else if (!id.registeredName) return false;
    // they can open all lockers, or nobody owns this, or they own this locker
    else if (this.allowed(user) || !this.registeredName || this.registeredName === id.registeredName) {
      this.locked = !this.locked;
      this.updateIcon();
      if (!this.registeredName) {
        this.registeredName = id.registeredName;
        this.desc = `Owned by ${id.registeredName}.`;
      }
    } else user.toChat("<span class='danger'>Access Denied.</span>");
    return false;
  }
}
registerType("/obj/structure/closet/secure_closet/personal", PersonalCloset);

// ---- infinite.dm ----

/** It's closets, all the way down: it keeps making more of whatever was first inside */
export class InfiniteCloset extends Closet {
  override type = "/obj/structure/closet/infinite";
  replicatingType: string | null = null;
  stopReplicatingAt = 4;
  /** Set to 0 to disable auto-closing */
  autoCloseTime = 15000;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  process() {
    if (this.destroyed) return PROCESS_KILL;
    if (!this.replicatingType) {
      if (!this.contents.length) return undefined;
      this.replicatingType = this.contents[0].type;
    }
    if (!this.opened && this.contents.length < this.stopReplicatingAt) world.spawn(this.replicatingType, this);
    return undefined;
  }
  override open(user: Atom | null = null): boolean {
    const opened = super.open(user);
    // TIMER_OVERRIDE without TIMER_UNIQUE overrides nothing: every opening queues its own close
    if (opened && this.autoCloseTime) this.addTimer(() => this.closeOnMyOwn(), this.autoCloseTime);
    return opened;
  }
  private closeOnMyOwn() {
    if (this.close()) this.visibleMessage(`<span class='notice'>${e(this.name)} closes on its own.</span>`);
  }
}
registerType("/obj/structure/closet/infinite", InfiniteCloset);

// ---- cardboardbox.dm ----

/** SNAKE_SPAM_TICKS: how long between cardboard box openings that trigger the '!' */
const SNAKE_SPAM_TICKS = 60000;
/** CONFIG_GET(number/movedelay/walk_delay) */
const WALK_DELAY = 400;

/** Just a box... that walks about with whoever is inside */
export class CardboardBox extends Closet {
  override type = "/obj/structure/closet/cardboard";
  moveSpeedMultiplier = 1;
  /** Between steps: plastic flaps tell a walking box from a pushed one by it */
  walking = false;
  private egged = 0;
  override relaymove(user: Mob, direction: number): unknown {
    if (!(user instanceof Living) || this.opened || this.walking || user.incapacitated() || !this.loc?.isTurf() || !hasGravity(this.loc as Turf)) return 0;
    this.walking = true;
    const from = this.loc;
    this.step(direction);
    const delay = WALK_DELAY * this.moveSpeedMultiplier;
    if (this.loc === from) this.walking = false;
    else this.addTimer(() => (this.walking = false), delay);
    return 0;
  }
  /** open(): anyone who sees somebody get out is startled. It never says that it opened */
  override open(user: Atom | null = null): boolean {
    if (this.opened || !this.canOpen(null)) return false;
    const snake = this.egged < world.time && this.contents.some((c) => c instanceof Living);
    const alerted = snake ? world.mobsInView(this, 7) : [];
    super.open(user);
    if (!alerted.length) return false;
    this.egged = world.time + SNAKE_SPAM_TICKS;
    for (const L of alerted) {
      if (!(L instanceof Living) || L.stat) continue;
      if (!L.incapacitated(true)) L.faceAtom(this);
      L.doAlertAnimation(this);
    }
    this.playSound("sound/machines/chime.ogg", 50, false, -5);
    return false;
  }
}
registerType("/obj/structure/closet/cardboard", CardboardBox);

/** What an old syndicate locker may hold: each stack's least roll out of fifty, and whether it's a rare ore */
const SYNDICATE_RESOURCES: [type: string, least: number, rare: boolean][] = [
  ["/obj/item/stack/sheet/metal", 2, false], ["/obj/item/stack/sheet/glass", 5, false], ["/obj/item/stack/sheet/plasteel", 10, false],
  ["/obj/item/stack/sheet/mineral/plasma", 15, true], ["/obj/item/stack/sheet/mineral/silver", 20, true], ["/obj/item/stack/sheet/mineral/gold", 30, true],
  ["/obj/item/stack/sheet/mineral/uranium", 40, true], ["/obj/item/stack/sheet/mineral/titanium", 40, true], ["/obj/item/stack/sheet/mineral/plastitanium", 40, true],
  ["/obj/item/stack/sheet/mineral/diamond", 45, true],
];
/** /obj/structure/closet/syndicate/resources: the luckier the roll, the more there is in it */
class SyndicateResources extends Closet {
  override type = "/obj/structure/closet/syndicate/resources";
  override populateContents() {
    const roll = rand(1, 50);
    if (roll === 1) {
      const P = world.spawn<Paper>("/obj/item/paper", this);
      P.name = "IOU";
      P.info = "Sorry man, we needed the money so we sold your stash. It's ok, we'll double our money for sure this time!";
    }
    for (const [type, least, rare] of SYNDICATE_RESOURCES) if (roll >= least) world.spawn(type, this, { amount: rare ? rand(5, 20) : rand(30, 50) });
    // You hit the jackpot!
    if (roll === 50) world.spawn("/obj/item/tank/jetpack/carbondioxide", this);
  }
}

const EVERY_RESOURCE = [
  "sheet/metal", "sheet/glass", "sheet/mineral/gold", "sheet/mineral/silver", "sheet/mineral/plasma", "sheet/mineral/uranium", "sheet/mineral/diamond",
  "sheet/mineral/bananium", "sheet/plasteel", "sheet/mineral/titanium", "sheet/mineral/plastitanium", "rods", "sheet/bluespace_crystal",
  "sheet/mineral/abductor", "sheet/plastic", "sheet/mineral/wood",
];
/** /obj/structure/closet/syndicate/resources/everything: two full stacks of each */
class EveryResource extends Closet {
  override type = "/obj/structure/closet/syndicate/resources/everything";
  override populateContents() {
    for (let i = 0; i < 2; i++) for (const path of EVERY_RESOURCE) {
      const S = world.spawn<Stack>(`/obj/item/stack/${path}`, this);
      S.amount = S.maxAmount;
    }
  }
}
registerType("/obj/structure/closet/syndicate/resources", SyndicateResources);
registerType("/obj/structure/closet/syndicate/resources/everything", EveryResource);
