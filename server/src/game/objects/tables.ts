// Tables, racks and rack parts (game/objects/structures/tables_racks.dm). The brass ones are in antag/clock_furniture.ts
import { dirTo } from "@vmstation/shared";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { MovementType, PASSTABLE, type Movable } from "../../engine/movable";
import { CLICK_CD_MELEE, Intent, type Mob } from "../../engine/mob";
import { COMBAT_MESSAGE_RANGE, escapeHtml as e, type Atom } from "../../engine/atom";
import { ABSTRACT, Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { addFingerprint, transferFingerprints } from "../forensics";
import { newStack } from "../items/items";
import { Storage } from "../items/storage";
import { GRAB_AGGRESSIVE, Living, MobSize } from "../mobs/living";
import { movePulled } from "../mobs/spacemove";
import { addMoodEvent } from "../mood";
import { hasGravity } from "../power/gravity";
import { rand } from "../util";
import { Structure } from "./structures";
import { NARSIE_WINDOW_COLOUR } from "./windows";

export class Table extends Structure {
  override type = "/obj/structure/table";
  override density = true;
  override climbable = true;
  /** What it's made of: the frame, what that comes apart into, and the top */
  frame = "/obj/structure/table_frame";
  framestack = "/obj/item/stack/rods";
  framestackamount = 2;
  buildstack = "/obj/item/stack/sheet/metal";
  buildstackamount = 1;
  deconstructionReady = true;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.deconstructionHints());
    return l;
  }
  protected deconstructionHints(): string {
    return "<span class='notice'>The top is <b>screwed</b> on, but the main <b>bolts</b> are also visible.</span>";
  }
  narsieAct() {
    world.spawn("/obj/structure/table/wood", this.loc);
    this.qdel();
  }
  ratvarAct(_awakened: boolean) {
    world.spawn("/obj/structure/table/reinforced/brass", this.loc);
    this.qdel();
  }

  /** CanPass(): table-passers, anything thrown, and whoever is already on a table */
  override canPass(mover: Movable, _target: Turf, _from: Turf | null) {
    if (mover.passFlags & PASSTABLE || mover.throwing) return true;
    if (mover.getTurf()?.contents.some((c) => c instanceof Table)) return true;
    return !this.density;
  }

  // ---- what's pulled goes on the table ----
  override attackTk(_user: Mob) {}
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  override attackHand(user: Mob): boolean {
    const pulled = user.pulling;
    if (pulled && user instanceof Living && this.adjacent(user)) {
      if (pulled instanceof Living) {
        if (pulled.buckledTo) {
          user.toChat(`<span class='warning'>${e(pulled.name)} is buckled to ${e(pulled.buckledTo.name)}!</span>`);
          return false;
        }
        if (user.intent === Intent.Help) {
          const msg = `${e(user.name)} begins to place ${e(pulled.name)} onto ${e(this.name)}...`;
          pulled.visibleMessage(`<span class='notice'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
          void user.doAfter(3500, pulled).then((done) => {
            if (!done || this.destroyed) return;
            this.tableplace(user, pulled);
            user.stopPulling();
            super.attackHand(user);
          });
          return true;
        }
        if (user.intent === Intent.Grab) {
          if (user.grabState < GRAB_AGGRESSIVE) {
            user.toChat("<span class='warning'>You need a better grip to do that!</span>");
            return false;
          }
          this.tablepush(user, pulled);
        }
        user.stopPulling();
      } else if (pulled.passFlags & PASSTABLE) {
        movePulled(user, this);
        if (pulled.loc === this.loc) {
          user.visibleMessage(`<span class='notice'>${e(user.name)} places ${e(pulled.name)} onto ${e(this.name)}.</span>`, `<span class='notice'>You place ${e(pulled.name)} onto ${e(this.name)}.</span>`);
          user.stopPulling();
        }
      }
    }
    return super.attackHand(user);
  }
  protected tableplace(user: Mob, pushed: Living) {
    pushed.forceMove(this.loc);
    pushed.setResting(true, true);
    pushed.visibleMessage(`<span class='notice'>${e(user.name)} places ${e(pushed.name)} onto ${e(this.name)}.</span>`);
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} placed ${pushed.userkey ?? "npc"}/${pushed.name} onto ${this.name}`);
  }
  /** tablepush(): slammed onto it */
  protected tablepush(user: Living, pushed: Living) {
    if (user.hasTrait(Trait.Pacifism)) {
      user.toChat(`<span class='danger'>Throwing ${e(pushed.name)} onto the table might hurt them!</span>`);
      return;
    }
    const passed = pushed.passFlags & PASSTABLE;
    pushed.passFlags |= PASSTABLE;
    pushed.step(dirTo(pushed.x, pushed.y, this.x, this.y));
    if (!passed) pushed.passFlags &= ~PASSTABLE;
    // Something prevented the tabling
    if (pushed.loc !== this.loc) return;
    pushed.paralyze(4000);
    pushed.visibleMessage(`<span class='danger'>${e(user.name)} slams ${e(pushed.name)} onto ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} slams you onto ${e(this.name)}!</span>`);
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} tabled ${pushed.userkey ?? "npc"}/${pushed.name} onto ${this.name}`);
    if (pushed.isType("/mob/living/carbon/human")) addMoodEvent(pushed, "table", "/datum/mood_event/table");
  }

  /** attackby(): taken apart on any intent but help, a tray emptied onto it, and anything else put where it was clicked */
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(this.flags1 & NODECONSTRUCT_1) && user.intent !== Intent.Help && this.deconstructionReady) {
      if (I.toolBehaviour === "screwdriver") return this.takeApart(I, user, "disassembling", 2000, false);
      if (I.toolBehaviour === "wrench") return this.takeApart(I, user, "deconstructing", 4000, true);
    }
    const T = this.getTurf();
    if (I instanceof Storage && I.isType("/obj/item/storage/bag/tray") && I.contents.length && T) {
      for (const O of [...I.realLocation().contents] as Movable[]) O.forceMove(T);
      I.updateIcon();
      user.visibleMessage(`${e(user.name)} empties ${e(I.name)} on ${e(this.name)}.`);
      return false;
    }
    if (user.intent === Intent.Harm || I.itemFlags & ABSTRACT) return super.attackBy(I, user, params);
    if (!T || !user.transferItemTo(I, T)) return false;
    const x = Number(params?.px), y = Number(params?.py);
    if (!x || !y) return false;
    // Centred where the user clicked, never more than half a tile off so it stays on the table
    I.pixelX = Math.max(-16, Math.min(16, x - 16));
    I.pixelY = Math.max(-16, Math.min(16, y - 16));
    return true;
  }
  private async takeApart(I: Item, user: Mob, doing: string, time: number, wrench: boolean): Promise<boolean> {
    user.toChat(`<span class='notice'>You start ${doing} ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, time, 50)) {
      if (wrench) this.playSound("sound/items/deconstruct.ogg", 50, true);
      this.deconstruct(true, wrench);
    }
    return false;
  }
  /** deconstruct(): the top and the frame, or with a wrench what the frame's made of */
  override deconstruct(_disassembled = true, wrenchDisassembly = false) {
    if (this.destroyed) return;
    const T = this.getTurf();
    if (T && !(this.flags1 & NODECONSTRUCT_1)) {
      newStack(this.buildstack, T, this.buildstackamount);
      if (wrenchDisassembly) newStack(this.framestack, T, this.framestackamount);
      else world.spawn(this.frame, T);
    }
    this.qdel();
  }
}

