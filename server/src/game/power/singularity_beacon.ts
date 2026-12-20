// The singularity beacon (machinery/syndicatebeacon.dm): draws a singularity to it while a cable can feed it
import { dirTo } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { distance } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { dir2text } from "../util";
import { PowerMachine } from "./power";
import { singularities } from "./singularity";

const DRAW = 1500;
/** How often it reports, in milliseconds */
const REPORT_INTERVAL = 8000;

export class SingularityBeacon extends PowerMachine {
  override type = "/obj/machinery/power/singularity_beacon";
  override anchored = false;
  active = false;
  private cooldown = 0;

  override updateIconState() {
    this.iconState = `${String(initial(this.type, "icontype") ?? "beacon")}${this.active ? 1 : 0}`;
  }

  activate(user: Mob | null = null) {
    if (this.surplus() < DRAW) return user?.toChat("<span class='notice'>The connected wire doesn't have enough current.</span>");
    for (const S of singularities) if (S.z === this.z) S.target = this;
    this.active = true;
    this.updateIcon();
    user?.toChat("<span class='notice'>You activate the beacon.</span>");
  }
  deactivate(user: Mob | null = null) {
    for (const S of singularities) if (S.target === this) S.target = null;
    this.active = false;
    this.updateIcon();
    user?.toChat("<span class='notice'>You deactivate the beacon.</span>");
  }

  override attackAI() {
    return false;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!this.anchored) user.toChat("<span class='warning'>You need to screw the beacon to the floor first!</span>");
    else if (this.active) this.deactivate(user);
    else this.activate(user);
    return true;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.toolBehaviour !== "screwdriver") return super.attackBy(W, user, params);
    if (this.active) user.toChat("<span class='warning'>You need to deactivate the beacon first!</span>");
    else if (this.anchored) {
      this.setAnchored(false);
      user.toChat("<span class='notice'>You unscrew the beacon from the floor.</span>");
      this.disconnectFromNetwork();
    } else if (!this.connectToNetwork()) user.toChat("<span class='warning'>This device must be placed over an exposed, powered cable node!</span>");
    else {
      this.setAnchored(true);
      user.toChat("<span class='notice'>You screw the beacon to the floor and attach the cable.</span>");
    }
    return true;
  }
  override destroy() {
    if (this.active) this.deactivate();
    super.destroy();
  }

  override process(): unknown {
    if (!this.active) return undefined;
    if (this.surplus() < DRAW) {
      this.deactivate();
      this.say("Insufficient charge detected - powering down");
      return undefined;
    }
    this.addLoad(DRAW);
    if (this.cooldown > world.time) return undefined;
    this.cooldown = world.time + REPORT_INTERVAL;
    for (const S of singularities) {
      if (S.z === this.z) this.say(`${escapeHtml(S.name)} is now ${distance(this, S)} standard lengths away to the ${dir2text(dirTo(this.x, this.y, S.x, S.y))}`);
    }
    return undefined;
  }
}

registerType("/obj/machinery/power/singularity_beacon", SingularityBeacon);
