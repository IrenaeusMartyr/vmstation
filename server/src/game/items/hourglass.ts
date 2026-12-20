// The hourglass. Ported from game/objects/items/hourglass.dm.
//
// Flipped in hand it runs for a minute, the sand falling through its seven sprites with a countdown for ghosts; using
// it again stops it. The admin one is bolted down and only answers to admins, alive or as ghosts.
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import type { Countdown } from "../effects/countdown";
import { escapeHtml } from "../../engine/atom";

/** Remember to update if the sprite changes */
const HOURGLASS_STATES = 7;
const MINUTE = 60000;

/** /obj/item/hourglass */
export class Hourglass extends Item {
  override type = "/obj/item/hourglass";
  countdown: Countdown | null = null;
  time = MINUTE;
  /** So the countdown doesn't need to fiddle with timers */
  finishTime: number | null = null;
  /** Present while we're timing */
  timingId: TimerId | null = null;
  handActivated = true;
  /** animate()'s icon_state steps */
  private animationSteps: TimerId[] = [];
  override initialize() {
    super.initialize();
    this.countdown = world.spawn<Countdown>("/obj/effect/countdown/hourglass", this);
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.handActivated) this.toggle(user);
  }
  /** toggle() */
  toggle(user: Mob) {
    if (!this.timingId) {
      user.toChat(`<span class='notice'>You flip the ${escapeHtml(this.name)}</span>`);
      this.start();
      this.flick("hourglass_flip");
    } else {
      // Sand magically flows back because that's more convenient to use
      user.toChat(`<span class='notice'>You stop the ${escapeHtml(this.name)}.</span>`);
      this.stop();
    }
  }
  override updateIconState() {
    this.iconState = this.timingId ? "hourglass_active" : "hourglass_idle";
  }
  /** start() */
  start() {
    this.finishTime = world.time + this.time;
    this.timingId = this.addTimer(() => this.finish(), this.time, TimerFlag.Stoppable);
    this.countdown?.start();
    this.timingAnimation();
  }
  /** timing_animation(): the sand falls through the sprites over the run */
  timingAnimation() {
    const stepTime = this.time / HOURGLASS_STATES;
    for (let i = 1; i <= HOURGLASS_STATES; i++) {
      const id = this.addTimer(() => (this.iconState = `hourglass_${i}`), stepTime * i, TimerFlag.Stoppable);
      if (id) this.animationSteps.push(id);
    }
  }
  /** stop() */
  stop() {
    if (this.timingId) {
      deltimer(this.timingId);
      this.timingId = null;
    }
    this.countdown?.stop();
    this.finishTime = null;
    // animate(src)
    for (const id of this.animationSteps) deltimer(id);
    this.animationSteps = [];
    this.updateIcon();
  }
  /** finish() */
  finish() {
    this.timingId = null;
    this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} stops.</span>`);
    this.stop();
  }
  override destroy() {
    this.countdown?.qdel();
    this.countdown = null;
    super.destroy();
  }
}

/** Admin events zone: indestructible, bolted down, and only admins can work it */
export class AdminHourglass extends Hourglass {
  override type = "/obj/item/hourglass/admin";
  override handActivated = false;
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (user.client?.isAdmin()) this.toggle(user);
    return r;
  }
  override attackGhost(user: Mob) {
    if (user.client?.isAdmin()) this.toggle(user);
    return true;
  }
}

registerType("/obj/item/hourglass", Hourglass);
registerType("/obj/item/hourglass/admin", AdminHourglass);
