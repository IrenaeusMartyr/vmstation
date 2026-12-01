// Engineering scanner goggles (modules/clothing/glasses/engine_goggles.dm). Using them in hand cycles the modes:
// meson (structures through walls, the dark mostly visible), t-ray (cables and pipes under the floor around you)
// and radiation (contamination strengths floating over things). The atmos techs' optical t-ray scanner only
// does t-ray, the shuttle region scanner shows a shuttle's tiles
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { Clothing } from "./items";
import { Human } from "../mobs/human";

const SEE_TURFS = 16;
const LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE = 192;
type Mode = "" | "meson" | "t-ray" | "radiation" | "shuttle";

export class EngineGoggles extends Clothing {
  override type = "/obj/item/clothing/glasses/meson/engine";
  mode: Mode = "";
  range = 1;
  modes(): Record<string, Mode> {
    if (this.isType("/obj/item/clothing/glasses/meson/engine/tray")) return { "": "t-ray", "t-ray": "" };
    if (this.isType("/obj/item/clothing/glasses/meson/engine/shuttle")) return { "": "shuttle", shuttle: "" };
    return { "": "meson", meson: "t-ray", "t-ray": "radiation", radiation: "" };
  }
  override initialize() {
    super.initialize();
    this.visionFlags = 0;
    this.lightingAlpha = null;
    SSobj.processing.add(this);
    this.updateIcon();
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override updateIconState() {
    this.iconState = `trayson-${this.mode}`;
    this.itemState = this.iconState;
  }
  /** toggle_mode() */
  toggleMode(user: Mob, voluntary: boolean) {
    this.mode = this.modes()[this.mode] ?? "";
    user.toChat(`<span class='${voluntary ? "notice" : "warning"}'>${voluntary ? "You turn the goggles" : "The goggles turn"} ${this.mode ? `to ${this.mode} mode` : "off"}${voluntary ? "." : "!"}</span>`);
    if (this.mode === "meson") {
      this.visionFlags = SEE_TURFS;
      this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
    } else if (this.mode === "t-ray") {
      this.visionFlags = 0;
      this.lightingAlpha = null;
    }
    const h = this.loc;
    if (h instanceof Human && h.slots.glasses === this) world.events.emit("equipChanged", h);
    this.updateIcon();
    if (h instanceof Human) {
      h.updateIcon();
      h.updateHud();
    }
  }
  override attackSelf(user: Mob) {
    this.toggleMode(user, true);
  }
  process() {
    const h = this.loc;
    if (!(h instanceof Human) || h.slots.glasses !== this || !h.client) return undefined;
    if (this.mode === "t-ray") {
      // t_ray_scan(user, 8, range)
      h.trayUntil = Date.now() + 2500;
      h.trayRange = this.range;
    } else if (this.mode === "radiation") this.showRads(h);
    return undefined;
  }
  /** show_rads(): every contaminated tile nearby, with how strong it is in thousands */
  showRads(h: Human) {
    const totals = new Map<import("../../engine/turf").Turf, number>();
    for (const t of world.turfsInRange(h.getTurf()!, this.range * 2 - 1)) {
      for (const a of [t, ...t.contents]) {
        const s = Number((a as { radioactiveStrength?: number }).radioactiveStrength ?? 0);
        if (s > 0 && (a as { radioactive?: boolean }).radioactive) totals.set(t, (totals.get(t) ?? 0) + s);
      }
    }
    for (const [t, s] of totals) h.client?.sendFx({ kind: "maptext", x: t.x, y: t.y, text: `${Math.round(s / 100) / 10}k`, color: "#64C864", duration: 800 });
  }
}

registerType("/obj/item/clothing/glasses/meson/engine", EngineGoggles);
