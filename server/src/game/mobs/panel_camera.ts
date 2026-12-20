// The web admin panel's camera: where the panel's map looks, and the place its tools work at (spawning, fetching a
// player). It is never put in the world. It stands in nullspace and looks through a turf, or through what it follows,
// so nothing in the round can find it, touch it or count it.
import { dirOffset } from "@vmstation/shared";
import { Mob, type ClickParams } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { SEE_INVISIBLE_OBSERVER, isAdminGhost } from "./observer";
import { openUI, type UIHost } from "../ui";

type AiClick = "attackAI" | "aiShiftClick" | "aiCtrlClick" | "aiAltClick" | "aiCtrlShiftClick";
/** The thing does something of its own for this click of an AI's */
const answersTo = (A: Atom, click: AiClick) => A[click] !== Atom.prototype[click];

/** SEE_MOBS | SEE_OBJS | SEE_TURFS */
const SEE_EVERYTHING = 4 | 8 | 16;
/** LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, and LIGHTING_PLANE_ALPHA_INVISIBLE for the dark left out */
const LIGHTING_DIM = 128;
const LIGHTING_OFF = 0;

export class PanelCamera extends Mob {
  /** Machines take it for an admin ghost (isAdminGhost), which is what may use them from afar */
  override type = "/mob/dead/observer";
  override density = false;
  override sight = SEE_EVERYTHING;
  override seeInvisible = SEE_INVISIBLE_OBSERVER;
  override seeInDark = 100;
  override lightingAlpha = LIGHTING_DIM;
  /** The last turf looked at, for when what it followed is gone */
  private last: Turf | null = null;

  constructor(name: string) {
    super();
    // Not a field: invisibility is an accessor on Atom
    this.invisibility = 101;
    this.name = this.realName = name;
  }

  /** The turf it looks at */
  override getTurf(): Turf | null {
    const eye = this.eye;
    const T = eye && !eye.destroyed ? eye.getTurf() : null;
    if (T) this.last = T;
    else if (eye) this.eye = this.last;
    return T ?? this.last;
  }

  /** What it follows, if anything */
  get following(): Movable | null {
    return this.eye instanceof Movable && !this.eye.destroyed ? this.eye : null;
  }

  /** It looks somewhere else. It never goes anywhere: the tools that move an admin move what their panel looks at */
  override forceMove(dest: Atom | null): boolean {
    const T = dest?.getTurf() ?? null;
    if (!T) return false;
    this.eye = this.last = T;
    this.onMoved();
    return true;
  }

  follow(target: Movable) {
    if (!target.getTurf()) return;
    this.eye = target;
    this.onMoved();
  }

  /** Told of every jump (not of the steps): the panel opens its map */
  onMoved: () => void = () => {};

  /** The movement keys pan the map */
  override relayMove(dir: number) {
    this.nextStep = world.time + 0.5;
    const T = this.getTurf();
    if (!T) return;
    const [dx, dy] = dirOffset(dir);
    const next = world.turfAt(T.x + dx, T.y + dy, T.z);
    if (next) this.eye = this.last = next;
  }

  toggleDarkness() {
    this.lightingAlpha = this.lightingAlpha === LIGHTING_DIM ? LIGHTING_OFF : LIGHTING_DIM;
  }

  override hasUnlimitedAccess() {
    return isAdminGhost(this);
  }

  /** What the Spawn window is putting down where the map is clicked next, if anything */
  placing: { type: string; count: number } | null = null;
  /** Puts it down (admin.ts) */
  onPlace: (T: Turf, what: { type: string; count: number }) => void = () => {};

  /** Something from the Spawn window goes where the map is clicked next. Build mode and the aimed tools take the click
   *  next. Otherwise a device gets it as an AI's, the modified ones included. A plain click on anything else opens its
   *  window, to use with an admin ghost's rights, or examines it (the right button lists what can be done to it). With
   *  Use devices off, a click lists what can be done instead */
  override clickOn(A: Atom, params: ClickParams) {
    const placing = this.placing;
    if (placing && params.button === "left") {
      const T = A.getTurf();
      if (!T) return;
      // Shift puts down another, and goes on placing
      if (!params.shift) this.placing = null;
      this.onPlace(T, placing);
      return;
    }
    if (this.checkClickIntercept(params, A)) return;
    if (isAdminGhost(this) && params.button === "left") {
      const modified = params.shift && params.ctrl ? "aiCtrlShiftClick" : params.shift ? "aiShiftClick" : params.ctrl ? "aiCtrlClick" : params.alt ? "aiAltClick" : null;
      if (modified && answersTo(A, modified)) return void A[modified](this);
      if (!modified) {
        // Anything that says it did nothing for an AI (an item not on a cyborg) goes on to the rest
        if (answersTo(A, "attackAI") && A.attackAI(this) !== false) return;
        const host = A as Atom & Partial<UIHost>;
        if (typeof host.uiKind === "string" && typeof host.uiData === "function" && openUI(this, host as Atom & UIHost)) return;
        return this.examinate(A);
      }
    }
    if (params.shift) return this.examinate(A);
    this.onPicked(A);
  }
  /** As an AI's: a mob is followed, anywhere else is looked at */
  override dblClickOn(A: Atom, params: ClickParams) {
    if (this.checkClickIntercept(params, A)) return;
    if (A instanceof Mob) this.follow(A);
    else this.forceMove(A);
  }
  onPicked: (A: Atom) => void = () => {};

  override understands() {
    return true;
  }
}
