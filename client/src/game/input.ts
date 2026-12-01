// keyboard. Hotkey mode by default like tg: WASD to move, the usual letters for actions.
// Everything is rebindable from the keybinds window (saved in your prefs)
import { NORTH, SOUTH, EAST, WEST, C2S } from "@vmstation/shared";
import { net } from "./net";
import { chat } from "./chat";
import { windows } from "./windows";

export const DEFAULT_BINDS: Record<string, string> = {
  north: "w", south: "s", east: "d", west: "a",
  say: "t", ooc: "o", me: "m", looc: "l", whisper: "y",
  drop: "q", equip: "e", throw: "r", activate: "z", swap: "x", resist: "b", rest: "v",
  stoppull: "c", intent_help: "1", intent_disarm: "2", intent_grab: "3", intent_harm: "4", intent_cycle: "f",
  walk: "ctrl", adminhelp: "f1",
};

export const BIND_LABELS: Record<string, string> = {
  north: "Move north", south: "Move south", east: "Move east", west: "Move west",
  say: "Say", ooc: "OOC", me: "Emote (me)", looc: "LOOC", whisper: "Whisper", drop: "Drop held item", equip: "Quick equip",
  throw: "Toggle throw mode", activate: "Use held item", swap: "Swap hands", resist: "Resist", rest: "Rest", stoppull: "Stop pulling",
  intent_help: "Help intent", intent_disarm: "Disarm intent", intent_grab: "Grab intent", intent_harm: "Harm intent", intent_cycle: "Cycle intent",
  walk: "Hold to walk", adminhelp: "Adminhelp",
};

class Input {
  binds: Record<string, string> = { ...DEFAULT_BINDS };
  private held = new Set<string>();
  private lastDir = 0;
  private walking = false;

  setBinds(custom: Record<string, string> | undefined) {
    this.binds = { ...DEFAULT_BINDS, ...(custom ?? {}) };
  }

  private actionFor(key: string): string | undefined {
    for (const [a, k] of Object.entries(this.binds)) if (k === key) return a;
    return undefined;
  }

  install() {
    window.addEventListener("keydown", (e) => this.down(e));
    window.addEventListener("keyup", (e) => this.up(e));
    window.addEventListener("blur", () => {
      this.held.clear();
      this.sendDir();
    });
  }

  private typing() {
    const a = document.activeElement;
    return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a as HTMLElement).isContentEditable);
  }

  private keyName(e: KeyboardEvent) {
    if (e.key === "Control") return "ctrl";
    if (e.key === "Shift") return "shift";
    if (e.key === "Alt") return "alt";
    return e.key.toLowerCase();
  }

  private arrowDir(k: string) {
    return k === "arrowup" ? NORTH : k === "arrowdown" ? SOUTH : k === "arrowleft" ? WEST : k === "arrowright" ? EAST : 0;
  }

  private down(e: KeyboardEvent) {
    // A bare Alt press would focus the browser's menu bar and eat the alt click that follows
    if (e.key === "Alt") e.preventDefault();
    if (e.key === "Escape" && !this.typing()) {
      windows.closeTop();
      return;
    }
    if (this.typing()) return;
    const k = this.keyName(e);
    // Alt + arrows (or alt + wasd) = turn on the spot. from the issue list
    if (e.altKey) {
      const d = this.arrowDir(k) || this.dirForMove(this.actionFor(k));
      if (d) {
        net.send(C2S.face, { dir: d });
        e.preventDefault();
        return;
      }
    }
    if (e.key === "Enter") {
      chat.focus("say");
      e.preventDefault();
      return;
    }
    const arrow = this.arrowDir(k);
    const action = arrow ? null : this.actionFor(k);
    if (arrow || (action && this.dirForMove(action))) {
      e.preventDefault();
      this.held.add(arrow ? k : action!);
      this.sendDir();
      return;
    }
    if (!action || e.repeat) return;
    e.preventDefault();
    switch (action) {
      case "say": return chat.focus("say");
      case "ooc": return chat.focus("ooc");
      case "me": return chat.focus("me");
      case "looc": return chat.focus("looc");
      case "whisper": return chat.focus("whisper");
      case "adminhelp": return chat.focus("adminhelp");
      case "drop": return net.hud("drop");
      case "equip": return net.hud("equip");
      case "throw": return net.hud("throw");
      case "activate": return net.hud("activate");
      case "swap": return net.hud("swap");
      case "resist": return net.hud("resist");
      case "rest": return net.hud("rest");
      case "stoppull": return net.hud("pull");
      case "intent_help": return net.hud("intent", { intent: "help" });
      case "intent_disarm": return net.hud("intent", { intent: "disarm" });
      case "intent_grab": return net.hud("intent", { intent: "grab" });
      case "intent_harm": return net.hud("intent", { intent: "harm" });
      case "intent_cycle": return net.hud("intent", { intent: "cycle" });
      case "walk":
        if (!this.walking) {
          this.walking = true;
          net.hud("walk");
        }
        return;
    }
  }

  private up(e: KeyboardEvent) {
    if (e.key === "Alt") e.preventDefault();
    const k = this.keyName(e);
    const arrow = this.arrowDir(k);
    const action = arrow ? null : this.actionFor(k);
    if (action === "walk" && this.walking) {
      this.walking = false;
      net.hud("walk");
    }
    if (arrow) this.held.delete(k);
    if (action) this.held.delete(action);
    this.sendDir();
  }

  private dirForMove(a: string | undefined) {
    return a === "north" ? NORTH : a === "south" ? SOUTH : a === "east" ? EAST : a === "west" ? WEST : 0;
  }

  private sendDir() {
    let d = 0;
    for (const h of this.held) d |= this.arrowDir(h) || this.dirForMove(h);
    // Opposite keys cancel out
    if ((d & NORTH) && (d & SOUTH)) d &= ~(NORTH | SOUTH);
    if ((d & EAST) && (d & WEST)) d &= ~(EAST | WEST);
    if (d !== this.lastDir) {
      this.lastDir = d;
      net.move(d);
    }
  }
}

export const input = new Input();
