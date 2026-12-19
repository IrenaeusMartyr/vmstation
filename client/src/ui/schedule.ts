// The server schedule as players see it, on the sign-in page and in the lobby: whether the server is open, a
// countdown to when it closes or next opens, and the next openings, all in the browser's own time zone
import type { ServerScheduleInfo } from "@vmstation/shared";
import { h } from "./dom";

/** The browser's IANA time zone */
export const browserTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Days, hours, minutes and seconds */
export function countdownText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const hrs = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return `${d ? `${d}d ` : ""}${d || hrs ? `${hrs}h ` : ""}${m}m ${sec}s`;
}

const dayTime: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const timeOnly: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/** "Sat, Dec 19, 6:00 PM - 11:00 PM", with the closing day too when it's another day */
function openingText([start, end]: [number, number]): string {
  const sameDay = new Date(start).toDateString() === new Date(end - 1).toDateString();
  return `${new Date(start).toLocaleString(undefined, dayTime)} - ${new Date(end).toLocaleString(undefined, sameDay ? timeOnly : dayTime)}`;
}

/**
 * The schedule box. Its countdown ticks every second until the box leaves the page; onTurn is called when the
 * countdown runs out (the server opens or closes)
 */
export function scheduleBox(info: ServerScheduleInfo, onTurn: () => void): HTMLElement | null {
  if (!info.enabled) return null;
  const target = info.open ? info.closesAt : info.opensAt;
  const count = h("b", null, target ? countdownText(target - Date.now()) : "");
  const headline = info.open
    ? h("div", { class: "schedule-state open" }, "The server is open. It closes in ", count, info.lastRound ? ". This is the last round before it does." : ".")
    : target
      ? h("div", { class: "schedule-state closed" }, "The server is closed. It opens in ", count, ".")
      : h("div", { class: "schedule-state closed" }, "The server is closed. No opening times are scheduled yet.");
  const box = h("div", { class: "schedule" },
    headline,
    info.upcoming?.length
      ? h("div", { class: "schedule-list" },
          h("div", { class: "schedule-title" }, `Opening times (${browserTimezone()})`),
          h("ul", null, ...info.upcoming.map((o) => h("li", null, openingText(o)))))
      : null,
  );
  if (target) {
    let mounted = false;
    const timer = window.setInterval(() => {
      if (box.isConnected) mounted = true;
      else if (mounted) {
        clearInterval(timer);
        return;
      }
      const left = target - Date.now();
      count.textContent = countdownText(left);
      if (left <= 0) {
        clearInterval(timer);
        onTurn();
      }
    }, 1000);
  }
  return box;
}
