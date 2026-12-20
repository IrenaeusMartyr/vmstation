// Banners and the godstaff (game/objects/items/religion.dm). Flourishing a banner heals and steadies its holder and
// every nearby ally of its allegiance (by job, or whoever meets the banner's own condition), then needs a minute to
// inspire again; mundane (crafted) banners are only decoration. The godstaff paints whatever it's waved at.
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { livingSay } from "../speech";
import { pTheir } from "../util";

const e = escapeHtml;

/** /obj/item/banner */
export class Banner extends Item {
  override type = "/obj/item/banner";
  /** If this banner can be used to inspire crew */
  inspirationAvailable = true;
  private moraleTime = 0;
  /** How many milliseconds between uses */
  moraleCooldown = 60000;
  /** Mobs with any of these assigned roles will be inspired */
  jobLoyalties: string[] | null = null;
  /** Mobs with any of these special roles will be inspired */
  roleLoyalties: string[] | null = null;
  warcry: string | null = null;

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.inspirationAvailable) {
      out.push("<span class='notice'>Activate it in your hand to inspire nearby allies of this banner's allegiance!</span>");
    }
    return out;
  }

  override attackSelf(user: Mob) {
    if (!this.inspirationAvailable || !(user instanceof Human)) {
      return;
    }
    if (this.moraleTime > world.time) {
      user.toChat(`<span class='warning'>You aren't feeling inspired enough to flourish ${e(this.name)} again yet.</span>`);
      return;
    }
    user.visibleMessage(`<span class='big notice'>${e(user.name)} flourishes ${e(this.name)}!</span>`, "<span class='notice'>You raise " + e(this.name) + " skywards, inspiring your allies!</span>");
    this.playSound("rustle", 100, false);
    if (this.warcry) {
      livingSay(user, this.warcry, { forced: "banner" });
    }
    world.fx({ kind: "animate", id: user.id, offsets: [{ px: 0, py: 0, scale: 1.2, ms: 0 }, { px: 0, py: 0, scale: 1, ms: 1000 }] }, user);
    this.moraleTime = world.time + this.moraleCooldown;

    const inspired: Human[] = [user]; // The user is always inspired, regardless of loyalties
    const hasJobLoyalties = !!this.jobLoyalties?.length;
    const hasRoleLoyalties = !!this.roleLoyalties?.length;
    const here = this.getTurf();
    for (const T of here ? world.turfsInRange(here, 4) : []) {
      for (const H of T.contents) {
        if (!(H instanceof Human) || H.stat === Stat.Dead || H === user) {
          continue;
        }
        if (H.mind && (hasJobLoyalties || hasRoleLoyalties)) {
          if (hasJobLoyalties && this.jobLoyalties!.includes(H.mind.assignedRole ?? "")) {
            inspired.push(H);
          } else if (hasRoleLoyalties && this.roleLoyalties!.includes(H.mind.specialRole ?? "")) {
            inspired.push(H);
          }
        } else if (this.checkInspiration(H)) {
          inspired.push(H);
        }
      }
    }
    for (const H of inspired) {
      if (H !== user) {
        H.toChat(`<span class='notice'>Your confidence surges as ${e(user.name)} flourishes ${pTheir(user)} ${e(this.name)}!</span>`);
      }
      this.inspiration(H);
      this.specialInspiration(H);
    }
  }

  /** check_inspiration(): banner-specific conditions for being eligible */
  protected checkInspiration(_H: Human): boolean {
    return false;
  }

  private inspiration(H: Human): void {
    H.adjustBruteLoss(-15);
    H.adjustFireLoss(-15);
    H.adjustStun(-40);
    H.adjustKnockdown(-40);
    H.adjustImmobilized(-40);
    H.adjustParalyzed(-40);
    H.adjustUnconscious(-40);
    H.playSound("sound/magic/staff_healing.ogg", 25, false);
  }

  /** special_inspiration(): any banner-specific inspiration effects */
  protected specialInspiration(_H: Human): void {}
}

/** /obj/item/banner/medical: Meditopia is moved to help those in need */
export class MedicalBanner extends Banner {
  override type = "/obj/item/banner/medical";

  protected override checkInspiration(H: Human): boolean {
    return H.stat !== Stat.Conscious;
  }

  protected override specialInspiration(H: Human): void {
    H.adjustToxLoss(-15);
    H.setOxyLoss(0);
    H.reagents.add("/datum/reagent/medicine/inaprovaline", 5);
  }
}

/** /obj/item/banner/science: Sciencia is pleased by dedication to the art of Toxins */
export class ScienceBanner extends Banner {
  override type = "/obj/item/banner/science";

  protected override checkInspiration(H: Human): boolean {
    return H.onFire;
  }
}

/** /obj/item/banner/engineering */
export class EngineeringBanner extends Banner {
  override type = "/obj/item/banner/engineering";

  protected override specialInspiration(H: Human): void {
    H.radiation = 0;
  }
}

/** /obj/item/banner/command: Command is stalwart but rewards their allies */
export class CommandBanner extends Banner {
  override type = "/obj/item/banner/command";

  protected override checkInspiration(H: Human): boolean {
    return H.hasTrait(Trait.Mindshield);
  }
}

/** /obj/item/godstaff: wololo */
export class Godstaff extends Item {
  override type = "/obj/item/godstaff";
  conversionColor = "#ffffff";
  private staffcooldown = 0;
  staffwait = 3000;

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (this.staffcooldown + this.staffwait > world.time) {
      return;
    }
    user.visibleMessage(`${e(user.name)} chants deeply and waves ${pTheir(user)} staff!`);
    if ((await user.doAfter(2000, this)) && !target.destroyed) {
      target.addAtomColour(this.conversionColor, ColourPriority.Washable);
    }
    this.staffcooldown = world.time;
  }
}

registerType("/obj/item/banner", Banner);
registerType("/obj/item/banner/medical", MedicalBanner);
registerType("/obj/item/banner/science", ScienceBanner);
registerType("/obj/item/banner/engineering", EngineeringBanner);
registerType("/obj/item/banner/command", CommandBanner);
registerType("/obj/item/godstaff", Godstaff);
