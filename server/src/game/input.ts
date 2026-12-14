// BYOND input(): ask a player to pick from a list, type some text, or enter a number, and wait for the answer.
// Each mob has at most one question open at a time; asking again (or a new round) cancels the old one with null.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import type { Player } from "../net/player";
import { registerUI } from "./ui";
import type { Atom } from "../engine/atom";
import { showRadialMenu, type RadialChoice, type RadialOptions } from "./radial";
import { Obj } from "../engine/obj";

/** Who is asked: a mob's player, or a player still in the lobby (the original's new_player mob) */
type Asked = Mob | Player;

const clientOf = (user: Asked): Player | null => ("openWindow" in user ? user : user.client);

const pendingChoices = new Map<Asked, (v: string | null) => void>();

/** Replaceable, so tests can answer for the player */
export const prompts = {
  /** input() as anything in list */
  choose: (user: Asked, title: string, options: string[]): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      pendingChoices.set(user, resolve);
      p.openWindow({ id: "picker:inputprompt", kind: "picker", title, width: 320, height: 300, data: { ui: "inputprompt", action: "pick", arg: "v", options: options.map((o) => ({ id: o, name: o })) } });
    });
  },
  /** input() as text, with the default it starts with */
  text: (user: Asked, title: string, prompt: string, max: number, value = ""): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      pendingChoices.set(user, resolve);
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
    const raw = (await prompts.text(user, title, prompt, 7, value))?.trim();
    if (!raw || !/^#?[0-9a-f]{6}$/i.test(raw)) return null;
    return raw.startsWith("#") ? raw : `#${raw}`;
  },
  /** show_radial_menu(): a ring of choices around an atom; the key of the one picked, or null */
  radial: (user: Mob, anchor: Atom, choices: RadialChoice[], opts?: RadialOptions): Promise<string | null> => showRadialMenu(user, anchor, choices, opts),
  /** input() as file: the text of a file the player picks, or null */
  file: (user: Asked, title: string, prompt: string): Promise<string | null> => {
    const p = clientOf(user);
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      pendingChoices.set(user, resolve);
      p.openWindow({ id: "fileinput:inputprompt", kind: "fileinput", title, width: 360, height: 160, data: { ui: "inputprompt", action: "file", arg: "v", prompt } });
    });
  },
  /** alert(): a question with a few buttons; null if dismissed */
  alert: (user: Asked, prompt: string, title: string, buttons: string[]): Promise<string | null> => prompts.choose(user, title ? `${title}: ${prompt}` : prompt, buttons),
};

Obj.chooseSkin = (M, title, options) => prompts.choose(M, title, options);

registerUI("inputprompt", (p, _action, params) => {
  const asked = p.mob && pendingChoices.has(p.mob) ? p.mob : p;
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
