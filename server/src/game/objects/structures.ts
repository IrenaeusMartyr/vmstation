// /obj/structure - furniture and fixtures. Tables, chairs, windows, grilles, lockers, signs...
import { NODROP } from "../../engine/mob";
import { STAGE_FOUR, STAGE_FIVE } from "../../engine/singularity_stage";
import { Fullscreen } from "../../engine/fullscreen";
import { Trait } from "../../engine/traits";
import type { Rcd } from "../items/rcd";
import type { Mecha } from "../mecha/mecha";
import { RcdMode, type RcdVals } from "../rcd_defines";
import { populate } from "./populate";
import type { Overlay } from "@vmstation/shared";
import { dirTo, turnDir } from "@vmstation/shared";
import { Obj, INDESTRUCTIBLE } from "../../engine/obj";
import { Movable, type ThrownThing, PASSTABLE, PASSGLASS, PASSGRILLE } from "../../engine/movable";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { hasGravity } from "../power/gravity";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living, MobSize } from "../mobs/living";
import { smoothIcon, smoothNeighbors, type Smoothable } from "../smoothing";
import { prob, rand } from "../util";
import { airUpdate } from "../atmos/air";
import { log, LogCategory } from "../../log";
import { CLICK_CD_MELEE, Intent, Stat, SEE_MOBS, SEE_OBJS } from "../../engine/mob";

export class Structure extends Obj {
  override type = "/obj/structure";
  override anchored = true;
  climbable = false;
  climbTime = 20;
  climbStun = 20;
  /** structureclimber: who's climbing onto it right now */
  structureClimber: Living | null = null;
  /** What you get when you take it apart */
  buildingMaterial: string | null = null;
  buildingAmount = 0;

  override deconstruct(disassembled = true) {
    // NODECONSTRUCT_1: holograms leave nothing behind
    if (this.buildingMaterial && !(this.flags1 & (1 << 7))) {
      const t = this.getTurf();
      if (t) {
        const s = world.spawn(this.buildingMaterial, t) as any;
        if ("amount" in s) s.amount = this.buildingAmount || 1;
      }
    }
    super.deconstruct(disassembled);
  }

  /** MouseDrop_T(): a carbon that can move climbs on; what we hold goes down and slides onto it */
  async mouseDrop(O: Atom, user: Mob) {
    if (!this.climbable) return false;
    if (user === O && O.isType("/mob/living/carbon") && O instanceof Living && O.canMove()) {
      void this.climbStructure(O);
      return true;
    }
    if (!(O instanceof Item) || user.getActiveHeld() !== O) return false;
    if (user.isType("/mob/living/silicon/robot")) return false;
    if (!user.dropItemToGround(O)) return false;
    if (O.loc !== this.loc) O.step(dirTo(O.x, O.y, this.x, this.y));
    return true;
  }

  /** do_climb(): stepped onto it with its density out of the way */
  doClimb(A: Movable): boolean {
    if (!this.climbable) return false;
    this.density = false;
    const moved = A.step(dirTo(A.x, A.y, this.x, this.y));
    this.density = true;
    return moved;
  }

  /** climb_structure(): slower restrained, much faster for aliens and freerunners; anyone else's hand knocks the climber off */
  async climbStructure(user: Living): Promise<boolean> {
    world.events.emit("touched", this, user, null);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts climbing onto ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You start climbing onto ${escapeHtml(this.name)}...</span>`);
    let adjustedClimbTime = this.climbTime;
    // climbing takes twice as long when restrained.
    if (user.restrained()) adjustedClimbTime *= 2;
    // aliens are terrifyingly fast
    if (user.isType("/mob/living/carbon/alien")) adjustedClimbTime *= 0.25;
    // do you have any idea how fast I am???
    if (user.hasTrait(Trait.Freerunning)) adjustedClimbTime *= 0.8;
    this.structureClimber = user;
    let climbed = false;
    if (await user.doMob(user, adjustedClimbTime)) {
      // Checking if structure has been destroyed
      if (this.loc) {
        if (this.doClimb(user)) {
          user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} climbs onto ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You climb onto ${escapeHtml(this.name)}.</span>`);
          log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} climbed onto ${this.name}`);
          if (this.climbStun) user.stun(this.climbStun);
          climbed = true;
        } else user.toChat(`<span class='warning'>You fail to climb onto ${escapeHtml(this.name)}.</span>`);
      }
    }
    this.structureClimber = null;
    return climbed;
  }

  /** attack_hand(): a hand on it knocks off whoever's climbing it */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    const climber = this.structureClimber;
    if (climber && climber !== user) {
      user.changeNextMove(CLICK_CD_MELEE);
      user.doAttackAnimation(this);
      climber.paralyze(40);
      climber.visibleMessage(`<span class='warning'>${escapeHtml(climber.name)} has been knocked off ${escapeHtml(this.name)}.`, `You're knocked off ${escapeHtml(this.name)}!`, `You see ${escapeHtml(climber.name)} get knocked off ${escapeHtml(this.name)}.</span>`);
    }
    return false;
  }
}

