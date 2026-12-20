// Doors, ported from game/machinery/doors/door.dm, poddoor.dm and shutters.dm; the firelocks and windoors on them.
// Airlocks are in airlock.ts
import { TimerFlag } from "../../engine/datum";
import type { Overlay } from "@vmstation/shared";
import { dirTo, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { Machinery, NOPOWER } from "./machinery";
import { type Movable, PASSGLASS } from "../../engine/movable";
import { Mob, Intent, NOBLUDGEON, CLICK_CD_MELEE } from "../../engine/mob";
import { Item, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { EMAGGED, NODECONSTRUCT_1, type Obj, type ArmorType } from "../../engine/obj";
import { escapeHtml, type Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { prob, pThem } from "../util";
import { airUpdate } from "../atmos/air";
import { addFingerprint, transferFingerprints } from "../forensics";
import { cameranet } from "../silicon/cameranet";
import { SEC_LEVELS, security } from "../announce";
import { timeStamp } from "../investigate";
import { newStack } from "../items/items";
import { validWindowLocation } from "../objects/window_location";
import { T0C } from "../atmos/gas";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";

/** secondsElectrified: not electrified, forever, or the thirty seconds a pulse gives */
export const MACHINE_NOT_ELECTRIFIED = 0;
export const MACHINE_ELECTRIFIED_PERMANENT = -1;
export const MACHINE_DEFAULT_ELECTRIFY_TIME = 30;
/** DOOR_CRUSH_DAMAGE */
const DOOR_CRUSH_DAMAGE = 15;
export const OPEN_DOOR_LAYER = 2.7;
export const CLOSED_DOOR_LAYER = 3.1;
/** SEC_LEVEL_RED, as an index into SEC_LEVELS */
const SEC_LEVEL_RED = SEC_LEVELS.indexOf("red");

/** GLOB.airlocks: every door, airlock or not */
export const airlocks = new Set<Door>();

/** GetAccess() of an item: an ID's access, or what the ID it holds gives; nothing otherwise */
export function itemAccess(I: Item | null | undefined): number[] {
  return (I as (Item & { getId?(): { access?: number[] } | null }) | null)?.getId?.()?.access ?? [];
}

/** /obj/machinery/door */
export class Door extends Machinery {
  override type = "/obj/machinery/door";
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  override density = true;
  protected override _opacity = true;
  secondsElectrified = MACHINE_NOT_ELECTRIFIED;
  /** shockedby: who electrified it, and when */
  shockedby: string[] | null = null;
  visible = true;
  operating = false;
  glass = false;
  welded = false;
  normalspeed = 1;
  /** heat_proof: rglass-windowed airlocks and firedoors */
  heatProof = false;
  /** emergency: emergency access override */
  emergency = false;
  /** sub_door: meant to go under another door */
  subDoor = false;
  closingLayer = CLOSED_DOOR_LAYER;
  /** autoclose: whether it closes by itself, and (for plain doors) after how many milliseconds (true: spawn(TRUE), 100) */
  autoclose: boolean | number = false;
  /** safe: it detects things in its way and reopens, rather than crushing them */
  safe = true;
  /** locked: bolted */
  locked = false;
  /** assemblytype: the frame it drops when taken apart */
  assemblytype: unknown = null;
  /** real_explosion_block: the explosion block while closed */
  private realExplosionBlock = 0;
  /** red_alert_access: on red alert it always opens */
  redAlertAccess = false;
  poddoor = false;
  /** unres_sides: the directions it opens from without access */
  unresSides = 0;

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.redAlertAccess) {
      if (SEC_LEVELS.indexOf(security.level) >= SEC_LEVEL_RED) l.push("<span class='notice'>Due to a security threat, its access requirements have been lifted!</span>");
      else l.push("<span class='notice'>In the event of a red alert, its access requirements will automatically lift.</span>");
    }
    if (!this.poddoor) l.push("<span class='notice'>Its maintenance panel is <b>screwed</b> in place.</span>");
    return l;
  }

  override checkAccessList(access: number[]): boolean {
    if (this.redAlertAccess && SEC_LEVELS.indexOf(security.level) >= SEC_LEVEL_RED) return true;
    return super.checkAccessList(access);
  }

  /** check_access(): what the item gives, or nothing */
  checkAccess(I: Item | null): boolean {
    return this.checkAccessList(I ? itemAccess(I) : []);
  }

  override initialize() {
    super.initialize();
    this.setInitDoorLayer();
    this.updateFreelookSight();
    airUpdate(this);
    airlocks.add(this);
    // doors only block while dense, so it goes through the proc
    this.realExplosionBlock = this.explosionBlock || (initial<number>(this.type, "explosionBlock") ?? 0);
  }

  /** set_init_door_layer() */
  setInitDoorLayer() {
    this.layer = this.density ? this.closingLayer : Number(initial<number>(this.type, "layer") ?? OPEN_DOOR_LAYER);
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override destroy() {
    this.updateFreelookSight();
    airlocks.delete(this);
    super.destroy();
  }

  /** Bumped(): people walk it open, mechs drive it open, and thrown IDs swipe it */
  override bumpedBy(AM: Movable) {
    if (this.operating || this.emagged) return;
    if (AM instanceof Mob) {
      if ((AM.isType("/mob/living/simple_animal/drone") || AM.isType("/mob/living/silicon/robot")) && AM.stat) return;
      if (AM instanceof Living) {
        // one airlock a second, so it can't be shock spam
        if (world.time - AM.lastBumped <= 1000) return;
        AM.lastBumped = world.time;
        if (AM.restrained() && !this.checkAccess(null)) return;
        this.bumpopen(AM);
        return;
      }
    }
    if (AM.isType("/obj/mecha")) {
      const mecha = AM as Movable & { occupant: Mob | null; operationReqAccess?: number[] };
      if (this.density) {
        if (mecha.occupant) {
          if (world.time - mecha.occupant.lastBumped <= 1000) return;
          mecha.occupant.lastBumped = world.time;
        }
        if (mecha.occupant && (this.allowed(mecha.occupant) || this.checkAccessList(mecha.operationReqAccess ?? []))) void this.open();
        else void this.doAnimate("deny");
      }
      return;
    }
    if (AM instanceof Item) {
      if (!this.density || (AM.wClass < WEIGHT_CLASS_NORMAL && !itemAccess(AM).length)) return;
      if (this.checkAccess(AM)) void this.open();
      else void this.doAnimate("deny");
    }
  }

  override canPass(mover: Movable, _target: Turf, _from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return !this.opacity;
    return !this.density;
  }

  /** bumpopen() */
  bumpopen(user: Mob | null) {
    if (this.operating) return;
    if (user) addFingerprint(this, user);
    if (!this.requiresID()) user = null;
    if (this.density && !this.emagged) {
      if (this.allowed(user)) void this.open();
      else void this.doAnimate("deny");
    }
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    return this.tryToActivateDoor(user);
  }

  override attackTk(user: Mob) {
    if (this.requiresID() && !this.allowed(null)) return;
    super.attackTk(user);
  }

  /** try_to_activate_door() */
  tryToActivateDoor(user: Mob | null): boolean {
    if (user) addFingerprint(this, user);
    if (this.operating || this.emagged) return false;
    if (!this.requiresID()) user = null;
    if (this.allowed(user)) {
      if (this.density) void this.open();
      else void this.close();
      return true;
    }
    if (this.density) void this.doAnimate("deny");
    return false;
  }

  /** allowed(): emergency access, then the unrestricted sides, then the access check */
  override allowed(M: Mob | null): boolean {
    if (this.emergency) return true;
    if (M && this.unrestrictedSide(M)) return true;
    if (!M) return this.checkAccess(null);
    return super.allowed(M);
  }

  /** unrestricted_side() */
  unrestrictedSide(M: Mob): number {
    return dirTo(this.x, this.y, M.x, M.y) & this.unresSides;
  }

  /** try_to_weld() */
  tryToWeld(_W: Item, _user: Mob): void | Promise<void> {}
  /** try_to_crowbar() */
  tryToCrowbar(_I: Item, _user: Mob): void | Promise<void> {}

  /** The tools all go through attackby() */
  override crowbarAct(_user: Mob, _tool: Item): boolean | Promise<boolean> {
    return false;
  }
  override welderAct(_user: Mob, _tool: Item): boolean | Promise<boolean> {
    return false;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (user.intent !== Intent.Harm && (I.toolBehaviour === "crowbar" || I.isType("/obj/item/twohanded/fireaxe"))) {
      void this.tryToCrowbar(I, user);
      return true;
    }
    if (I.toolBehaviour === "welder") {
      void this.tryToWeld(I, user);
      return true;
    }
    if (!(I.itemFlags & NOBLUDGEON) && user.intent !== Intent.Harm) {
      this.tryToActivateDoor(user);
      return true;
    }
    return super.attackBy(I, user, params);
  }

  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true): number {
    const dealt = super.takeDamage(amount, damageType, flag, sound);
    if (dealt && this.objIntegrity > 0 && amount >= 10 && prob(30)) doSparks(2, true, this);
    return dealt;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (prob(20 / severity) && (this.isType("/obj/machinery/door/airlock") || this.isType("/obj/machinery/door/window"))) void this.open();
    if (prob(severity * 10 - 20) && this.secondsElectrified === MACHINE_NOT_ELECTRIFIED) {
      this.secondsElectrified = MACHINE_ELECTRIFIED_PERMANENT;
      (this.shockedby ??= []).push(`[${timeStamp()}]EM Pulse`);
      this.addTimer(() => this.unelectrify(), 30000);
    }
  }

  /** unelectrify() */
  unelectrify() {
    this.secondsElectrified = MACHINE_NOT_ELECTRIFIED;
  }

  override updateIconState() {
    this.iconState = this.density ? "door1" : "door0";
  }

  /** do_animate() */
  async doAnimate(animation: string): Promise<void> {
    switch (animation) {
      case "opening":
        this.flick(this.panelOpen ? "o_doorc0" : "doorc0");
        break;
      case "closing":
        this.flick(this.panelOpen ? "o_doorc1" : "doorc1");
        break;
      case "deny":
        if (!this.stat) this.flick("door_deny");
        break;
    }
  }

  /** sleep() */
  protected sleep(ms: number) {
    return new Promise<void>((r) => this.addTimer(r, ms));
  }

  /** open() */
  async open(): Promise<boolean> {
    if (!this.density) return true;
    if (this.operating) return false;
    this.operating = true;
    void this.doAnimate("opening");
    this.opacity = false;
    await this.sleep(500);
    this.density = false;
    await this.sleep(500);
    this.layer = Number(initial<number>(this.type, "layer") ?? OPEN_DOOR_LAYER);
    this.updateIcon();
    this.opacity = false;
    this.operating = false;
    airUpdate(this);
    this.updateFreelookSight();
    if (this.autoclose) this.addTimer(() => void this.close(), this.autoclose === true ? 100 : this.autoclose);
    return true;
  }

  /** close() */
  async close(): Promise<boolean> {
    if (this.density) return true;
    if (this.operating || this.welded) return false;
    if (this.safe) {
      for (const M of this.getTurf()?.contents ?? []) {
        // something is blocking the door
        if (M.density && M !== this) {
          if (this.autoclose) this.autocloseIn(6000);
          return false;
        }
      }
    }
    this.operating = true;
    void this.doAnimate("closing");
    this.layer = this.closingLayer;
    await this.sleep(500);
    this.density = true;
    await this.sleep(500);
    this.updateIcon();
    if (this.visible && !this.glass) this.opacity = true;
    this.operating = false;
    airUpdate(this);
    this.updateFreelookSight();
    if (this.safe) void this.checkForMobs();
    else this.crush();
    return true;
  }

  /** CheckForMobs(): someone in the way, and it opens again */
  async checkForMobs() {
    if (!this.getTurf()?.contents.some((c) => c instanceof Living)) return;
    await this.sleep(100);
    void this.open();
  }

  /** crush() */
  crush() {
    const location = this.getTurf();
    for (const L of [...(location?.contents ?? [])]) {
      if (!(L instanceof Living)) continue;
      L.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} closes on ${escapeHtml(L.name)}, crushing ${pThem(L)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} closes on you and crushes you!</span>`);
      if (L.isType("/mob/living/carbon/alien")) {
        // xenos go into crit after about as many crushes as humans
        L.adjustBruteLoss(DOOR_CRUSH_DAMAGE * 1.5);
        L.emote("roar");
      } else if (L.isType("/mob/living/carbon/human")) {
        L.adjustBruteLoss(DOOR_CRUSH_DAMAGE);
        L.emote("scream");
        L.paralyze(10000);
      } else if (L.isType("/mob/living/carbon/monkey")) {
        L.adjustBruteLoss(DOOR_CRUSH_DAMAGE);
        L.paralyze(10000);
      } else L.adjustBruteLoss(DOOR_CRUSH_DAMAGE);
      world.events.emit("addSplatterFloor", L, location, false);
      log(LogCategory.Attack, `${this.name} at ${this.x},${this.y},${this.z} crushed ${L.userkey ?? "npc"}/${L.name}`);
    }
    for (const M of [...(location?.contents ?? [])]) {
      if (!M.isType("/obj/mecha")) continue;
      (M as Obj).takeDamage(DOOR_CRUSH_DAMAGE);
      log(LogCategory.Attack, `${this.name} at ${this.x},${this.y},${this.z} crushed ${M.name}`);
    }
  }

  /** autoclose() */
  autocloseNow() {
    if (!this.destroyed && !this.density && !this.operating && !this.locked && !this.welded && this.autoclose) void this.close();
  }

  /** autoclose_in() */
  autocloseIn(wait: number) {
    this.addTimer(() => this.autocloseNow(), wait, TimerFlag.Unique | TimerFlag.NoHashWait | TimerFlag.Override, "autoclose");
  }

  /** requiresID() */
  requiresID(): boolean {
    return true;
  }

  /** hasPower() */
  hasPower(): boolean {
    return !(this.stat & NOPOWER);
  }

  /** update_freelook_sight() */
  updateFreelookSight() {
    if (!this.glass) cameranet.updateVisibility(this, false);
  }

  /** BlockSuperconductivity(): every non-glass door blocks heat */
  blockSuperconductivity(): boolean {
    return this.opacity || this.heatProof;
  }

  /** lock() */
  lock() {}
  /** unlock() */
  unlock() {}

  /** hostile_lockdown(): only powered doors shut */
  hostileLockdown(_origin: Mob | null) {
    if (!this.stat) void this.close();
  }

  /** disable_lockdown(): and open again */
  disableLockdown() {
    if (!this.stat) void this.open();
  }

  /** ex_act(): if it blows up a wall it should blow up a door */
  override exAct(severity: number, target?: Atom) {
    super.exAct(severity ? Math.max(1, severity - 1) : 0, target);
  }

  override getExplosionBlock(): number {
    return this.density ? this.realExplosionBlock : 0;
  }
}


/** firelock_frame construction steps */
export const CONSTRUCTION_COMPLETE = 0;
export const CONSTRUCTION_PANEL_OPEN = 1;
export const CONSTRUCTION_WIRES_EXPOSED = 2;
export const CONSTRUCTION_GUTTED = 3;
export const CONSTRUCTION_NOCIRCUIT = 4;
export const FIREDOOR_OPEN = 1;
export const FIREDOOR_CLOSED = 2;

type FireArea = import("../../engine/area").Area & { firedoors?: Set<Firedoor>; fireAlarm: boolean };

/** firedoor.dm: firelocks. Their area's fire alarm shuts them; crowbars pry them, welders seal them */
export class Firedoor extends Door {
  override type = "/obj/machinery/door/firedoor";
  override density = false;
  protected override _opacity = false;
  override closingLayer = 3.11;
  override safe = false;
  override autoclose = false;
  override glass = true;
  override heatProof = true;
  override subDoor = true;
  /** What to do once the current open/close finishes (or power comes back) */
  nextstate: number | null = null;
  boltslocked = true;
  /** Our area and the open areas next to us: their fire alarms move us */
  affectingAreas = new Set<FireArea>();
  override assemblytype: unknown = "/obj/structure/firelock_frame";

  override initialize() {
    super.initialize();
    this.calculateAffectingAreas();
    // Mapped neighbours may not be loaded yet
    this.addTimer(() => this.calculateAffectingAreas(), 0);
  }

  /** CalculateAffectingAreas(): the open turfs next to us (get_adjacent_open_areas) and our own area */
  calculateAffectingAreas() {
    this.removeFromAreas();
    const t = this.getTurf();
    if (!t) return;
    for (const d of [NORTH, SOUTH, EAST, WEST]) {
      const n = t.getStep(d);
      if (n?.isType("/turf/open") && n.area) this.affectingAreas.add(n.area as FireArea);
    }
    if (t.area) this.affectingAreas.add(t.area as FireArea);
    for (const a of this.affectingAreas) (a.firedoors ??= new Set()).add(this);
  }
  /** remove_from_areas() */
  removeFromAreas() {
    for (const a of this.affectingAreas) a.firedoors?.delete(this);
  }
  override destroy() {
    this.removeFromAreas();
    this.affectingAreas.clear();
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.density) l.push("<span class='notice'>It is open, but could be <b>pried</b> closed.</span>");
    else if (!this.welded) l.push("<span class='notice'>It is closed, but could be <i>pried</i> open. Deconstruction would require it to be <b>welded</b> shut.</span>");
    else if (this.boltslocked) l.push("<span class='notice'>It is <i>welded</i> shut. The floor bolts have been locked by <b>screws</b>.</span>");
    else l.push("<span class='notice'>The bolt locks have been <i>unscrewed</i>, but the bolts themselves are still <b>wrenched</b> to the floor.</span>");
    return l;
  }

  /** update_icon(): closed or open, and the weld across either */
  override updateIconState() {
    this.iconState = this.density ? "door_closed" : "door_open";
  }
  override buildOverlays(): Overlay[] {
    if (!this.welded) return [];
    return [{ icon: this.icon, state: this.density ? "welded" : "welded_open", layer: 0.1 }];
  }

  /** do_animate() */
  override async doAnimate(animation: string) {
    if (animation === "opening") this.flick("door_opening");
    else if (animation === "closing") this.flick("door_closing");
  }

  /** Bumped(): only an open firelock passes it on, and nothing with the panel open or moving */
  override bumpedBy(AM: Movable) {
    if (this.panelOpen || this.operating) return;
    if (!this.density) super.bumpedBy(AM);
  }

  /** power_change(): a firelock with its power back carries out what it was told */
  override powerChange() {
    if (this.powered()) {
      this.stat &= ~NOPOWER;
      this.latetoggle();
    } else this.stat |= NOPOWER;
  }

  /** attack_hand(): banging on it */
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.operating || !this.density) return false;
    user.changeNextMove(CLICK_CD_MELEE);
    user.visibleMessage(`${escapeHtml(user.name)} bangs on ${escapeHtml(this.name)}.`, `You bang on ${escapeHtml(this.name)}.`);
    this.playSound("sound/effects/glassknock.ogg", 10, false);
    return false;
  }

  /** attackby(): welded shut, the screwdriver locks and unlocks the floor bolts and the wrench takes it up */
  override attackBy(C: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    addFingerprint(this, user);
    if (this.operating) return true;
    if (this.welded) {
      if (C.toolBehaviour === "wrench") {
        if (this.boltslocked) return user.toChat("<span class='notice'>There are screws locking the bolts in place!</span>"), true;
        return (async () => {
          C.playToolSound(this);
          user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts undoing ${escapeHtml(this.name)}'s bolts...</span>`, `<span class='notice'>You start unfastening ${escapeHtml(this.name)}'s floor bolts...</span>`);
          if (!(await C.useTool(this, user, 5000))) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} unfastens ${escapeHtml(this.name)}'s bolts.</span>`, `<span class='notice'>You undo ${escapeHtml(this.name)}'s floor bolts.</span>`);
          this.deconstruct(true);
          return true;
        })();
      }
      if (C.toolBehaviour === "screwdriver") {
        user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.boltslocked ? "unlocks" : "locks"} ${escapeHtml(this.name)}'s bolts.</span>`, `<span class='notice'>You ${this.boltslocked ? "unlock" : "lock"} ${escapeHtml(this.name)}'s floor bolts.</span>`);
        C.playToolSound(this);
        this.boltslocked = !this.boltslocked;
        return true;
      }
    }
    return super.attackBy(C, user, params);
  }

  /** try_to_activate_door(): no hands open it */
  override tryToActivateDoor(_user: Mob | null) {
    return false;
  }

  /** try_to_weld(): to_chat() with two messages only sends the first, so the welder reads it in the third person */
  override async tryToWeld(W: Item, user: Mob) {
    if (!W.toolStartCheck(user, 0)) return;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts ${this.welded ? "unwelding" : "welding"} ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You start welding ${escapeHtml(this.name)}.</span>`);
    if (await W.useTool(this, user, 4000, 50)) {
      this.welded = !this.welded;
      user.toChat(`<span class='danger'>${escapeHtml(user.name)} ${this.welded ? "welds" : "unwelds"} ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
    }
  }

  /** try_to_crowbar() */
  override tryToCrowbar(_I: Item, _user: Mob) {
    if (this.welded || this.operating) return;
    if (this.density) void this.open();
    else void this.close();
  }

  override attackAI(user: Mob) {
    addFingerprint(this, user);
    if (this.welded || this.operating || this.stat & NOPOWER) return true;
    if (this.density) void this.open();
    else void this.close();
    return true;
  }
  override attackRobot(user: Mob) {
    return this.attackAI(user);
  }

  /** Aliens force them open */
  override attackAlien(user: Mob) {
    addFingerprint(this, user);
    if (this.welded) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} refuses to budge!</span>`);
    void this.open();
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const f = world.spawn<import("./firelock_frame").FirelockFrame>(String(this.assemblytype), this.getTurf()!);
      if (disassembled) f.constructionStep = CONSTRUCTION_PANEL_OPEN;
      else {
        f.constructionStep = CONSTRUCTION_WIRES_EXPOSED;
        f.objIntegrity = f.maxIntegrity * 0.5;
      }
      f.updateIcon();
    }
    this.qdel();
  }

  override async open() {
    const r = await super.open();
    this.latetoggle();
    return r;
  }
  override async close() {
    const r = await super.close();
    this.latetoggle();
    return r;
  }

  /** latetoggle() */
  latetoggle() {
    if (this.operating || this.stat & NOPOWER || !this.nextstate) return;
    switch (this.nextstate) {
      case FIREDOOR_OPEN:
        this.nextstate = null;
        void this.open();
        break;
      case FIREDOOR_CLOSED:
        this.nextstate = null;
        void this.close();
        break;
    }
  }
}

/** Edge firelocks: they block one side of the tile, like windoors */
export class BorderFiredoor extends Firedoor {
  override type = "/obj/machinery/door/firedoor/border_only";
  override flagsBorder = true;
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (!here || !from) return true;
    // CanPass gets the turf the mover is leaving from here; the border faces dir
    if (dirTo(here.x, here.y, from.x, from.y) === this.dir) return !this.density;
    return true;
  }
  override checkExit(mover: Movable, target: Turf) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (!here) return true;
    if (dirTo(here.x, here.y, target.x, target.y) === this.dir) return !this.density;
    return true;
  }
}

/** windowdoor.dm: windoors, directional glass doors, the bane of every assistant */
export class Windoor extends Door {
  override type = "/obj/machinery/door/window";
  override flagsBorder = true;
  protected override _opacity = false;
  override visible = false;
  override closingLayer = 3.3;
  baseState = "left";
  electronics: Item | null = null;
  reinf = 0;
  shards = 2;
  rods = 2;
  cable = 1;
  debris: Item[] = [];

  override initialize() {
    super.initialize();
    if (this.reqAccess?.length) this.baseState = this.iconState;
    for (let i = 0; i < this.shards; i++) this.debris.push(world.spawn<Item>("/obj/item/shard", this));
    if (this.rods) this.debris.push(newStack("/obj/item/stack/rods", this, this.rods, false));
    if (this.cable) this.debris.push(newStack("/obj/item/stack/cable_coil", this, this.cable, false));
  }

  override destroy() {
    this.density = false;
    for (const d of this.debris) d.qdel();
    this.debris = [];
    if (this.objIntegrity === 0) this.playSound("shatter", 70, true);
    this.electronics = null;
    super.destroy();
  }

  override updateIconState() {
    this.iconState = this.density ? this.baseState : `${this.baseState}open`;
  }

  /** open_and_close(): open, then shut again five seconds later (two for doors needing access) unless told otherwise */
  async openAndClose() {
    if (!(await this.open())) return;
    this.autoclose = true;
    await this.sleep(this.checkAccess(null) ? 5000 : 2000);
    // did someone change state while we slept?
    if (!this.density && this.autoclose) void this.close();
  }

  /** Bumped(): mechs and the unrestrained */
  override bumpedBy(AM: Movable) {
    if (this.operating || !this.density) return;
    if (!(AM instanceof Mob)) {
      if (AM.isType("/obj/mecha")) {
        const occupant = (AM as Movable & { occupant: Mob | null }).occupant;
        if (occupant && this.allowed(occupant)) void this.openAndClose();
        else void this.doAnimate("deny");
      }
      return;
    }
    if (AM.restrained() || ((AM.isType("/mob/living/simple_animal/drone") || AM.isType("/mob/living/silicon/robot")) && AM.stat)) return;
    this.bumpopen(AM);
  }

  override bumpopen(user: Mob | null) {
    if (this.operating || !this.density) return;
    if (user) addFingerprint(this, user);
    if (!this.requiresID()) user = null;
    if (this.allowed(user)) void this.openAndClose();
    else void this.doAnimate("deny");
  }

  /** CanPass(): the edge we sit on, and nothing else built onto that edge */
  override canPass(mover: Movable, _target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (here && from && dirTo(here.x, here.y, from.x, from.y) === this.dir) return !this.density;
    if (mover.isType("/obj/structure/window") || mover.isType("/obj/structure/windoor_assembly")) {
      if (!validWindowLocation(here, (mover as Movable & { iniDir: number }).iniDir)) return false;
    } else if (mover.isType("/obj/machinery/door/window") && !validWindowLocation(here, mover.dir)) return false;
    return true;
  }

  /** CanAStarPass(): open, off our edge, or the bot has access and we're powered */
  canAStarPass(access: number[], toDir: number) {
    return !this.density || this.dir !== toDir || (this.checkAccessList(access) && this.hasPower());
  }

  override checkExit(mover: Movable, target: Turf) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (here && dirTo(here.x, here.y, target.x, target.y) === this.dir) return !this.density;
    return true;
  }

  /** open(forced) */
  override async open(forced = 0): Promise<boolean> {
    // doors can still open when emag-disabled
    if (this.operating) return false;
    if (!forced && !this.hasPower()) return false;
    if (forced < 2 && this.emagged) return false;
    // in case of emag
    if (!this.operating) this.operating = true;
    void this.doAnimate("opening");
    this.playSound("sound/machines/windowdoor.ogg", 100, true);
    this.iconState = `${this.baseState}open`;
    await this.sleep(1000);
    this.density = false;
    airUpdate(this);
    this.updateFreelookSight();
    // emag again
    if (this.operating) this.operating = false;
    return true;
  }

  /** close(forced) */
  override async close(forced = 0): Promise<boolean> {
    if (this.operating) return false;
    if (!forced && !this.hasPower()) return false;
    if (forced < 2 && this.emagged) return false;
    this.operating = true;
    void this.doAnimate("closing");
    this.playSound("sound/machines/windowdoor.ogg", 100, true);
    this.iconState = this.baseState;
    this.density = true;
    airUpdate(this);
    this.updateFreelookSight();
    await this.sleep(1000);
    this.operating = false;
    return true;
  }

  override playAttackSound(_amount: number, damageType: "brute" | "burn") {
    if (damageType === "brute") this.playSound("sound/effects/glasshit.ogg", 90, true);
    else if (damageType === "burn") this.playSound("sound/items/welder.ogg", 100, true);
  }

  /** deconstruct(): smashed, the glass, rods and cable fall out */
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1) && !disassembled) {
      const t = this.getTurf();
      for (const fragment of [...this.debris]) {
        if (t) fragment.forceMove(t);
        transferFingerprints(this, fragment);
        this.debris.splice(this.debris.indexOf(fragment), 1);
      }
    }
    this.qdel();
  }

  override temperatureExpose(air: unknown, exposedTemperature: number, exposedVolume: number) {
    if (exposedTemperature > T0C + (this.reinf ? 1600 : 800)) this.takeDamage(Math.floor(exposedVolume / 200), "burn", null, false);
    super.temperatureExpose(air, exposedTemperature, exposedVolume);
  }

  /** emag_act(): sparks, and the fried panel lets it open for good */
  override emagAct(_user: Mob | null) {
    if (this.operating || !this.density || this.emagged) return false;
    this.objFlags |= EMAGGED;
    this.operating = true;
    this.flick(`${this.baseState}spark`);
    this.playSound("sparks", 75, true);
    void (async () => {
      await this.sleep(600);
      this.operating = false;
      this.desc += "<BR><span class='warning'>Its access panel is smoking slightly.</span>";
      void this.open(2);
    })();
    return true;
  }

  /** attackby(): with it open, the screwdriver opens the panel and the crowbar takes the electronics out */
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.operating) return true;
    addFingerprint(this, user);
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (I.toolBehaviour === "screwdriver") {
        if (this.density || this.operating) return user.toChat("<span class='warning'>You need to open the door to access the maintenance panel!</span>"), true;
        I.playToolSound(this);
        this.panelOpen = !this.panelOpen;
        user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance panel of the ${escapeHtml(this.name)}.</span>`);
        return true;
      }
      if (I.toolBehaviour === "crowbar" && this.panelOpen && !this.density && !this.operating) {
        return (async () => {
          user.visibleMessage(`${escapeHtml(user.name)} removes the electronics from the ${escapeHtml(this.name)}.`, `<span class='notice'>You start to remove electronics from the ${escapeHtml(this.name)}...</span>`);
          if (!(await I.useTool(this, user, 4000, 50))) return true;
          if (!(this.panelOpen && !this.density && !this.operating && this.loc)) return true;
          this.removeElectronics(user);
          return true;
        })();
      }
    }
    return super.attackBy(I, user, params);
  }

  /** The crowbar's finish: a wired, anchored assembly left behind */
  private removeElectronics(user: Mob) {
    const WA = world.spawn<WindoorAssemblyLike>("/obj/structure/windoor_assembly", this.loc);
    switch (this.baseState) {
      case "left":
        WA.facing = "l";
        break;
      case "right":
        WA.facing = "r";
        break;
      case "leftsecure":
        WA.facing = "l";
        WA.secure = true;
        break;
      case "rightsecure":
        WA.facing = "r";
        WA.secure = true;
        break;
    }
    WA.anchored = true;
    WA.state = "02";
    WA.dir = this.dir;
    WA.iniDir = this.dir;
    WA.updateIcon();
    WA.createdName = this.name;
    if (this.emagged) {
      user.toChat("<span class='warning'>You discard the damaged electronics.</span>");
      this.qdel();
      return;
    }
    user.toChat("<span class='notice'>You remove the airlock electronics.</span>");
    let ae = this.electronics as (Item & { oneAccess: number; accesses: number[] }) | null;
    if (!ae) {
      ae = world.spawn<Item & { oneAccess: number; accesses: number[] }>("/obj/item/electronics/airlock", this.getTurf());
      if (this.reqOneAccess) {
        ae.oneAccess = 1;
        ae.accesses = this.reqOneAccess;
      } else ae.accesses = this.reqAccess ?? [];
    } else {
      this.electronics = null;
      ae.forceMove(this.getTurf());
    }
    this.qdel();
  }

  /** try_to_activate_door(): opened by hand, it stays open */
  override tryToActivateDoor(user: Mob | null) {
    if (super.tryToActivateDoor(user)) {
      this.autoclose = false;
      return true;
    }
    return false;
  }

  /** try_to_crowbar(): only an unpowered windoor can be forced */
  override tryToCrowbar(_I: Item, user: Mob) {
    if (!this.hasPower()) {
      if (this.density) void this.open(2);
      else void this.close(2);
    } else user.toChat("<span class='warning'>The door's motors resist your efforts to force it!</span>");
  }

  override async doAnimate(animation: string) {
    if (animation === "opening") this.flick(`${this.baseState}opening`);
    else if (animation === "closing") this.flick(`${this.baseState}closing`);
    else if (animation === "deny") this.flick(`${this.baseState}deny`);
  }

  /** check_access_ntnet() */
  checkAccessNtnet(passkey: number[]) {
    return !this.requiresID() || this.checkAccessList(passkey);
  }

  /** ntnet_receive() */
  ntnetReceive(data: { data: string; dataSecondary: string; passkey: number[] }) {
    if (!this.hasPower()) return;
    if (!this.checkAccessNtnet(data.passkey)) return;
    const command = data.data.toLowerCase();
    const value = data.dataSecondary.toLowerCase();
    switch (command) {
      case "open":
        if (value === "on" && !this.density) return;
        if (value === "off" && this.density) return;
        if (this.density) void this.open();
        else void this.close();
        break;
      case "touch":
        void this.openAndClose();
        break;
    }
  }
}

