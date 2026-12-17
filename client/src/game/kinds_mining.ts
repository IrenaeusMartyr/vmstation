// Mining windows drawn from their tgui interfaces: labor_claim_console.ract
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { BtnState, button, display, section } from "./tgui_parts";

interface SheetValue {
  ore: string;
  value: number;
}

/** labor_claim_console.ract: the ore values, the unclaimed points and the way home */
registerWindow("labor_claim_console", (c) => {
  const d = c.data as { ores: SheetValue[]; unclaimed_points?: number; id_points?: number; status_info: string; can_go_home: boolean };
  c.body.append(
    display("Ore values", ...(d.ores ?? []).map((o) => section(o.ore, h("span", null, String(o.value))))),
    display("Points", section("Unclaimed points", h("span", null, d.unclaimed_points === undefined ? "" : String(d.unclaimed_points)), button(c, "Claim points", "claim_points", undefined, d.unclaimed_points ? null : BtnState.Disabled))),
    display(null, h("span", null, `Points: ${d.id_points ?? ""}`), section("Status", h("span", null, d.status_info), button(c, "Move shuttle", "move_shuttle", undefined, d.can_go_home ? null : BtnState.Disabled))),
  );
});
