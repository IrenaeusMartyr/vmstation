// Windows (game/objects/structures/window.dm): panes on one edge of a tile, full-tile ones that smooth together, and the
// paper frame. The brass ones are in antag/clock_windows.ts
import { dirTo, turnDir, type Overlay } from "@vmstation/shared";
import { NODECONSTRUCT_1, Obj, type ArmorType } from "../../engine/obj";
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { PASSGLASS, type Movable } from "../../engine/movable";
import { CLICK_CD_MELEE, Intent, type Mob } from "../../engine/mob";
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { RcdMode, type RcdVals } from "../rcd_defines";
import type { Rcd } from "../items/rcd";
import type { Mecha } from "../mecha/mecha";
import { airUpdate, moveUpdateAir } from "../atmos/air";
import { addFingerprint, transferFingerprints } from "../forensics";
import { newStack } from "../items/items";
import { rand } from "../util";
import { Structure } from "./structures";
import { FULLTILE_WINDOW_DIR, validWindowLocation } from "./window_location";
import { addSimpleRotation, Rotation } from "../components/simple_rotation";

/** NARSIE_WINDOW_COLOUR */
export const NARSIE_WINDOW_COLOUR = "#7D1919";
const T0C = 273.15;
const KNOCK = "sound/effects/glassknock.ogg";

/** WINDOW_OUT_OF_FRAME and so on: how far a reinforced window is from coming out */
export const enum WindowState {
  OutOfFrame = 0,
  InFrame = 1,
  ScrewedToFrame = 2,
}

export class Window extends Structure {
  override type = "/obj/structure/window";
  override density = true;
  /** ini_dir: the edge it was put on, kept when it's moved */
  iniDir = 0;
  state: WindowState = WindowState.OutOfFrame;
  reinf = false;
  /** heat_resistance: degrees over 0C before a fire damages it */
  heatResistance = 800;
  deconSpeed = 30;
  fulltile = false;
  /** can_be_unanchored: unfastened from the floor, it smooths with nothing (calculate_adjacencies()), so a full-tile
   *  window taken out of a row draws its frame on all four sides */
  canBeUnanchored = true;
  glassType = "/obj/item/stack/sheet/glass";
  glassAmount = 1;
  breaksound = "shatter";
  hitsound = "sound/effects/glasshit.ogg";

