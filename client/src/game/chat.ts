// The chat: goonchat's browserOutput (html, js and css from code/modules/goonchat/browserassets) above the input bar.
// The output takes the server's messages (combining repeats, the IC filter's regexes, linkifying, highlighted
// strings, the new-messages link when scrolled up), and the user bar at its top right holds the ping, the dark mode
// toggle, the admin music volume and the options (font size, line height, the ping display, highlight strings, saving
// the log, line combining, clearing). Its settings are kept as goonchat kept its cookies. The server's chatOutput
// answers the chat's Topic() calls and sends it pangs and data through ehjax
import type { ChatMessage } from "@vmstation/shared";
import { C2S } from "@vmstation/shared";
import { h } from "../ui/dom";
import { net } from "./net";
import { iconImg } from "./icons";
import whiteCss from "../styles/goonchat-white.css?raw";
import { askText, openLink } from "./dialogs";
import { uiLink } from "./windows";
import { sound } from "./sound";
import { iconSizeName, nextIconSize, nextScalingMode, scalingModeName } from "./icon_options";

/** The input bar's hints: how to start typing, and how to get back to the game */
const INPUT_HINT = "Press T to talk, O for OOC, Enter to send";
const INPUT_HINT_FOCUSED = "Press Tab to unfocus chat window";

/** The input bar's modes in the game. The first is what it goes back to after a message */
const GAME_MODES = ["say", "me", "whisper", "ooc", "looc", "adminhelp", "command"] as const;

export type SayMode = "say" | "me" | "ooc" | "looc" | "whisper" | "adminhelp" | "asay" | "msay" | "dsay" | "command";

/** The flag internal output passes so it doesn't count as hearing from the server */
const INTERNAL = "internal";
/** The url linkify() turns into a link */
const LINK_REGEX = /(?:(?:https?:\/\/)|(?:www\.))(?:[^ ]*?\.[^ ]*?)+[-A-Za-z0-9+&@#/%?=~_|$!:,.;()]+/gi;

/** The chat's cookies (setCookie()/getCookie()), kept in local storage */
const enum Cookie {
  FontSize = "fontsize",
  LineHeight = "lineheight",
  PingDisabled = "pingdisabled",
  HighlightTerms = "highlightterms",
  HighlightColor = "highlightcolor",
  MessageCombining = "messagecombining",
  DarkMode = "darkmode",
  ConnData = "connData",
}

const COOKIE_PREFIX = "goonchat:";
function setCookie(name: Cookie, value: string) {
  localStorage.setItem(COOKIE_PREFIX + name, value);
}
function getCookie(name: Cookie): string {
  return localStorage.getItem(COOKIE_PREFIX + name) ?? "";
}

/** One saved connection: the client's details as the server last sent them */
interface ClientData {
  userkey: string;
  ip: string;
  compid: string;
}

/** The data ehjax sends, when it isn't an instruction */
interface EhjaxData {
  clientData?: ClientData;
  adminMusic?: string;
  musicRate?: number;
  musicSeek?: number;
  musicHalt?: number;
  syncRegex?: Record<string, [string, string, string]>;
}

/** opts: everything the chat keeps track of */
const opts = {
  messageCount: 0,
  messageLimit: 2053,
  /** If within x pixels of bottom */
  scrollSnapTolerance: 10,
  /** Keep focus if outside x pixels of mousedown position on mouseup */
  clickTolerance: 10,
  popups: 0,
  priorChatHeight: 0,
  restarting: false,
  darkmode: false,

  selectedSubLoop: 0,
  suppressSubClose: false,
  highlightTerms: [] as (string | null)[],
  highlightLimit: 5,
  highlightColor: "#FFFF00",
  pingDisabled: false,

  lastPang: 0,
  pangLimit: 35000,
  pingTime: 0,
  pongTime: 0,
  noResponse: false,
  noResponseCount: 0,

  mouseDownX: null as number | null,
  mouseDownY: null as number | null,
  preventFocus: false,

  clientDataLimit: 5,
  clientData: [] as ClientData[],

  volumeUpdateDelay: 5000,
  volumeUpdating: false,
  updatedVolume: null as number | null,
  musicStartAt: 0,
  musicEndAt: 0 as number | null,
  defaultMusicVolume: 25,

  messageCombining: true,
};

/** replaceRegexes: the regexes the server syncs, applied to [replaceRegex] elements by name */
const replaceRegexes: Record<string, [RegExp, string]> = {};

/** A message keeps its place in the chat: no style sheet of its own and nothing taken out of the flow, so no markup that
 * got into one can be drawn over the page and take an admin's click */
function unpositioned(el: Element) {
  for (const style of el.querySelectorAll("style")) style.remove();
  for (const styled of el.querySelectorAll<HTMLElement>("[style]")) if (styled.style.position && styled.style.position !== "static" && styled.style.position !== "relative") styled.style.position = "";
}

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(val, max));
}

/** runByond('?_src_=chat&proc=...'): one of the chatOutput's procs */
function topic(proc: string, params: Record<string, unknown> = {}) {
  net.send(C2S.chatTopic, { proc, params });
}

