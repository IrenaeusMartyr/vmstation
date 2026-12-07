// Bluespace crystals (game/objects/items/stacks/bscrystal.dm). Crushing one, or throwing one at someone, blinks them to
// a random spot nearby by do_teleport on the bluespace channel. Polycrystals are the stacked kind; a crystal breaks off
// one held in the other hand.
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Stack } from "./items";
import { Ore } from "../mining/mining";
import { Living } from "../mobs/living";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { rand } from "../util";

const e = escapeHtml;

/** /obj/item/stack/ore/bluespace_crystal */
export class BluespaceCrystal extends Ore {
  override type = "/obj/item/stack/ore/bluespace_crystal";
  /** The teleport range when crushed/thrown at someone */
  blinkRange = 8;
  /** Set when a throw hit something, so landing afterwards doesn't count twice */
  private impacted = false;

  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }

  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} crushes ${e(this.name)}!</span>`, `<span class='danger'>You crush ${e(this.name)}!</span>`);
    const T = this.getTurf();
    if (T) {
      world.spawn("/obj/effect/particle_effect/sparks", T);
    }
    this.playSound("sparks", 50, true);
    this.blinkMob(user);
    this.use(1);
  }

  private blinkMob(L: Mob): void {
    const T = L.getTurf();
    if (T) {
      doTeleport(L, T, { precision: this.blinkRange, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
    }
  }

  throwImpact(hit: Atom, _thrower: Atom | null) {
    if (this.loc === hit && !hit.isTurf()) { // caught in mid-air
      return;
    }
    this.impacted = true;
    this.visibleMessage(`<span class='notice'>${e(this.name)} fizzles and disappears upon impact!</span>`);
    const T = hit.getTurf();
    if (T) {
      world.spawn("/obj/effect/particle_effect/sparks", T);
    }
    this.playSound("sparks", 50, true);
    if (hit instanceof Living) {
      this.blinkMob(hit);
    }
    this.use(1);
  }

  landed() {
    if (this.impacted) {
      this.impacted = false;
      return;
    }
    const T = this.getTurf();
    if (T) {
      this.throwImpact(T, null);
    }
  }
}

/** /obj/item/stack/sheet/bluespace_crystal: bluespace polycrystal */
export class BluespacePolycrystal extends Stack {
  override type = "/obj/item/stack/sheet/bluespace_crystal";
  crystalType = "/obj/item/stack/ore/bluespace_crystal/refined";

  /** To prevent the construction menu from ever happening */
  override attackSelf(user: Mob) {
    user.toChat("<span class='warning'>You cannot crush the polycrystal in-hand, try breaking one off.</span>");
  }

  override attackHand(user: Mob): boolean {
    if (user.getInactiveHeld() !== this) {
      return super.attackHand(user);
    }
    if (this.amount <= 0) {
      return true;
    }
    const BC = world.spawn<BluespaceCrystal>(this.crystalType, this);
    user.putInHands(BC);
    this.use(1);
    if (this.destroyed || !this.amount) {
      user.toChat("<span class='notice'>You break the final crystal off.</span>");
    } else {
      user.toChat("<span class='notice'>You break off a crystal.</span>");
    }
    return true;
  }
}

registerType("/obj/item/stack/ore/bluespace_crystal", BluespaceCrystal);
registerType("/obj/item/stack/sheet/bluespace_crystal", BluespacePolycrystal);
