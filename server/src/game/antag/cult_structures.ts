// Cult airlocks. Ported from the cult section of code/game/machinery/doors/airlock_types.dm.
// Only cultists, shades and constructs get through; anyone else is flung away from the door.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Airlock } from "../machinery/doors";
import { Living } from "../mobs/living";
import { isCultist } from "./cult";
import { Construct, Shade } from "./constructs";
import { pick } from "../util";

export class CultAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/cult";
  friendly = false;
  /** Concealed by Conceal Presence: it looks like a maintenance door and makes no fuss */
  stealthy = false;
  openingOverlayType = "/obj/effect/temp_visual/cult/door";
  private shownIcon = "";
  private shownOverlays = "";
  private shownName = "";
  private shownDesc: string | null = null;
  override initialize() {
    super.initialize();
    this.aiControlDisabled = 1;
    const t = this.getTurf();
    if (t) world.spawn(this.openingOverlayType, t);
  }
  override hasPower() {
    return true;
  }
  override isElectrified() {
    return false;
  }
  override empAct() {}
  override allowed(user: Mob | null) {
    if (!this.density) return true;
    if (user && (this.friendly || isCultist(user) || user instanceof Shade || user instanceof Construct)) {
      if (!this.stealthy) world.spawn(this.openingOverlayType, this.getTurf()!);
      return true;
    }
    if (!this.stealthy && user instanceof Living) {
      world.spawn("/obj/effect/temp_visual/cult/sac", this.getTurf()!);
      user.client?.sendSound({ file: pick(["sound/hallucinations/turn_around1.ogg", "sound/hallucinations/turn_around2.ogg"]), volume: 50 });
      user.paralyze(40);
      // Thrown five tiles straight away from the door
      const dx = Math.sign(user.x - this.x);
      const dy = Math.sign(user.y - this.y);
      const dest = world.turfAt(user.x + dx * 5, user.y + dy * 5, user.z) ?? user.getTurf();
      if (dest) user.throwAt(dest, 5, 1, this);
    }
    return false;
  }
  conceal() {
    if (this.stealthy) return;
    this.shownIcon = this.icon;
    this.shownOverlays = this.overlaysFile;
    this.shownName = this.name;
    this.shownDesc = this.desc;
    this.icon = "icons/obj/doors/airlocks/station/maintenance.dmi";
    this.overlaysFile = "icons/obj/doors/airlocks/station/overlays";
    this.name = "airlock";
    this.desc = "It opens and closes.";
    this.stealthy = true;
    this.updateIcon();
  }
  reveal() {
    if (!this.stealthy) return;
    this.icon = this.shownIcon;
    this.overlaysFile = this.shownOverlays;
    this.name = this.shownName;
    this.desc = this.shownDesc;
    this.stealthy = false;
    this.updateIcon();
  }
}
registerType("/obj/machinery/door/airlock/cult", CultAirlock);