/** linkify(): the urls in a text node made links, within its parent */
function linkify(parent: Node, insertBefore: ChildNode, text: string) {
  let start = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(LINK_REGEX.source, "gi");
  while ((match = regex.exec(text)) !== null) {
    parent.insertBefore(document.createTextNode(text.substring(start, match.index)), insertBefore);
    let href = match[0];
    if (!/^https?:\/\//i.test(match[0])) href = "http://" + match[0];
    const link = document.createElement("a");
    link.href = href;
    link.textContent = match[0];
    parent.insertBefore(link, insertBefore);
    start = regex.lastIndex;
  }
  if (start !== 0) {
    parent.insertBefore(document.createTextNode(text.substring(start)), insertBefore);
    parent.removeChild(insertBefore);
  }
}

/** linkify_node(): backwards, so as never to loop on our own output, and never inside an existing link */
function linkifyNode(node: Node) {
  const children = node.childNodes;
  for (let i = children.length - 1; i >= 0; --i) {
    const child = children[i];
    if (child.nodeType === Node.TEXT_NODE) linkify(node, child, child.textContent ?? "");
    else if (child.nodeName !== "A" && child.nodeName !== "a") linkifyNode(child);
  }
}

/** replaceRegex(): the synced regex the element names, applied to its html */
function replaceRegex(el: Element) {
  const selectedRegex = replaceRegexes[el.getAttribute("replaceRegex") ?? ""];
  if (selectedRegex) el.innerHTML = el.innerHTML.replace(selectedRegex[0], selectedRegex[1]);
  el.removeAttribute("replaceRegex");
}

function outerHTML(el: Node) {
  const wrap = document.createElement("div");
  wrap.appendChild(el.cloneNode(true));
  return wrap.innerHTML;
}

/** addHighlightMarkup() */
function addHighlightMarkup(match: string) {
  let extra = "";
  if (opts.highlightColor) extra += ` style="background-color: ${opts.highlightColor}"`;
  return `<span class="highlight"${extra}>${match}</span>`;
}

/** highlightTerms(): the words holding a highlighted string marked, element by element */
function highlightTerms(el: Element) {
  for (let i = 0; i < el.children.length; i++) highlightTerms(el.children[i]);
  let hasTextNode = false;
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      hasTextNode = true;
      break;
    }
  }
  if (!hasTextNode) return;
  let newText = "";
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const words = (child as Text).data.split(" ");
      for (let w = 0; w < words.length; w++) {
        let newWord: string | null = null;
        for (const term of opts.highlightTerms) {
          if (term && words[w].toLowerCase().indexOf(term.toLowerCase()) > -1) {
            newWord = words[w].replace("<", "&lt;").replace(new RegExp(term, "gi"), addHighlightMarkup);
            break;
          }
        }
        newText += newWord || words[w].replace("<", "&lt;");
        newText += w >= words.length ? "" : " ";
      }
    } else newText += outerHTML(child);
  }
  el.innerHTML = newText;
}

/** icon2html(): the atom's icon at the height of the text, overlays and all for flat icons */
function drawIcons(el: Element) {
  for (const span of el.querySelectorAll<HTMLElement>("span[data-icon]")) {
    const overlays = span.dataset.overlays ? (JSON.parse(span.dataset.overlays) as { icon: string; state: string; color?: string }[]) : [];
    const img = iconImg(span.dataset.icon!, span.dataset.state ?? "", { size: 16, overlays });
    img.classList.add("icon");
    span.replaceWith(img);
  }
}

function rgbToHex(R: number, G: number, B: number) {
  return toHex(R) + toHex(G) + toHex(B);
}
function toHex(n: number) {
  n = Math.trunc(n);
  if (isNaN(n)) return "00";
  n = Math.max(0, Math.min(n, 255));
  return "0123456789ABCDEF".charAt((n - (n % 16)) / 16) + "0123456789ABCDEF".charAt(n % 16);
}

function pad(n: number) {
  return (n < 10 ? "0" : "") + n;
}

class Chat {
  /** The output: the user bar, popups and the new-messages link over the scrolling body */
  output!: HTMLElement;
  /** The output's body, which scrolls */
  body!: HTMLElement;
  messages!: HTMLElement;
  input!: HTMLInputElement;
  mode!: HTMLSelectElement;
  private userBar!: HTMLElement;
  private ping!: HTMLElement;
  private pingDot!: HTMLElement;
  private pingMs!: HTMLElement;
  private subOptions!: HTMLElement;
  private subAudio!: HTMLElement;
  private selectedSub!: HTMLElement;
  private musicVolume!: HTMLInputElement;
  private musicVolumeText!: HTMLElement;
  adminMusic!: HTMLAudioElement;
  private newMessages: HTMLElement | null = null;
  /** $last_message: the text of the last message, for combining */
  private lastMessage: string | null = null;

  private modes: readonly SayMode[] = GAME_MODES;
  private hints = { idle: INPUT_HINT, focused: INPUT_HINT_FOCUSED };

