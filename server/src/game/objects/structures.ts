// /obj/structure (game/objects/structures.dm): climbing, smoothing and wear, which all furniture and fixtures share, and
// lockers (structures/crates_lockers)
import { Trait } from "../../engine/traits";
import { dirTo } from "@vmstation/shared";
import { Obj, INDESTRUCTIBLE, ON_FIRE } from "../../engine/obj";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { CLICK_CD_MELEE } from "../../engine/mob";

export class Structure extends Obj {
  override type = "/obj/structure";
  override anchored = true;
  climbable = false;
  climbTime = 2000;
  climbStun = 2000;
  /** structureclimber: who's climbing onto it right now */
  structureClimber: Living | null = null;
  /** Similar to machinery's BROKEN */
  broken: boolean | number = false;

  override initialize() {
    super.initialize();
    this.armor ??= { fire: 50, acid: 50 };
    if (this.smooth) {
      world.queueSmooth(this);
      world.queueSmoothNeighbors(this);
      this.iconState = "";
    }
  }
  override destroy() {
    if (this.smooth) world.queueSmoothNeighbors(this);
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.resistanceFlags & INDESTRUCTIBLE) return l;
    if (this.resistanceFlags & ON_FIRE) l.push("<span class='warning'>It's on fire!</span>");
    if (this.broken) l.push("<span class='notice'>It appears to be broken.</span>");
    const status = this.examineStatus(user);
    if (status) l.push(status);
    return l;
  }
  /** examine_status(): how battered it looks. False walls give nothing away */
  protected examineStatus(_user: Mob): string | null {
    const percent = (this.objIntegrity / this.maxIntegrity) * 100;
    if (percent >= 50) return percent <= 99 ? "It looks slightly damaged." : null;
    if (percent >= 25) return "It appears heavily damaged.";
    return this.broken ? null : "<span class='warning'>It's falling apart!</span>";
  }

  /** MouseDrop_T(): a carbon that can move climbs on; what we hold goes down and slides onto it */
  override mouseDrop(O: Atom, user: Mob): boolean | Promise<boolean> {
    if (super.mouseDrop(O, user)) return true;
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
      climber.paralyze(4000);
      climber.visibleMessage(`<span class='warning'>${escapeHtml(climber.name)} has been knocked off ${escapeHtml(this.name)}.`, `You're knocked off ${escapeHtml(this.name)}!`, `You see ${escapeHtml(climber.name)} get knocked off ${escapeHtml(this.name)}.</span>`);
    }
    return false;
  }
}

registerType("/obj/structure", Structure);
