// The chat panel. tabs to filter, a gear for settings (text size, dark/light), and the input bar.
// Server sends pre-escaped html so we can just drop it in
import type { ChatMessage } from "@vmstation/shared";
import { C2S, ChatType } from "@vmstation/shared";
import { h, clear } from "../ui/dom";
import { net } from "./net";
import { iconImg } from "./icons";

const TABS: Record<string, string[] | null> = {
  All: null,
  IC: [ChatType.Say, ChatType.Whisper, ChatType.Emote, ChatType.Radio, ChatType.Info, ChatType.Examine, ChatType.Pda, ChatType.RoundEnd, ChatType.Announce, ChatType.Warning],
  Radio: [ChatType.Radio],
  OOC: [ChatType.Ooc, ChatType.Looc, ChatType.Deadchat, ChatType.AdminPm, ChatType.AdminHelp],
  Admin: [ChatType.Admin, ChatType.AdminChat, ChatType.AdminHelp, ChatType.AdminPm],
};

export type SayMode = "say" | "me" | "ooc" | "looc" | "whisper" | "adminhelp" | "asay" | "msay" | "dsay" | "command";

class Chat {
  log!: HTMLElement;
  input!: HTMLInputElement;
  mode!: HTMLSelectElement;
  tab = "All";
  private tabButtons = new Map<string, HTMLButtonElement>();
  private settingsEl: HTMLElement | null = null;
  max = 1500;

  mount(root: HTMLElement) {
    const tabs = h("div", { class: "chat-tabs" });
    for (const t of Object.keys(TABS)) {
      const b = h("button", { onclick: () => this.setTab(t) }, t) as HTMLButtonElement;
      this.tabButtons.set(t, b);
      tabs.append(b);
    }
    tabs.append(h("span", { class: "spacer" }), h("button", { title: "chat settings", onclick: () => this.toggleSettings(root) }, "⚙"));
    this.log = h("div", { class: "chat-log" });
    this.log.addEventListener("click", (e) => this.onLinkClick(e));
    this.mode = h("select", null, ...["say", "me", "whisper", "ooc", "looc", "adminhelp", "command"].map((m) => h("option", { value: m }, m))) as HTMLSelectElement;
    this.input = h("input", { placeholder: "Press T to talk, O for OOC, Enter to send", maxlength: "1024" }) as HTMLInputElement;
    let typingSent = false;
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const text = this.input.value.trim();
        // The command mode is BYOND's input bar: a verb run by its name, the hidden ones (suicide) included
        if (text && this.mode.value === "command") net.verb(text.split(/\s+/)[0].toLowerCase());
        else if (text) net.send(C2S.say, { text, mode: this.mode.value });
        this.input.value = "";
        this.input.blur();
        this.mode.value = "say";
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
    this.input.addEventListener("input", () => {
      const typing = this.input.value.length > 0 && this.mode.value === "say" && !this.input.value.startsWith("*");
      if (typing !== typingSent) {
        typingSent = typing;
        net.send(C2S.typing, { typing });
      }
    });
    root.append(tabs, this.log, h("div", { class: "chat-input" }, this.mode, this.input));
    this.setTab("All");
    this.applySettings();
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

  setTab(t: string) {
    this.tab = t;
    for (const [k, b] of this.tabButtons) b.classList.toggle("selected", k === t);
    const filter = TABS[t];
    for (const el of Array.from(this.log.children) as HTMLElement[]) el.classList.toggle("hidden", !!filter && !filter.includes(el.dataset.type ?? ""));
    this.scrollDown(true);
  }

  add(msgs: ChatMessage[]) {
    const stick = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
    const filter = TABS[this.tab];
    for (const m of msgs) {
      const el = h("div", { class: `msg${filter && !filter.includes(m.type) ? " hidden" : ""}`, html: m.html });
      el.dataset.type = m.type;
      // icon2html(): the atom's icon at the height of the text, overlays and all for flat icons
      for (const span of el.querySelectorAll<HTMLElement>("span[data-icon]")) {
        const overlays = span.dataset.overlays ? (JSON.parse(span.dataset.overlays) as { icon: string; state: string; color?: string }[]) : [];
        const img = iconImg(span.dataset.icon!, span.dataset.state ?? "", { size: 16, overlays });
        img.classList.add("icon");
        span.replaceWith(img);
      }
      this.log.append(el);
      if (m.tts && this.settings.aiVoice) speakRobot(m.tts);
    }
    while (this.log.children.length > this.max) this.log.firstChild!.remove();
    if (stick) this.scrollDown(true);
  }

  system(html: string) {
    this.add([{ html, type: ChatType.Info }]);
  }

  private scrollDown(force: boolean) {
    if (force) this.log.scrollTop = this.log.scrollHeight;
  }

  private onLinkClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest("a[data-action]") as HTMLElement | null;
    if (!a) return;
    e.preventDefault();
    const action = a.dataset.action!;
    // Generic: data-ui + data-act + any other data-* become a ui action (pAI volunteering etc)
    if (action === "ui") {
      const { action: _a, ui, act, ...params } = a.dataset;
      if (ui && act) net.ui(ui, act, params);
      return;
    }
    if (action === "admin:reply" || action === "admin:ticket") {
      const ckey = a.dataset.ckey;
      if (action === "admin:ticket") net.ui("admin", "refresh");
      if (ckey) {
        const text = prompt(`Reply to ${ckey}`);
        if (text) net.ui("admin", "pm", { ckey, text });
      } else net.verb("admin_panel");
    }
  }

