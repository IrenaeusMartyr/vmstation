// The Server Schedule panel, which /vm/station adds (admin/schedule_panel.ts): admins with SERVER rights set the
// weekly hours the server is open. The times are edited in the browser's time zone, which is saved with them
import type { ServerScheduleInfo, ServerScheduleWindow } from "@vmstation/shared";
import { h } from "../ui/dom";
import { browserTimezone, scheduleBox } from "../ui/schedule";
import { registerWindow, type WinCtx } from "./windows";

const DAYS: readonly string[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MINUTES_PER_DAY = 24 * 60;
/** A new opening time: Saturday, 18:00 to 23:00 */
const NEW_WINDOW: ServerScheduleWindow = { day: 6, open: 18 * 60, close: 23 * 60 };

interface ScheduleData {
  enabled: boolean;
  timezone: string;
  windows: ServerScheduleWindow[];
  info: ServerScheduleInfo;
}

interface Draft {
  enabled: boolean;
  windows: ServerScheduleWindow[];
}

/** How far a zone's clocks are ahead of UTC now, in minutes */
function zoneOffsetMinutes(tz: string, t: number): number {
  const parts: Record<string, number> = {};
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  for (const p of f.formatToParts(t)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((wall - (t - (t % MINUTE_MS))) / MINUTE_MS);
}
const MINUTE_MS = 60_000;

/** The opening times moved from the zone they were saved in to the browser's, at today's offsets */
function toBrowserZone(d: ScheduleData): ServerScheduleWindow[] {
  const now = Date.now();
  const shift = zoneOffsetMinutes(browserTimezone(), now) - zoneOffsetMinutes(d.timezone, now);
  const wrap = (n: number, m: number) => ((n % m) + m) % m;
  return d.windows.map((w) => {
    const open = w.open + shift;
    return { day: wrap(w.day + Math.floor(open / MINUTES_PER_DAY), 7), open: wrap(open, MINUTES_PER_DAY), close: wrap(w.close + shift, MINUTES_PER_DAY) };
  });
}

const toClock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromClock = (s: string) => {
  const [hh, mm] = s.split(":").map(Number);
  return Number.isFinite(hh) && Number.isFinite(mm) ? hh * 60 + mm : null;
};

registerWindow("serverschedule", (c: WinCtx) => {
  const d = c.data as ScheduleData;
  // A fresh copy to edit whenever the server sends the schedule (opened, saved, refreshed)
  const key = JSON.stringify([d.enabled, d.timezone, d.windows]);
  if (c.state.key !== key) {
    c.state.key = key;
    c.state.draft = { enabled: d.enabled, windows: toBrowserZone(d) } satisfies Draft;
  }
  const draft = c.state.draft as Draft;
  const rerender = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  const tz = browserTimezone();

  const enabled = h("input", { type: "checkbox", checked: draft.enabled }) as HTMLInputElement;
  enabled.addEventListener("change", () => (draft.enabled = enabled.checked));

  const rows = draft.windows.map((w, i) => {
    const day = h("select", null, ...DAYS.map((name, n) => h("option", { value: String(n), selected: n === w.day }, name))) as HTMLSelectElement;
    day.addEventListener("change", () => (w.day = Number(day.value)));
    const clock = (field: "open" | "close") => {
      const input = h("input", { type: "time", value: toClock(w[field]) }) as HTMLInputElement;
      input.addEventListener("change", () => {
        const m = fromClock(input.value);
        if (m !== null) w[field] = m;
      });
      return input;
    };
    return h("tr", null,
      h("td", null, day), h("td", null, clock("open")), h("td", null, clock("close")),
      h("td", null, h("button", { onclick: () => { draft.windows.splice(i, 1); rerender(); } }, "Remove")),
    );
  });

  c.body.append(
    h("div", { class: "section" },
      h("h3", null, "Now"),
      d.info.enabled ? scheduleBox(d.info, () => c.act("refresh")) : h("div", null, "No schedule: the server is open around the clock."),
    ),
    h("div", { class: "section" },
      h("h3", null, "Opening times"),
      h("label", null, enabled, " Use the schedule (off, the server is open around the clock)"),
      h("div", { class: "dim" }, `Times are in your time zone, ${tz}.${d.windows.length && d.timezone !== tz ? ` They were saved in ${d.timezone}.` : ""} A closing time at or before the opening time is the next day.`),
      h("table", null,
        h("tr", null, h("th", null, "Day"), h("th", null, "Opens"), h("th", null, "Closes"), h("th", null, "")),
        ...rows,
      ),
      h("div", { class: "row" },
        h("button", { onclick: () => { draft.windows.push({ ...NEW_WINDOW }); rerender(); } }, "Add opening time"),
        h("button", { onclick: () => c.act("save", { schedule: { enabled: draft.enabled, timezone: tz, windows: draft.windows } }) }, "Save"),
        h("button", { onclick: () => { c.state.key = null; c.act("refresh"); } }, "Revert"),
      ),
    ),
    h("div", { class: "dim" }, "Outside the opening times only admins can connect and no round starts. A round still going at closing time gets the emergency shuttle, which can't be recalled; if it can't come, the self-destruct is armed for 15 minutes and can't be disarmed."),
  );
});
