// BYOND's browse() popups with their Topic() links: `user << browse(html, "window=name")` opens (or replaces) the
// named window, send_byjax() swaps one element of an open page in place (js_byjax's replaceContent), and the
// page's `?src=[REF(x)];key=value` links come back to x's Topic() with that href_list. onclose() is the close button.
import type { Atom } from "../engine/atom";
import { refused } from "./refusals";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { world } from "../engine/world";
import { registerUI } from "./ui";
import type { Player } from "../net/player";

/** What a page's links lead back to: its Topic(href, href_list), run as usr */
export interface Topicable {
  topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void>;
}

/** The script a page runs after it loads */
export interface BrowseScript {
  /** js_dropdowns' dropdowns() on load */
  dropdowns?: boolean;
  /** A Topic sent back every second (the exosuit pages' SSticker()) */
  tick?: { src: Atom; params: Record<string, string | number> };
  /** The H.O.N.K.'s page: random colours every second */
  randColours?: boolean;
}

const UI_ID = "byond";
const windowId = (name: string) => `${UI_ID}:${name}`;
/** The windows each player has open, by name, each with the ids of the objects its page's links lead to */
const openWindows = new WeakMap<Player, Map<string, Set<number>>>();

/** What href() writes at the start of a link, up to the object's id. A player's own text can't contain it: escapeHtml()
 *  makes their ' into &#39;, so a message that says "src":1234 links nothing */
const LINK = /data-act='topic' data-p='\{&quot;src&quot;:(\d+)[,}]/g;
/** The objects a page's links name as their src */
export function linksIn(html: string): number[] {
  return [...html.matchAll(LINK)].map((m) => Number(m[1]));
}
function linkedIn(html: string, into: Set<number>) {
  for (const id of linksIn(html)) into.add(id);
}

/** `?src=[REF(src)];key=value;...`: the href attributes of a link to src's Topic() */
export function href(src: Atom, params: Record<string, string | number>): string {
  return `href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify({ src: src.id, ...params }))}'`;
}

/** The objects whose links a mob was sent in chat */
const chatLinks = new WeakMap<Mob, Set<number>>();
/** href() for a link sent to the user's chat instead of a page */
export function chatHref(user: Mob, src: Atom, params: Record<string, string | number>): string {
  let linked = chatLinks.get(user);
  if (!linked) {
    linked = new Set();
    chatLinks.set(user, linked);
  }
  linked.add(src.id);
  return href(src, params);
}

/** `user << browse(html, "window=name")` with the size and title it asked for, or browse(null) to close it */
export function browse(user: Mob | null | undefined, html: string | null, name: string, opts: { title?: string; width?: number; height?: number; script?: BrowseScript } = {}) {
  const p = user?.client;
  if (!p) return;
  if (html === null) {
    closeBrowse(user, name);
    return;
  }
  let open = openWindows.get(p);
  if (!open) {
    open = new Map();
    openWindows.set(p, open);
  }
  const script = opts.script;
  const linked = new Set<number>();
  linkedIn(html, linked);
  if (script?.tick) linked.add(script.tick.src.id);
  open.set(name, linked);
  const tick = script?.tick ? { act: "topic", p: { src: script.tick.src.id, ...script.tick.params }, randColours: script.randColours } : undefined;
  p.openWindow({ id: windowId(name), kind: UI_ID, title: opts.title ?? pageTitle(html) ?? name, width: opts.width, height: opts.height, data: { html, dropdowns: script?.dropdowns, tick } });
}

/** browse(null, "window=name") */
export function closeBrowse(user: Mob | null | undefined, name: string) {
  const p = user?.client;
  if (!p) return;
  openWindows.get(p)?.delete(name);
  p.closeWindow(windowId(name));
}

/** send_byjax(): replace the contents of one element of the user's open page. `control` is "window.browser" */
export function sendByjax(user: Mob | null | undefined, control: string, id: string, html: string | null | undefined, callback?: string) {
  const p = user?.client;
  if (!p) return;
  const name = control.replace(/\.browser$/, "");
  const linked = openWindows.get(p)?.get(name);
  if (!linked) return;
  if (html) linkedIn(html, linked);
  p.updateWindow(windowId(name), { byjax: { id, html: html ?? "", callback } });
}

/** The <title> the page gives itself */
function pageTitle(html: string) {
  const m = /<title>([\s\S]*?)<\/title>/i.exec(html);
  return m ? m[1].replace(/<[^>]*>/g, "") : null;
}

/** Handlers for a window's close button (onclose()): Topic(close=1) to whatever the page asked */
const onCloseHandlers = new WeakMap<Player, Map<string, Atom>>();
/** onclose(user, name): closing the window sends its src a Topic with close=1 */
export function onclose(user: Mob, name: string, src: Atom) {
  const p = user.client;
  if (!p) return;
  let map = onCloseHandlers.get(p);
  if (!map) {
    map = new Map();
    onCloseHandlers.set(p, map);
  }
  map.set(name, src);
}

function isTopicable(a: unknown): a is Atom & Topicable {
  return !!a && typeof (a as Partial<Topicable>).topic === "function";
}

/** Whether one of the player's open pages, or a chat message sent to their mob, has a link to this object: a Topic can only come from a link the server sent */
function linkedFromOpenPage(p: Player, id: number) {
  if (p.mob && chatLinks.get(p.mob)?.has(id)) return true;
  const open = openWindows.get(p);
  if (!open) return false;
  for (const linked of open.values()) if (linked.has(id)) return true;
  return false;
}

/**
 * What every Topic() from a page needs before the object hears of it: a user who can act, and who is the object,
 * holds it, sits inside what holds it (an exosuit's pilot and its equipment) or stands next to it
 */
export function topicInReach(usr: Mob, src: Atom): boolean {
  if (usr.destroyed || usr.incapacitated()) return false;
  for (let holder: Atom | null = src; holder && !holder.isTurf(); holder = holder.loc) if (holder === usr || holder === usr.loc) return true;
  return !!src.loc?.isTurf() && usr.adjacent(src);
}

registerUI(UI_ID, async (p, action, params) => {
  const usr = p.mob;
  if (!usr || action !== "topic") return;
  const id = Number(params.src);
  if (!linkedFromOpenPage(p, id)) {
    refused(p, "topics on objects no page of theirs links to");
    return;
  }
  const src = world.get(id);
  if (!isTopicable(src) || src.destroyed) return;
  if (!topicInReach(usr, src)) {
    refused(p, "topics on objects out of reach");
    return;
  }
  const hrefList: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (k !== "src") hrefList[k] = String(v);
  await src.topic(usr, hrefList);
});

world.events.on("uiClosed", (p: Player, id: string) => {
  if (!id.startsWith(`${UI_ID}:`)) return;
  const name = id.slice(UI_ID.length + 1);
  openWindows.get(p)?.delete(name);
  const src = onCloseHandlers.get(p)?.get(name);
  if (!src) return;
  onCloseHandlers.get(p)!.delete(name);
  if (p.mob && isTopicable(src) && !src.destroyed) void src.topic(p.mob, { close: "1" });
});
