// in-game windows (our tgui). NO extra browser windows, everything is a draggable resizable
// panel inside the game page. An atom that wants a window implements UIHost
import type { Player } from "../net/player";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";

/** A link in a server-built page that sends an action back */
export const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${escapeHtml(JSON.stringify(params))}'${extra}>${label}</a>`;

/** The tgui states a host can be used in besides the default one */
export enum UIState {
  Default,
  /** observer_state: only ghosts may use it */
  Observer,
}

export interface UIHost {
  /** The client side window component, like "airlock" or "vendor" or "generic" */
  uiKind: string;
  uiTitle?(user: Mob): string;
  uiSize?: [number, number];
  uiData(user: Mob): unknown;
  /** return true if something changed and the window should refresh */
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | void | Promise<boolean | void>;
  /** ui_interact(): they opened the window or did something in it. uiData() also runs every second while the window's
   *  open, so a sound the console makes when it's used belongs here */
  uiInteracted?(user: Mob): void;
  /** Can this user keep the window open (range checks). Default: adjacent or holding */
  uiCanUse?(user: Mob): boolean;
  /** ui.set_autoupdate(): false to refresh only when the user acts in it */
  uiAutoUpdate?(user: Mob): boolean;
  uiState?: UIState;
}

interface Open {
  id: string;
  host: (Atom & UIHost) | null;
  lastJson: string;
  /** The window component it was opened as: a host that changes its kind (a computer switching programs) reopens */
  kind?: string;
}

const openByPlayer = new WeakMap<Player, Map<string, Open>>();
const playersWithUI = new Set<Player>();

/** player-level windows that aren't tied to an atom (prefs, polls, admin panels) */
const globalHandlers = new Map<string, (p: Player, action: string, params: Record<string, unknown>) => void | Promise<void>>();
export function registerUI(id: string, fn: (p: Player, action: string, params: Record<string, unknown>) => void | Promise<void>) {
  globalHandlers.set(id, fn);
}

/** A host may have a second window of its own (its wiring panel), told apart by uiWindowKey */
function windowId(host: Atom) {
  const key = (host as Atom & { uiWindowKey?: string }).uiWindowKey;
  return key ? `atom-${host.id}-${key}` : `atom-${host.id}`;
}

/** A ghost (not an admin ghost) watching a window: it can see everything in view but touch nothing */
export function isUIObserver(user: Mob) {
  return user.isType("/mob/dead") && !user.hasUnlimitedAccess();
}

/** Ghosts can look at any window whose machine is on their screen */
function observerCanView(user: Mob, host: Atom) {
  const t = host.getTurf();
  const eye = (user.eye ?? user).getTurf();
  if (!t || !eye || t.z !== eye.z) return false;
  const range = (user.client?.viewRange ?? 7) + 1;
  return Math.abs(t.x - eye.x) <= range && Math.abs(t.y - eye.y) <= range;
}

export function canUseUI(user: Mob, host: Atom & UIHost): boolean {
  if (host.destroyed || user.destroyed) return false;
  if (host.uiState === UIState.Observer) return user.isType("/mob/dead/observer");
  if (isUIObserver(user)) return observerCanView(user, host);
  if (host.uiCanUse) return host.uiCanUse(user);
  if (user.hasUnlimitedAccess() && (user.isType("/mob/living/silicon") || user.isType("/mob/dead"))) return true;
  if (user.isType("/mob/dead")) return false;
  if (user.incapacitated()) return false;
  return user.adjacent(host);
}