  override initialize() {
    super.initialize();
    if (this.reinf && this.anchored) this.state = WindowState.ScrewedToFrame;
    this.iniDir = this.dir;
    airUpdate(this);
    if (this.fulltile) this.dir = FULLTILE_WINDOW_DIR;
    addSimpleRotation(this, {
      verbs: [Rotation.Clockwise, Rotation.CounterClockwise],
      canBeRotated: (user, rotation) => this.canBeRotated(user, rotation),
      afterRotation: (user) => this.afterRotation(user),
    });
  }
  override get dir() {
    return super.dir;
  }
  /** setDir(): a full-tile window only faces the one way */
  override set dir(v: number) {
    super.dir = this.fulltile ? FULLTILE_WINDOW_DIR : v;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.anchored) l.push("<span class='notice'>The window is <i>unscrewed</i> from the floor, and could be deconstructed by <b>wrenching</b>.</span>");
    else if (!this.reinf) l.push("<span class='notice'>The window is <b>screwed</b> to the floor.</span>");
    else if (this.state === WindowState.ScrewedToFrame) l.push("<span class='notice'>The window is <b>screwed</b> to the frame.</span>");
    else if (this.state === WindowState.InFrame) l.push("<span class='notice'>The window is <i>unscrewed</i> but <b>pried</b> into the frame.</span>");
    else l.push("<span class='notice'>The window is out of the frame, but could be <i>pried</i> in. It is <b>screwed</b> to the floor.</span>");
    return l;
  }

  // ---- the RCD and the gods ----
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.Deconstruct) return { mode: RcdMode.Deconstruct, delay: 20, cost: 5 };
    return false;
  }
  override rcdAct(user: Mob, rcd: Rcd) {
    if (rcd.mode !== RcdMode.Deconstruct) return false;
    user.toChat("<span class='notice'>You deconstruct the window.</span>");
    this.qdel();
    return true;
  }
  /** narsie_act(): stained red */
  narsieAct() {
    this.addAtomColour(this.isType("/obj/structure/window/shuttle") ? "#3C3434" : NARSIE_WINDOW_COLOUR, ColourPriority.Fixed);
  }
  /** ratvar_act(): turned to brass */
  ratvarAct(_awakened: boolean) {
    const T = this.getTurf();
    if (!T) return;
    if (this.fulltile) world.spawn("/obj/structure/window/reinforced/clockwork/fulltile", T);
    else world.spawn("/obj/structure/window/reinforced/clockwork", T, { dir: this.dir });
    this.qdel();
  }
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct(false);
  }

  // ---- what gets past ----
  /** CanPass(): a full-tile one stops everything but glass-passers; a pane only its own edge, and another on that edge */
  override canPass(mover: Movable, _target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return true;
    if (this.dir === FULLTILE_WINDOW_DIR) return false;
    const here = this.getTurf();
    if (here && from && dirTo(here.x, here.y, from.x, from.y) === this.dir) return !this.density;
    if (mover instanceof Window || mover.isType("/obj/structure/windoor_assembly")) return validWindowLocation(here, (mover as Movable & { iniDir?: number }).iniDir || mover.dir);
    if (mover.isType("/obj/machinery/door/window")) return validWindowLocation(here, mover.dir);
    return true;
  }
  override checkExit(mover: Movable, target: Turf) {
    if (mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    return !here || dirTo(here.x, here.y, target.x, target.y) !== this.dir;
  }
  /** CanAtmosPass(): an unanchored window lets air by, a full-tile one blocks every side, a pane only its own edge */
  atmosBlocks(dir: number) {
    return this.anchored && this.density && (this.dir === FULLTILE_WINDOW_DIR || this.dir === dir);
  }
  /** GetExplosionBlock(): only reinforced full-tile windows hold a blast back */
  override getExplosionBlock() {
    return this.reinf && this.fulltile ? super.getExplosionBlock() : 0;
  }
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  /** can_be_reached(): a pane can't be reached past whatever stands on its other side */
  canBeReached(user: Mob | null) {
    if (this.fulltile) return true;
    const from = user?.getTurf(), here = this.getTurf();
    if (!user || !from || !here || !(dirTo(from.x, from.y, here.x, here.y) & this.dir)) return true;
    return !here.contents.some((O) => O instanceof Obj && !O.canPass(user, here, from));
  }

  // ---- hands, claws and tools ----
  override attackTk(user: Mob) {
    user.changeNextMove(CLICK_CD_MELEE);
    user.visibleMessage(`<span class='notice'>Something knocks on ${e(this.name)}.</span>`);
    addFingerprint(this, user);
    this.playSound(KNOCK, 50, true);
  }
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (!this.canBeReached(user)) return true;
    return super.attackHulk(user, doesAttackAnimation);
  }
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (this.canBeReached(user)) this.knock(user);
    return false;
  }
  protected knock(user: Mob) {
    user.changeNextMove(CLICK_CD_MELEE);
    user.visibleMessage(`<span class='notice'>${e(user.name)} knocks on ${e(this.name)}.</span>`, `<span class='notice'>You knock on ${e(this.name)}.</span>`);
    addFingerprint(this, user);
    this.playSound(KNOCK, 50, true);
  }
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  /** attack_generic(): aliens, animals and slimes have to reach it too */
  override attackGeneric(user: Mob, damageAmount: number, damageType: string = "brute", damageFlag: ArmorType | null = null, soundEffect = true): number {
    if (!this.canBeReached(user)) return 0;
    return super.attackGeneric(user, damageAmount, damageType, damageFlag, soundEffect);
  }
  override mechMeleeAttack(M: Mecha): unknown {
    if (!this.canBeReached(null)) return undefined;
    return super.mechMeleeAttack(M);
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // skip the afterattack
    if (!this.canBeReached(user)) return true;
    addFingerprint(this, user);
    if (I.toolBehaviour === "welder" && user.intent === Intent.Help) return this.repair(I, user);
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (I.toolBehaviour === "screwdriver") return this.screw(I, user);
      if (I.toolBehaviour === "crowbar" && this.reinf && this.state !== WindowState.ScrewedToFrame) return this.pry(I, user);
      if (I.toolBehaviour === "wrench" && !this.anchored) return this.disassemble(I, user);
    }
    return super.attackBy(I, user, params);
  }
  private async repair(I: Item, user: Mob): Promise<boolean> {
    const it = e(this.name);
    if (this.objIntegrity >= this.maxIntegrity) {
      user.toChat(`<span class='warning'>${it} is already in good condition!</span>`);
      return false;
    }
    if (!I.toolStartCheck(user, 0)) return false;
    user.toChat(`<span class='notice'>You begin repairing ${it}...</span>`);
    if (await I.useTool(this, user, 40, 50)) {
      this.objIntegrity = this.maxIntegrity;
      this.updateNearbyIcons();
      user.toChat(`<span class='notice'>You repair ${it}.</span>`);
    }
    return false;
  }
  /** check_state_and_anchored(): it hasn't been worked on by someone else meanwhile */
  private unchanged(): () => boolean {
    const { state, anchored } = this;
    return () => this.state === state && this.anchored === anchored;
  }
  private async screw(I: Item, user: Mob): Promise<boolean> {
    I.playToolSound(this, 75);
    if (this.reinf && this.state !== WindowState.OutOfFrame) {
      const screwed = this.state === WindowState.ScrewedToFrame;
      user.toChat(`<span class='notice'>You begin to ${screwed ? "unscrew the window from" : "screw the window to"} the frame...</span>`);
      if (await I.useTool(this, user, this.deconSpeed, 0, 0, this.unchanged())) {
        this.state = screwed ? WindowState.InFrame : WindowState.ScrewedToFrame;
        user.toChat(`<span class='notice'>You ${screwed ? "unfasten the window from" : "fasten the window to"} the frame.</span>`);
      }
      return false;
    }
    const what = this.reinf ? "frame" : "window";
    user.toChat(`<span class='notice'>You begin to ${this.anchored ? `unscrew the ${what} from` : `screw the ${what} to`} the floor...</span>`);
    if (await I.useTool(this, user, this.deconSpeed, 0, 0, this.unchanged())) {
      this.setAnchored(!this.anchored);
      user.toChat(`<span class='notice'>You ${this.anchored ? `fasten the ${what} to` : `unfasten the ${what} from`} the floor.</span>`);
    }
    return false;
  }
  private async pry(I: Item, user: Mob): Promise<boolean> {
    const out = this.state === WindowState.OutOfFrame;
    user.toChat(`<span class='notice'>You begin to lever the window ${out ? "into" : "out of"} the frame...</span>`);
    I.playToolSound(this, 75);
    if (await I.useTool(this, user, this.deconSpeed, 0, 0, this.unchanged())) {
      this.state = out ? WindowState.InFrame : WindowState.OutOfFrame;
      user.toChat(`<span class='notice'>You pry the window ${out ? "into" : "out of"} the frame.</span>`);
    }
    return false;
  }
  private async disassemble(I: Item, user: Mob): Promise<boolean> {
    I.playToolSound(this, 75);
    user.toChat(`<span class='notice'>You begin to disassemble ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, this.deconSpeed, 0, 0, this.unchanged())) {
      addFingerprint(newStack(this.glassType, user.loc, this.glassAmount), user);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      user.toChat(`<span class='notice'>You successfully disassemble ${e(this.name)}.</span>`);
      this.qdel();
    }
    return false;
  }
  override setAnchored(v: boolean) {
    super.setAnchored(v);
    airUpdate(this);
    this.updateNearbyIcons();
  }

  // ---- simple_rotation ----
  private canBeRotated(user: Mob, rotation: Rotation): boolean {
    if (this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} cannot be rotated while it is fastened to the floor!</span>`), false;
    if (!validWindowLocation(this.getTurf(), turnDir(this.dir, rotation === Rotation.Clockwise ? 90 : -90))) return user.toChat(`<span class='warning'>${e(this.name)} cannot be rotated in that direction!</span>`), false;
    return true;
  }
  private afterRotation(user: Mob | null) {
    airUpdate(this);
    this.iniDir = this.dir;
    if (user) addFingerprint(this, user);
  }
  /** Move(): it keeps facing the way it was put */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.iniDir) this.dir = this.iniDir;
    moveUpdateAir(this, oldLoc);
  }

  // ---- damage ----
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true, attackDir = 0, armourPenetration = 0): number {
    const dealt = super.takeDamage(amount, damageType, flag, sound, attackDir, armourPenetration);
    if (dealt && !this.destroyed) this.updateNearbyIcons();
    return dealt;
  }
  override temperatureExpose(air: unknown, temperature: number, volume: number) {
    if (temperature > T0C + this.heatResistance) this.takeDamage(Math.floor(volume / 100), "burn", null, false);
    super.temperatureExpose(air, temperature, volume);
  }
  override deconstruct(disassembled = true) {
    if (this.destroyed) return;
    if (!disassembled) {
      this.playSound(this.breaksound, 70, true);
      if (!(this.flags1 & NODECONSTRUCT_1)) for (const debris of this.spawnDebris(this.dropLocation())) if (debris.isType("/obj/item/shard")) transferFingerprints(this, debris);
    }
    this.qdel();
  }
  /** spawnDebris(): shards, a mess, and the rods of a reinforced one */
  protected spawnDebris(location: Atom | null): Movable[] {
    const plasma = this.isType("/obj/structure/window/plasma") ? "/plasma" : "";
    const out: Movable[] = [world.spawn<Movable>(`/obj/item/shard${plasma}`, location), world.spawn<Movable>(`/obj/effect/decal/cleanable/glass${plasma}`, location)];
    if (this.reinf) out.push(newStack("/obj/item/stack/rods", location, this.fulltile ? 2 : 1));
    if (this.fulltile) out.push(world.spawn<Movable>(`/obj/item/shard${plasma}`, location));
    return out;
  }
  override destroy() {
    const T = this.getTurf();
    this.density = false;
    super.destroy();
    if (!T) return;
    airUpdate(T);
  }

  // ---- looks ----
  /** update_nearby_icons() */
  updateNearbyIcons() {
    this.updateIcon();
    if (!this.smooth) return;
    world.queueSmooth(this);
    world.queueSmoothNeighbors(this);
  }
  /** update_icon(): the corners, and on a full-tile window the cracks under them */
  override buildOverlays(): Overlay[] {
    const crack = this.crackState();
    return crack ? [{ icon: "icons/obj/structures", state: crack, layer: -0.1 }] : [];
  }
  protected crackState(): string | null {
    if (!this.fulltile) return null;
    const ratio = Math.ceil((this.objIntegrity / this.maxIntegrity) * 4) * 25;
    return ratio > 75 ? null : `damage${ratio}`;
  }
}

