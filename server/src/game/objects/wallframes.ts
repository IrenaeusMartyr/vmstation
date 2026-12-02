// Wall frames. Ported from game/objects/items/apc_frame.dm (the /obj/item/wallframe base and the APC frame),
// modules/power/lighting.dm (the light fixture frames) and the gotwallitem() helper in __HELPERS/unsorted.dm.
//
// Using a frame on a wall you're standing next to builds its result on your tile, facing away from the wall (or
// towards it, for the inverse light frames): new result_path(turf, ndir, TRUE). Each result handles the "building"
// flag itself: alarms come up as empty casings, the APC as an open frame, light fixtures as bare frames, and so on.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Obj } from "../../engine/obj";
import { transferFingerprints } from "../forensics";
import { world } from "../../engine/world";
import { Stack } from "../items/items";

const e = escapeHtml;
const CARDINALS = [1, 2, 4, 8];
const MINERAL_MATERIAL_AMOUNT = 2000;
const turn180 = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[d] ?? 0;

/** get_dir() */
function getDir(from: Atom, to: Atom) {
  const a = from.getTurf(), b = to.getTurf();
  if (!a || !b) return 0;
  let d = 0;
  if (b.y > a.y) d |= 1;
  else if (b.y < a.y) d |= 2;
  if (b.x > a.x) d |= 4;
  else if (b.x < a.x) d |= 8;
  return d;
}

/** GLOB.WALLITEMS: things mounted on the wall from the tile in front of it */
const WALLITEMS = [
  "/obj/machinery/power/apc", "/obj/machinery/airalarm", "/obj/item/radio/intercom",
  "/obj/structure/extinguisher_cabinet", "/obj/structure/reagent_dispensers/peppertank",
  "/obj/machinery/status_display", "/obj/machinery/requests_console", "/obj/machinery/light_switch", "/obj/structure/sign",
  "/obj/machinery/newscaster", "/obj/machinery/firealarm", "/obj/structure/noticeboard", "/obj/machinery/button",
  "/obj/machinery/computer/security/telescreen", "/obj/machinery/embedded_controller/radio/simple_vent_controller",
  "/obj/item/storage/secure/safe", "/obj/machinery/door_timer", "/obj/machinery/flasher", "/obj/machinery/keycard_auth",
  "/obj/structure/mirror", "/obj/structure/fireaxecabinet", "/obj/machinery/computer/security/telescreen/entertainment",
  "/obj/structure/sign/picture_frame",
];
/** GLOB.WALLITEMS_EXTERNAL: things mounted on the outside of the wall */
const WALLITEMS_EXTERNAL = ["/obj/machinery/camera", "/obj/structure/camera_assembly", "/obj/structure/light_construct", "/obj/machinery/light"];
/** GLOB.WALLITEMS_INVERSE: things whose dir points at the wall rather than away from it */
const WALLITEMS_INVERSE = ["/obj/structure/light_construct", "/obj/machinery/light"];
const isIn = (O: Atom, list: string[]) => list.some((t) => O.isType(t));

/** get_turf_pixel(): the turf an atom appears to be on, given its pixel offsets */
function getTurfPixel(AM: Atom): Turf | null {
  const T = AM.getTurf();
  if (!T) return null;
  const roughX = Math.round(Math.round(AM.pixelX / 32) * 32 / 32);
  const roughY = Math.round(Math.round(AM.pixelY / 32) * 32 / 32);
  return world.turfAt(T.x + roughX, T.y + roughY, T.z);
}

/** gotwallitem(): is there already something mounted on that wall from this tile? */
export function gotwallitem(loc: Turf, dir: number, checkExternal = 0) {
  const locdir = loc.getStep(dir);
  for (const O of loc.contents) {
    if (!(O instanceof Obj)) continue;
    if (isIn(O, WALLITEMS) && checkExternal !== 2) {
      // Direction works sometimes
      if (isIn(O, WALLITEMS_INVERSE)) {
        if (O.dir === turn180(dir)) return true;
      } else if (O.dir === dir) return true;
      // Some things don't use dir properly, so check the pixel offset instead
      if (getTurfPixel(O) === locdir) return true;
    }
    if (isIn(O, WALLITEMS_EXTERNAL) && checkExternal) {
      if (isIn(O, WALLITEMS_INVERSE)) {
        if (O.dir === turn180(dir)) return true;
      } else if (O.dir === dir) return true;
    }
  }
  // Some things are placed directly on the wall turf (signs)
  for (const O of locdir?.contents ?? []) {
    if (O instanceof Obj && isIn(O, WALLITEMS) && checkExternal !== 2 && O.pixelX === 0 && O.pixelY === 0) return true;
  }
  return false;
}

/** wall-mounted machines built facing `dir` sit this many pixels into the wall they're on */
export function wallmountOffset(dir: number, shift: number): [number, number] {
  const px = dir & 3 ? 0 : dir === 4 ? -shift : shift;
  const py = dir & 3 ? (dir === 1 ? -shift : shift) : 0;
  return [px, py];
}

/** /obj/item/wallframe */
export class Wallframe extends Item {
  override type = "/obj/item/wallframe";
  resultPath: string | null = null;
  /** For frames whose result faces the wall, like light fixtures */
  inverse = 0;
  /** How many pixels the result is shifted towards the wall */
  pixelShift: number | null = null;