export class Lattice extends Structure {
  override type = "/obj/structure/lattice";
  /** singularity_pull(): torn apart from STAGE_FOUR, never pulled */
  override singularityPull(_S: Atom, currentSize: number) {
    if (currentSize >= STAGE_FOUR) this.deconstruct();
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.FloorWall) return { mode: RcdMode.FloorWall, delay: 0, cost: 2 };
    return false;
  }
  /** rcd_act(): the floor message comes whether or not the lattice is over space */
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    const T = this.loc;
    if (T?.isType("/turf/open/space")) {
      (T as Turf).placeOnTop("/turf/open/floor/plating");
      this.qdel();
      return true;
    }
    return false;
  }
  /** blob_act(): the blob grows over lattices */
  override blobAct() {
    return undefined;
  }
  override density = false;
  override buildingMaterial = "/obj/item/stack/rods";
  override buildingAmount = 1;
  override wirecutterAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>Slicing lattice joints...</span>");
    this.deconstruct();
    return true;
  }
  /** lattice/attackby(): anything but wirecutters goes to the turf (plating, catwalks, cables on a catwalk) */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.resistanceFlags & INDESTRUCTIBLE) return true;
    const T = this.getTurf();
    return !!T && T.attackBy(item, user, params);
  }
}

export class Grille extends Structure {
  override type = "/obj/structure/grille";
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    switch (rcd.mode) {
      case RcdMode.Deconstruct:
        return { mode: RcdMode.Deconstruct, delay: 20, cost: 5 };
      case RcdMode.WindowGrille:
        if (rcd.windowType === "/obj/structure/window/reinforced/fulltile") return { mode: RcdMode.WindowGrille, delay: 40, cost: 12 };
        return { mode: RcdMode.WindowGrille, delay: 20, cost: 8 };
    }
    return false;
  }
  override rcdAct(user: Mob, rcd: Rcd, passedMode: number) {
    switch (passedMode) {
      case RcdMode.Deconstruct:
        user.toChat("<span class='notice'>You deconstruct the grille.</span>");
        this.qdel();
        return true;
      case RcdMode.WindowGrille: {
        if (this.loc?.contents.some((A) => A.isType("/obj/structure/window"))) return false;
        user.toChat("<span class='notice'>You construct the window.</span>");
        const WD = world.spawn<Structure>(rcd.windowType, this.dropLocation());
        WD.anchored = true;
        return true;
      }
    }
    return false;
  }
  override density = true;
  override buildingMaterial = "/obj/item/stack/rods";
  override buildingAmount = 2;
  broken = false;

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (!this.density) return true;
    if (mover.passFlags & PASSGRILLE) return true;
    // Small thrown stuff and bullets can sometimes get through
    if (mover.throwing && prob(20)) return true;
    return false;
  }
  override wirecutterAct(user: Mob, tool: Item) {
    tool.playSound("sound/items/wirecutter.ogg", 100, true);
    if (this.shock(user, 100)) return true;
    this.deconstruct();
    return true;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    this.anchored = !this.anchored;
    tool.playSound("sound/items/screwdriver.ogg", 100, true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.anchored ? "fastens" : "unfastens"} ${escapeHtml(this.name)}.</span>`);
    return true;
  }
  /** Electrified grilles bite. Needs a powered cable under it */
  /** attack_hulk(): on harm intent, a smash unless the grille shocks the hulk first */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent === "harm") {
      if (!this.shock(user, 70)) super.attackHulk(user, true);
      return true;
    }
    return false;
  }
  /** The tesla arc of hitby(), set by power/singularity.ts */
  static zapFromCable: ((G: Grille) => void) | null = null;
  /** hitby(): half the time, a powered grille arcs at whatever thrown object strikes it */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    // No throwforce, no arc: spamming tesla bolts at it wears it down instead
    if (AM instanceof Obj && prob(50) && this.anchored && !this.broken && AM.throwforce !== 0) Grille.zapFromCable?.(this);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
  shock(user: Mob, chance: number): boolean {
    if (!this.anchored || this.broken || !prob(chance)) return false;
    const cable = this.getTurf()?.locate("/obj/structure/cable") as any;
    if (!cable?.powernet?.avail) return false;
    return (world as any).electrocute?.(user, cable.powernet, this) ?? false;
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    user.doAttackAnimation(this);
    user.changeNextMove(8);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} hits ${escapeHtml(this.name)}.</span>`);
    if (!this.shock(user, 70)) this.takeDamage(rand(5, 10), "brute", "melee");
    return true;
  }
  override objBreak() {
    if (this.broken) return;
    this.broken = true;
    this.density = false;
    this.iconState = "brokengrille";
    world.spawn("/obj/item/stack/rods", this.getTurf());
  }
}

