// The keyboard, as SSinput's macro sets had it. Every key reaches the server by its BYOND name (keyDown/keyUp), which
// runs the keybindings; movement is worked out here from the movement keys held. The Hotkeys preference picks the
// "default" set: keys play, Tab moves the focus between the map and the input bar, T, O and M open say, OOC and me.
// Without it the "old_default" set: you type into the input bar, and only the arrows, Home, End, Page Up and Down,
// Insert, Delete, Ctrl, Alt and the F keys play (Ctrl and a letter for the letter bindings); Tab swaps to the
// "old_hotkeys" set, which plays like "default" until Tab swaps back.
import { NORTH, SOUTH, EAST, WEST, C2S } from "@vmstation/shared";
import { net } from "./net";
import { altClickKeyMoved, releaseAltClick } from "./alt_click";
import { chat } from "./chat";
import { windows } from "./windows";

enum MacroSet {
  Default = "default",
  OldDefault = "old_default",
  OldHotkeys = "old_hotkeys",
}

/** SSinput.movement_keys */
const MOVEMENT_KEYS: Readonly<Record<string, number>> = {
  W: NORTH, A: WEST, S: SOUTH, D: EAST,
  North: NORTH, West: WEST, South: SOUTH, East: EAST,
};

/** oldmode_keys: what old_default sends to the game while you type */
const OLDMODE_KEYS = new Set([
  "North", "East", "South", "West", "Northeast", "Southeast", "Northwest", "Southwest", "Insert", "Delete", "Ctrl", "Alt",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
]);

/** oldmode_ctrl_override_keys: Ctrl and one of these sends the letter in old_default */
const OLDMODE_CTRL_OVERRIDE_KEYS = new Set(["W", "A", "S", "D", "1", "2", "3", "4", "B", "E", "F", "G", "H", "Q", "R", "X", "Y", "Z"]);

/** The hotkey sets' own macros, which open the input bar in a mode instead of reaching the game */
const CHAT_MACROS: Readonly<Record<string, "say" | "ooc" | "me">> = { T: "say", O: "ooc", M: "me" };

/** BYOND's name for a key: letters and digits by their place on the keyboard, the arrows and the keys around them
 * as directions, the numpad's numbers as Numpad0 to Numpad9 */
function byondKey(e: KeyboardEvent): string | null {
  if (e.code.startsWith("Numpad") && /^\d$/.test(e.key)) return e.code;
  switch (e.key) {
    case "ArrowUp": return "North";
    case "ArrowDown": return "South";
    case "ArrowLeft": return "West";
    case "ArrowRight": return "East";
    case "Home": return "Northwest";
    case "End": return "Southwest";
    case "PageUp": return "Northeast";
    case "PageDown": return "Southeast";
    case "Clear": return "Center";
    case "Insert": return "Insert";
    case "Delete": return "Delete";
    case "Tab": return "Tab";
    case "Escape": return "Escape";
    case "Backspace": return "Back";
    case "Enter": return "Return";
    case " ": return "Space";
    case "Control": return "Ctrl";
    case "Shift": return "Shift";
    case "Alt": return "Alt";
  }
  if (/^F\d{1,2}$/.test(e.key)) return e.key;
  if (e.code.startsWith("Key")) return e.code.slice(3);
  if (e.code.startsWith("Digit")) return e.code.slice(5);
  if (e.code === "Backquote") return "`";
  return null;
}

class Input {
  private macro = MacroSet.OldDefault;
  /** keys_held: the keys the game has been told are down */
  private held = new Set<string>();
  private lastDir = 0;
  /** F2: the client's own screenshot */
  onScreenshot: () => void = () => {};

  install() {
    window.addEventListener("keydown", (e) => this.down(e));
    window.addEventListener("keyup", (e) => this.up(e));
    window.addEventListener("blur", () => {
      for (const k of this.held) net.send(C2S.key, { key: k, down: false });
      this.held.clear();
      releaseAltClick();
      this.sendDir();
    });
  }

  /** set_macros() and the hotkeys preference: the macro set. The game starts with the map focused, not the input bar */
  setHotkeys(hotkeys: boolean) {
    this.macro = hotkeys ? MacroSet.Default : MacroSet.OldDefault;
    this.focusMap();
  }

