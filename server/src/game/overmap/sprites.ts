// The sprites drawn for the space branch (a departure, docs/2026-12-20-space.md row 20). They are made by
// tools/scripts/art/make_space_icons.py, which draws every one of them and writes the four sheets named here
import type { Overlay } from "@vmstation/shared";

/** 32 by 32: claim flags, spice, plasma crystals, the fishing hole and its fish, the worm's tooth, the fuel port, cryo pods */
export const SPACE_OBJECTS = "icons/vm/space/objects";
/** 32 by 32, four directions: the screens of the helm, the exploration console and the ship's registry */
export const SPACE_SCREENS = "icons/vm/space/screens";
/** 32 by 32: the snow fox */
export const SPACE_MOBS = "icons/vm/space/mobs";
/** 64 by 64, drawn 16 pixels to the left of their tile: the sandworm and the Heart of Vesper */
export const SPACE_BIG = "icons/vm/space/big";

/** A console's screen from the space sheet: on the console, and again over the lighting so it shows in the dark */
export function spaceScreen(state: string): Overlay[] {
  return [{ icon: SPACE_SCREENS, state, layer: 0.2 }, { icon: SPACE_SCREENS, state, layer: 0.2, plane: 16, alpha: 128 }];
}
/** 32 by 32: the branch's clothes, folded; and worn, in four directions */
export const SPACE_CLOTHES = "icons/vm/space/clothes";
export const SPACE_CLOTHES_WORN = "icons/vm/space/clothes_worn";
