// The launchpad windows: launchpad_console.ract and launchpad_remote.ract
import { h } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";
import { BtnState, button, display, section } from "./kinds_ntos";

/** The pad's name, the arrows that aim it, where it points and its two buttons */
function launchpadControls(c: WinCtx, manual: boolean) {
  const d = c.data;
  const cell = (label: string, action: string) => h("td", { style: "text-align:center" }, button(c, label, action));
  return [
    section("Launchpad", h("b", null, d.pad_name), h("br"), button(c, "Rename", "rename", undefined, null, "pencil-alt"), button(c, "Remove", "remove", undefined, BtnState.Danger, "times")),
    section(
      "Set Target",
      h(
        "table",
        null,
        h("tr", null, cell("↖", "up-left"), cell("↑", "up"), cell("↗", "up-right")),
        h("tr", null, cell("←", "left"), cell("R", "reset"), cell("→", "right")),
        h("tr", null, cell("↙", "down-left"), cell("↓", "down"), cell("↘", "down-right")),
      ),
      ...(manual ? [h("hr"), button(c, "Set X", "manual_x"), button(c, "Set Y", "manual_y")] : []),
    ),
    section("Current Target", `${d.abs_y} ${d.north_south}`, h("br"), `${d.abs_x} ${d.east_west}`),
    section("Activate", h("span", { title: "Teleport everything on the pad to the target." }, button(c, "Launch", "launch")), h("span", { title: "Teleport everything from the target to the pad." }, button(c, "Pull", "pull"))),
  ];
}
registerWindow("launchpad_console", (c) => {
  const d = c.data;
  if (d.screen === "empty") c.body.append(h("div", { class: "notice" }, "No launchpad connected."));
  else if (d.screen === "select") c.body.append(display("Launchpad Selection", ...d.launchpads.flatMap((p: { name: string; id: number; inactive: boolean }) => [button(c, p.name, "select_pad", { id: p.id }, p.inactive ? BtnState.Disabled : null), h("br")])));
  else c.body.append(display("Controls", button(c, "Return", "return", undefined, null, "undo"), ...(d.pad_active ? launchpadControls(c, true) : [h("div", { class: "notice" }, "Launchpad not responding.")])));
});
registerWindow("launchpad_remote", (c) => {
  const d = c.data;
  if (!d.has_pad) c.body.append(display("Controls", section("Warning", "No launchpad found. Link the remote to a launchpad.")));
  else if (d.pad_closed) c.body.append(display("Controls", section("Warning", "Launchpad closed.")));
  else c.body.append(display("Controls", ...launchpadControls(c, false)));
});
