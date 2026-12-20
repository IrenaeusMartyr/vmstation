// BYOND input(): ask a player to pick from a list, type some text, or enter a number, and wait for the answer.
// Each mob has at most one question open at a time; asking again (or a new round) cancels the old one with null.
import { world } from "../engine/world";
import { refused } from "./refusals";
import type { Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { registerUI } from "./ui";
import type { Atom } from "../engine/atom";
import { showRadialMenu, type RadialChoice, type RadialOptions } from "./radial";
import { Movable } from "../engine/movable";
import { Obj } from "../engine/obj";
import { TimerFlag, deltimer, globalProc } from "../engine/datum";

/** Who is asked: a mob's player, or a player still in the lobby (the original's new_player mob) */
type Asked = Mob | Player;

const clientOf = (user: Asked): Player | null => ("openWindow" in user ? user : user.client);

const pendingChoices = new Map<Asked, (v: string | null) => void>();

/** A file comes in pieces no longer than this, before the answer that says it is whole; none may be larger in all */
const FILE_PIECE = 32768;
const MAX_FILE = 16 * 1024 * 1024;
const pendingFiles = new Map<Asked, (piece: string, name: string) => void>();

/** The alert() window: wide enough for its message, and as tall as that takes */
const ALERT_WIDTH = 380;
const ALERT_LINE = 55;
const alertHeight = (message: string) => Math.min(500, 110 + 18 * message.split("\n").reduce((lines, l) => lines + Math.max(1, Math.ceil(l.length / ALERT_LINE)), 0));

/** Replaceable, so tests can answer for the player */
/** A colour as six hex digits, which the picker needs: #abc is #aabbcc, and anything else is black */
function longHex(c: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return "#000000";
  const h = m[1].length === 3 ? [...m[1]].map((d) => d + d).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

export const prompts = {
  /** input() as anything in list, or, given its title and message, an alert() with the options as its buttons */
  choose: (user: Asked, title: string, options: string[], alert?: { title: string; message: string }): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      // the answer is one of the options or it is no answer: the client can send any string
      pendingChoices.set(user, (v) => {
        if (v !== null && !options.includes(v)) refused(p, "answers that were not among a prompt's options");
        resolve(v !== null && options.includes(v) ? v : null);
      });
      if (alert) p.openWindow({ id: "alert:inputprompt", kind: "alert", title: alert.title, width: ALERT_WIDTH, height: alertHeight(alert.message), data: { ui: "inputprompt", action: "pick", arg: "v", message: alert.message, buttons: options } });
      else p.openWindow({ id: "picker:inputprompt", kind: "picker", title, width: 320, height: 300, data: { ui: "inputprompt", action: "pick", arg: "v", options: options.map((o) => ({ id: o, name: o })) } });
    });
  },
  /** input() as text, with the default it starts with */
  text: (user: Asked, title: string, prompt: string, max: number, value = ""): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      // max_length is the server's to keep: the input box's own limit is only a courtesy
      pendingChoices.set(user, (v) => resolve(v === null ? null : v.slice(0, Math.max(0, max))));
      p.openWindow({ id: "textinput:inputprompt", kind: "textinput", title, width: 360, height: 200, data: { ui: "inputprompt", action: "text", arg: "v", prompt, maxLength: max, value } });
    });
  },
  /** input() as num|null: a typed number, or null if cancelled or not a number */
  num: async (user: Asked, title: string, prompt: string, value?: number): Promise<number | null> => {
    const t = await prompts.text(user, title, prompt, 32, value === undefined ? "" : String(value));
    if (t === null || t.trim() === "") return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  },
  /** input() as color|null: a hex colour, or null if cancelled or not a colour */
  colour: async (user: Asked, title: string, prompt: string, value = ""): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return null;
    pendingChoices.get(user)?.(null);
    // BYOND's colour picker: a swatch to pick from, beside the hex code to type
    const raw = (
      await new Promise<string | null>((resolve) => {
        pendingChoices.set(user, (v) => resolve(v === null ? null : v.slice(0, 7)));
        p.openWindow({ id: "colorinput:inputprompt", kind: "colorinput", title, width: 300, height: 170, data: { ui: "inputprompt", action: "text", arg: "v", prompt, value: longHex(value) } });
      })
    )?.trim();
    if (!raw || !/^#?[0-9a-f]{6}$/i.test(raw)) return null;
    return raw.startsWith("#") ? raw : `#${raw}`;
  },
  /** show_radial_menu(): a ring of choices around an atom; the key of the one picked, or null */
  radial: (user: Mob, anchor: Atom, choices: RadialChoice[], opts?: RadialOptions): Promise<string | null> => showRadialMenu(user, anchor, choices, opts),
  /** input() as file: the name and text of a file the player picks, or null */
  file: (user: Asked, title: string, prompt: string): Promise<{ name: string; text: string } | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      let name = "";
      const pieces: string[] = [];
      pendingFiles.set(user, (piece, of) => {
        name = of;
        pieces.push(piece);
        if (pieces.length * FILE_PIECE <= MAX_FILE) return;
        pendingFiles.delete(user);
        pendingChoices.delete(user);
        p.toChat("<span class='warning'>That file is too large.</span>");
        resolve(null);
      });
      pendingChoices.set(user, (v) => {
        pendingFiles.delete(user);
        resolve(v === null ? null : { name, text: pieces.join("") });
      });
      p.openWindow({ id: "fileinput:inputprompt", kind: "fileinput", title, width: 360, height: 160, data: { ui: "inputprompt", action: "file", arg: "v", prompt } });
    });
  },
  /** alert(): a question with a few buttons; null if dismissed */
  alert: (user: Asked, prompt: string, title: string, buttons: string[]): Promise<string | null> => prompts.choose(user, title ? `${title}: ${prompt}` : prompt, buttons, { title, message: prompt }),
  /** askuser(): a question in a window of its own, beside whatever else is being asked; the button pressed, or null if
   * it was closed or the time (in milliseconds) ran out */
  askuser: (user: Asked, message: string, title: string, buttons: string[], timeout = 600000): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    const key = `askuser:${++pickerCount}`;
    return new Promise((resolve) => {
      const expiry = timeout ? globalProc.addTimer(() => answerAlert(key, null), timeout, TimerFlag.Stoppable) : null;
      openAlerts.set(key, { player: p, buttons, resolve: (v) => (deltimer(expiry), resolve(v)) });
      const link = (i: number, style: string) => `<a style="font-size:large;${style}" href="#" data-action="ui" data-ui="askuser" data-act="button" data-key="${key}" data-button="${i}">${buttons[i]}</a>`;
      const links = [link(0, `float:${buttons[1] ? "left" : "right"}`), buttons[1] && link(1, buttons[2] ? "" : "float:right"), buttons[2] && link(2, "float:right")];
      p.openWindow({ id: key, kind: "byond", title, width: 350, height: 150, data: { html: `<center><b>${message}</b></center><br /><div style="text-align:center">${links.filter(Boolean).join("")}</div>` } });
    });
  },
  /** presentpicker(): the listpicker's switches; the button pressed (1 to 3) and the names switched on, or null if closed */
  picker: (user: Asked, title: string, values: PickerValue[], buttons: string[], width: number, height: number, slidecolor?: string): Promise<PickerResult | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    const key = `listpicker:${++pickerCount}`;
    return new Promise((resolve) => {
      openPickers.set(key, { player: p, resolve });
      p.openWindow({ id: key, kind: "byond", title, width, height, data: { html: listpickerHtml(key, values, buttons, slidecolor) } });
    });
  },
  /** input_bitfield(): a switch per flag, those not in allowedEdit locked; the flags switched on, or null if cancelled */
  bitfield: async (user: Asked, title: string, bitfield: Record<string, number>, current: number, width = 350, height = 350, slidecolor?: string, allowedEdit: number | null = null): Promise<number | null> => {
    const values = Object.entries(bitfield).map(([name, value]) => ({ name, value, checked: !!(current & value), allowedEdit: allowedEdit === null || !!(allowedEdit & value) }));
    const result = await prompts.picker(user, title, values, ["Save", "Cancel"], width, height, slidecolor);
    // If the user pressed the cancel button
    if (!result || result.button === 2) return null;
    let out = 0;
    for (const flag of Object.keys(result.values)) if (Object.hasOwn(bitfield, flag)) out |= bitfield[flag];
    // a locked switch stays as it was, whatever the page sent back
    if (allowedEdit !== null) out = (out & allowedEdit) | (current & ~allowedEdit);
    return out;
  },
};

