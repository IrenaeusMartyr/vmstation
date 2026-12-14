// Everything the client sends ends up here and gets handed to the right bit of the game.
// NEVER trust anything in `payload`. players are crafty little goblins
import { C2S, ALL_DIRS, type ClickInput, type MouseInput, type SayInput } from "@vmstation/shared";
import type { Player } from "./player";
import { world } from "../engine/world";
import { clickOn, dragDrop, clientMouseDown, clientMouseUp, clientMouseDrag } from "../game/click";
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

/** Tiny rate limiter so one guy can't flood us with 10k clicks a second */
const buckets = new WeakMap<Player, { t: number; n: number }>();
function rateLimited(p: Player, max = 60) {
  const now = Date.now();
  let b = buckets.get(p);
  if (!b || now - b.t > 1000) {
    b = { t: now, n: 0 };
    buckets.set(p, b);
  }
  return ++b.n > max;
}

export function handleInput(p: Player, type: string, payload: any) {
  if (rateLimited(p)) return;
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
      if (dir && Date.now() >= mob.nextStep) mob.clientMove(dir);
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
      if (!mob) return;
      const c = payload as ClickInput;
      if (c?.slot) {
        hudAction(p, { action: "slot", slot: String(c.slot), button: c.button, shift: !!c.shift, ctrl: !!c.ctrl, alt: !!c.alt });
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
      const object = world.get(Number(m?.id)) ?? null;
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
      if (from) dragDrop(mob, from, to ?? null, typeof payload?.slot === "string" ? payload.slot : undefined);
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
