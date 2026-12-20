// The fullscreen overlays (_onclick/hud/fullscreen.dm): /obj/screen/fullscreen and its kinds. A mob keeps one per
// category (mob.screens); its client draws them over the view in layer order
import type { HudPacket } from "@vmstation/shared";

/** FLASH_LAYER to CURSE_LAYER (layers.dm) */
const FULLSCREEN_LAYER = 20.1;
const UI_DAMAGE_LAYER = 20.2;
const BLIND_LAYER = 20.3;
const CRIT_LAYER = 20.4;
const CURSE_LAYER = 20.5;

/** The /obj/screen/fullscreen types */
export enum Fullscreen {
  Brute = "brute",
  Oxy = "oxy",
  Crit = "crit",
  CritVision = "crit/vision",
  Blind = "blind",
  Curse = "curse",
  Impaired = "impaired",
  Flash = "flash",
  FlashStatic = "flash/static",
  High = "high",
  ColorVisionGreen = "color_vision/green",
  ColorVisionRed = "color_vision/red",
  ColorVisionBlue = "color_vision/blue",
  /** The bluespace anomaly's blue_effect(): sparkles tiled over the view */
  BlueSparkles = "bluespace_sparkles",
}

interface FullscreenDef {
  icon: string;
  /** The base icon_state; the severity goes on the end */
  state: string;
  layer: number;
  /** screen_loc "WEST,SOUTH to EAST,NORTH": tiled over the view rather than one image stretched over it */
  tiled: boolean;
  alpha?: number;
  color?: string;
  /** show_when_dead */
  showWhenDead?: boolean;
}

const FULL = "icons/mob/screen_full";
const GEN = "icons/mob/screen_gen";
const FULLSCREENS: Record<Fullscreen, FullscreenDef> = {
  [Fullscreen.Brute]: { icon: FULL, state: "brutedamageoverlay", layer: UI_DAMAGE_LAYER, tiled: false },
  [Fullscreen.Oxy]: { icon: FULL, state: "oxydamageoverlay", layer: UI_DAMAGE_LAYER, tiled: false },
  [Fullscreen.Crit]: { icon: FULL, state: "passage", layer: CRIT_LAYER, tiled: false },
  [Fullscreen.CritVision]: { icon: FULL, state: "oxydamageoverlay", layer: BLIND_LAYER, tiled: false },
  [Fullscreen.Blind]: { icon: FULL, state: "blackimageoverlay", layer: BLIND_LAYER, tiled: false },
  [Fullscreen.Curse]: { icon: FULL, state: "curse", layer: CURSE_LAYER, tiled: false },
  [Fullscreen.Impaired]: { icon: FULL, state: "impairedoverlay", layer: FULLSCREEN_LAYER, tiled: false },
  [Fullscreen.Flash]: { icon: GEN, state: "flash", layer: FULLSCREEN_LAYER, tiled: true },
  [Fullscreen.FlashStatic]: { icon: GEN, state: "noise", layer: FULLSCREEN_LAYER, tiled: true },
  [Fullscreen.High]: { icon: GEN, state: "druggy", layer: FULLSCREEN_LAYER, tiled: true },
  [Fullscreen.ColorVisionGreen]: { icon: GEN, state: "flash", layer: FULLSCREEN_LAYER, tiled: true, alpha: 80, color: "#00ff00" },
  [Fullscreen.ColorVisionRed]: { icon: GEN, state: "flash", layer: FULLSCREEN_LAYER, tiled: true, alpha: 80, color: "#ff0000" },
  [Fullscreen.ColorVisionBlue]: { icon: GEN, state: "flash", layer: FULLSCREEN_LAYER, tiled: true, alpha: 80, color: "#0000ff" },
  [Fullscreen.BlueSparkles]: { icon: "icons/effects/effects", state: "shieldsparkles", layer: FULLSCREEN_LAYER, tiled: true },
};

/** One shown /obj/screen/fullscreen */
export interface FullscreenScreen {
  type: Fullscreen;
  /** null when overlaid without one, which leaves the icon_state bare; a 0 is written out */
  severity: number | null;
  /** Being animated out by clear_fullscreen(): the fade in milliseconds */
  fade?: number;
}

/** should_show_to(): the dead see none of these */
export const showsWhenDead = (s: FullscreenScreen) => !!FULLSCREENS[s.type].showWhenDead;

/** The screen as the client draws it */
export function fullscreenPacket(category: string, s: FullscreenScreen): NonNullable<HudPacket["fullscreens"]>[number] {
  const def = FULLSCREENS[s.type];
  // icon_state = "[initial(icon_state)][severity]"
  return { category, icon: def.icon, state: `${def.state}${s.severity ?? ""}`, layer: def.layer, tiled: def.tiled, alpha: def.alpha, color: def.color, fade: s.fade };
}