/** A listpicker switch */
export interface PickerValue {
  name: string;
  value: number;
  checked: boolean;
  allowedEdit: boolean;
}
export interface PickerResult {
  button: number;
  values: Record<string, string>;
}
let pickerCount = 0;
const openPickers = new Map<string, { player: Player; resolve: (r: PickerResult | null) => void }>();
const openAlerts = new Map<string, { player: Player; buttons: string[]; resolve: (v: string | null) => void }>();
/** The answer to an askuser() window, which closes */
function answerAlert(key: string, answer: string | null) {
  const open = openAlerts.get(key);
  if (!open) return;
  openAlerts.delete(key);
  open.player.closeWindow(key);
  open.resolve(answer);
}
registerUI("askuser", (p, _action, params) => {
  const key = String(params.key ?? "");
  const open = openAlerts.get(key);
  const answer = open?.buttons[Number(params.button)];
  if (open?.player === p && answer !== undefined) answerAlert(key, answer);
});
/** common.css's switches */
const LISTPICKER_CSS = `.switch { position: relative; display: inline-block; width: 50px; height: 26px; }
.switch input {display:none;}
.slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #383838; transition: .4s; }
.slider:before { position: absolute; content: ""; height: 18px; width: 18px; left: 4px; bottom: 4px; background-color: #98B0C3; transition: .4s; }
.slider.red:before { background-color: #d6858b; }
.slider.locked:before { background-color: #b4b4b4; }
input:checked + .slider { background-color: #40628a; }
input:checked + .slider.red { background-color: #a92621; }
input:checked + .slider.locked { background-color: #707070; }
input:checked + .slider:before { transform: translateX(24px); }
.switch span { display: inline-block; position: relative; width: 60px; margin-left: 60px; }
ul.sparse { padding-bottom:20px; }
.sparse li { margin-top: 2px; }`;
/** /datum/browser/modal/listpicker/New(): the switches a locked one can't be flipped, then the buttons */
function listpickerHtml(key: string, values: PickerValue[], buttons: string[], slidecolor?: string) {
  const out = [`<style>${LISTPICKER_CSS}</style><form><input type="hidden" name="src" value="${key}"><ul class="sparse">`];
  for (const i of values) {
    const divSlider = i.allowedEdit ? slidecolor : "locked";
    out.push(`<li>
						<label class="switch">
							<input type="checkbox" value="1" name="${i.name}"${i.checked ? " checked" : ""}${i.allowedEdit ? "" : " data-locked='1'"}>
								<div class="slider ${divSlider ?? ""}"></div>
									<span>${i.name}</span>
						</label>
						</li>`);
  }
  out.push(`</ul><div style="text-align:center">
		<button type="submit" name="button" value="1" style="font-size:large;float:${buttons[1] ? "left" : "right"}">${buttons[0]}</button>`);
  if (buttons[1]) out.push(`<button type="submit" name="button" value="2" style="font-size:large;${buttons[2] ? "" : "float:right"}">${buttons[1]}</button>`);
  if (buttons[2]) out.push(`<button type="submit" name="button" value="3" style="font-size:large;float:right">${buttons[2]}</button>`);
  out.push("</form></div>");
  return out.join("");
}
/** /datum/browser/modal/listpicker/Topic(): the button and every other field, then closed */
registerUI("listpicker", (p, _action, params) => {
  const key = String(params.src ?? "");
  const open = openPickers.get(key);
  if (!open || open.player !== p) return;
  openPickers.delete(key);
  const button = Number(params.button);
  const values: Record<string, string> = {};
  for (const [item, v] of Object.entries(params)) if (item !== "close" && item !== "button" && item !== "src") values[item] = String(v);
  p.closeWindow(key);
  open.resolve({ button: button >= 1 && button <= 3 ? button : 0, values });
});
world.events.on("uiClosed", (p: Player, id: string) => {
  if (openAlerts.get(id)?.player === p) answerAlert(id, null);
  const open = openPickers.get(id);
  if (!open || open.player !== p) return;
  openPickers.delete(id);
  open.resolve(null);
});