/** Open (or refresh) an atom's window for a user */
export function openUI(user: Mob, host: Atom & UIHost) {
  const p = user.client;
  if (!p || !canUseUI(user, host)) return false;
  const id = windowId(host);
  let data: unknown;
  try {
    data = host.uiData(user);
  } catch (err) {
    // Some windows are built around a living user (their ID, their hands); a ghost just doesn't get those
    if (isUIObserver(user)) return false;
    throw err;
  }
  const json = JSON.stringify(data);
  let map = openByPlayer.get(p);
  if (!map) {
    map = new Map();
    openByPlayer.set(p, map);
  }
  map.set(id, { id, host, lastJson: json, kind: host.uiKind });
  playersWithUI.add(p);
  const readOnly = (host.uiState !== UIState.Observer && isUIObserver(user)) || undefined;
  p.openWindow({ id, kind: host.uiKind, title: host.uiTitle?.(user) ?? host.name, width: host.uiSize?.[0], height: host.uiSize?.[1], data, readOnly });
  host.uiInteracted?.(user);
  return true;
}

/** Push fresh data to everyone looking at this host right now */
export function updateUIs(host: Atom & UIHost) {
  const id = windowId(host);
  for (const p of playersWithUI) {
    const o = openByPlayer.get(p)?.get(id);
    if (!o || !p.mob) continue;
    if (o.kind !== host.uiKind) {
      openUI(p.mob, host);
      continue;
    }
    let data: unknown;
    try {
      data = host.uiData(p.mob);
    } catch {
      continue;
    }
    const json = JSON.stringify(data);
    if (json !== o.lastJson) {
      o.lastJson = json;
      p.updateWindow(id, data);
    }
  }
}

export function closeUI(p: Player, id: string) {
  openByPlayer.get(p)?.delete(id);
  world.events.emit("uiClosed", p, id);
}

/** Close one user's window on this host (a page's own Close link) */
export function closeUIFor(user: Mob, host: Atom) {
  const p = user.client;
  if (!p) return;
  const id = windowId(host);
  openByPlayer.get(p)?.delete(id);
  p.closeWindow(id);
}

export function closeAllFor(host: Atom) {
  const id = windowId(host);
  for (const p of playersWithUI) {
    if (openByPlayer.get(p)?.delete(id)) p.closeWindow(id);
  }
}

export async function handleUIAction(p: Player, id: string, action: string, params: Record<string, unknown>) {
  const g = globalHandlers.get(id.split(":")[0]);
  if (g) {
    await g(p, action, params);
    return;
  }
  const o = openByPlayer.get(p)?.get(id);
  const mob = p.mob;
  if (!o?.host || !mob) return;
  // Ghosts only watch, unless it's theirs to use
  if (isUIObserver(mob) && o.host.uiState !== UIState.Observer) return;
  if (!canUseUI(mob, o.host)) {
    closeUI(p, id);
    p.closeWindow(id);
    return;
  }
  const changed = await o.host.uiAct(mob, action, params);
  if (changed === false) return;
  updateUIs(o.host);
  if (openByPlayer.get(p)?.has(id)) o.host.uiInteracted?.(mob);
}

/** Every 0.9 seconds: refresh open windows and close the ones you walked away from */
class UISubsystem extends Subsystem {
  override name = "tgui";
  override wait = 900;
  override priority = 900;
  override fire() {
    for (const p of [...playersWithUI]) {
      const map = openByPlayer.get(p);
      if (!map || !map.size || !p.connected) {
        playersWithUI.delete(p);
        continue;
      }
      for (const o of [...map.values()]) {
        if (!o.host) continue;
        if (!p.mob || !canUseUI(p.mob, o.host)) {
          map.delete(o.id);
          p.closeWindow(o.id);
          continue;
        }
        if (o.kind !== undefined && o.kind !== o.host.uiKind) {
          openUI(p.mob, o.host);
          continue;
        }
        if (o.host.uiAutoUpdate?.(p.mob) === false) continue;
        let data: unknown;
        try {
          data = o.host.uiData(p.mob);
        } catch (err) {
          if (isUIObserver(p.mob)) continue;
          throw err;
        }
        const json = JSON.stringify(data);
        if (json !== o.lastJson) {
          o.lastJson = json;
          p.updateWindow(o.id, data);
        }
      }
    }
  }
}
export const SSui = Master.add(new UISubsystem());
void world;