/** /obj/structure/window/paperframe: knocked on, torn, patched up with paper, and set alight by anything hot */
export class PaperFrame extends Window {
  override type = "/obj/structure/window/paperframe";

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.objIntegrity < this.maxIntegrity) l.push("<span class='info'>It looks a bit damaged, you may be able to fix it with some <b>paper</b>.</span>");
    return l;
  }
  protected override spawnDebris(location: Atom | null): Movable[] {
    const out: Movable[] = [newStack("/obj/item/stack/sheet/mineral/wood", location, 1)];
    for (let i = rand(1, 4); i > 0; i--) out.push(world.spawn<Movable>("/obj/item/paper/natural", location));
    return out;
  }
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    addFingerprint(this, user);
    if (user.intent !== Intent.Harm) {
      user.changeNextMove(CLICK_CD_MELEE);
      user.visibleMessage(`${e(user.name)} knocks on ${e(this.name)}.`);
      this.playSound("pageturn", 50, true);
    } else {
      this.takeDamage(4, "brute", "melee", false);
      this.playSound(this.hitsound, 50, true);
      if (!this.destroyed) {
        user.visibleMessage(`<span class='danger'>${e(user.name)} tears a hole in ${e(this.name)}.</span>`);
        this.updateIcon();
      }
    }
    return false;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.heat > 0) {
      this.fireAct(W.heat, 0);
      return false;
    }
    if (user.intent === Intent.Harm) return super.attackBy(W, user, params);
    if (W.isType("/obj/item/paper") && this.objIntegrity < this.maxIntegrity) return this.patch(W, user);
    const r = super.attackBy(W, user, params);
    this.updateIcon();
    return r;
  }
  private async patch(W: Item, user: Mob): Promise<boolean> {
    user.visibleMessage(`${e(user.name)} starts to patch the holes in ${e(this.name)}.`);
    if (await user.doAfter(20, this)) {
      this.objIntegrity = Math.min(this.objIntegrity + 4, this.maxIntegrity);
      W.qdel();
      user.visibleMessage(`${e(user.name)} patches some of the holes in ${e(this.name)}.`);
      if (this.objIntegrity === this.maxIntegrity) this.updateIcon();
    }
    return false;
  }
  override updateIconState() {
    super.updateIconState();
    this.opacity = this.objIntegrity >= this.maxIntegrity;
  }
  /** Whole paper hides what's behind it; torn paper doesn't */
  override buildOverlays(): Overlay[] {
    return [{ icon: "icons/obj/smooth_structures/paperframes", state: this.objIntegrity < this.maxIntegrity ? "torn" : "paper", layer: -0.1 }];
  }
}

registerType("/obj/structure/window", Window);
registerType("/obj/structure/window/paperframe", PaperFrame);