  private focusInput() {
    chat.input.focus();
  }

  private focusMap() {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private inputFocused() {
    return document.activeElement === chat.input;
  }

  /** Typing into a window's own field: nothing reaches the game */
  private typingElsewhere() {
    const a = document.activeElement;
    if (!a || a === chat.input) return false;
    return a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a as HTMLElement).isContentEditable;
  }

  private down(e: KeyboardEvent) {
    // A bare Alt press would focus the browser's menu bar and eat the alt click that follows
    if (e.key === "Alt") e.preventDefault();
    if (e.key === "Escape" && !this.typingElsewhere() && !this.inputFocused()) {
      windows.closeTop();
      return;
    }
    if (this.typingElsewhere()) return;
    const key = byondKey(e);
    if (!key) return;
    // Ctrl+C (or Ctrl+X) with text selected in a window or the chat copies it, rather than going to the game as a
    // hotkey. In a field, the input bar included, Ctrl+V and the rest are the field's already
    if ((e.ctrlKey || e.metaKey) && (key === "C" || key === "X") && !this.inputFocused() && (window.getSelection()?.toString() ?? "") !== "") return;
    if (key === "Tab") {
      e.preventDefault();
      this.tab();
      return;
    }
    if (!this.inputFocused() && altClickKeyMoved(key, true)) {
      e.preventDefault();
      return;
    }
    const sent = this.translate(key, e);
    if (sent === undefined) return;
    e.preventDefault();
    if (e.repeat || this.held.has(sent)) return;
    if (sent === "F2") this.onScreenshot();
    this.held.add(sent);
    net.send(C2S.key, { key: sent, down: true });
    this.sendDir();
  }

  private up(e: KeyboardEvent) {
    if (e.key === "Alt") e.preventDefault();
    const key = byondKey(e);
    if (!key || altClickKeyMoved(key, false) || !this.held.delete(key)) return;
    net.send(C2S.key, { key, down: false });
    this.sendDir();
  }

  /** What the current macro set does with a key: the key name sent to the game, or undefined when it doesn't reach it */
  private translate(key: string, e: KeyboardEvent): string | undefined {
    if (this.macro === MacroSet.OldDefault) {
      if (e.ctrlKey && key === "T") return void chat.focus("say");
      if (e.ctrlKey && key === "O") return void chat.focus("ooc");
      if (OLDMODE_KEYS.has(key)) return key;
      if (e.ctrlKey && OLDMODE_CTRL_OVERRIDE_KEYS.has(key)) return key;
      // Anything else is typed into the input bar
      if (!this.inputFocused() && key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) this.focusInput();
      return undefined;
    }
    // default and old_hotkeys: typing in the input bar stays typing
    if (this.inputFocused()) return undefined;
    const chatMode = CHAT_MACROS[key];
    if (chatMode && !e.ctrlKey && !e.altKey) {
      // Focus on keyup's heels, so the letter itself isn't typed into the bar
      setTimeout(() => chat.focus(chatMode));
      return undefined;
    }
    if (key === "Back") {
      chat.input.value = "";
      return undefined;
    }
    return key;
  }

  /** Tab: the focus between the map and the input bar, or the old sets' swap */
  private tab() {
    switch (this.macro) {
      case MacroSet.Default:
        if (this.inputFocused()) this.focusMap();
        else this.focusInput();
        return;
      case MacroSet.OldDefault:
        this.macro = MacroSet.OldHotkeys;
        this.focusMap();
        return;
      case MacroSet.OldHotkeys:
        this.macro = MacroSet.OldDefault;
        this.focusInput();
        return;
    }
  }

  /** keyLoop(): the movement keys held, none while Ctrl is, opposite directions cancelling out */
  private sendDir() {
    let d = 0;
    if (!this.held.has("Ctrl")) for (const k of this.held) d |= MOVEMENT_KEYS[k] ?? 0;
    if ((d & NORTH) && (d & SOUTH)) d &= ~(NORTH | SOUTH);
    if ((d & EAST) && (d & WEST)) d &= ~(EAST | WEST);
    if (d !== this.lastDir) {
      this.lastDir = d;
      net.move(d);
    }
  }
}

export const input = new Input();
