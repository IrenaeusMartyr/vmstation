// The Assault Pod Targeting Device (modules/shuttle/assault_pod.dm): pick a station area, and a landing zone is set
// somewhere in it for the assault pods, which every console for them then flies to.
import { world } from "../../engine/world";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { teleportLocs } from "../../engine/area";
import { prompts } from "../input";
import { pick } from "../util";
import { ShuttleConsole } from "./console";
import { DockingPort, docks } from "./shuttle";

export class AssaultPodDevice extends Item {
  override type = "/obj/item/assault_pod";
  shuttleId = "steel_rain";
  dwidth = 3;
  dheight = 0;
  width = 7;
  height = 7;
  lzDir = 1;

  override async attackSelf(user: Mob) {
    const locs = teleportLocs();
    const targetArea = await prompts.choose(user, "Area to land", [...locs.keys()]);
    if (!targetArea) return;
    const pickedArea = locs.get(targetArea);
    if (this.destroyed || !pickedArea) return;
    // safepick(get_area_turfs())
    const T = pickedArea.turfs.length ? pick(pickedArea.turfs) : null;
    if (!T) return;
    const id = `assault_pod(${this.id})`;
    const landingZone = world.spawn<DockingPort>("/obj/docking_port/stationary", T, { mapId: id, name: "Landing Zone" });
    Object.assign(landingZone, { dwidth: this.dwidth, dheight: this.dheight, width: this.width, height: this.height });
    landingZone.dir = this.lzDir;
    docks.set(id, landingZone);
    for (const S of world.instancesOf(ShuttleConsole)) if (S.shuttleId === this.shuttleId) S.possibleDestinations = id;
    user.toChat("Landing zone set.");
    this.qdel();
  }
}

registerType("/obj/item/assault_pod", AssaultPodDevice);
