// Engineering scanner goggles (modules/clothing/glasses/engine_goggles.dm). Using them in hand cycles the modes:
// meson (structures through walls, the dark mostly visible), t-ray (cables and pipes under the floor around you)
// and radiation (contamination strengths floating over things). The atmos techs' optical t-ray scanner only
// does t-ray, the shuttle region scanner shows a shuttle's tiles
import { tRayScan } from "./scanners";
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { Clothing } from "./items";
import { Human } from "../mobs/human";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { globalProc } from "../../engine/datum";
import { ItemAction } from "../action";
import { Radioactive, SSradiation } from "../radiation";
import { shuttleHooks, type Shuttle } from "../shuttle/shuttle";
import { addImage, removeImage } from "../hallucination";
import { getDist } from "../mobs/guardian/guardian";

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
  private readonly actions: ItemAction[] = [];
  override initialize() {
    super.initialize();
    this.actions.push(new ToggleModeAction(this));
    this.visionFlags = 0;
    this.lightingAlpha = null;
    SSobj.processing.add(this);
    this.updateIcon();
  }
  override destroy() {
    SSobj.processing.delete(this);
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") for (const A of this.actions) A.grant(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const A of this.actions) A.remove(user);
  }
  uiActionClick(user: Mob) {
    this.attackSelf(user);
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
    for (const A of this.actions) A.updateButtonIcon();
  }
  override attackSelf(user: Mob) {
    this.toggleMode(user, true);
  }
  process() {
    const h = this.loc;
    if (!(h instanceof Human) || h.slots.glasses !== this || !h.client) return undefined;
    if (this.mode === "t-ray") {
      tRayScan(h, 800, this.range);
    } else if (this.mode === "radiation") this.showRads(h);
    else if (this.mode === "shuttle") this.showShuttle(h);
    return undefined;
  }
  /** show_rads(): each tile with contamination near enough, with its strength in thousands */
  showRads(user: Human) {
    const radPlaces = new Map<Turf, number>();
    for (const thing of SSradiation.processing) {
      if (!(thing instanceof Radioactive)) continue;
      const place = thing.parent.getTurf();
      if (!place) continue;
      radPlaces.set(place, (radPlaces.get(place) ?? 0) + thing.strength);
    }
    for (const [place, total] of radPlaces) {
      // Rads are easier to see than wires under the floor
      if (getDist(user, place) >= this.range * 2) continue;
      const strength = Math.round(total / 100) / 10;
      user.client?.sendFx({ kind: "maptext", x: place.x, y: place.y, text: `${strength}k`, color: "#64C864", duration: 800 });
    }
  }
  /** show_shuttle(): the tiles of the shuttle you're in, green where they're the shuttle's own and red elsewhere */
  showShuttle(user: Human) {
    const port = containingShuttle(user);
    if (!port?.area) return;
    for (const place of port.area.turfs) {
      if (getDist(user, place) > 7) continue;
      const shuttleTurf = (Array.isArray(place.baseturfs) ? place.baseturfs : [place.baseturfs]).includes("/turf/baseturf_skipover/shuttle");
      const pic = addImage(user, { on: place, overlay: { icon: "icons/turf/overlays", state: shuttleTurf ? "greenOverlay" : "redOverlay", layer: AREA_LAYER } });
      // flick_overlay(pic, list(user.client), 8)
      globalProc.addTimer(() => removeImage(user, pic), 800);
    }
  }
}

/** AREA_LAYER */
const AREA_LAYER = 10;

/** SSshuttle.get_containing_shuttle(): the mobile port whose bounds the atom is in */
function containingShuttle(A: Atom): Shuttle | null {
  const T = A.getTurf();
  if (!T) return null;
  for (const sh of shuttleHooks.shuttles()) {
    if (sh.z !== T.z) continue;
    const turfs = sh.turfs();
    if (!turfs.length) continue;
    const xs = turfs.map((t) => t.x);
    const ys = turfs.map((t) => t.y);
    if (T.x >= Math.min(...xs) && T.x <= Math.max(...xs) && T.y >= Math.min(...ys) && T.y <= Math.max(...ys)) return sh;
  }
  return null;
}

/** /datum/action/item_action/toggle_mode */
class ToggleModeAction extends ItemAction {
  override name = "Toggle Mode";
}

registerType("/obj/item/clothing/glasses/meson/engine", EngineGoggles);
