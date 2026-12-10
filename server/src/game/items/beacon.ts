// Tracking beacons (devices/beacon.dm, machinery/Beacon.dm): what teleporters, jaunters, locators and bluespace
// anomalies lock onto while switched on
import { world } from "../../engine/world";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { prompts } from "../input";
import { strippedInput } from "../util";
import { Machinery } from "../machinery/machinery";
import type { Turf } from "../../engine/turf";

/** GLOB.teleportbeacons: every tracking beacon switched on */
export const teleportBeacons = new Set<Beacon>();

/** /obj/item/beacon: what teleporters, jaunters and locators lock onto while it's on */
export class Beacon extends Item {
  override type = "/obj/item/beacon";
  enabled = true;
  /** Given a custom name with a pen */
  renamed = false;

  override initialize() {
    super.initialize();
    if (this.enabled) teleportBeacons.add(this);
    else this.iconState = "beacon-off";
  }
  override destroy() {
    teleportBeacons.delete(this);
    super.destroy();
  }
  override attackSelf(user: Mob) {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.iconState = "beacon";
      teleportBeacons.add(this);
    } else {
      this.iconState = "beacon-off";
      teleportBeacons.delete(this);
    }
    this.updateIcon();
    user.toChat(`<span class='notice'>You ${this.enabled ? "enable" : "disable"} the beacon.</span>`);
  }
  override attackBy(W: Item, user: Mob) {
    // Needed for things that use custom names like the locator
    if (!W.isType("/obj/item/pen")) return super.attackBy(W, user);
    void prompts.text(user, "", "What would you like the name to be?", 1024).then((raw) => {
      const newName = strippedInput(raw);
      if (!(user instanceof Living) || !user.canUseTopic(this, true)) return;
      if (newName) {
        this.name = newName;
        this.renamed = true;
      }
    });
    return true;
  }
}

/** /obj/machinery/bluespace_beacon: a permanent tracking beacon under the floor */
export class BluespaceBeacon extends Machinery {
  override type = "/obj/machinery/bluespace_beacon";
  beacon: Beacon | null = null;

  override initialize() {
    super.initialize();
    const T = this.loc as Turf | null;
    this.beacon = world.spawn<Beacon>("/obj/item/beacon", T);
    this.beacon.invisibility = 101;
    this.hide(!!T?.intact);
  }
  override destroy() {
    this.beacon?.qdel();
    this.beacon = null;
    super.destroy();
  }
  /** hide(): update the invisibility and icon */
  override hide(intact: boolean) {
    this.invisibility = intact ? 101 : 0;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.invisibility ? "floor_beaconf" : "floor_beacon";
  }
}

// turf/levelupdate()
world.events.on("turfChanged", (fresh: Turf) => {
  for (const c of fresh.contents) if (c instanceof BluespaceBeacon) c.hide(!!fresh.intact);
});

registerType("/obj/item/beacon", Beacon);
registerType("/obj/machinery/bluespace_beacon", BluespaceBeacon);
