// The slimecrossing items (crossbreeding/_misc.dm): the cameras, the barrier cube and its barricade, the gel walls,
// ration packs, the ice block and the capture device. The dejavu component is in components/dejavu.ts.
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { world } from "../../../engine/world";
import { prompts } from "../../input";
import { Camera } from "../../items/camera";
import { Effect } from "../../effects/effects";
import type { Timestop } from "../../effects/timestop";
import { addDejavu } from "../../components/dejavu";
import { Structure } from "../../objects/structures";
import { Snack } from "../../reagents/containers";
import { Living } from "../../mobs/living";
import { Human, type Carbon } from "../../mobs/human";
import { SimpleAnimal } from "../../mobs/simple";

/** Rewind camera - I'm already Burning Sepia */
class RewindCamera extends Camera {
  override type = "/obj/item/camera/rewind";
  private used = false;

  override afterAttack(target: Atom, user: Mob, flag = false) {
    if (!this.on || !this.picturesLeft || !target.loc?.isTurf()) return;
    // selfie time
    if (!this.used) {
      if (user === target) user.toChat("<span class=notice>You take a selfie!</span>");
      else {
        user.toChat(`<span class=notice>You take a photo with ${e(target.name)}!</span>`);
        if (target instanceof Mob) target.toChat(`<span class=notice>${e(user.name)} takes a photo with you!</span>`);
      }
      if (target instanceof Mob) target.toChat("<span class=notice>You'll remember this moment forever!</span>");
      this.used = true;
      addDejavu(target, 2);
    }
    super.afterAttack(target, user, flag);
  }
}

/** Timefreeze camera - Old Burning Sepia result. Kept in case admins want to spawn it */
class TimefreezeCamera extends Camera {
  override type = "/obj/item/camera/timefreeze";
  private used = false;

  override afterAttack(target: Atom, user: Mob, flag = false) {
    if (!this.on || !this.picturesLeft || !target.loc?.isTurf()) return;
    // refilling the film does not refill the timestop
    if (!this.used) {
      const T = world.spawn<Timestop>("/obj/effect/timestop", target.getTurf());
      T.freezerange = 2;
      T.duration = 50;
      T.immune.add(user);
      this.used = true;
      this.desc = "This camera has seen better days.";
    }
    super.afterAttack(target, user, flag);
  }
}

/** Barrier cube - Chilling Grey */
class BarrierCube extends Item {
  override type = "/obj/item/barriercube";

  override attackSelf(user: Mob) {
    const T = this.loc?.getTurf() ?? null;
    if (T?.contents.some((c) => c.isType("/obj/structure/barricade/slime"))) {
      user.toChat("<span class='warning'>You can't fit more than one barrier in the same space!</span>");
      return;
    }
    user.toChat(`<span class='notice'>You squeeze ${e(this.name)}.</span>`);
    const B = world.spawn("/obj/structure/barricade/slime", T);
    B.visibleMessage(`<span class='warning'>${e(this.name)} suddenly grows into a large, gelatinous barrier!</span>`);
    this.qdel();
  }
}

/** Melting Gel Wall - Chilling Metal: a forcefield, completely impenetrable but melting away */
class SlimeWall extends Effect {
  override type = "/obj/effect/forcefield/slimewall";
  override density = true;
  protected override _opacity = true;
  canAtmosPass = 0;
  /** Set to 0 for permanent forcefields */
  timeleft = 100;

  override initialize() {
    super.initialize();
    if (this.timeleft) this.addTimer(() => this.destroyed || this.qdel(), this.timeleft);
  }
}

/** Ration pack - Chilling Silver */
class Rationpack extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/rationpack";

  /** Nobody likes rationpacks. Nobody. */
  override checkLiked(fraction: number, M: Mob) {
    if (this.lastCheckTime + 50 < world.time) {
      if (M instanceof Human && M.mind && !M.hasTrait(Trait.Ageusia)) {
        // No disgust, though. It's just not good tasting.
        M.toChat("<span class='notice'>That didn't taste very good...</span>");
        world.events.emit("moodEvent", M, "gross_food", "gross_food");
        this.lastCheckTime = world.time;
        return;
      }
    }
    super.checkLiked(fraction, M);
  }
}

/** Ice stasis block - Chilling Dark Blue */
class IceStasis extends Structure {
  override type = "/obj/structure/ice_stasis";

  override initialize() {
    super.initialize();
    this.playSound("sound/magic/ethereal_exit.ogg", 50, true);
  }

  override destroy() {
    for (const M of [...this.contents]) (M as Movable).forceMove(this.loc);
    this.playSound("sound/effects/glassbr3.ogg", 50, true);
    super.destroy();
  }
}

/** Gold capture device - Chilling Gold */
class CaptureDevice extends Item {
  override type = "/obj/item/capturedevice";

  override async attack(M: Mob, user: Mob) {
    if (this.contents.length) {
      user.toChat("<span class='warning'>The device already has something inside.</span>");
      return;
    }
    if (!(M instanceof SimpleAnimal)) {
      user.toChat("<span class='warning'>The capture device only works on simple creatures.</span>");
      return;
    }
    if (M.mind) {
      user.toChat(`<span class='notice'>You offer the device to ${e(M.name)}.</span>`);
      if ((await prompts.alert(M, `Would you like to enter ${user.name}'s capture device?`, "Gold Capture Device", ["Yes", "No"])) === "Yes") {
        if (user instanceof Living && user.canUseTopic(this, true) && user.canUseTopic(M, true)) {
          user.toChat(`<span class='notice'>You store ${e(M.name)} in the capture device.</span>`);
          M.toChat("<span class='notice'>The world warps around you, and you're suddenly in an endless void, with a window to the outside floating in front of you.</span>");
          this.store(M);
        } else {
          user.toChat(`<span class='warning'>You were too far away from ${e(M.name)}.</span>`);
          M.toChat(`<span class='warning'>You were too far away from ${e(user.name)}.</span>`);
        }
      } else {
        user.toChat(`<span class='warning'>${e(M.name)} refused to enter the device.</span>`);
        return;
      }
    } else if (M.isType("/mob/living/simple_animal/hostile") && !M.faction.includes("neutral")) {
      user.toChat("<span class='warning'>This creature is too aggressive to capture.</span>");
      return;
    }
    // A willing creature is stored again here, and so is one that was too far away to be
    user.toChat(`<span class='notice'>You store ${e(M.name)} in the capture device.</span>`);
    this.store(M);
  }

  override attackSelf(user: Mob) {
    if (this.contents.length) {
      user.toChat("<span class='notice'>You open the capture device!</span>");
      this.release();
    } else user.toChat("<span class='warning'>The device is empty...</span>");
  }

  private store(M: Living) {
    M.forceMove(this);
  }

  private release() {
    for (const M of [...this.contents]) (M as Movable).forceMove(this.loc?.getTurf() ?? null);
  }
}

registerType("/obj/item/camera/rewind", RewindCamera);
registerType("/obj/item/camera/timefreeze", TimefreezeCamera);
registerType("/obj/item/barriercube", BarrierCube);
registerType("/obj/effect/forcefield/slimewall", SlimeWall);
registerType("/obj/item/reagent_containers/food/snacks/rationpack", Rationpack);
registerType("/obj/structure/ice_stasis", IceStasis);
registerType("/obj/item/capturedevice", CaptureDevice);