  // ---- settings (text size, theme) ----
  settings = loadSettings();
  private toggleSettings(root: HTMLElement) {
    if (this.settingsEl) {
      this.settingsEl.remove();
      this.settingsEl = null;
      return;
    }
    const s = this.settings;
    const size = h("input", { type: "range", min: "9", max: "24", value: String(s.fontSize), oninput: (e: Event) => { s.fontSize = Number((e.target as HTMLInputElement).value); this.applySettings(); } });
    const theme = h("select", { onchange: (e: Event) => { s.theme = (e.target as HTMLSelectElement).value as "dark" | "light"; this.applySettings(); } }, h("option", { value: "dark", selected: s.theme === "dark" }, "Dark"), h("option", { value: "light", selected: s.theme === "light" }, "Light"));
    const lines = h("input", { type: "number", min: "200", max: "10000", value: String(s.maxLines), style: "width:80px", onchange: (e: Event) => { s.maxLines = Number((e.target as HTMLInputElement).value) || 1500; this.applySettings(); } });
    const vol = h("input", { type: "range", min: "0", max: "100", value: String(s.volume), oninput: (e: Event) => { s.volume = Number((e.target as HTMLInputElement).value); this.applySettings(); } });
    this.settingsEl = h("div", { class: "chat-settings" },
      h("b", null, "Chat settings"),
      h("label", null, "Text size ", size),
      h("label", null, "Theme ", theme),
      h("label", null, "Max lines ", lines),
      h("label", null, "Volume ", vol),
      h("label", null, h("input", { type: "checkbox", checked: s.aiVoice, onchange: (e: Event) => { s.aiVoice = (e.target as HTMLInputElement).checked; this.applySettings(); } }), " AI voice (text to speech)"),
      h("button", { onclick: () => clear(this.log) }, "Clear chat"),
      " ",
      h("button", { onclick: () => this.saveLog() }, "Save log"),
    );
    root.style.position = "relative";
    root.append(this.settingsEl);
  }

  applySettings() {
    const s = this.settings;
    document.documentElement.style.setProperty("--chat-size", `${s.fontSize}px`);
    document.body.classList.toggle("theme-light", s.theme === "light");
    this.max = s.maxLines;
    localStorage.setItem("vm-chat-settings", JSON.stringify(s));
    window.dispatchEvent(new CustomEvent("settings-changed", { detail: s }));
  }

  private saveLog() {
    const blob = new Blob([`<html><body>${this.log.innerHTML}</body></html>`], { type: "text/html" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `chatlog-${new Date().toISOString().slice(0, 19)}.html` });
    a.click();
  }
}

/** The AI voice. Plain browser speech synthesis, pitched down and flattened so it sounds like a machine.
 * (the original AI vox was prerecorded words, this can say anything) */
function speakRobot(text: string) {
  if (!("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text.replace(/[^\w\s.,!?'-]/g, " ").slice(0, 300));
  u.pitch = 0.4;
  u.rate = 0.9;
  u.volume = 0.8;
  const voices = speechSynthesis.getVoices();
  const robotish = voices.find((v) => /zira|david|daniel|alex|english/i.test(v.name)) ?? voices[0];
  if (robotish) u.voice = robotish;
  speechSynthesis.speak(u);
}

export interface ChatSettings {
  fontSize: number;
  theme: "dark" | "light";
  maxLines: number;
  volume: number;
  aiVoice: boolean;
}

function loadSettings(): ChatSettings {
  const def: ChatSettings = { fontSize: 13, theme: "dark", maxLines: 1500, volume: 70, aiVoice: true };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem("vm-chat-settings") ?? "{}") };
  } catch {
    return def;
  }
}

export const chat = new Chat();