/** windows. fulltile ones block everything, directional ones only block one edge */
export class Window extends Structure implements Smoothable {
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct(false);
  }
  /** can_be_reached(): a directional window can't be reached past whatever stands on its other side */
  canBeReached(user: Mob | null) {
    if (!this.fulltile) {
      const U = user?.getTurf();
      const T = this.getTurf();
      if (U && T && dirTo(U.x, U.y, T.x, T.y) & this.dir) {
        for (const O of T.contents) if (O !== this && !O.canPass(user as unknown as Movable, T, U)) return false;
      }
    }
    return true;
  }
  /** mech_melee_attack(): asked without a user, can_be_reached() always lets the mech through */
  override mechMeleeAttack(M: Mecha): unknown {
    if (!this.canBeReached(null)) return undefined;
    return super.mechMeleeAttack(M);
  }
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (!this.canBeReached(user)) return true;
    return super.attackHulk(user, doesAttackAnimation);
  }
  override type = "/obj/structure/window";
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.Deconstruct) return { mode: RcdMode.Deconstruct, delay: 20, cost: 5 };
    return false;
  }
  /** rcd_act() goes by the RCD's mode now, not the one it passed */
  override rcdAct(user: Mob, rcd: Rcd) {
    if (rcd.mode !== RcdMode.Deconstruct) return false;
    user.toChat("<span class='notice'>You deconstruct the window.</span>");
    this.qdel();
    return true;
  }
  override density = true;
  override flagsBorder = true;
  fulltile = false;
  reinf = false;
  smooth = 0;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  glassType = "/obj/item/stack/sheet/glass";
  glassAmount = 1;
  /** 0 intact, 1 unscrewed from frame, 2 pried out (reinforced only) */
  state = 0;

  /** Original window/CanAtmosPass: an unanchored or broken window lets air by, a fulltile one blocks every side,
   * a directional one only its own edge */
  atmosBlocks(dir: number) {
    if (!this.anchored || !this.density) return false;
    return this.fulltile || this.dir === dir;
  }

  override initialize() {
    super.initialize();
    if (this.fulltile || this.dir === 5) {
      this.fulltile = true;
      this.flagsBorder = false;
      this.opacity = false;
    }
    if (this.smooth) smoothIcon(this);
    airUpdate(this);
  }
  neighbourChanged() {
    if (this.smooth) smoothIcon(this);
  }
  lateInitialize() {
    if (this.smooth) smoothIcon(this);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (oldLoc) airUpdate(oldLoc);
    airUpdate(this);
  }
  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }
  override buildOverlays(): Overlay[] {
    const o = [...(this.smoothCorners ?? [])];
    const pct = this.objIntegrity / this.maxIntegrity;
    if (pct < 0.75) o.push({ icon: "icons/obj/structures", state: `damage${pct < 0.25 ? 75 : pct < 0.5 ? 50 : 25}`, layer: 1 });
    return o;
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (!this.density) return true;
    if (mover.passFlags & PASSGLASS) return true;
    if (this.fulltile) return false;
    const here = this.getTurf();
    if (!here || !from) return true;
    // Blocks if you're coming in through the edge the window is on
    return dirTo(here.x, here.y, from.x, from.y) !== this.dir;
  }
  override checkExit(mover: Movable, target: Turf) {
    if (!this.density || this.fulltile || mover.passFlags & PASSGLASS) return true;
    const here = this.getTurf();
    if (!here) return true;
    return dirTo(here.x, here.y, target.x, target.y) !== this.dir;
  }

  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    user.changeNextMove(8);
    if (user.intent === Intent.Harm) {
      this.playSound("sound/effects/glassknock.ogg", 80, true);
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} bangs against ${escapeHtml(this.name)}!</span>`);
    } else {
      this.playSound("sound/effects/glassknock.ogg", 50, true);
      user.visibleMessage(`${escapeHtml(user.name)} knocks on ${escapeHtml(this.name)}.`);
    }
    return true;
  }

  override async screwdriverAct(user: Mob, tool: Item) {
    if (this.reinf && this.state === 2) {
      // Screwing it back in place... or out of the frame
    }
    if (!(await tool.useTool(this, user, this.reinf ? 30 : 10, 75))) return true;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "fasten" : "unfasten"} the window ${this.anchored ? "to" : "from"} the floor.</span>`);
    return true;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (this.anchored) return false;
    user.toChat(`<span class='notice'>You begin to disassemble ${escapeHtml(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 30, 75)) || this.destroyed) return true;
    const t = this.getTurf();
    if (t) {
      const g = world.spawn(this.reinf ? "/obj/item/stack/sheet/rglass" : this.glassType, t) as any;
      if ("amount" in g) g.amount = this.fulltile ? 2 : this.glassAmount;
    }
    user.toChat(`<span class='notice'>You successfully disassemble ${escapeHtml(this.name)}.</span>`);
    this.qdel();
    return true;
  }
  /** Rotate verb, only when unanchored */
  contextVerbs(user: Mob) {
    return this.fulltile ? [] : [{ name: "rotate", label: "Rotate Window" }];
  }
  runContextVerb(user: Mob, name: string) {
    if (name !== "rotate" || !user.adjacent(this)) return;
    if (this.anchored) {
      user.toChat("<span class='warning'>It is fastened to the floor therefore you can't rotate it!</span>");
      return;
    }
    this.dir = turnDir(this.dir, 90);
  }

  override objDestruction() {
    const t = this.getTurf();
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    if (t) {
      const shards = this.fulltile ? 2 : 1;
      for (let i = 0; i < shards; i++) world.spawn("/obj/item/shard", t);
      if (this.reinf) world.spawn("/obj/item/stack/rods", t);
    }
    this.qdel();
  }
  override destroy() {
    const t = this.getTurf();
    super.destroy();
    if (t && this.smooth) smoothNeighbors(t);
    if (t) airUpdate(t);
  }
}

export class Table extends Structure implements Smoothable {
  override type = "/obj/structure/table";
  override density = true;
  override climbable = true;
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  frame = "/obj/structure/table_frame";
  framestack = "/obj/item/stack/rods";
  override buildingMaterial: string | null = "/obj/item/stack/sheet/metal";
  framestackamount = 2;
  buildstackamount = 1;
  deconstructionReady = true;

  override initialize() {
    super.initialize();
    smoothIcon(this);
  }
  lateInitialize() {
    smoothIcon(this);
  }
  neighbourChanged() {
    smoothIcon(this);
  }
  override updateIconState() {
    if (this.smoothCorners) this.iconState = "";
  }
  override buildOverlays() {
    return this.smoothCorners ?? [];
  }

  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSTABLE) return true;
    if (mover.throwing) return true; // Stuff flies over tables
    // if you're already on a table you can walk to another table
    if (from && from.contents.some((c) => c instanceof Table)) return true;
    return !this.density;
  }

  /** Clicking the table with something in your hand puts it on the table. The click pixel decides where */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (user.intent === Intent.Harm && item.force > 0) return super.attackBy(item, user, params);
    if (item.isType("/obj/item/stack") && false) return false;
    const t = this.getTurf();
    if (!t) return false;
    if (user.transferItemTo(item, t)) {
      const px = Number(params?.px ?? 16);
      const py = Number(params?.py ?? 16);
      item.pixelX = Math.max(-16, Math.min(16, px - 16));
      item.pixelY = Math.max(-16, Math.min(16, py - 16));
      return true;
    }
    return false;
  }

  /** Dragging someone onto a table = table slam if you got them grabbed aggressively */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (dropped instanceof Living && dropped !== user && user instanceof Living && user.pulling === dropped && user.grabState >= 1) {
      const t = this.getTurf();
      if (!t) return true;
      dropped.forceMove(t);
      dropped.knockdown(40);
      dropped.adjustBruteLoss(5);
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} slams ${escapeHtml(dropped.name)} onto ${escapeHtml(this.name)}!</span>`);
      log(LogCategory.Attack, `${user.userkey} tableslammed ${dropped.userkey ?? "npc"}/${dropped.name}`);
      user.stopPulling();
      return true;
    }
    return super.mouseDrop(dropped, user);
  }

  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.deconstructionReady) return false;
    user.toChat("<span class='notice'>You start disassembling the table...</span>");
    if (await tool.useTool(this, user, 20, 50)) this.deconstruct(true);
    return true;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    if (!this.deconstructionReady) return false;
    user.toChat("<span class='notice'>You start deconstructing the table...</span>");
    if (await tool.useTool(this, user, 40, 50)) {
      const t = this.getTurf();
      if (t) {
        const rods = world.spawn(this.framestack, t) as any;
        if ("amount" in rods) rods.amount = this.framestackamount;
      }
      this.deconstruct(true);
    }
    return true;
  }
  override deconstruct(disassembled = true) {
    const t = this.flags1 & (1 << 7) ? null : this.getTurf();
    if (t && disassembled && this.frame) world.spawn(this.frame, t);
    if (t && this.buildingMaterial) {
      const s = world.spawn(this.buildingMaterial, t) as any;
      if ("amount" in s) s.amount = this.buildstackamount;
    }
    this.qdel();
  }
  override destroy() {
    const t = this.getTurf();
    super.destroy();
    if (t) smoothNeighbors(t);
  }
}

