// SSaugury (controllers/subsystem/augury.dm): while meteors or an immovable rod are about, every ghost gets a button that
// has it follow whichever threatens the station the most.
import type { Movable } from "../../engine/movable";
import { world } from "../../engine/world";
import { Master, Subsystem } from "../../controllers/master";
import { InnateAction, actionsOf } from "../action";
import { Observer } from "../mobs/observer";
import { SSticker } from "../ticker";

/** /datum/action/innate/augury */
export class AuguryAction extends InnateAction {
  override name = "Auto Follow Debris";
  override iconIcon = "icons/obj/meteor";
  override buttonIconState = "flaming";
  override backgroundIconState = "template";

  override destroy() {
    if (this.owner instanceof Observer) SSaugury.watchers.delete(this.owner);
    super.destroy();
  }

  override activate() {
    this.follow(true, "You are now auto-following debris.");
  }

  override deactivate() {
    this.follow(false, "You are no longer auto-following debris.");
  }

  private follow(on: boolean, message: string) {
    if (!(this.owner instanceof Observer)) return;
    if (on) SSaugury.watchers.add(this.owner);
    else SSaugury.watchers.delete(this.owner);
    this.owner.toChat(`<span class='notice'>${message}</span>`);
    this.active = on;
    this.backgroundIconState = on ? "template_active" : "template";
    this.updateButtonIcon();
  }
}

class AugurySubsystem extends Subsystem {
  override name = "augury";
  override wait = 2000;
  readonly watchers = new Set<Observer>();
  /** Each threat, and how much of one it is */
  readonly doombringers = new Map<Movable, number>();
  readonly observersGivenAction = new Set<Observer>();

  /** register_doom() */
  registerDoom(A: Movable, severity: number) {
    this.doombringers.set(A, severity);
  }

  /** unregister_doom() */
  unregisterDoom(A: Movable) {
    this.doombringers.delete(A);
  }

  override fire() {
    if (!SSticker.hasRoundStarted()) return;
    let biggestDoom: Movable | null = null;
    let biggestThreat = -Infinity;
    for (const [doom, threat] of this.doombringers) {
      if (doom.destroyed) this.doombringers.delete(doom);
      else if (threat > biggestThreat) [biggestDoom, biggestThreat] = [doom, threat];
    }
    if (this.doombringers.size) {
      for (const p of world.players) {
        const O = p.mob;
        if (!(O instanceof Observer) || this.observersGivenAction.has(O)) continue;
        new AuguryAction().grant(O);
        this.observersGivenAction.add(O);
      }
    } else {
      for (const O of this.observersGivenAction) for (const A of actionsOf(O)) if (A instanceof AuguryAction) A.qdel();
      this.observersGivenAction.clear();
    }
    for (const O of this.watchers) {
      if (O.destroyed) this.watchers.delete(O);
      else if (biggestDoom && O.orbiting !== biggestDoom) O.orbit(biggestDoom);
    }
  }
}

export const SSaugury = Master.add(new AugurySubsystem());