  /** `modes` and `hints` are the admin panel's, which has no body to speak with and no map to unfocus to */
  mount(root: HTMLElement, modes: readonly SayMode[] = GAME_MODES, hints = this.hints) {
    this.modes = modes;
    this.hints = hints;
    this.messages = h("div", { id: "messages" });
    this.body = h("div", { class: "chat-body" }, this.messages);
    this.pingDot = h("i", { class: "fas fa-circle", id: "pingDot" });
    this.pingMs = h("span", { class: "ms", id: "pingMs" }, "--ms");
    this.ping = h("div", { id: "ping" }, this.pingDot, this.pingMs);
    const toggle = (id: string, title: string, icon: string) => h("a", { href: "#", class: "subCell toggle", id, title }, h("i", { class: `fas ${icon}` }));
    const darkmodeToggle = toggle("darkmodetoggle", "Darkmode", "fa-adjust");
    const audioToggle = toggle("toggleAudio", "Audio", "fa-volume-up");
    const optionsToggle = toggle("toggleOptions", "Options", "fa-cog");
    const option = (id: string, text: string, icon: string, onclick: () => void, top = false) =>
      h("a", { href: "#", class: `subCell ${id}${top ? " topCell" : ""}`, id, onclick }, h("span", null, text), " ", h("i", { class: `fas ${icon}` }));
    this.subOptions = h("div", { class: "sub", id: "subOptions" },
      option("decreaseFont", "Decrease font size", "fa-font", () => this.changeFontSize(-1), true),
      option("increaseFont", "Increase font size", "fa-font", () => this.changeFontSize(1)),
      option("decreaseLineHeight", "Decrease line height", "fa-text-height", () => this.changeLineHeight(-0.1)),
      option("increaseLineHeight", "Increase line height", "fa-text-height", () => this.changeLineHeight(0.1)),
      option("togglePing", "Toggle ping display", "fa-circle", () => this.togglePing()),
      option("highlightTerm", "Highlight string", "fa-tag", () => this.highlightTermPopup()),
      option("saveLog", "Save chat log", "fa-save", () => this.saveLog()),
      option("toggleCombine", "Toggle line combining", "fa-filter", () => {
        opts.messageCombining = !opts.messageCombining;
        setCookie(Cookie.MessageCombining, opts.messageCombining ? "true" : "false");
      }),
      option("clearMessages", "Clear all messages", "fa-eraser", () => {
        this.messages.replaceChildren();
        opts.messageCount = 0;
      }),
      // vmstation: the original's Icons menu (interface/menu.dm) lives here, as there is no menu bar. Each click
      // moves on to the menu's next choice
      option("iconSize", `Icon size: ${iconSizeName()}`, "fa-expand", () => {
        const name = nextIconSize();
        this.setOptionText("iconSize", `Icon size: ${iconSizeName()}`);
        this.internalOutput(`<span class="internal boldnshit">Icon size set to ${name}</span>`, INTERNAL);
      }),
      option("scalingMode", `Scaling: ${scalingModeName()}`, "fa-th", () => {
        const name = nextScalingMode();
        this.setOptionText("scalingMode", `Scaling: ${name}`);
        this.internalOutput(`<span class="internal boldnshit">Scaling mode set to ${name}</span>`, INTERNAL);
      }),
    );
    this.musicVolume = h("input", { type: "range", class: "hidden", id: "musicVolume", onchange: () => this.musicVolumeChanged() }) as HTMLInputElement;
    this.musicVolumeText = h("span", { id: "musicVolumeText" }, "Admin music volume");
    const musicVolumeSpan = h("span", { class: "subCell topCell", id: "musicVolumeSpan" }, this.musicVolume, this.musicVolumeText, h("i", { class: "fas fa-music" }));
    musicVolumeSpan.addEventListener("mouseenter", () => {
      this.musicVolumeText.classList.add("hidden");
      this.musicVolume.classList.remove("hidden");
    });
    musicVolumeSpan.addEventListener("mouseleave", () => {
      this.musicVolume.classList.add("hidden");
      this.musicVolumeText.classList.remove("hidden");
    });
    this.subAudio = h("div", { class: "sub", id: "subAudio" }, musicVolumeSpan);
    this.userBar = h("div", { id: "userBar" },
      h("div", { id: "darkmodething" }, darkmodeToggle),
      h("div", { id: "audio" }, audioToggle),
      // vmstation: the ping sits in the button column, just above the options gear
      this.ping,
      h("div", { id: "options" }, optionsToggle),
      this.subOptions,
      this.subAudio,
    );
    this.selectedSub = this.subOptions;
    this.adminMusic = h("audio", { class: "hidden", id: "adminMusic", autoplay: true }) as HTMLAudioElement;
    this.output = h("div", { class: "chat-output light" }, this.body, this.userBar, this.adminMusic);

    optionsToggle.addEventListener("click", () => this.handleToggleClick(this.subOptions, optionsToggle));
    darkmodeToggle.addEventListener("click", () => this.swap());
    audioToggle.addEventListener("click", () => this.handleToggleClick(this.subAudio, audioToggle));
    for (const el of [this.subOptions, this.subAudio, darkmodeToggle, audioToggle, optionsToggle]) {
      el.addEventListener("mouseenter", () => (opts.suppressSubClose = true));
      el.addEventListener("mouseleave", () => (opts.suppressSubClose = false));
    }
    this.wireOutputEvents();

    this.mode = h("select", null, ...modes.map((m) => h("option", { value: m }, m))) as HTMLSelectElement;
    this.input = h("input", { placeholder: hints.idle, maxlength: "1024" }) as HTMLInputElement;
    this.wireInputBar();
    root.append(this.output, h("div", { class: "chat-input" }, this.mode, this.input));

    // the controller loop: no word from the server for the pang limit and the connection's taken for closed
    window.setInterval(() => {
      if (opts.lastPang + opts.pangLimit < Date.now() && !opts.restarting) {
        if (!opts.noResponse) {
          opts.noResponse = true;
          opts.noResponseCount++;
          this.internalOutput(`<div class="connectionClosed internal" data-count="${opts.noResponseCount}">You are either AFK, experiencing lag or the connection has closed.</div>`, INTERNAL);
        }
      } else if (opts.noResponse) {
        for (const el of this.messages.querySelectorAll(`.connectionClosed[data-count="${opts.noResponseCount}"]:not(.restored)`)) {
          el.classList.add("restored");
          el.textContent = "Your connection has been restored (probably)!";
        }
        opts.noResponse = false;
      }
    }, 2000);

    window.addEventListener("error", (e) => {
      const extra = (!e.colno ? "" : ` | column: ${e.colno}`) + (!e.error ? "" : ` | error: ${e.error}`) + (!navigator.userAgent ? "" : ` | user agent: ${navigator.userAgent}`);
      topic("debug", { error: `Error: ${e.message} | url: ${e.filename} | line: ${e.lineno}${extra}` });
    });

    this.loadSavedConfig();
    opts.priorChatHeight = this.body.clientHeight;
  }