  /** try_build() */
  tryBuild(onWall: Turf, user: Mob): boolean {
    const here = user.getTurf();
    if (!here) return false;
    if (Math.max(Math.abs(onWall.x - here.x), Math.abs(onWall.y - here.y)) > 1) return false;
    const ndir = getDir(onWall, user);
    if (!CARDINALS.includes(ndir)) return false;
    const T = here;
    const A = T.area;
    if (!T.isType("/turf/open/floor")) {
      user.toChat(`<span class='warning'>You cannot place ${e(this.name)} on this spot!</span>`);
      return false;
    }
    if (A.alwaysUnpowered) {
      user.toChat(`<span class='warning'>You cannot place ${e(this.name)} in this area!</span>`);
      return false;
    }
    if (gotwallitem(T, ndir, this.inverse * 2)) {
      user.toChat("<span class='warning'>There's already an item on this wall!</span>");
      return false;
    }
    return true;
  }

  /** attach(): build the result on the user's tile */
  attach(onWall: Turf, user: Mob) {
    const result = this.resultPath;
    if (result && typeExists(result)) {
      this.playSound("sound/machines/click.ogg", 75, true);
      user.visibleMessage(`${e(user.name)} attaches ${e(this.name)} to the wall.`, `<span class='notice'>You attach ${e(this.name)} to the wall.</span>`, "<span class='italics'>You hear clicking.</span>");
      let ndir = getDir(onWall, user);
      if (this.inverse) ndir = turn180(ndir);
      const O = world.spawn(result, user.getTurf(), { dir: ndir, building: true });
      if (this.pixelShift) {
        if (ndir === 1) O.pixelY = this.pixelShift;
        else if (ndir === 2) O.pixelY = -this.pixelShift;
        else if (ndir === 4) O.pixelX = this.pixelShift;
        else if (ndir === 8) O.pixelX = -this.pixelShift;
      }
      this.afterAttach(O);
    }
    if (user.isHolding(this)) user.unequip(this, true);
    this.qdel();
  }

  /** after_attach() */
  afterAttach(O: Atom) {
    transferFingerprints(this, O);
  }

  /** A frame on a wall you're next to (the wall's try_wallmount()) */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isTurf() || !target.isType("/turf/closed/wall")) return;
    if (this.tryBuild(target as Turf, user)) this.attach(target as Turf, user);
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    super.attackBy(W, user, params);
    // For camera-building borgs: the wall in front of them
    if (W.isTool("screwdriver")) {
      const T = user.getTurf()?.getStep(user.dir);
      if (T?.isType("/turf/closed/wall") && this.tryBuild(T, user)) this.attach(T, user);
    }
    const materials = (this.materials ?? {}) as Record<string, number>;
    const metalAmt = Math.round((materials["/datum/material/iron"] ?? 0) / MINERAL_MATERIAL_AMOUNT);
    const glassAmt = Math.round((materials["/datum/material/glass"] ?? 0) / MINERAL_MATERIAL_AMOUNT);
    if (W.isTool("wrench") && (metalAmt || glassAmt)) {
      user.toChat(`<span class='notice'>You dismantle ${e(this.name)}.</span>`);
      const T = this.getTurf();
      if (metalAmt) spawnStack("/obj/item/stack/sheet/metal", T, metalAmt);
      if (glassAmt) spawnStack("/obj/item/stack/sheet/glass", T, glassAmt);
      this.qdel();
    }
    return true;
  }
}

/** /obj/item/wallframe/apc: one APC per area, and only where power is needed */
export class ApcFrame extends Wallframe {
  override type = "/obj/item/wallframe/apc";
  override tryBuild(onWall: Turf, user: Mob) {
    if (!super.tryBuild(onWall, user)) return false;
    // The user is not where it needs to be: check the wall's area
    const T = onWall;
    const A = T.area;
    if (A.apc && !(A.apc as Atom).destroyed) {
      user.toChat("<span class='warning'>This area already has an APC!</span>");
      return false;
    }
    if (!A.requiresPower) {
      user.toChat(`<span class='warning'>You cannot place ${e(this.name)} in this area!</span>`);
      return false;
    }
    for (const E of [...T.contents]) {
      if (!E.isType("/obj/machinery/power/terminal")) continue;
      if ((E as Atom & { master?: unknown }).master) {
        user.toChat("<span class='warning'>There is another network terminal here!</span>");
        return false;
      }
      spawnStack("/obj/item/stack/cable_coil", T, 10);
      user.toChat("<span class='notice'>You cut the cables and disassemble the unused power terminal.</span>");
      E.qdel();
    }
    return true;
  }
}

/** /obj/item/wallframe/light_fixture: not in areas without dynamic lighting */
export class LightFixtureFrame extends Wallframe {
  override type = "/obj/item/wallframe/light_fixture";
  override tryBuild(onWall: Turf, user: Mob) {
    if (!super.tryBuild(onWall, user)) return false;
    const A = user.getTurf()?.area;
    if (!A?.dynamicLighting) {
      user.toChat(`<span class='warning'>You cannot place ${e(this.name)} in this area!</span>`);
      return false;
    }
    return true;
  }
}

function spawnStack(path: string, loc: Atom | null, n: number) {
  const s = world.spawn<Stack>(path, loc);
  s.amount = n;
  s.updateIcon();
  return s;
}

registerType("/obj/item/wallframe", Wallframe);
registerType("/obj/item/wallframe/apc", ApcFrame);
registerType("/obj/item/wallframe/light_fixture", LightFixtureFrame);
