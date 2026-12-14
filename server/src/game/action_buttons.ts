// _onclick/hud/action_button.dm: action buttons that can be dragged about the screen, swapped, locked where they are and
// put back, and the toggle that hides them all
import type { Player } from "../net/player";
import { Observer } from "./mobs/observer";
import type { Mob, MobAction } from "../engine/mob";
import { escapeHtml as e } from "../engine/atom";

/** Click modifiers from the client */
interface Mods {
  button?: unknown;
  shift?: unknown;
  ctrl?: unknown;
  alt?: unknown;
}

/** A screen_loc of a drop as the client works it out: "x:px,y:py" with the 16 pixel x_off and y_off taken off */
const DROP_LOC = /^\d+:-?\d+,\d+:-?\d+$/;

/** can_use(): a button's own owner, or a ghost not watching someone else's screen */
function canUse(user: Mob, B: MobAction | null): boolean {
  if (B) return user.actions.includes(B);
  if (user instanceof Observer) return !user.observeTarget;
  return true;
}

const lockedWarning = (name: string) => `<span class='warning'>Action button "${e(name)}" is locked, unlock it first.</span>`;

/** Ctrl-click: lock or unlock it where it is, and (un)remember the place */
function toggleLock(p: Player, B: { locked?: boolean; moved?: string | null }, name: string, id: number | undefined) {
  B.locked = !B.locked;
  p.toChat(`<span class='notice'>Action button "${e(name)}" ${B.locked ? "" : "un"}locked.</span>`);
  if (!id) return;
  const key = `${name}_${id}`;
  if (B.locked && B.moved) p.prefs.actionButtonsScreenLocs[key] = B.moved;
  else delete p.prefs.actionButtonsScreenLocs[key];
}

/** /obj/screen/movable/action_button/Click() */
export function actionButtonClick(p: Player, user: Mob, id: string, mods: Mods) {
  // The client's own screen objects (build mode's buttons)
  const S = p.screen.get(id);
  if (S) return S.click(p, mods);
  const B = user.actions.find((a) => a.id === id);
  // The blob's and blobbernaut's screen objects click straight through
  if (!B) return user.useAction(id);
  if (!canUse(user, B)) return;
  if (mods.shift) {
    if (B.locked) return p.toChat(lockedWarning(B.name));
    B.moved = null;
    user.updateHud(); // redraw buttons that are no longer considered "moved"
    return;
  }
  if (mods.ctrl) return toggleLock(p, B, B.name, B.buttonId);
  user.useAction(id);
}

/** /obj/screen/movable/action_button/MouseDrop(): onto another button they swap places in the bar; anywhere else it stays */
export function actionButtonDrop(p: Player, user: Mob, id: string, overId: string | null, loc: string | null) {
  const B = user.actions.find((a) => a.id === id);
  if (!B || !canUse(user, B)) return;
  const over = overId ? user.actions.find((a) => a.id === overId) : null;
  if (over) {
    if (B.locked) return p.toChat(lockedWarning(B.name));
    const actions = [...user.actions];
    const i = actions.indexOf(B);
    const j = actions.indexOf(over);
    [actions[i], actions[j]] = [actions[j], actions[i]];
    user.actions = actions;
    B.moved = null;
    over.moved = null;
    user.updateHud();
    return;
  }
  // /obj/screen/movable/MouseDrop(): no! I am locked! begone!
  if (B.locked || !loc || !DROP_LOC.test(loc)) return;
  B.moved = loc;
  user.updateHud();
}

/** /obj/screen/movable/action_button/hide_toggle/Click() */
export function hideToggleClick(p: Player, user: Mob, mods: Mods) {
  if (!canUse(user, null)) return;
  const T = user.hideToggle();
  const name = user.actionButtonsHidden ? "Show Buttons" : "Hide Buttons";
  if (mods.shift) {
    if (T.locked) return p.toChat(lockedWarning(name));
    T.moved = null;
    user.updateHud();
    return;
  }
  // The toggle has no id, so where it's locked isn't remembered
  if (mods.ctrl) return toggleLock(p, T, name, undefined);
  if (mods.alt) {
    for (const B of user.actions) {
      B.moved = null;
      if (B.buttonId) delete p.prefs.actionButtonsScreenLocs[`${B.name}_${B.buttonId}`];
      B.locked = p.prefs.buttonsLocked;
    }
    T.locked = p.prefs.buttonsLocked;
    T.moved = null;
    user.updateHud();
    p.toChat("<span class='notice'>Action button positions have been reset.</span>");
    return;
  }
  user.actionButtonsHidden = !user.actionButtonsHidden;
  user.updateHud();
}

/** The toggle dragged somewhere: /obj/screen/movable/MouseDrop() */
export function hideToggleDrop(user: Mob, loc: string | null) {
  const T = user.hideToggle();
  if (T.locked || !loc || !DROP_LOC.test(loc)) return;
  T.moved = loc;
  user.updateHud();
}