  /** LOAD SAVED CONFIG */
  private loadSavedConfig() {
    const fontSize = getCookie(Cookie.FontSize);
    const lineHeight = getCookie(Cookie.LineHeight);
    const pingDisabled = getCookie(Cookie.PingDisabled);
    const savedHighlightTerms = getCookie(Cookie.HighlightTerms);
    const highlightColor = getCookie(Cookie.HighlightColor);
    const messageCombining = getCookie(Cookie.MessageCombining);
    const darkmode = getCookie(Cookie.DarkMode);
    // the skin starts white, as does the chat
    document.body.classList.add("theme-light");

    if (fontSize) {
      this.messages.style.fontSize = fontSize;
      this.internalOutput(`<span class="internal boldnshit">Loaded font size setting of: ${fontSize}</span>`, INTERNAL);
    }
    if (lineHeight) {
      this.body.style.lineHeight = lineHeight;
      this.internalOutput(`<span class="internal boldnshit">Loaded line height setting of: ${lineHeight}</span>`, INTERNAL);
    }
    if (darkmode === "true") this.swap();
    if (pingDisabled) {
      if (pingDisabled === "true") {
        opts.pingDisabled = true;
        this.ping.style.display = "none";
      }
      this.internalOutput(`<span class="internal boldnshit">Loaded ping display of: ${opts.pingDisabled ? "hidden" : "visible"}</span>`, INTERNAL);
    }
    if (savedHighlightTerms) {
      const savedTerms = JSON.parse(savedHighlightTerms) as (string | null)[];
      let actualTerms = "";
      for (const term of savedTerms) if (term) actualTerms += term + ", ";
      if (actualTerms) {
        actualTerms = actualTerms.substring(0, actualTerms.length - 2);
        this.internalOutput(`<span class="internal boldnshit">Loaded highlight strings of: ${actualTerms}</span>`, INTERNAL);
        opts.highlightTerms = savedTerms;
      }
    }
    if (highlightColor) {
      opts.highlightColor = highlightColor;
      this.internalOutput(`<span class="internal boldnshit">Loaded highlight color of: ${highlightColor}</span>`, INTERNAL);
    }
    // the admin music volume is a saved preference: the server sends it (setMusicVolume) rather than a cookie keeping it
    this.adminMusic.volume = opts.defaultMusicVolume / 100;
    if (messageCombining) opts.messageCombining = messageCombining !== "false";
    const dataCookie = getCookie(Cookie.ConnData);
    if (dataCookie) {
      try {
        opts.clientData = JSON.parse(dataCookie);
      } catch (e) {
        topic("debug", { error: `Error: JSON ${e}. ${dataCookie} | url: browserOutput.html | line: 434` });
      }
    }
  }

  /** KICK EVERYTHING OFF: the chat is loaded, every time we're connected */
  doneLoading() {
    // A new connection: what the last one was playing is over
    this.adminMusic.src = "";
    topic("doneLoading");
  }

