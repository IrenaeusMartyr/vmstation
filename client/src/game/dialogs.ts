// The client's own questions, asked in in-game windows instead of the browser's confirm(), prompt() and popups
import { h } from "../ui/dom";
import { registerWindow, windows } from "./windows";

let nextDialog = 0;
const pending = new Map<string, (answer: string | null) => void>();

/** Closing the window with its X answers nothing */
window.addEventListener("win-closed", (e) => answer((e as CustomEvent<string>).detail, null));

function answer(id: string, value: string | null) {
  const resolve = pending.get(id);
  if (!resolve) return;
  pending.delete(id);
  windows.close(id);
  resolve(value);
}

interface DialogData {
  message: string;
  buttons: string[];
  /** a text box, holding this to start with */
  text?: string;
  /** a link the first button follows (in a new tab, from the player's own click) */
  href?: string;
}

registerWindow("client_dialog", (c) => {
  const d = c.data as DialogData;
  const input = d.text !== undefined ? (h("input", { type: "text", value: d.text, style: "width: 100%; box-sizing: border-box; margin-bottom: 8px" }) as HTMLInputElement) : null;
  const buttons = d.buttons.map((b, i) => {
    if (i === 0 && d.href) return h("a", { class: "button", href: d.href, target: "_blank", rel: "noopener", onclick: () => answer(c.id, b) }, b);
    return h("button", { onclick: () => answer(c.id, input && i === 0 ? input.value : b) }, b);
  });
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") answer(c.id, input.value);
    else if (e.key === "Escape") answer(c.id, null);
  });
  c.body.append(h("div", { style: "margin-bottom: 10px; white-space: pre-wrap; word-break: break-word" }, d.message), ...(input ? [input] : []), h("div", { style: "text-align: center" }, ...buttons));
  if (input) setTimeout(() => input.focus(), 0);
});

function open(title: string, data: DialogData, width = 340, height = 170): Promise<string | null> {
  const id = `client_dialog:${nextDialog++}`;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    windows.open({ id, kind: "client_dialog", title, width, height, data });
  });
}

/** confirm(): true for OK */
export async function askConfirm(message: string, title = "Are you sure?"): Promise<boolean> {
  return (await open(title, { message, buttons: ["OK", "Cancel"] })) === "OK";
}

/** prompt(): the text typed, or null if cancelled */
export async function askText(message: string, value = "", title = "Input"): Promise<string | null> {
  const typed = await open(title, { message, buttons: ["OK", "Cancel"], text: value }, 360, 190);
  return typed === "Cancel" ? null : typed;
}

/** The wiki, or a page of it, at its own address */
const WIKI_PAGE = /^\/wiki(?:[/?#]|$)/;

/** A link: the wiki opens in a tab of its own, other pages of our site in an in-game window, and anything else asks
 *  before it opens in a new tab. So does a wiki page that the browser won't open without a click */
export function openLink(url: string, title = url) {
  if (WIKI_PAGE.test(url)) {
    const tab = window.open(url, "_blank");
    if (tab) return void (tab.opener = null);
    void open("Open link", { message: `This will open ${title} in a new tab.`, buttons: ["Open", "Cancel"], href: url });
    return;
  }
  if (url.startsWith("/") && !url.startsWith("//")) {
    windows.open({ id: `link:${url}`, kind: "iframe", title, width: 820, height: 640, data: { url } });
    return;
  }
  void open("Open link", { message: `This will open ${url} in a new tab.`, buttons: ["Open", "Cancel"], href: url });
}