export class Rack extends Structure {
  override type = "/obj/structure/rack";
  override density = true;
  override canPass(mover: Movable) {
    return !!(mover.passFlags & PASSTABLE) || !!mover.throwing;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isTool("wrench")) {
      item.playSound("sound/items/ratchet.ogg", 50, true);
      world.spawn("/obj/item/rack_parts", this.getTurf());
      this.qdel();
      return true;
    }
    if (user.intent === Intent.Harm) return super.attackBy(item, user);
    const t = this.getTurf();
    return !!t && user.transferItemTo(item, t);
  }
}

/** Chairs, stools, beds. Things you buckle into */
export class Chair extends Structure {
  override type = "/obj/structure/chair";
  override canBuckle = true;
  override density = false;
  buckleLying = false;
  /** office chairs and roller beds: Moved() rolls along, given gravity */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if ((this.isType("/obj/structure/chair/office") || this.isType("/obj/structure/bed/roller")) && hasGravity(this.getTurf())) this.playSound("sound/effects/roll.ogg", 100, true);
  }
  /** Stools don't have backs so they draw under you */
  override buildingMaterial = "/obj/item/stack/sheet/metal";
  override buildingAmount = 1;

  override initialize() {
    super.initialize();
    this.layer = 2.9;
  }

  async buckleMob(m: Living, user: Mob) {
    if (this.buckledMobs.length || m.buckledTo || !m.loc?.isTurf()) return false;
    if (m !== user) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts buckling ${escapeHtml(m.name)} to ${escapeHtml(this.name)}!</span>`);
      if (!(await user.doAfter(20, m, { needHands: false }))) return false;
    }
    const t = this.getTurf();
    if (!t) return false;
    m.forceMove(t);
    m.buckledTo = this;
    this.buckledMobs.push(m);
    world.events.emit("movableBuckle", this, m);
    m.dir = this.dir;
    if (this.buckleLying) m.setResting(true, true);
    m.visibleMessage(m === user ? `${escapeHtml(m.name)} buckles themself to ${escapeHtml(this.name)}.` : `${escapeHtml(user.name)} buckles ${escapeHtml(m.name)} to ${escapeHtml(this.name)}!`);
    m.updateHud();
    return true;
  }

  /** user_unbuckle_mob() */
  async userUnbuckle(m: Living, user: Mob) {
    if (m.buckledTo !== this) return;
    this.unbuckle(m);
    m.unbuckledBy(this, user);
  }

  unbuckle(m: Living) {
    m.buckledTo = null;
    this.buckledMobs = this.buckledMobs.filter((x) => x !== m);
    if (this.buckleLying) m.setResting(false, true);
    m.updateHud();
  }

  override attackHand(user: Mob) {
    const m = this.buckledMobs[0] as Living | undefined;
    if (m) {
      void this.userUnbuckle(m, user);
      return true;
    }
    return false;
  }

  /** chair.dm: a shock kit turns it into an electric chair (game/items/office.ts) */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/assembly/shock_kit") && this.isType("/obj/structure/chair") && !this.isType("/obj/structure/chair/e_chair")) {
      const t = this.getTurf();
      if (!t || !user.unequip(item, true)) return true;
      const chair = world.spawn<Chair & { part: Item | null }>("/obj/structure/chair/e_chair", t);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      chair.dir = this.dir;
      chair.part = item;
      item.forceMove(chair);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }

  /** Dragging a mob onto the chair buckles them */
  override async mouseDrop(dropped: Atom, user: Mob) {
    if (dropped instanceof Living && user.adjacent(this) && user.adjacent(dropped) && !user.incapacitated()) {
      await this.buckleMob(dropped, user);
      return true;
    }
    return false;
  }

  contextVerbs() {
    return [{ name: "rotate", label: "Rotate Chair" }];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "rotate" && user.adjacent(this) && !user.incapacitated()) this.spin();
  }
  spin() {
    this.dir = turnDir(this.dir, 90);
    for (const m of this.buckledMobs) m.dir = this.dir;
  }
  override async wrenchAct(user: Mob, tool: Item) {
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    this.deconstruct();
    return true;
  }
  override destroy() {
    for (const m of [...this.buckledMobs]) this.unbuckle(m as Living);
    super.destroy();
  }
}

export class Bed extends Chair {
  override type = "/obj/structure/bed";
  override buckleLying = true;
  override contextVerbs() {
    return [];
  }
}

/** /obj/structure/bed/dogbed: named for its owner, the first dog in its area or whoever is buckled to it */
export class DogBed extends Bed {
  override type = "/obj/structure/bed/dogbed";
  owner: Living | null = null;
  /** update_owner() */
  updateOwner(M: Living) {
    this.owner = M;
    this.name = `${M.name}'s bed`;
    this.desc = `${M.name}'s bed! Looks comfy.`;
  }
  override async buckleMob(m: Living, user: Mob) {
    const r = await super.buckleMob(m, user);
    this.updateOwner(m);
    return r;
  }
}