type WindoorAssemblyLike = Obj & { facing: "l" | "r"; secure: boolean; state: "01" | "02"; iniDir: number; createdName: string | null };

/** /obj/machinery/door/poddoor: blast doors and shutters, worked by buttons with matching ids */
export class PodDoor extends Door {
  override type = "/obj/machinery/door/poddoor";
  override poddoor = true;
  override safe = false;
  override subDoor = true;
  override heatProof = true;

  /** connect_to_shuttle(): the id gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.mapId = `${idnum}${this.mapId ?? ""}`;
  }

  /** Bumped(): only while open */
  override bumpedBy(AM: Movable) {
    if (this.density) return;
    super.bumpedBy(AM);
  }

  /** ex_act(): blast doors shrug off light blasts */
  override exAct(severity: number, target?: Atom) {
    if (severity === 3) return;
    super.exAct(severity, target);
  }

  override async doAnimate(animation: string) {
    switch (animation) {
      case "opening":
        this.flick("opening");
        this.playSound("sound/machines/blastdoor.ogg", 30, true);
        break;
      case "closing":
        this.flick("closing");
        this.playSound("sound/machines/blastdoor.ogg", 30, true);
        break;
    }
  }

  override updateIconState() {
    this.iconState = this.density ? "closed" : "open";
  }

