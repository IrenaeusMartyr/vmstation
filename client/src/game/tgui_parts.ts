// The building blocks the windows share: the ui-display, ui-section, ui-bar, ui-button and ui-notice components of the
// tgui interfaces
import { h } from "../ui/dom";
import type { WinCtx } from "./windows";

type Child = Node | string | null;
export const enum BtnState {
  None = "",
  Disabled = "disabled",
  Selected = "selected",
  Toggle = "toggle",
  Danger = "danger",
  Caution = "caution",
}

/** ui-button: an action with its params, a state and an optional Font Awesome icon */
export function button(c: WinCtx, label: Child | Child[], action: string, params?: Record<string, unknown>, state: BtnState | string | null = null, icon?: string) {
  const kids = Array.isArray(label) ? label : [label];
  return h(
    "button",
    {
      class: state && state !== BtnState.Disabled ? state : undefined,
      disabled: state === BtnState.Disabled,
      onclick: () => c.act(action, params),
    },
    icon ? h("i", { class: `fa fa-${icon}` }) : null,
    icon ? " " : null,
    ...kids,
  );
}
/** ui-display: a titled section */
export function display(title: string | null, ...kids: Child[]) {
  return h("div", { class: "section part-display" }, title ? h("h3", null, title) : null, ...kids);
}
/** ui-display with buttons at the right of its title */
export function buttonDisplay(title: string, buttons: Child[], ...kids: Child[]) {
  return h("div", { class: "section part-display" }, h("h3", null, title, h("div", { class: "tgui-buttons" }, ...buttons)), ...kids);
}
/** ui-subdisplay */
export function subdisplay(title: string, ...kids: Child[]) {
  return h("div", { class: "part-subdisplay" }, h("div", { class: "part-subtitle" }, title), ...kids);
}
/** ui-section: a label column and its content */
export function section(label: string | null, ...kids: Child[]) {
  return h("div", { class: "part-section" }, label ? h("span", { class: "label part-label" }, `${label}:`) : null, h("span", { class: "part-content" }, ...kids));
}
/** ui-bar: filled from min to max, coloured by state */
export function bar(min: number, max: number, value: number, state: string | null, text: string) {
  const pct = max - min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return h("div", { class: `bar part-bar ${state ?? ""}` }, h("div", { class: "part-fill", style: `width:${pct}%` }), h("span", { class: "part-bartext" }, text));
}
/** ui-notice */
export function notice(...kids: Child[]) {
  return h("div", { class: "notice" }, ...kids);
}
