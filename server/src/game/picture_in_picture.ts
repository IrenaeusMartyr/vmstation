// Picture in picture (_onclick/hud/picture_in_picture.dm): a window on a client's screen showing a block of turfs from
// somewhere else. It can be dragged by its tab, made larger and smaller, and closed
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { clamp } from "./util";

const MAX_DIMENSIONS = 10;
let nextId = 1;

/** A screen_loc of a drop as the client works it out */
const DROP_LOC = /^\d+:-?\d+,\d+:-?\d+$/;

/** /obj/screen/movable/pic_in_pic */
export class PictureInPicture {
  readonly id = nextId++;
  screenLoc = "CENTER,CENTER";
  center: Atom | null = null;
  width = 0;
  height = 0;
  highlighted = false;
  readonly shownTo = new Set<Player>();
  /** viewing_turfs: the block being shown, from its lower left corner */
  private viewing: { x: number; y: number; z: number } | null = null;

  /** A click on the window, or on anything seen through it */
  click() {}

  /** Destroy() */
  qdel() {
    for (const C of [...this.shownTo]) this.unshowTo(C);
  }

  setViewSize(width: number, height: number, doRefresh = true) {
    this.width = clamp(width, 0, MAX_DIMENSIONS);
    this.height = clamp(height, 0, MAX_DIMENSIONS);
    if (doRefresh) this.refreshView();
  }

  setViewCenter(target: Atom | null, doRefresh = true) {
    this.center = target;
    if (doRefresh) this.refreshView();
  }

  refreshView() {
    const T = this.center?.getTurf();
    this.viewing = T && this.width && this.height ? { x: Math.max(1, T.x - Math.floor(this.width / 2)), y: Math.max(1, T.y - Math.floor(this.height / 2)), z: T.z } : null;
  }

  /** get_visible_turfs(): the block shown, its top left corner and its size, cut off at the map's edge */
  block(): { x0: number; yTop: number; z: number; w: number; h: number } | null {
    const V = this.viewing;
    const lvl = V && world.level(V.z);
    if (!lvl) return null;
    const w = Math.min(this.width, lvl.width - V.x + 1);
    const h = Math.min(this.height, lvl.height - V.y + 1);
    return { x0: V.x, yTop: V.y + h - 1, z: V.z, w, h };
  }

  shows(T: Turf): boolean {
    const B = this.block();
    return !!B && T.z === B.z && T.x >= B.x0 && T.x < B.x0 + B.w && T.y <= B.yTop && T.y > B.yTop - B.h;
  }

  /** Whether camera static covers a turf shown */
  obscures(_T: Turf): boolean {
    return false;
  }

  showTo(C: Player | null) {
    if (!C) return;
    this.shownTo.add(C);
    C.pictures.add(this);
  }

  unshowTo(C: Player | null) {
    if (!C) return;
    this.shownTo.delete(C);
    C.pictures.delete(this);
  }

  /** component_click(): the buttons along the top */
  button(which: string) {
    if (which === "close") this.qdel();
    else if (which === "expand") this.setViewSize(this.width + 1, this.height + 1);
    else if (which === "shrink") this.setViewSize(this.width - 1, this.height - 1);
    else if (which === "select") this.click();
  }

  /** /obj/screen/movable/MouseDrop() */
  drop(loc: string) {
    if (DROP_LOC.test(loc)) this.screenLoc = loc;
  }
}