/** /obj/structure/table/glass: gives way under anyone bigger than a mouse */
export class GlassTable extends Table {
  override type = "/obj/structure/table/glass";
  /** The frame and the shard it leaves when it shatters */
  debris: Movable[] = [];

  override initialize() {
    super.initialize();
    this.debris.push(world.spawn<Movable>(this.frame, null), world.spawn<Movable>("/obj/item/shard", null));
  }
  override destroy() {
    for (const AM of this.debris) AM.qdel();
    this.debris = [];
    super.destroy();
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (this.flags1 & NODECONSTRUCT_1 || !(AM instanceof Living)) return;
    // Don't break if they're just flying past
    if (AM.throwing) this.addTimer(() => AM.loc === this.loc && this.checkBreak(AM), 500);
    else this.checkBreak(AM);
  }
  private checkBreak(M: Living) {
    if (!this.destroyed && hasGravity(M.getTurf()) && M.mobSize > MobSize.Small && !(M.movementType & MovementType.Flying)) this.shatter(M);
  }
  /** table_shatter(): the shard lands in whoever did it */
  private shatter(L: Living) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} breaks!</span>`, undefined, "<span class='danger'>You hear breaking glass.</span>");
    for (const AM of this.dropDebris()) if (AM instanceof Item && AM.isType("/obj/item/shard")) AM.throwImpact(L, null);
    L.paralyze(10000);
    this.qdel();
  }
  private dropDebris(): Movable[] {
    const T = this.getTurf(), dropped = this.debris;
    T?.playSound("shatter", 50, true);
    this.debris = [];
    for (const AM of dropped) AM.forceMove(T);
    return dropped;
  }
  override deconstruct(disassembled = true, wrenchDisassembly = false) {
    if (this.destroyed) return;
    if (disassembled || this.flags1 & NODECONSTRUCT_1) return super.deconstruct(disassembled, wrenchDisassembly);
    this.dropDebris();
    this.qdel();
  }
  override narsieAct() {
    this.color = NARSIE_WINDOW_COLOUR;
    for (const S of this.debris) if (S.isType("/obj/item/shard")) S.color = NARSIE_WINDOW_COLOUR;
  }
}

/** /obj/structure/table/wood: Nar'Sie has nothing to do to it */
export class WoodTable extends Table {
  override type = "/obj/structure/table/wood";
  override narsieAct() {}
}
/** /obj/structure/table/wood/poker */
class PokerTable extends WoodTable {
  override type = "/obj/structure/table/wood/poker";
  /** Its cloth goes: a wooden table is left */
  override narsieAct() {
    world.spawn("/obj/structure/table/wood", this.loc);
    this.qdel();
  }
}
/** /obj/structure/table/wood/fancy: its smoothing sprites are 32x34, so it maps with a plain icon and takes smooth_icon
 *  on Initialize() */
class FancyTable extends WoodTable {
  override type = "/obj/structure/table/wood/fancy";
  smoothIcon = "icons/obj/smooth_structures/fancy_table";
  override initialize() {
    this.icon = this.smoothIcon;
    super.initialize();
  }
}

/** /obj/structure/table/reinforced: its top is welded on */
export class ReinforcedTable extends Table {
  override type = "/obj/structure/table/reinforced";
  override deconstructionReady = false;

  protected override deconstructionHints(): string {
    if (this.deconstructionReady) return "<span class='notice'>The top cover has been <i>welded</i> loose and the main frame's <b>bolts</b> are exposed.</span>";
    return "<span class='notice'>The top cover is firmly <b>welded</b> on.</span>";
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.toolBehaviour === "welder" && user.intent !== Intent.Help) return this.weld(W, user);
    return super.attackBy(W, user, params);
  }
  private async weld(W: Item, user: Mob): Promise<boolean> {
    if (!W.toolStartCheck(user, 0)) return false;
    const strengthen = this.deconstructionReady;
    user.toChat(`<span class='notice'>You start ${strengthen ? "strengthening" : "weakening"} the reinforced table...</span>`);
    if (await W.useTool(this, user, 5000, 50)) {
      user.toChat(`<span class='notice'>You ${strengthen ? "strengthen" : "weaken"} the table.</span>`);
      this.deconstructionReady = !strengthen;
    }
    return false;
  }
}

/** fellowship_armory.ogg: what being slammed onto brass or bronze sounds like */
export const CLOCKWORK_CLANG = "sound/magic/clockwork/fellowship_armory.ogg";

class BronzeTable extends Table {
  override type = "/obj/structure/table/bronze";
  protected override tablepush(user: Living, pushed: Living) {
    super.tablepush(user, pushed);
    this.playSound(CLOCKWORK_CLANG, 50, true);
  }
}

/** /obj/structure/table/optable: whoever is pushed onto it is laid on it. The operating computer looks for its patient */
export class OpTable extends Table {
  override type = "/obj/structure/table/optable";
  protected override tablepush(user: Living, pushed: Living) {
    pushed.forceMove(this.loc);
    pushed.setResting(true, true);
    this.visibleMessage(`<span class='notice'>${e(user.name)} has laid ${e(pushed.name)} on ${e(this.name)}.</span>`);
  }
}

export class Rack extends Structure {
  override type = "/obj/structure/rack";
  override density = true;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>It's held together by a couple of <b>bolts</b>.</span>");
    return l;
  }
  override canPass(mover: Movable, _target: Turf, _from: Turf | null) {
    return !this.density || !!(mover.passFlags & PASSTABLE);
  }
  /** MouseDrop_T(): what we hold goes down and slides onto it */
  override mouseDrop(O: Atom, user: Mob): boolean | Promise<boolean> {
    if (super.mouseDrop(O, user)) return true;
    if (!(O instanceof Item) || user.getActiveHeld() !== O || !user.dropItemToGround(O)) return false;
    if (O.loc !== this.loc) O.step(dirTo(O.x, O.y, this.x, this.y));
    return true;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.toolBehaviour === "wrench" && !(this.flags1 & NODECONSTRUCT_1) && user.intent !== Intent.Help) {
      W.playToolSound(this);
      this.deconstruct(true);
      return false;
    }
    if (user.intent === Intent.Harm) return super.attackBy(W, user, params);
    const T = this.getTurf();
    return !!T && user.transferItemTo(W, T);
  }
  override attackPaw(user: Mob): boolean {
    this.attackHand(user);
    return false;
  }
  /** attack_hand(): kicked, by anyone standing on two legs */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Living) || user.lying || user.getNumLegs() < 2 || user.playerOnHelpIntent) return false;
    user.changeNextMove(CLICK_CD_MELEE);
    user.doAttackAnimation(this, null, "kick");
    user.visibleMessage(`<span class='danger'>${e(user.name)} kicks ${e(this.name)}.</span>`, undefined, undefined, undefined, COMBAT_MESSAGE_RANGE);
    this.takeDamage(rand(4, 8), "brute", "melee", true);
    return false;
  }
  override deconstruct(_disassembled = true) {
    if (this.destroyed) return;
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      this.density = false;
      transferFingerprints(this, world.spawn("/obj/item/rack_parts", this.loc));
    }
    this.qdel();
  }
}

/** /obj/item/rack_parts: five seconds from a rack, or a sheet of metal to a wrench */
class RackParts extends Item {
  override type = "/obj/item/rack_parts";
  private building = false;

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.toolBehaviour !== "wrench") return super.attackBy(W, user, params);
    newStack("/obj/item/stack/sheet/metal", user.loc, 1);
    this.qdel();
    return false;
  }
  override attackSelf(user: Mob) {
    if (!this.building) void this.build(user);
  }
  private async build(user: Mob) {
    this.building = true;
    user.toChat("<span class='notice'>You start constructing a rack...</span>");
    if ((await user.doAfter(5000, user)) && !this.destroyed) {
      if (user.isHolding(this) && !user.unequip(this)) return;
      const R = world.spawn("/obj/structure/rack", user.loc);
      user.visibleMessage(`<span class='notice'>${e(user.name)} assembles ${R.aName()}.</span>`, `<span class='notice'>You assemble ${R.aName()}.</span>`);
      addFingerprint(R, user);
      this.qdel();
    }
    this.building = false;
  }
}

registerType("/obj/structure/table", Table);
registerType("/obj/structure/table/glass", GlassTable);
registerType("/obj/structure/table/wood", WoodTable);
registerType("/obj/structure/table/wood/poker", PokerTable);
registerType("/obj/structure/table/wood/fancy", FancyTable);
registerType("/obj/structure/table/reinforced", ReinforcedTable);
registerType("/obj/structure/table/bronze", BronzeTable);
registerType("/obj/structure/table/optable", OpTable);
registerType("/obj/structure/rack", Rack);
registerType("/obj/item/rack_parts", RackParts);
