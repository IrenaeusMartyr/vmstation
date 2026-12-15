// The hot potato: game/objects/items/hot_potato.dm
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { deltimer, TimerFlag, type TimerId } from "../../engine/datum";
import { NODROP, Mob, Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSfastprocess } from "../../controllers/subsystems";
import { logBomber } from "../../admin/secrets_logs";
import { logCombat } from "../../log";
import { explosion } from "../explosion";
import { Living } from "../mobs/living";
import type { Reagents } from "../reagents/holder";
import { clamp, displayTimeText } from "../util";

const MUSCLE_STIMULANT = "/datum/reagent/medicine/muscle_stimulant";

/** /obj/item/hot_potato: sticks to whoever holds it once squeezed, until it goes off or is forced onto someone else */
export class HotPotato extends Item {
  override type = "/obj/item/hot_potato";
  iconOff = "potato";
  iconOn = "potato_active";
  activationTime = 0;
  /** Deciseconds until it goes off */
  timer = 600;
  showTimer = false;
  reusable = false;
  /** Can't be let go of while primed */
  sticky = true;
  /** Makes room in full hands when forced on someone */
  forcefulAttachment = true;
  /** Keeps its holder on their feet */
  stimulant = true;
  detonateExplosion = true;
  detonateDevRange = 0;
  detonateHeavyRange = 0;
  detonateLightRange = 2;
  detonateFlashRange = 5;
  detonateFireRange = 5;
  active = false;
  private colorVal = false;
  /** Whoever it's colouring */
  private current: Mob | null = null;
  private detonation: TimerId | null = null;

  override destroy() {
    if (this.active) this.deactivate();
    super.destroy();
  }
  override updateIconState() {
    this.iconState = this.active ? this.iconOn : this.iconOff;
  }
  private get ranges() {
    return `${this.detonateDevRange}/${this.detonateHeavyRange}/${this.detonateLightRange}`;
  }

  /** colorize(): off whoever had it, and onto whoever has it now, yellow and cyan by turns */
  private colorize(target: Mob | null) {
    if (this.current && !this.current.destroyed) this.current.removeAtomColour(ColourPriority.Fixed);
    this.current = target;
    this.colorVal = !this.colorVal;
    target?.addAtomColour(this.colorVal ? "#ffff00" : "#00ffff", ColourPriority.Fixed);
  }

  private detonate() {
    this.loc?.visibleMessage(`<span class='userdanger'>${e(this.name)} ${this.detonateExplosion ? "explodes" : "activates"}!</span>`, `<span class='userdanger'>${e(this.name)} activates! You've ran out of time!</span>`);
    if (this.detonateExplosion) explosion(this, this.detonateDevRange, this.detonateHeavyRange, this.detonateLightRange, this.detonateFlashRange, true, false, this.detonateFireRange);
    this.deactivate();
    if (this.reusable) return;
    if (this.loc instanceof Mob) this.loc.dropItemToGround(this);
    this.qdel();
  }

  override attackSelf(user: Mob) {
    if (this.active) return super.attackSelf(user);
    this.activate(this.timer, user);
    user.visibleMessage(
      `<span class='boldwarning'>${e(user.name)} squeezes ${e(this.name)}, which promptly starts to flash red-hot colors!</span>`,
      `<span class='boldwarning'>You squeeze ${e(this.name)}, activating its countdown and attachment mechanism!</span>`,
      "<span class='boldwarning'>You hear a mechanical click and a loud beeping!</span>",
    );
  }

  process() {
    const L = this.loc;
    if (!this.stimulant || !(L instanceof Living)) return;
    L.setStun(0);
    L.setKnockdown(0);
    L.setSleeping(0);
    L.setImmobilized(0);
    L.setParalyzed(0);
    L.setUnconscious(0);
    // If you don't have legs or get bola'd, tough luck!
    const reagents = (L as Living & { reagents?: Reagents }).reagents;
    const missing = clamp(5 - (reagents?.amount(MUSCLE_STIMULANT) ?? 5), 0, 5);
    if (missing) reagents!.add(MUSCLE_STIMULANT, missing);
    this.colorize(L);
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.active) {
      out.push(`<span class='warning'>${e(this.name)} is flashing red-hot! You should probably get rid of it!</span>`);
      if (this.showTimer) out.push(`<span class='warning'>${e(this.name)}'s timer looks to be at ${displayTimeText(this.activationTime - world.time)}!</span>`);
    }
    return out;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.active) user.toChat(`<span class='userdanger'>You have a really bad feeling about ${e(this.name)}!</span>`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.colorize(null);
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(target, user, proximity, params);
    if (proximity && target instanceof Mob) this.forceOnto(target, user);
  }

  /** force_onto() */
  private forceOnto(victim: Mob, user: Mob): void {
    if (!(victim instanceof Living) || user !== this.loc || victim === user) return;
    if (!victim.client) user.toChat(`<span class='boldwarning'>${e(this.name)} refuses to attach to a non-sapient creature!</span>`);
    if (victim.stat !== Stat.Conscious || !victim.getNumLegs()) user.toChat(`<span class='boldwarning'>${e(this.name)} refuses to attach to someone incapable of using it!</span>`);
    user.unequip(this, true);
    this.forceMove(null);
    let attached = victim.putInHands(this, false);
    if (!attached && this.forcefulAttachment) {
      for (const held of [victim.getInactiveHeld(), victim.getActiveHeld()]) {
        if (held) victim.dropItemToGround(held);
        attached = victim.putInHands(this, false);
        if (attached) break;
      }
    }
    const what = `a hot potato with explosive variables (${this.detonateExplosion}-${this.ranges}/${this.detonateFlashRange}/${this.detonateFireRange}) onto`;
    if (attached) {
      logCombat(user, victim, `forced ${what}`);
      user.visibleMessage(
        `<span class='userdanger'>${e(user.name)} forces ${e(this.name)} onto ${e(victim.name)}!</span>`,
        `<span class='userdanger'>You force ${e(this.name)} onto ${e(victim.name)}!</span>`,
        "<span class='boldwarning'>You hear a mechanical click and a beep.</span>",
      );
      this.colorize(null);
      return;
    }
    logCombat(user, victim, `tried to force ${what}`);
    user.visibleMessage(
      `<span class='boldwarning'>${e(user.name)} tried to force ${e(this.name)} onto ${e(victim.name)}, but it could not attach!</span>`,
      `<span class='boldwarning'>You try to force ${e(this.name)} onto ${e(victim.name)}, but it is unable to attach!</span>`,
      "<span class='boldwarning'>You hear a mechanical click and two buzzes.</span>",
    );
    user.putInHands(this);
  }

  private activate(delay: number, user: Mob) {
    this.active = true;
    this.updateIcon();
    if (this.sticky) this.itemFlags |= NODROP;
    this.name = `primed ${this.name}`;
    this.activationTime = this.timer + world.time;
    this.detonation = this.addTimer(() => this.detonate(), delay, TimerFlag.Stoppable);
    SSfastprocess.processing.add(this);
    logBomber(`${user.name} has primed a ${this.name} for detonation (Timer:${delay},Explosive:${this.detonateExplosion},Range:${this.ranges}/${this.detonateFireRange})`);
  }
  private deactivate() {
    this.active = false;
    this.updateIcon();
    this.name = String(initial(this.type, "name"));
    this.itemFlags &= ~NODROP;
    deltimer(this.detonation);
    this.detonation = null;
    SSfastprocess.processing.delete(this);
    this.colorize(null);
  }
}

registerType("/obj/item/hot_potato", HotPotato);
