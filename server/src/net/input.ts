// Everything the client sends ends up here and gets handed to the right bit of the game.
// NEVER trust anything in `payload`. players are crafty little goblins
import { C2S, ALL_DIRS, type ClickInput, type MouseInput, type SayInput } from "@vmstation/shared";
import { clickOverLimit } from "./click_limiter";
import { refused } from "../game/refusals";
import type { Player } from "./player";
import { world } from "../engine/world";
import { canSeeForClick, clickOn, dragDrop, clientMouseDown, clientMouseUp, clientMouseDrag } from "../game/click";
import { runVerb } from "../game/verbs";
import { handleUIAction, closeUI } from "../game/ui";
import { hudAction } from "../game/hud";
import { lobbyAction } from "../game/lobby";
import { handleSay } from "../game/speech";
import { keyDown, keyUp } from "../game/keybindings";
import { chatOutputOf } from "../game/chat_output";

const VALID_DIRS = new Set<number>([0, ...ALL_DIRS]);
const KEY_NAME = /^(?:[A-Za-z0-9]{1,12}|`)$/;
/** The Secrets panel's movement key overrides: pressed direction -> direction moved */
export const movementRemap = new Map<number, number>();

/** The most messages of any kind a player may send in a second */
const MESSAGES_PER_SECOND = 60;
/**
 * The most of each kind in a second, for those that cost more than a step or a click: a verb, a window's action or
 * a prompt's answer can run a database query or build a whole page. Movement, keys and clicks share the 60
 */
export const MESSAGE_BUDGETS: Readonly<Record<string, number>> = {
  [C2S.verb]: 15,
  [C2S.ui]: 20,
  [C2S.ui_close]: 20,
  [C2S.hud]: 30,
  [C2S.drag]: 20,
  [C2S.say]: 5,
  [C2S.inputText]: 10,
  [C2S.ping]: 5,
  [C2S.typing]: 10,
  [C2S.chatTopic]: 10,
  [C2S.lobby]: 10,
};

/** Tiny rate limiter so one guy can't flood us with 10k clicks a second */
const buckets = new WeakMap<Player, { t: number; n: number; kinds: Map<string, number> }>();
function rateLimited(p: Player, type: string, now = Date.now()) {
  let b = buckets.get(p);
  if (!b || now - b.t > 1000) {
    b = { t: now, n: 0, kinds: new Map() };
    buckets.set(p, b);
  }
  if (++b.n > MESSAGES_PER_SECOND) return true;
  const budget = Object.hasOwn(MESSAGE_BUDGETS, type) ? MESSAGE_BUDGETS[type] : 0;
  if (!budget) return false;
  const n = (b.kinds.get(type) ?? 0) + 1;
  b.kinds.set(type, n);
  return n > budget;
}

/** What the web admin panel's page sends. It has no body, so nothing else a player can do is taken from it */
const PANEL_INPUTS = new Set<string>([C2S.say, C2S.verb, C2S.ui, C2S.ui_close, C2S.chatTopic, C2S.ping, C2S.inputText]);
/** And what its map sends, while it is open */
const PANEL_MAP_INPUTS = new Set<string>([C2S.move, C2S.click, C2S.mouseDown, C2S.mouseUp, C2S.mouseDrag, C2S.drag, C2S.hud]);

export function handleInput(p: Player, type: string, payload: any) {
  if (rateLimited(p, type)) {
    refused(p, "messages over the rate limit");
    return;
  }
  if (p.inPanel && !PANEL_INPUTS.has(type) && !(p.watching && PANEL_MAP_INPUTS.has(type))) {
    refused(p, "game input from the admin panel");
    return;
  }
  p.lastInput = Date.now();
  const mob = p.mob;
  switch (type) {
    case C2S.move: {
      let dir = Number(payload?.dir) | 0;
      if (!mob || !VALID_DIRS.has(dir)) return;
      // SSinput.movement_keys: admins can flip, scramble or remap everyone's movement
      dir = movementRemap.get(dir) ?? dir;
      mob.heldDir = dir;
      // React instantly instead of waiting for the next tick, feels way better
      if (dir && world.time >= mob.nextStep) mob.clientMove(dir);
      return;
    }
    case C2S.key: {
      // keyDown/keyUp: a BYOND key name ("W", "Numpad8", "Northwest", "F12", "Ctrl", "`")
      const key = payload?.key;
      if (typeof key !== "string" || !KEY_NAME.test(key)) return;
      if (payload.down) keyDown(p, key);
      else keyUp(p, key);
      return;
    }
    case C2S.click: {
      if (!mob || clickOverLimit(p)) return;
      const c = payload as ClickInput;
      if (c?.slot && !p.inPanel) {
        hudAction(p, { action: "slot", slot: String(c.slot), button: c.button, shift: !!c.shift, ctrl: !!c.ctrl, alt: !!c.alt, slotOnly: !!c.slotOnly });
        return;
      }
      const target = world.get(Number(c?.id));
      if (!target) return;
      clickOn(mob, target, {
        button: c.button === "right" || c.button === "middle" ? c.button : "left",
        shift: !!c.shift,
        ctrl: !!c.ctrl,
        alt: !!c.alt,
        px: Number(c.px) || 16,
        py: Number(c.py) || 16,
        ...(Number.isFinite(c.sx) && Number.isFinite(c.sy) ? { sx: Number(c.sx), sy: Number(c.sy) } : {}),
        dbl: !!(c as { dbl?: boolean }).dbl,
      });
      return;
    }
    case C2S.mouseDown:
    case C2S.mouseUp:
    case C2S.mouseDrag: {
      if (!mob) return;
      const m = payload as MouseInput;
      const named = world.get(Number(m?.id)) ?? null;
      // an atom the player has no sight of is no atom at all (the mouse is over nothing)
      const object = named && canSeeForClick(mob, named) ? named : null;
      if (named && !object) refused(p, "mouse events on something out of sight");
      const params = { px: Number(m?.px) || 16, py: Number(m?.py) || 16, sx: Number(m?.sx) || 0, sy: Number(m?.sy) || 0 };
      if (type === C2S.mouseDown) clientMouseDown(p, object, params);
      else if (type === C2S.mouseUp) clientMouseUp(p, object, params);
      else clientMouseDrag(p, object, params);
      return;
    }
    case C2S.drag: {
      if (!mob) return;
      const from = world.get(Number(payload?.from));
      const to = payload?.to === "slot" ? null : world.get(Number(payload?.to));
      if (from && !(canSeeForClick(mob, from) && (!to || canSeeForClick(mob, to)))) refused(p, "drags of something out of sight");
      else if (from) dragDrop(mob, from, to ?? null, typeof payload?.slot === "string" ? payload.slot : undefined);
      return;
    }
    case C2S.say: {
      const s = payload as SayInput;
      if (typeof s?.text !== "string") return;
      handleSay(p, s.text.slice(0, 2048), String(s.mode ?? "say"));
      return;
    }
    case C2S.inputText: {
      if (typeof payload?.id !== "number") return;
      p.answerInputText(payload.id, typeof payload.text === "string" ? payload.text.slice(0, 2048) : null);
      return;
    }
    case C2S.ping:
      if (typeof payload?.id === "number") p.answerPing(payload.id);
      return;
    case C2S.typing: {
      if (mob) {
        mob.typing = !!payload?.typing;
        mob.updateIcon();
      }
      return;
    }
    case C2S.verb: {
      if (typeof payload?.name !== "string") return;
      runVerb(p, payload.name, payload.args ?? {});
      return;
    }
    case C2S.ui: {
      if (typeof payload?.id !== "string" || typeof payload?.action !== "string") return;
      handleUIAction(p, payload.id, payload.action, payload.params ?? {});
      return;
    }
    case C2S.ui_close: {
      if (typeof payload?.id === "string") closeUI(p, payload.id);
      return;
    }
    case C2S.hud: {
      if (typeof payload?.action !== "string") return;
      hudAction(p, payload);
      return;
    }
    case C2S.chatTopic: {
      // ?_src_=chat&proc=...: the chat calling one of its chatOutput's procs
      if (typeof payload?.proc !== "string") return;
      const params = payload.params && typeof payload.params === "object" ? (payload.params as Record<string, unknown>) : {};
      void chatOutputOf(p).topic(payload.proc, params);
      return;
    }
    case C2S.lobby: {
      if (typeof payload?.action !== "string") return;
      lobbyAction(p, payload.action, payload);
      return;
    }
  }
}
