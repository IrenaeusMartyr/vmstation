// The quantum spin inverter (game/objects/items/devices/swapper.dm). Two linked inverters swap the places of whatever
// carries them, by do_teleport on the quantum channel, two and a half seconds after one is used.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { doTeleport, TELEPORT_CHANNEL_QUANTUM } from "../effects/teleport";
import { displayTimeText } from "../util";

const e = escapeHtml;

export class Swapper extends Item {
  override type = "/obj/item/swapper";
  cooldown = 300;
  private nextUse = 0;
  linkedSwapper: Swapper | null = null;

  override destroy() {
    if (this.linkedSwapper) {
      this.linkedSwapper.linkedSwapper = null; //*inception music*
      this.linkedSwapper.updateIcon();
      this.linkedSwapper = null;
    }
    super.destroy();
  }

  override updateIconState() {
    this.iconState = this.linkedSwapper ? "swapper-linked" : "swapper";
  }

  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (!(I instanceof Swapper)) {
      return super.attackBy(I, user);
    }
    if (I.linkedSwapper) {
      user.toChat(`<span class='warning'>${e(I.name)} is already linked. Break the current link to establish a new one.</span>`);
      return true;
    }
    if (this.linkedSwapper) {
      user.toChat(`<span class='warning'>${e(this.name)} is already linked. Break the current link to establish a new one.</span>`);
      return true;
    }
    user.toChat("<span class='notice'>You establish a quantum link between the two devices.</span>");
    this.linkedSwapper = I;
    I.linkedSwapper = this;
    this.updateIcon();
    I.updateIcon();
    return true;
  }

  override attackSelf(user: Mob) {
    if (world.time < this.nextUse) {
      user.toChat(`<span class='warning'>${e(this.name)} is still recharging.</span>`);
      return;
    }
    const linked = this.linkedSwapper;
    if (!linked || linked.destroyed) {
      user.toChat(`<span class='warning'>${e(this.name)} is not linked with another swapper.</span>`);
      return;
    }
    this.playSound("sound/weapons/flash.ogg", 25, true);
    user.toChat(`<span class='notice'>You activate ${e(this.name)}.</span>`);
    linked.playSound("sound/weapons/flash.ogg", 25, true);
    if (linked.loc instanceof Mob) {
      linked.loc.toChat(`<span class='notice'>${e(linked.name)} starts buzzing.</span>`);
    }
    this.nextUse = world.time + this.cooldown; // only the one used goes on cooldown
    this.addTimer(() => this.swap(), 25);
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (world.time < this.nextUse) {
      out.push(`<span class='warning'>Time left to recharge: ${displayTimeText(this.nextUse - world.time)}.</span>`);
    }
    if (this.linkedSwapper) {
      out.push("<span class='notice'><b>Linked.</b> Alt-Click to break the quantum link.</span>");
    } else {
      out.push("<span class='notice'><b>Not Linked.</b> Use on another quantum spin inverter to establish a quantum link.</span>");
    }
    return out;
  }

  override altClick(user: Mob): boolean {
    if (!(user instanceof Living) || user.incapacitated() || !(user.adjacent(this) || user.holds(this))) {
      return false;
    }
    user.toChat("<span class='notice'>You break the current quantum link.</span>");
    if (this.linkedSwapper && !this.linkedSwapper.destroyed) {
      this.linkedSwapper.linkedSwapper = null;
      this.linkedSwapper.updateIcon();
      this.linkedSwapper = null;
    }
    this.updateIcon();
    return true;
  }

  /** get_teleportable_container(): the outermost unanchored thing it's in, freeing a carrier from an unanchored buckle */
  private getTeleportableContainer(): Movable {
    let teleportable: Movable = this;
    while (teleportable.loc instanceof Movable) {
      const AM = teleportable.loc;
      if (AM.anchored) {
        break;
      }
      if (AM instanceof Living && AM.buckledTo) {
        if (AM.buckledTo.anchored) {
          break;
        }
        const seat = AM.buckledTo as Movable & { unbuckle?(m: Living): void };
        seat.unbuckle?.(AM);
      }
      teleportable = AM;
    }
    return teleportable;
  }

  private swap(): void {
    const linked = this.linkedSwapper;
    // The original compares world.time with the other inverter's cooldown length, not its next use
    if (!linked || linked.destroyed || world.time < linked.cooldown) {
      return;
    }
    const A = this.getTeleportableContainer();
    const B = linked.getTeleportableContainer();
    const targetA = A.getTurf();
    const targetB = B.getTurf();
    if (!targetA || !targetB) {
      return;
    }
    if (doTeleport(A, targetB, { forceMove: true, channel: TELEPORT_CHANNEL_QUANTUM })) {
      doTeleport(B, targetA, { forceMove: true, channel: TELEPORT_CHANNEL_QUANTUM });
      if (B instanceof Mob) {
        B.toChat(`<span class='warning'>${e(linked.name)} activates, and you find yourself somewhere else.</span>`);
      }
    }
  }
}

registerType("/obj/item/swapper", Swapper);