export class Girder extends Structure {
  override type = "/obj/structure/girder";
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    switch (rcd.mode) {
      case RcdMode.FloorWall:
        return { mode: RcdMode.FloorWall, delay: 20, cost: 8 };
      case RcdMode.Deconstruct:
        return { mode: RcdMode.Deconstruct, delay: 20, cost: 13 };
    }
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    const T = this.getTurf();
    switch (passedMode) {
      case RcdMode.FloorWall:
        user.toChat("<span class='notice'>You finish a wall.</span>");
        T?.placeOnTop("/turf/closed/wall");
        this.qdel();
        return true;
      case RcdMode.Deconstruct:
        user.toChat("<span class='notice'>You deconstruct the girder.</span>");
        this.qdel();
        return true;
    }
    return false;
  }
  override density = true;
  reinforced = false;
  override async wrenchAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>You start disassembling the girder...</span>");
    if (await tool.useTool(this, user, 40, 100)) {
      const s = world.spawn("/obj/item/stack/sheet/metal", this.getTurf()) as any;
      if ("amount" in s) s.amount = 2;
      this.qdel();
    }
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    // Metal on a girder = wall. Plasteel on a reinforced girder = r-wall
    const sheet = item as any;
    if (item.isType("/obj/item/stack/sheet/metal") || item.isType("/obj/item/stack/sheet/plasteel")) {
      if (sheet.amount < 2) {
        user.toChat("<span class='warning'>You need two sheets to finish a wall!</span>");
        return true;
      }
      const rwall = item.isType("/obj/item/stack/sheet/plasteel");
      user.toChat("<span class='notice'>You start adding plating...</span>");
      if (!(await user.doAfter(rwall ? 50 : 40, this)) || this.destroyed || !sheet.use(2)) return true;
      const t = this.getTurf()!;
      this.qdel();
      const fresh = t.changeTurf(rwall ? "/turf/closed/wall/r_wall" : "/turf/closed/wall");
      smoothNeighbors(fresh);
      user.toChat("<span class='notice'>You add the plating.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** Lockers and crates. Hide in them, store stuff in them, get stuffed in them */
export class Closet extends Structure {
  /** get_remote_view_fullscreens(): the dead, or those who can't see through it, look out impaired */
  override getRemoteViewFullscreens(user: Mob) {
    if (user.stat === Stat.Dead || !(user.sight & (SEE_OBJS | SEE_MOBS))) user.overlayFullscreen("remote_view", Fullscreen.Impaired, 1);
  }
  override allowDrop() {
    return true;
  }
  /** attack_self_tk(): toggled from a distance as if by hand */
  override attackSelfTk(user: Mob) {
    this.attackHand(user);
  }
  override type = "/obj/structure/closet";
  override density = true;
  opened = false;
  welded = false;
  locked = false;
  secure = false;
  broken = false;
  /** The overlay states. "generic" closets use "closed"/"open" overlays */
  iconDoor: string | null = null;
  iconDoorOverride = false;
  openSound = "sound/machines/click.ogg";
  closeSound = "sound/machines/click.ogg";
  /** max things inside */
  storageCapacity = 30;
  mobStorageCapacity = 3;
  /** horizontal: crates, which a dense mob can't share */
  horizontal = false;
  /** allow_objects / allow_dense: non-item objects (dense ones too) can go in */
  allowObjects = false;
  allowDense = false;
  /** max_mob_size: MOB_SIZE_HUMAN, large for the bluespace body bag */
  maxMobSize: number = MobSize.Human;
  canWeldShut = true;
  /** What spawns inside on init. PopulateContents in the original. Subtypes fill this */
  startingContents: Record<string, number> | null = null;
  delayedPopulate = false;

  override initialize() {
    super.initialize();
    this.populateContents();
    // Stuff the map put on the same tile gets sucked inside, as in the original (only at map load)
    if (world.mapload && !this.opened) this.addTimer(() => this.takeContents(), 1);
    this.updateIcon();
  }

  populateContents() {
    for (const [t, n] of Object.entries(this.startingContents ?? {})) for (let i = 0; i < (Number(n) || 1); i++) world.spawn(t, this);
    populate(this);
  }

  takeContents() {
    const t = this.getTurf();
    if (!t) return;
    for (const c of [...t.contents]) {
      if (c === this || c.anchored || c.isType("/obj/effect") || c.isType("/mob") || c.density) continue;
      if (this.contents.length >= this.storageCapacity) break;
      c.forceMove(this);
    }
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
      const L = AM;
      if (L.anchored || L.buckledTo || L.incorporealMove || L.buckledMobs.length) return false;
      // Tiny mobs are treated as items
      if (L.mobSize > MobSize.Tiny) {
        if (this.horizontal && L.density) return false;
        if (L.mobSize > this.maxMobSize) return false;
        let mobsStored = 0;
        for (const M of this.contents) if (M instanceof Living && ++mobsStored >= this.mobStorageCapacity) return false;
      }
      L.stopPulling();
    } else if (AM.isType("/obj/structure/closet")) return false;
    else if (AM.isType("/obj")) {
      if ((!this.allowDense && AM.density) || AM.anchored || AM.buckledMobs.length) return false;
      else if (AM instanceof Item && !(AM.itemFlags & NODROP)) return true;
      else if (!this.allowObjects && !AM.isType("/obj/effect/dummy/chameleon")) return false;
    } else return false;
    return true;
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const base = this.iconDoor ?? this.iconState;
    if (this.opened) o.push({ icon: this.icon, state: `${base}_open`, layer: 0.1 });
    else {
      o.push({ icon: this.icon, state: `${base}_door`, layer: 0.1 });
      if (this.welded) o.push({ icon: "icons/obj/closet", state: "welded", layer: 0.2 });
      if (this.secure && !this.broken) o.push({ icon: this.icon, state: this.locked ? "locked" : "unlocked", layer: 0.3 });
      if (this.broken) o.push({ icon: this.icon, state: "off", layer: 0.3 });
    }
    return o;
  }

  canOpen(user: Mob | null) {
    if (this.welded || (this.locked && !this.broken)) return false;
    const t = this.getTurf();
    if (t?.contents.some((c) => c !== this && c.isType("/obj/structure/closet") && !(c as Closet).opened && c.density)) return false;
    return true;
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
  /** singularity_act(): it spills before it goes */
  override singularityAct(currentSize = 0, S: Atom | null = null): number {
    this.dumpContents();
    return super.singularityAct(currentSize, S);
  }

  open(user: Mob | null) {
    if (this.opened || !this.canOpen(user)) return false;
    this.opened = true;
    this.density = false;
    this.dumpContents();
    this.playSound(this.openSound, 15, true);
    this.updateIcon();
    return true;
  }

  close(user: Mob | null) {
    if (!this.opened) return false;
    const t = this.getTurf();
    if (!t) return false;
    let mobs = 0;
    for (const c of [...t.contents]) {
      if (c === this || c.anchored || c.isType("/obj/effect") || c.isType("/obj/structure") || c.isType("/obj/machinery")) continue;
      if (c.isType("/mob")) {
        if (c.isType("/mob/dead") || (c as Living).buckledTo || mobs >= this.mobStorageCapacity) continue;
        mobs++;
      } else if (c.density) continue;
      if (this.contents.length >= this.storageCapacity) break;
      c.forceMove(this);
    }
    this.opened = false;
    this.density = true;
    this.playSound(this.closeSound, 15, true);
    this.updateIcon();
    return true;
  }

  /** MouseDrop_T(): stuffing someone or something into an open closet */
  override async mouseDrop(dropped: Atom, user: Mob): Promise<boolean> {
    if (!(dropped instanceof Movable) || dropped.anchored) return false;
    if (!(user instanceof Living) || user.incapacitated() || user.lying) return false;
    if (!user.adjacent(this) || !user.adjacent(dropped)) return false;
    // Trying to climb onto it
    if (user === dropped) return super.mouseDrop(dropped, user);
    if (!this.opened || !dropped.loc?.isType("/turf")) return false;
    const actuallyIsMob = dropped instanceof Living;
    if (!actuallyIsMob && !dropped.isType("/obj/item")) return false;
    const T = this.getTurf();
    if (!T) return false;
    const name = escapeHtml(dropped.name);
    const here = escapeHtml(this.name);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} ${actuallyIsMob ? "tries to " : ""}stuff ${name} into ${here}.</span>`, `<span class='warning'>You ${actuallyIsMob ? "try to " : ""}stuff ${name} into ${here}.</span>`, "<span class='italics'>You hear clanging.</span>", user);
    if (!actuallyIsMob) {
      dropped.forceMove(T);
      return true;
    }
    if (await user.doAfter(40, dropped)) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} stuffs ${name} into ${here}.</span>`, `<span class='notice'>You stuff ${name} into ${here}.</span>`, "<span class='italics'>You hear a loud metal bang.</span>", user);
      if (!dropped.isType("/mob/living/silicon")) dropped.paralyze(40);
      dropped.forceMove(T);
      this.close(user);
    }
    return true;
  }

  toggle(user: Mob | null) {
    return this.opened ? this.close(user) : this.open(user);
  }

  override attackHand(user: Mob) {
    if (!user.adjacent(this)) return false;
    // vmstation: a hand on a locked locker unlocks it for someone whose ID has the access (alt-click locks it again)
    if (!this.opened && this.secure && this.locked && !this.broken && this.allowed(user)) {
      this.toggleLock(user);
      return true;
    }
    if (!this.toggle(user)) {
      if (this.locked) user.toChat(`<span class='warning'>It's locked!</span>`);
      else if (this.welded) user.toChat(`<span class='warning'>It's welded shut!</span>`);
    }
    return true;
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.opened) {
      if (item.isTool("welder") || user.intent === Intent.Harm) return false;
      // Put it inside (on the open closet's tile)
      const t = this.getTurf();
      return !!t && user.transferItemTo(item, t);
    }
    // Swiping an id card to lock/unlock
    if (this.secure && !this.broken && (item as any).getId?.()) {
      this.toggleLock(user);
      return true;
    }
    return false;
  }

  /** closet/dive_into(): open it, hop in, pull the door shut and lock it behind you (Skittish) */
  diveInto(user: Living) {
    const from = user.getTurf();
    const here = this.getTurf();
    if (!from || !here) return;
    if (!this.opened) {
      if (this.locked && this.allowed(user)) this.locked = false;
      if (!this.open(user)) {
        user.toChat("<span class='warning'>It won't budge!</span>");
        return;
      }
    }
    user.forceMove(here);
    user.resting = true; // so people can jump in without slamming the lid on their head
    const shut = this.close(user);
    user.resting = false;
    if (!shut) {
      user.toChat("<span class='warning'>You can't get the closet shut!</span>");
      return;
    }
    if (this.secure && this.allowed(user)) this.locked = true;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} dives into ${escapeHtml(this.name)}!</span>`);
  }

  toggleLock(user: Mob) {
    if (this.opened || this.broken) return;
    if (!this.allowed(user)) {
      user.toChat("<span class='warning'>Access Denied.</span>");
      return;
    }
    this.locked = !this.locked;
    this.playSound("sound/machines/click.ogg", 15, true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.locked ? "locks" : "unlocks"} ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
  }

  override altClick(user: Mob) {
    if (this.secure && user.adjacent(this)) {
      this.toggleLock(user);
      return true;
    }
    return false;
  }

  override async welderAct(user: Mob, tool: Item) {
    if (!this.canWeldShut || this.opened || !(tool as any).isOn?.()) return false;
    user.toChat(`<span class='notice'>You begin ${this.welded ? "unwelding" : "welding"} ${escapeHtml(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 40, 50)) || this.opened) return true;
    this.welded = !this.welded;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.welded ? "welds shut" : "unwelds"} ${escapeHtml(this.name)}.</span>`);
    log(LogCategory.Game, `${user.userkey} ${this.welded ? "welded" : "unwelded"} ${this.name} at ${this.x},${this.y}`);
    this.updateIcon();
    return true;
  }

  /** closet/emag_act(): a secure closet's lock is scrambled and breaks open for good */
  override emagAct(user: Mob | null) {
    if (!this.secure || this.broken) return false;
    user?.visibleMessage(`<span class='warning'>Sparks fly from ${escapeHtml(this.name)}!</span>`, `<span class='warning'>You scramble ${escapeHtml(this.name)}'s lock, breaking it open!</span>`, "<span class='italics'>You hear a faint electrical spark.</span>");
    this.playSound("sparks", 50, true);
    this.broken = true;
    this.locked = false;
    this.updateIcon();
    return true;
  }

  /** Someone inside wiggling */
  relaymove(user: Mob) {
    if (user.stat || !this.loc?.isTurf()) return;
    if (!this.open(user)) {
      this.playSound("sound/effects/bang.ogg", 20, true);
      if (Math.random() < 0.2) this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} begins to shake violently!</span>`);
    }
  }

  async containerResist(user: Living) {
    if (this.opened) return;
    if (this.open(user)) return;
    user.toChat("<span class='notice'>You lean on the back of the locker and start pushing the door open... (this will take about 2 minutes.)</span>");
    this.visibleMessage("<span class='warning'>The locker begins to shake violently!</span>");
    if (await user.doAfter(1200, this, { needHands: false, ignoreMove: true })) {
      if (user.loc !== this) return;
      this.welded = false;
      this.locked = false;
      this.broken = true;
      this.open(user);
      user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`);
    }
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.welded) l.push("<span class='notice'>It's welded shut.</span>");
    if (this.broken) l.push("<span class='notice'>The lock looks broken.</span>");
    else if (this.secure && !this.opened) l.push(`<span class='notice'>Alt-click to ${this.locked ? "unlock" : "lock"}.</span>`);
    return l;
  }

  override deconstruct() {
    const t = this.getTurf();
    for (const c of [...this.contents]) c.forceMove(t);
    const s = world.spawn("/obj/item/stack/sheet/metal", t) as any;
    if (s && "amount" in s) s.amount = 2;
    this.qdel();
  }

  /** contents_explosion(): everything inside takes the blast as it is */
  override contentsExplosion(severity: number, target?: Atom) {
    for (const A of [...this.contents]) A.exAct(severity, target);
  }
}

