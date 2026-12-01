// Comfy chairs (beds_chairs/chair.dm /obj/structure/chair/comfy): sit in one and its armrests wrap round you,
// drawn above the sitter
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Chair } from "./structures";
import { Effect } from "../effects/effects";
import type { Living } from "../mobs/living";

export class ComfyChair extends Chair {
  override type = "/obj/structure/chair/comfy";
  armrest: Effect | null = null;
  /** The armrest state: comfychair_armrest, or the shuttle seat's */
  armrestState() {
    return this.isType("/obj/structure/chair/comfy/shuttle") ? "shuttle_chair_armrest" : "comfychair_armrest";
  }
  /** update_armrest() */
  updateArmrest() {
    if (this.buckledMobs.length) {
      const t = this.getTurf();
      if (!t) return;
      if (!this.armrest || this.armrest.destroyed) {
        this.armrest = world.spawn<Effect>("/obj/effect", t);
        this.armrest.name = this.name;
        this.armrest.icon = "icons/obj/chairs";
        this.armrest.iconState = this.armrestState();
        this.armrest.layer = 4.1; // ABOVE_MOB_LAYER
        this.armrest.mouseOpacity = 0;
      }
      this.armrest.dir = this.dir;
      if (this.armrest.loc !== t) this.armrest.forceMove(t);
      this.armrest.changed();
    } else {
      this.armrest?.qdel();
      this.armrest = null;
    }
  }
  override async buckleMob(m: Living, user: Mob) {
    const ok = await super.buckleMob(m, user);
    this.updateArmrest();
    return ok;
  }
  override unbuckle(m: Living) {
    super.unbuckle(m);
    this.updateArmrest();
  }
  override spin() {
    super.spin();
    this.updateArmrest();
  }
  override destroy() {
    this.armrest?.qdel();
    this.armrest = null;
    super.destroy();
  }
}

registerType("/obj/structure/chair/comfy", ComfyChair);
