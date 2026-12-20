// Clicking on stuff. The dispatch is _onclick/click.dm's /atom/Click() and DblClick(): the mob's ClickOn() and
// DblClickOn() (engine/mob.ts, overridden per mob) do the rest.
//
// left click    = use what's in your hand on it (or your hand)
// shift click   = examine
// ctrl click    = pull
// alt click     = alt action / look at tile contents
// middle click  = changeling stings (and drones swap hands), shift+middle = point
// right click   = context menu (client side) -> sends a verb
import type { Atom } from "../engine/atom";
import { refused } from "./refusals";
import { Storage } from "./items/storage";
import { Mob, type ClickParams } from "../engine/mob";
import { Item } from "../engine/item";
import { globalProc } from "../engine/datum";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { atan2Byond, modulus } from "./combat/projectile_points";
import { Observer } from "./mobs/observer";

/** Click() and DblClick(): COMSIG_CLICK, then the mob's ClickOn() or DblClickOn() */
export function clickOn(mob: Mob, target: Atom, params: ClickParams) {
  // Clicking stuff we can't even see is how wallhacks work. No
  if (!canSeeForClick(mob, target)) {
    refused(mob.client, "clicks on something out of sight");
    return;
  }
  // remote consoles (the xenobiology camera console) get every click first, modifiers included
  if ((mob.eye as { remoteMove?: unknown } | null)?.remoteMove) {
    const pre = { handled: false };
    world.events.emit("remoteClick", mob, target, params, pre);
    if (pre.handled) return;
  }
  world.events.emit("atomClick", target, mob, params);
  if (params.dbl) mob.dblClickOn(target, params);
  else mob.clickOn(target, params);
}

/** client/MouseDown(): the press over the map goes to the active item that takes it, which may click for as long as it's held */
export function clientMouseDown(p: Player, object: Atom | null, params: Record<string, number>) {
  const mob = p.mob;
  if (!mob) return;
  const delay = object ? mob.canMobAutoclick(object, params) : 0;
  if (object && delay) {
    const held = { object, params };
    p.selectedTarget = held;
    const click = () => {
      if (p.selectedTarget !== held || p.mob !== mob || held.object.destroyed) return;
      const { px = 16, py = 16, sx, sy } = held.params;
      clickOn(mob, held.object, { button: "left", shift: false, ctrl: false, alt: false, px, py, sx, sy });
      globalProc.addTimer(click, delay);
    };
    click();
  }
  p.activeMousedownItem = mob.canMobMousedown(object, params);
  p.activeMousedownItem?.onMouseDown(object, params, mob);
}
/** client/MouseUp() */
export function clientMouseUp(p: Player, object: Atom | null, params: Record<string, number>) {
  const mob = p.mob;
  p.selectedTarget = null;
  if (p.activeMousedownItem && mob) {
    p.activeMousedownItem.onMouseUp(object, params, mob);
    p.activeMousedownItem = null;
  }
}
/** client/MouseDrag(): mouseParams and mouseObject follow the mouse, and the active item is told */
export function clientMouseDrag(p: Player, overObject: Atom | null, params: Record<string, number>) {
  p.mouseParams = params;
  p.mouseObject = overObject;
  if (p.selectedTarget && overObject) {
    p.selectedTarget.object = overObject;
    p.selectedTarget.params = params;
  }
  const mob = p.mob;
  if (p.activeMousedownItem && mob) p.activeMousedownItem.onMouseDrag(overObject, params, mob);
}

/** mouse_angle_from_client(): the BYOND angle from the eye's place on the screen to the mouse */
export function mouseAngleFromClient(p: Player): number | null {
  const m = p.mouseParams;
  if (!m || !Number.isFinite(m.sx) || !Number.isFinite(m.sy)) return null;
  return modulus(atan2Byond(m.sy, m.sx), 360);
}

/** Whether the target is in the storage the mob is looking into */
const inOpenStorage = (mob: Mob, target: Atom) => mob.viewingStorage instanceof Storage && target.loc === mob.viewingStorage.realLocation();

