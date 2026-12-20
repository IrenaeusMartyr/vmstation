// The part of client/Click() that ignores clicks past SECOND_CLICK_LIMIT and MINUTE_CLICK_LIMIT, and tells the admins
// when somebody reaches the minute's. Admins aren't limited
import { settings } from "../config";
import { world } from "../engine/world";
import { keyName } from "../game/investigate";
import { messageAdmins } from "../game/announce";
import { log, LogCategory } from "../log";
import type { Player } from "./player";

/** world.time is in milliseconds */
const SECOND = 1000;
const MINUTE = 60000;

interface Clicks {
  minute: number;
  inMinute: number;
  second: number;
  inSecond: number;
  adminsWarnedAt: number;
}
const limiters = new WeakMap<Player, Clicks>();

/** Counts a click. Returns whether it is one too many */
export function clickOverLimit(p: Player): boolean {
  if (p.rank) return false;
  const { minuteClickLimit, secondClickLimit } = settings.game;
  const minute = Math.floor(world.time / MINUTE);
  const second = Math.floor(world.time / SECOND);
  let c = limiters.get(p);
  if (!c) limiters.set(p, (c = { minute, inMinute: 0, second, inSecond: 0, adminsWarnedAt: -1 }));
  if (c.minute !== minute) Object.assign(c, { minute, inMinute: 0 });
  if (minuteClickLimit && ++c.inMinute > minuteClickLimit) {
    let msg = "Your previous click was ignored because you've done too many in a minute.";
    if (c.adminsWarnedAt !== minute) {
      c.adminsWarnedAt = minute;
      msg += " Administrators have been informed.";
      const report = `${keyName(p.mob ?? p.userkey)} Has hit the per-minute click limit of ${minuteClickLimit} clicks in a given game minute`;
      log(LogCategory.Game, report);
      messageAdmins(report);
    }
    p.toChat(`<span class='danger'>${msg}</span>`);
    return true;
  }
  if (c.second !== second) Object.assign(c, { second, inSecond: 0 });
  if (secondClickLimit && ++c.inSecond > secondClickLimit) {
    p.toChat("<span class='danger'>Your previous click was ignored because you've done too many in a second</span>");
    return true;
  }
  return false;
}