Obj.chooseSkin = (M, title, options) => prompts.choose(M, title, options);
/** An input() list of mobs, told apart by number where they share a name */
Movable.chooseBuckled = async (user, mobs) => {
  const byName = new Map<string, Mob>();
  for (const m of mobs) {
    let name = m.name;
    for (let i = 2; byName.has(name); i++) name = `${m.name} (${i})`;
    byName.set(name, m);
  }
  const picked = await prompts.choose(user, "Who do you wish to unbuckle?", [...byName.keys()]);
  return picked ? byName.get(picked) ?? null : null;
};

registerUI("inputprompt", (p, action, params) => {
  const asked = p.mob && pendingChoices.has(p.mob) ? p.mob : p;
  if (action === "filepiece") return void pendingFiles.get(asked)?.(String(params.v ?? "").slice(0, FILE_PIECE), String(params.name ?? ""));
  const r = pendingChoices.get(asked);
  pendingChoices.delete(asked);
  r?.(params.v === undefined || params.v === null ? null : String(params.v));
});

world.events.on("roundStart", () => {
  for (const r of pendingChoices.values()) r(null);
  pendingChoices.clear();
});

/** ftp(): send a player a file to save */
export function ftp(user: Asked, content: string, name: string) {
  clientOf(user)?.openWindow({ id: `ftp:${name}`, kind: "ftp", title: name, width: 240, height: 80, data: { name, content } });
}