/** Byond only lets you click what's on your screen. We check view too so people can't click stuff behind walls */
export function canSeeForClick(mob: Mob, target: Atom) {
  if (target.holds(mob) || mob.holds(target) || target === mob) return true;
  // Laid out on the screen in an open bag, wherever the bag keeps its things (a blue paradox bag shares another's)
  if (inOpenStorage(mob, target)) return true;
  const t = target.getTurf();
  const eye = (mob.eye ?? mob).getTurf();
  // Seen through a picture-in-picture window
  if (t && mob.client?.onScreen(target) && [...mob.client.pictures].some((P) => P.shows(t))) return true;
  if (!t || !eye || t.z !== eye.z) return false;
  const range = (mob.client?.viewRange ?? 7) + 1;
  if (Math.abs(t.x - eye.x) > range || Math.abs(t.y - eye.y) > range) return false;
  if (mob instanceof Observer) return true;
  // What's on your map can be clicked (the server only sends what you see); otherwise the target needs to be on a
  // turf in view (you can click walls themselves though)
  if (mob.client?.onScreen?.(target)) return true;
  if (Math.abs(t.x - eye.x) <= 1 && Math.abs(t.y - eye.y) <= 1) return true;
  const mask = world.visibleMask(eye.x, eye.y, eye.z, range, range);
  return mask[(eye.y - t.y + range) * (range * 2 + 1) + (t.x - eye.x + range)] === 1;
}

/**
 * Whether the mob has this atom before its eyes, for the verbs that take an atom by id (examine, the right-click menu,
 * pointing): in view as a click needs, and on the map, on the mob's own person, in the bag it has open, or worn or
 * held by someone it can see. What sits inside another's bag or a closed locker is not
 */
export function canSeeAtom(mob: Mob, target: Atom): boolean {
  if (!canSeeForClick(mob, target)) return false;
  if (mob instanceof Observer || target === mob || target.isTurf()) return true;
  const loc = target.loc;
  if (!loc || loc.isTurf() || mob.holds(target) || target.holds(mob)) return true;
  if (mob.client?.onScreen(target) || inOpenStorage(mob, target)) return true;
  return loc instanceof Mob;
}

/** Drag and drop: dragging stuff onto you (pick up), onto tables, onto hud slots, mobs into machines */
export function dragDrop(mob: Mob, from: Atom, to: Atom | null, slot?: string) {
  // A ghost is dead, so incapacitated below. observer/MouseDrop() comes first: a ghost dragged by an admin ghost onto
  // a mob (cmd_ghost_drag()). A ghost's drag does nothing else, and nor does one on the web admin panel's map
  if (mob instanceof Observer || mob.isType("/mob/dead/observer")) {
    if (to && from instanceof Observer) world.events.emit("ghostDrag", from, to, mob);
    return;
  }
  // Held in an aggressive grab you can still drag yourself onto your captor (the piggyback ride)
  if (mob.incapacitated(false, true)) return;
  if (slot && from instanceof Item) {
    (mob as any).equipFromDrag?.(from, slot);
    return;
  }
  if (!to) return;
  // A dragged bag decides first (the storage component's COMPONENT_NO_MOUSEDROP): it opens or empties
  if (from instanceof Storage && from.mouseDragTo(to, mob)) return;
  if ((to as any).mouseDrop?.(from, mob)) return;
  if ((from as any).mouseDragTo?.(to, mob)) return;
  // Modules that add drag behaviour to things they don't own (folding chairs up)
  const out = { handled: false };
  world.events.emit("mouseDropOnto", from, to, mob, out);
  if (out.handled) return;
  // mob/MouseDrop_T(): someone else dragged onto a mob shows us their inventory (atom/MouseDrop() wants both next to us)
  if (to instanceof Mob && from instanceof Mob && from !== mob && from.adjacent(mob) && to.adjacent(mob)) {
    from.showInv(mob);
    return;
  }
  // Dragging an item onto yourself picks it up
  if (to === mob && from instanceof Item && mob.adjacent(from) && !from.anchored) {
    mob.putInActiveHand(from);
  }
}