/** Signs on walls. Just pictures, but you can examine them */
export class Sign extends Structure {
  override type = "/obj/structure/sign";
  override density = false;
  override async wrenchAct(user: Mob, tool: Item) {
    user.toChat("<span class='notice'>You start unfastening the sign...</span>");
    if (await tool.useTool(this, user, 40, 50)) this.qdel();
    return true;
  }
}

/** false walls. Look like walls, open like doors. The clown's favourite */
export class FalseWall extends Structure implements Smoothable {
  override type = "/obj/structure/falsewall";
  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  override density = true;
  protected override _opacity = true;
  smooth = 1;
  canSmoothWith: string[] | null = null;
  smoothCorners?: Overlay[];
  opening = false;
  override initialize() {
    super.initialize();
    smoothIcon(this);
  }
  lateInitialize() {
    smoothIcon(this);
  }
  neighbourChanged() {
    if (this.density) smoothIcon(this);
  }
  override buildOverlays() {
    return this.density ? this.smoothCorners ?? [] : [];
  }
  override updateIconState() {
    this.iconState = this.density ? (this.smoothCorners ? "" : "wall") : "fwall_open";
  }
  override attackHand(user: Mob) {
    if (this.opening) return true;
    this.opening = true;
    const opening = this.density;
    this.iconState = opening ? "fwall_opening" : "fwall_closing";
    this.smoothCorners = [];
    this.changed();
    this.addTimer(() => {
      this.density = !opening;
      this.opacity = !opening;
      this.opening = false;
      if (!opening) smoothIcon(this);
      this.updateIcon();
    }, 5);
    return true;
  }
}