  /** BASE CHAT OUTPUT EVENTS */
  private wireOutputEvents() {
    this.output.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest("a");
      if (a) e.preventDefault();
    });
    this.output.addEventListener("mousedown", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest("a") || target.matches("input, textarea")) opts.preventFocus = true;
      else {
        opts.preventFocus = false;
        opts.mouseDownX = e.pageX;
        opts.mouseDownY = e.pageY;
      }
    });
    this.messages.addEventListener("mousedown", () => {
      if (this.isVisible(this.selectedSub)) {
        this.subSlideUp(this.selectedSub);
        window.clearInterval(opts.selectedSubLoop);
      }
    });
    this.output.addEventListener("mouseup", (e) => {
      if (opts.mouseDownX === null || opts.mouseDownY === null) return;
      if (!opts.preventFocus && e.pageX >= opts.mouseDownX - opts.clickTolerance && e.pageX <= opts.mouseDownX + opts.clickTolerance && e.pageY >= opts.mouseDownY - opts.clickTolerance && e.pageY <= opts.mouseDownY + opts.clickTolerance) {
        opts.mouseDownX = null;
        opts.mouseDownY = null;
        this.focusMap();
      }
    });
    this.messages.addEventListener("click", (e) => void this.onLinkClick(e));
    // the interface resized (a mob change does it): back to the bottom
    new ResizeObserver(() => {
      if (this.body.clientHeight !== opts.priorChatHeight) {
        this.body.scrollTop = this.messages.offsetHeight;
        opts.priorChatHeight = this.body.clientHeight;
      }
    }).observe(this.body);
  }

  /** winset mapwindow.map.focus=true */
  private focusMap() {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
  }

  /** The input bar: BYOND's, under the chat */
  private wireInputBar() {
    let typingSent = false;
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const text = this.input.value.trim();
        // The command mode is BYOND's input bar: a verb run by its name, the hidden ones (suicide) included
        if (text && this.mode.value === "command") net.verb(text.split(/\s+/)[0].toLowerCase());
        else if (text) net.send(C2S.say, { text, mode: this.mode.value });
        this.input.value = "";
        this.input.blur();
        if (this.modes === GAME_MODES) this.mode.value = "say";
        if (typingSent) net.send(C2S.typing, { typing: false });
        typingSent = false;
        e.stopPropagation();
      } else if (e.key === "Escape") {
        this.input.value = "";
        this.input.blur();
        if (typingSent) net.send(C2S.typing, { typing: false });
        typingSent = false;
      }
    });
    // The typing indicator shows only while the bar is focused with something being said in it
    const updateTyping = () => {
      const typing = document.activeElement === this.input && this.input.value.length > 0 && this.mode.value === "say" && !this.input.value.startsWith("*");
      if (typing !== typingSent) {
        typingSent = typing;
        net.send(C2S.typing, { typing });
      }
    };
    this.input.addEventListener("input", updateTyping);
    // A hint for leaving the bar while it has the focus, and for getting into it while it doesn't
    this.input.addEventListener("focus", () => {
      this.input.placeholder = this.hints.focused;
      updateTyping();
    });
    this.input.addEventListener("blur", () => {
      this.input.placeholder = this.hints.idle;
      updateTyping();
    });
  }

  /** What BYOND's input box would hold: the say verb's 'Say "' before the text in say mode, the verb's name in the others */
  inputBoxText(): string {
    const text = this.input.value;
    if (!text) return "";
    switch (this.mode.value) {
      case "say":
        return `Say "${text}`;
      case "me":
        return `Me "${text}`;
      case "whisper":
        return `Whisper "${text}`;
      case "ooc":
        return `OOC "${text}`;
      case "looc":
        return `LOOC "${text}`;
      case "command":
        return text;
      default:
        return `${this.mode.value} "${text}`;
    }
  }

  /** winset(client, "input", "text=..."): null empties the bar */
  setInputText(text: string) {
    this.input.value = text;
    // the typing indicator follows, as it does for typing
    this.input.dispatchEvent(new Event("input"));
  }

  focus(mode: SayMode = "say") {
    if (![...this.mode.options].some((o) => o.value === mode)) this.mode.append(h("option", { value: mode }, mode));
    this.mode.value = mode;
    this.input.focus();
  }

  add(msgs: ChatMessage[]) {
    for (const m of msgs) this.outputMessage(m.html);
  }

  /** output(): a message into the chat */
  outputMessage(message: string, flag = "") {
    if (flag !== INTERNAL) opts.lastPang = Date.now();
    message = message.trim();

    // Should we snap the output to the bottom?
    let atBottom = false;
    if (this.body.clientHeight + this.body.scrollTop >= this.messages.offsetHeight - opts.scrollSnapTolerance) {
      atBottom = true;
      this.newMessages?.remove();
      this.newMessages = null;
    } else if (this.newMessages) {
      // If not, put the new messages box in
      const number = this.newMessages.querySelector(".number")!;
      const messages = parseInt(number.textContent ?? "0") + 1;
      number.textContent = String(messages);
      if (messages === 2) this.newMessages.querySelector(".messageWord")!.append("s");
    } else {
      this.newMessages = h("a", { href: "#", id: "newMessages", onclick: () => {
        this.body.scrollTop = this.messages.offsetHeight;
        this.newMessages?.remove();
        this.newMessages = null;
        this.focusMap();
      } }, h("span", { class: "number" }, "1"), " new ", h("span", { class: "messageWord" }, "message"), " ", h("i", { class: "icon-double-angle-down" }));
      this.output.append(this.newMessages);
    }

    opts.messageCount++;
    // Pop the top message off if history limit reached
    if (opts.messageCount >= opts.messageLimit) {
      this.messages.querySelector(":scope > div.entry:first-child")?.remove();
      opts.messageCount--;
    }

    // Some messages vary only in their markup, have the same text and should combine
    const entry = document.createElement("div");
    entry.innerHTML = message;
    unpositioned(entry);
    const trimmedMessage = entry.textContent || entry.innerText || "";

    let handled = false;
    if (opts.messageCombining) {
      const last = this.messages.lastElementChild;
      if (last?.matches("div.entry") && this.lastMessage && this.lastMessage === trimmedMessage) {
        const badges = last.querySelectorAll(":scope > .r");
        let badge = badges[badges.length - 1] as HTMLElement | undefined;
        if (badge) {
          badge.remove();
          badge.textContent = String(parseInt(badge.textContent ?? "0") + 1);
        } else badge = h("span", { class: "r" }, "2");
        last.innerHTML = message;
        unpositioned(last);
        drawIcons(last);
        for (const el of last.querySelectorAll("[replaceRegex]")) replaceRegex(el);
        last.append(badge);
        badge.animate([{ fontSize: "0.7em" }, { fontSize: "0.9em" }, { fontSize: "0.7em" }], 200);
        opts.messageCount--;
        handled = true;
      }
    }

    if (!handled) {
      entry.className = "entry";
      drawIcons(entry);
      for (const el of entry.querySelectorAll("[replaceRegex]")) replaceRegex(el);
      this.lastMessage = trimmedMessage;
      this.messages.appendChild(entry);
      for (const el of entry.querySelectorAll(".linkify")) linkifyNode(el);
      if (opts.highlightTerms && opts.highlightTerms.length > 0) highlightTerms(entry);
    }

    if (atBottom) this.body.scrollTop = this.messages.offsetHeight;
  }

  /** internalOutput() */
  internalOutput(message: string, flag = "") {
    this.outputMessage(message, flag);
  }

  /** Links in the messages: our own actions (BYOND's '?' links) run here, any other address opens in the browser */
  private async onLinkClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    a.classList.add("visited");
    const action = a.dataset.action;
    // A '?src=' link in a message: the thing's Topic()
    if (!action && a.dataset.act === "topic") {
      let params: Record<string, unknown> = {};
      try {
        params = JSON.parse(a.dataset.p ?? "{}");
      } catch {
        params = {};
      }
      net.ui("byond", "topic", params);
      return;
    }
    if (!action) {
      const href = a.getAttribute("href");
      // client/Topic() openLink: src << link(href)
      if (href && href !== "#") openLink(href);
      return;
    }
    // Generic: data-ui + data-act + any other data-* become a ui action (pAI volunteering etc)
    if (action === "ui") {
      const { ui, act, params } = uiLink(a);
      if (ui && act) net.ui(ui, act, params);
      return;
    }
    if (action === "admin:reply" || action === "admin:ticket") {
      const userkey = a.dataset.userkey;
      if (action === "admin:ticket") net.ui("admin", "refresh");
      if (userkey) {
        const text = await askText(`Reply to ${userkey}`);
        if (text) net.ui("admin", "pm", { userkey, text });
      } else net.verb("admin_panel");
    }
  }

  /** swap(): dark mode or light, the chat and the skin both */
  swap() {
    opts.darkmode = !opts.darkmode;
    this.output.classList.toggle("dark", opts.darkmode);
    this.output.classList.toggle("light", !opts.darkmode);
    // force_dark_theme()/force_white_theme(): the rest of the skin follows
    document.body.classList.toggle("theme-light", !opts.darkmode);
    setCookie(Cookie.DarkMode, opts.darkmode ? "true" : "false");
  }

  /** handleClientData(): this connection's details saved, the saved ones sent for the server to look over */
  private handleClientData(userkey: string, ip: string, compid: string) {
    const currentData: ClientData = { userkey, ip, compid };
    if (opts.clientData && opts.clientData.length) {
      topic("analyzeClientData", { cookie: JSON.stringify({ connData: opts.clientData }) });
      for (const saved of opts.clientData) {
        if (currentData.userkey === saved.userkey && currentData.ip === saved.ip && currentData.compid === saved.compid) return;
      }
      if (opts.clientData.length >= opts.clientDataLimit) opts.clientData.shift();
    } else topic("analyzeClientData", { cookie: "none" });
    opts.clientData.push(currentData);
    setCookie(Cookie.ConnData, JSON.stringify(opts.clientData));
  }

  /** ehjaxCallback(): what the server sends, an instruction or data */
  ehjaxCallback(data: string) {
    opts.lastPang = Date.now();
    if (data === "softPang") return;
    if (data === "pang") {
      opts.pingTime = Date.now();
      topic("ping");
    } else if (data === "pong") {
      if (opts.pingDisabled) return;
      opts.pongTime = Date.now();
      let pingDuration = Math.ceil((opts.pongTime - opts.pingTime) / 2);
      this.pingMs.textContent = `${pingDuration}ms`;
      pingDuration = Math.min(pingDuration, 255);
      this.pingDot.style.color = "#" + rgbToHex(pingDuration, 255 - pingDuration, 0);
    } else if (data === "roundrestart") {
      opts.restarting = true;
      this.internalOutput('<div class="connectionClosed internal restarting">The connection has been closed because the server is restarting. Please wait while you automatically reconnect.</div>', INTERNAL);
    } else if (data === "stopMusic") {
      this.adminMusic.src = "";
    } else {
      let dataJ: EhjaxData;
      try {
        dataJ = JSON.parse(data);
      } catch (e) {
        topic("debug", { error: `Error: JSON: ${e}. ${data} | url: browserOutput.html | line: 327` });
        return;
      }
      if (dataJ.clientData) {
        if (opts.restarting) {
          opts.restarting = false;
          for (const el of this.messages.querySelectorAll(".connectionClosed.restarting:not(.restored)")) {
            el.classList.add("restored");
            el.textContent = "The round restarted and you successfully reconnected!";
          }
        }
        if (!dataJ.clientData.userkey && !dataJ.clientData.ip && !dataJ.clientData.compid) return;
        this.handleClientData(dataJ.clientData.userkey, dataJ.clientData.ip, dataJ.clientData.compid);
      } else if (dataJ.adminMusic) {
        if (typeof dataJ.adminMusic === "string") this.playAdminMusic(dataJ);
      } else if (dataJ.syncRegex) {
        for (const [name, [regexName, regexFlags, regexReplaced]] of Object.entries(dataJ.syncRegex)) replaceRegexes[name] = [new RegExp(regexName, regexFlags), regexReplaced];
      }
    }
  }

  /** The admin music: by its rate, from where it seeks to, until where it halts */
  private playAdminMusic(data: EhjaxData) {
    const music = this.adminMusic;
    const decoded = decodeURIComponent(data.adminMusic!.replace(/\+/g, "%20"));
    const adminMusic = decoded.match(/https?:\/\/\S+/)?.[0] ?? "";
    let bindLoadedData = false;
    if (data.musicRate) {
      const newRate = Number(data.musicRate);
      if (newRate) music.defaultPlaybackRate = newRate;
    } else music.defaultPlaybackRate = 1.0;
    if (data.musicSeek) {
      opts.musicStartAt = Number(data.musicSeek) || 0;
      bindLoadedData = true;
    } else opts.musicStartAt = 0;
    if (data.musicHalt) {
      opts.musicEndAt = Number(data.musicHalt) || null;
      bindLoadedData = true;
    }
    if (bindLoadedData) music.addEventListener("loadeddata", () => this.adminMusicLoadedData(), { once: true });
    music.src = adminMusic;
    void music.play().catch(() => {});
  }

  private adminMusicLoadedData() {
    const music = this.adminMusic;
    if (opts.musicStartAt && (music.duration === Infinity || opts.musicStartAt <= music.duration)) music.currentTime = opts.musicStartAt;
    if (opts.musicEndAt) {
      const endCheck = () => {
        if (opts.musicEndAt) {
          if (music.currentTime >= opts.musicEndAt) {
            music.removeEventListener("timeupdate", endCheck);
            music.pause();
            music.src = "";
          }
        } else music.removeEventListener("timeupdate", endCheck);
      };
      music.addEventListener("timeupdate", endCheck);
    }
  }

  /** sendVolumeUpdate() */
  private sendVolumeUpdate() {
    opts.volumeUpdating = false;
    if (opts.updatedVolume !== null) topic("setMusicVolume", { volume: opts.updatedVolume });
  }

  /** The admin music volume preference, 0 to 100: the slider shows it */
  setMusicVolume(percent: number) {
    const newVolume = clamp(percent, 0, 100);
    this.adminMusic.volume = newVolume / 100;
    this.musicVolume.value = String(newVolume);
  }

  private musicVolumeChanged() {
    const newVolume = clamp(Number(this.musicVolume.value), 0, 100);
    this.adminMusic.volume = newVolume / 100;
    sound.setAdminMusicVolume(newVolume);
    opts.updatedVolume = newVolume;
    if (!opts.volumeUpdating) {
      window.setTimeout(() => this.sendVolumeUpdate(), opts.volumeUpdateDelay);
      opts.volumeUpdating = true;
    }
  }

  // ---- OPTIONS INTERFACE EVENTS ----
  private isVisible(el: HTMLElement) {
    return el.style.display === "block";
  }

  private subSlideUp(sub: HTMLElement) {
    sub.style.display = "none";
    sub.classList.remove("scroll");
    sub.style.height = "";
  }

  /** startSubLoop(): an open sub closes itself every five seconds the mouse isn't over it */
  private startSubLoop() {
    if (opts.selectedSubLoop) window.clearInterval(opts.selectedSubLoop);
    return window.setInterval(() => {
      if (!opts.suppressSubClose && this.isVisible(this.selectedSub)) {
        this.subSlideUp(this.selectedSub);
        window.clearInterval(opts.selectedSubLoop);
      }
    }, 5000);
  }

  private handleToggleClick(sub: HTMLElement, _toggle: HTMLElement) {
    if (this.selectedSub !== sub && this.isVisible(this.selectedSub)) this.subSlideUp(this.selectedSub);
    this.selectedSub = sub;
    if (this.isVisible(sub)) {
      this.subSlideUp(sub);
      window.clearInterval(opts.selectedSubLoop);
    } else {
      sub.style.display = "block";
      sub.style.height = "";
      sub.classList.remove("scroll");
      // The original's toggles sit in one row with the menu under it. Here they are a column, so the menu has what
      // is left of the output under wherever it starts
      const room = this.output.clientHeight - sub.offsetTop;
      const priorSubHeight = sub.offsetHeight;
      sub.style.height = `${room}px`;
      if (priorSubHeight > room) sub.classList.add("scroll");
      opts.selectedSubLoop = this.startSubLoop();
    }
  }

  /** The text of one of the options menu's entries */
  private setOptionText(id: string, text: string) {
    const span = this.subOptions.querySelector(`#${id} span`);
    if (span) span.textContent = text;
  }

  private changeFontSize(by: number) {
    const fontSize = `${parseInt(getComputedStyle(this.messages).fontSize) + by}px`;
    this.messages.style.fontSize = fontSize;
    setCookie(Cookie.FontSize, fontSize);
    this.internalOutput(`<span class="internal boldnshit">Font size set to ${fontSize}</span>`, INTERNAL);
  }

  private changeLineHeight(by: number) {
    const style = getComputedStyle(this.body);
    const lineheightvar = (parseFloat(style.lineHeight) / parseFloat(style.fontSize) + by).toFixed(1);
    this.body.style.lineHeight = lineheightvar;
    setCookie(Cookie.LineHeight, lineheightvar);
    this.internalOutput(`<span class="internal boldnshit">Line height set to ${lineheightvar}</span>`, INTERNAL);
  }

  private togglePing() {
    opts.pingDisabled = !opts.pingDisabled;
    this.ping.style.display = opts.pingDisabled ? "none" : "";
    setCookie(Cookie.PingDisabled, opts.pingDisabled ? "true" : "false");
  }

  /** Save chat log: the messages and the white stylesheet, under a name from the month (counted from 0) and the
   *  weekday, as the original's getMonth()/getDay() have it */
  private saveLog() {
    const blob = new Blob(["<head><title>Chat Log</title><style>", whiteCss, '</style></head><body><div class="chat-output light"><div class="chat-body"><div id="messages">', this.messages.innerHTML, "</div></div></div></body>"]);
    const date = new Date();
    const fname = `SS13 Chat Log ${date.getFullYear()}-${pad(date.getMonth())}-${pad(date.getDay())} ${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.html`;
    const a = h("a", { href: URL.createObjectURL(blob), download: fname });
    a.click();
  }

  /** createPopup() */
  private createPopup(contents: HTMLElement[], width: number) {
    opts.popups++;
    const close = h("a", { href: "#", class: "close" }, h("i", { class: "icon-remove" }));
    const popup = h("div", { class: "popup", id: `popup${opts.popups}`, style: `width: ${width}px;` }, ...contents, " ", close);
    this.output.append(popup);
    const height = popup.offsetHeight;
    popup.style.height = `${height}px`;
    popup.style.margin = `-${height / 2}px 0 0 -${width / 2}px`;
    close.addEventListener("click", (e) => {
      e.preventDefault();
      popup.remove();
    });
    return popup;
  }

  /** The highlight strings popup: up to five strings and the colour they're marked in. Its guard looks for a
   *  .highlightTerm in a popup, which there never is, so it opens again on every click */
  private highlightTermPopup() {
    if (this.output.querySelector(".popup .highlightTerm")) return;
    const termInputs: HTMLInputElement[] = [];
    for (let i = 0; i < opts.highlightLimit; i++) termInputs.push(h("input", { type: "text", name: `highlightTermInput${i}`, id: `highlightTermInput${i}`, class: `highlightTermInput${i}`, maxlength: "255", value: opts.highlightTerms[i] ? opts.highlightTerms[i]! : "" }) as HTMLInputElement);
    const shown = opts.highlightColor ? opts.highlightColor : "#FFFF00";
    const colorInput = h("input", { type: "text", name: "highlightColor", id: "highlightColor", class: "highlightColor", style: `background-color: ${shown}`, value: shown, maxlength: "7" }) as HTMLInputElement;
    colorInput.addEventListener("keyup", () => {
      const color = colorInput.value.trim();
      if (!color || color.charAt(0) !== "#") return;
      colorInput.style.backgroundColor = color;
    });
    const form = h("form", { id: "highlightTermForm" },
      ...termInputs.map((input) => h("div", null, input)),
      h("div", null, colorInput),
      h("div", null, h("input", { type: "submit", name: "highlightTermSubmit", id: "highlightTermSubmit", class: "highlightTermSubmit", value: "Save" })),
    );
    const popup = this.createPopup([
      h("div", { class: "head" }, "String Highlighting"),
      h("div", { class: "highlightPopup", id: "highlightPopup" }, h("div", null, `Choose up to ${opts.highlightLimit} strings that will highlight the line when they appear in chat.`), form),
    ], 250);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      for (let count = 0; count < opts.highlightLimit; count++) {
        const term = termInputs[count].value.trim();
        opts.highlightTerms[count] = term === "" ? null : term.toLowerCase();
      }
      const color = colorInput.value.trim();
      opts.highlightColor = color === "" || color.charAt(0) !== "#" ? "#FFFF00" : color;
      popup.remove();
      setCookie(Cookie.HighlightTerms, JSON.stringify(opts.highlightTerms));
      setCookie(Cookie.HighlightColor, opts.highlightColor);
    });
  }
}

export const chat = new Chat();
