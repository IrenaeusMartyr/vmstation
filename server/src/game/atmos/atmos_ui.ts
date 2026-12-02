// Shared pieces of the atmos device windows. The original used tgui templates (atmos_pump, atmos_filter,
// atmos_mixer, thermomachine); these render the same fields and send the same actions and params as those
// templates, as HTML pages in a tgui-style window.
import { escapeHtml } from "../../engine/atom";

/** A LabeledList row */
export const row = (label: string, value: string) => `<div class='line'><div class='statusLabel'>${label}:</div><div class='statusValue'>${value}</div></div>`;
/** A button; selected ones are highlighted. `prompt` asks for a value first, sent as params.value */
export const btn = (act: string, label: string, params: Record<string, unknown> = {}, selected = false, prompt = "") =>
  `<a href='#' class='${selected ? "linkOn" : ""}' data-act='${act}' data-p='${escapeHtml(JSON.stringify(params))}'${prompt ? ` data-prompt='${escapeHtml(prompt)}'` : ""}>${label}</a>`;
export const page = (rows: string[]) => ({ html: `<div class='statusDisplay'>${rows.join("")}<div class='clearBoth'></div></div>` });

/** A tgui numeric param: "max", "input" (prompted, arriving as params.value) or a number. null if nothing usable */
export function numericParam(params: Record<string, unknown>, key: string, max: number): number | null {
  const raw = params[key];
  if (raw === "max") return max;
  const v = raw === "input" || raw === undefined ? Number(params.value) : Number(raw);
  if (params.value === undefined && (raw === "input" || raw === undefined)) return null;
  return Number.isFinite(v) ? v : null;
}
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
