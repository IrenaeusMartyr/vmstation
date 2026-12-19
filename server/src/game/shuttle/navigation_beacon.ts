// The Bluespace Navigation Gigabeacon (modules/shuttle/spaceship_navigation_beacon.dm): a machine shuttle navigation
// computers can jump their eye to. A multitool locks or unlocks it, or (with the panel open) renames it; an EMP locks it.
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { escapeHtml } from "../../engine/atom";
import { Machinery } from "../machinery/machinery";
import { prompts } from "../input";
import { MAX_NAME_LEN } from "../mobs/naming";
import { plainText } from "../util";

/** SSshuttle.beacons */
export const navigationBeacons = new Set<SpaceshipNavigationBeacon>();

export class SpaceshipNavigationBeacon extends Machinery {
  override type = "/obj/machinery/spaceship_navigation_beacon";
  /** Locked beacons don't allow to jump to it */
  locked = false;

  override initialize() {
    super.initialize();
    navigationBeacons.add(this);
  }

  override destroy() {
    navigationBeacons.delete(this);
    super.destroy();
  }

  override empAct(_severity: number) {
    this.locked = true;
  }

  override updateIcon() {
    this.iconState = this.powered() ? "core" : "core-open";
    super.updateIcon();
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** With the panel open it takes a new name (always "Beacon_" something); shut, it locks or unlocks */
  override async multitoolAct(user: Mob, _I: Item) {
    if (this.panelOpen) {
      const input = await prompts.text(user, "It be Beacon ..your input..", "Enter the custom name for this beacon", 1024);
      const newName = `Beacon_${plainText(input ?? "", MAX_NAME_LEN)}`;
      if (newName && user.adjacent(this)) {
        this.name = newName;
        user.toChat(`<span class='notice'>You change beacon name to ${escapeHtml(this.name)}.</span>`);
      }
    } else {
      this.locked = !this.locked;
      user.toChat(`<span class='notice'>You ${this.locked ? "" : "un"}lock ${escapeHtml(this.name)}.</span>`);
    }
    return true;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='${this.locked ? "warning" : "nicegreen"}'>Status: ${this.locked ? "LOCKED" : "Stable"} </span>`);
    return l;
  }

  /** default_deconstruction_screwdriver(user, "core-open", "core") */
  override screwdriverAct(user: Mob, tool: Item) {
    const done = super.screwdriverAct(user, tool);
    if (done) this.iconState = this.panelOpen ? "core-open" : "core";
    return done;
  }
}

registerType("/obj/machinery/spaceship_navigation_beacon", SpaceshipNavigationBeacon);