  override tryToActivateDoor(): boolean {
    return false;
  }

  /** try_to_crowbar(): only without power */
  override tryToCrowbar(_I: Item, _user: Mob) {
    if (this.stat & NOPOWER) void this.open();
  }
}

/** /obj/machinery/door/poddoor/shuttledock: opens unless the turf beside it is space */
export class ShuttledockPodDoor extends PodDoor {
  override type = "/obj/machinery/door/poddoor/shuttledock";
  checkdir = 4;
  turftype = "/turf/open/space";
  /** check() */
  check() {
    const T = this.getTurf()?.getStep(this.checkdir);
    if (!T?.isType(this.turftype)) void this.open();
    else void this.close();
  }
}

/** unpowered.dm: doors with no machinery to speak of; locked, nothing gets through them */
export class UnpoweredDoor extends Door {
  override type = "/obj/machinery/door/unpowered";
  override bumpedBy(AM: Movable) {
    if (this.locked) return;
    super.bumpedBy(AM);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.locked) return true;
    return super.attackBy(I, user, params);
  }
  override emagAct(_user: Mob | null) {
    return false;
  }
}

/** passworddoor.dm: a blast door that opens to the right word, typed in or (for the voice ones) spoken nearby */
export class PasswordDoor extends Door {
  override type = "/obj/machinery/door/password";
  password = "Swordfish";
  /** use the door to enter the password */
  interactionActivated = true;
  /** say the password nearby to open the door */
  voiceActivated = false;