registerType("/obj/structure", Structure);
registerType("/obj/structure/lattice", Lattice);
registerType("/obj/structure/grille", Grille);
registerType("/obj/structure/window", Window);
/** /obj/structure/table/wood/fancy: its smoothing sprites are 32x34, so it maps with a plain icon and takes smooth_icon
 *  on Initialize() */
export class FancyTable extends Table {
  override type = "/obj/structure/table/wood/fancy";
  smoothIcon = "icons/obj/smooth_structures/fancy_table.dmi";
  override initialize() {
    this.icon = this.smoothIcon;
    super.initialize();
  }
}
registerType("/obj/structure/table/wood/fancy", FancyTable);
registerType("/obj/structure/table", Table);
registerType("/obj/structure/rack", Rack);
registerType("/obj/structure/chair", Chair);
registerType("/obj/structure/bed", Bed);
registerType("/obj/structure/bed/dogbed", DogBed);
registerType("/obj/structure/girder", Girder);
/** /obj/structure/closet/secure_closet/freezer: shrugs off the first explosion, like a certain archaeologist's fridge */
class FreezerCloset extends Closet {
  override type = "/obj/structure/closet/secure_closet/freezer";
  private jones = false;
  override exAct(severity: number, target?: Atom) {
    if (!this.jones) this.jones = true;
    else super.exAct(severity, target);
  }
}

/** /obj/structure/closet/secure_closet/brig: a cell's locker, with the id its door timer looks for */
export class BrigCloset extends Closet {
  override type = "/obj/structure/closet/secure_closet/brig";
  mapId: string | number | null = null;
}

registerType("/obj/structure/closet", Closet);
registerType("/obj/structure/closet/secure_closet/freezer", FreezerCloset);
registerType("/obj/structure/closet/secure_closet/brig", BrigCloset);
registerType("/obj/structure/sign", Sign);
registerType("/obj/structure/falsewall", FalseWall);
void Movable;

world.events.on("ctrlShiftClick", (user: Mob, target: Atom) => {
  if (!(target instanceof Closet) || !(user instanceof Living) || !user.hasTrait(Trait.Skittish)) return;
  if (!user.loc?.isTurf() || !user.adjacent(target) || user.incapacitated()) return;
  target.diveInto(user);
});
