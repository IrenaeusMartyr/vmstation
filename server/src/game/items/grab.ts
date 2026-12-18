// The grab: what a hand holds while it has hold of somebody. It shows how tight the grip is, using it tightens the
// grip, and letting go of it lets go of them. Anything clicked with it is clicked with an empty hand.
import { Item, ABSTRACT, DROPDEL, WEIGHT_CLASS_GIGANTIC } from "../../engine/item";
import { Mob, NOBLUDGEON, StatusFlag, CLICK_CD_MELEE, type ClickParams } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { defineType } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Living, GRAB_AGGRESSIVE, GRAB_NECK, GRAB_KILL } from "../mobs/living";
import { world } from "../../engine/world";

defineType("/obj/item/grab", "/obj/item", { name: "grab", icon: "icons/mob/screen_gen.dmi", iconState: "reinforce", wClass: WEIGHT_CLASS_GIGANTIC, itemFlags: ABSTRACT | DROPDEL | NOBLUDGEON });

export class Grab extends Item {
  override type = "/obj/item/grab";
  /** Whose hand it is */
  grabber: Living | null = null;

  /** Who is held */
  get victim(): Living | null {
    return this.grabber?.pulling instanceof Living ? this.grabber.pulling : null;
  }

  override updateIcon() {
    const grip = this.grabber?.grabState ?? 0;
    if (grip >= GRAB_KILL) this.iconState = "disarm/kill1";
    else if (grip >= GRAB_NECK) this.iconState = "disarm/kill";
    else this.iconState = this.canTighten(grip) ? "reinforce" : "!reinforce";
    super.updateIcon();
  }
  /** Whether grabbedBy() would let the grip get any tighter */
  private canTighten(grip: number): boolean {
    const held = this.victim;
    if (!held || !(held.statusFlags & StatusFlag.CanPush) || held.hasTrait(Trait.PushImmune)) return false;
    return grip < GRAB_AGGRESSIVE || !this.grabber!.hasTrait(Trait.Pacifism);
  }

  override attackSelf(user: Mob): void {
    if (user !== this.grabber || user.nextMove > world.time) return;
    void this.victim?.grabbedBy(this.grabber);
  }

  override meleeAttackChain(user: Mob, target: Atom): void {
    if (target instanceof Mob) user.changeNextMove(CLICK_CD_MELEE);
    user.unarmedAttack(target, true);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>): void {
    if (!proximity) user.rangedAttack(target, (params ?? {}) as ClickParams);
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (user !== this.grabber) this.qdel();
  }
  override destroy() {
    const { grabber } = this;
    this.grabber = null;
    if (grabber?.heldGrab === this) {
      grabber.heldGrab = null;
      grabber.stopPulling();
    }
    super.destroy();
  }
}
registerType("/obj/item/grab", Grab);