  override initialize() {
    super.initialize();
    if (this.voiceActivated) voiceDoors.add(this);
  }
  override destroy() {
    voiceDoors.delete(this);
    super.destroy();
  }
  /** Hear(): only what's said aloud, not over the radio */
  hear(rawMessage: string) {
    if (!this.density || !this.voiceActivated) return;
    if (rawMessage.includes(this.password)) void this.open();
  }
  override bumpedBy(AM: Movable) {
    if (!this.density) super.bumpedBy(AM);
  }
  override tryToActivateDoor(user: Mob | null) {
    if (user) addFingerprint(this, user);
    if (this.operating) return false;
    if (this.density && user) {
      void (async () => {
        if (await this.askForPass(user)) void this.open();
        else void this.doAnimate("deny");
      })();
    }
    return false;
  }
  override updateIconState() {
    this.iconState = this.density ? "closed" : "open";
  }
  override async doAnimate(animation: string) {
    switch (animation) {
      case "opening":
        this.flick("opening");
        this.playSound("sound/machines/blastdoor.ogg", 30, true);
        break;
      case "closing":
        this.flick("closing");
        this.playSound("sound/machines/blastdoor.ogg", 30, true);
        break;
      case "deny":
        this.playSound("sound/machines/buzz-sigh.ogg", 30, true);
        break;
    }
  }
  /** ask_for_pass() */
  async askForPass(user: Mob) {
    const guess = (await prompts.text(user, "Password", "Enter the password:", MAX_MESSAGE_LEN, "")) ?? "";
    return escapeHtml(guess).trim() === this.password;
  }
  override empAct(_severity: number) {}
  override exAct(_severity: number) {}
}
/** The voice-activated password doors in the world (HEAR_1) */
const voiceDoors = new Set<PasswordDoor>();
world.events.on("hear", (speaker: Atom, text: string, _lang: string, mode: string) => {
  const s = speaker.getTurf();
  if (!s) return;
  for (const D of voiceDoors) {
    const t = D.getTurf();
    if (!t || t.z !== s.z || Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y)) > (mode === "whisper" ? 1 : 7) || !world.lineOfSight(s, t)) continue;
    D.hear(text);
  }
});

registerType("/obj/machinery/door", Door);
registerType("/obj/machinery/door/firedoor", Firedoor);
registerType("/obj/machinery/door/firedoor/border_only", BorderFiredoor);
registerType("/obj/machinery/door/window", Windoor);
registerType("/obj/machinery/door/poddoor", PodDoor);
registerType("/obj/machinery/door/poddoor/shuttledock", ShuttledockPodDoor);
registerType("/obj/machinery/door/unpowered", UnpoweredDoor);
registerType("/obj/machinery/door/password", PasswordDoor);

// set_security_level(): from code red the doors meant to open up to everyone say so
world.events.on("securityLevel", (level: (typeof SEC_LEVELS)[number]) => {
  if (SEC_LEVELS.indexOf(level) < SEC_LEVEL_RED) return;
  for (const D of world.instancesOf(Door)) {
    if (!D.redAlertAccess) continue;
    D.visibleMessage(`<span class='notice'>${escapeHtml(D.name)} whirrs as it automatically lifts access requirements!</span>`);
    D.playSound("sound/machines/boltsup.ogg", 50, true);
  }
});
