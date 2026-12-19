// Machine and ghost windows drawn from their tgui interfaces: portable_generator.ract, turbine_computer.ract,
// solar_control.ract, disposal_unit.ract, vr_sleeper.ract, holodeck.ract, gulag_console.ract,
// gulag_item_reclaimer.ract, spawners_menu.ract, notificationpanel.ract and ntos_supermatter_monitor.ract
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { BtnState, bar, button, buttonDisplay, display, notice, section } from "./tgui_parts";

const when = (disabled: boolean) => (disabled ? BtnState.Disabled : null);
const selected = (on: boolean) => (on ? BtnState.Selected : null);
const span = (text: string, cls?: string | null) => h("span", cls ? { class: cls } : null, text);
const right = (...kids: Node[]) => h("div", { style: "float:right" }, ...kids);

// ---- portable_generator.ract ----
registerWindow("portable_generator", (c) => {
  const d = c.data as { active: boolean; sheet_name: string; sheets: number; stack_percent: number; anchored: boolean; connected: number; ready_to_boot: boolean; power_generated: string; power_output: string; power_available: string | number; current_heat: number };
  const heat = d.current_heat < 100 ? span("Nominal", "good") : d.current_heat < 200 ? span("Caution", "average") : span("DANGER", "bad");
  if (!d.anchored) c.body.append(notice(span("Generator not anchored.")));
  c.body.append(
    display(
      "Status",
      section("Power switch", d.active ? button(c, "On", "toggle_power", undefined, BtnState.Selected, "power-off") : button(c, "Off", "toggle_power", undefined, when(!d.ready_to_boot), "close")),
      section(`${d.sheet_name} sheets`, span(String(d.sheets), d.sheets > 5 ? "good" : d.sheets > 0 ? "average" : "bad"), d.sheets >= 1 ? button(c, "Eject", "eject", undefined, when(d.active)) : null),
      section("Current sheet level", bar(0, 100, d.stack_percent, d.stack_percent > 50 ? "good" : d.stack_percent > 15 ? "average" : "bad", `${d.stack_percent.toFixed(0)}%`)),
      section("Heat level", heat),
    ),
    display(
      "Output",
      section("Current output", d.power_output),
      section("Adjust output", button(c, d.power_generated, "lower_power", undefined, null, "minus"), button(c, d.power_generated, "higher_power", undefined, null, "plus")),
      section("Power available", span(d.connected ? String(d.power_available) : "Unconnected", d.connected ? null : "bad")),
    ),
  );
});

// ---- turbine_computer.ract ----
registerWindow("turbine_computer", (c) => {
  const d = c.data as { compressor_broke: boolean; turbine_broke: boolean; broken: boolean; online: boolean; power: string; rpm: number; temp: number };
  const reading = (value: string | number) => (d.broken ? "--" : String(value));
  const inoperable = (part: string) => [h("br"), "[ ", span(`${part} is inoperable`, "bad"), " ]"];
  c.body.append(
    notice(section("Reconnect", right(button(c, "Reconnect", "reconnect", undefined, null, "refresh")))),
    display(
      "Turbine Controller",
      section(
        "Status",
        d.broken ? span("Broken", "bad") : span(d.online ? "Online" : "Offline", d.online ? "good" : "bad"),
        right(button(c, "On", "power-on", undefined, d.broken ? BtnState.Disabled : selected(d.online), "power-off"), button(c, "Off", "power-off", undefined, d.broken ? BtnState.Disabled : selected(!d.online), "close")),
        ...(d.compressor_broke ? inoperable("Compressor") : []),
        ...(d.turbine_broke ? inoperable("Turbine") : []),
      ),
    ),
    display("Status", section("Turbine Speed", span(`${reading(d.rpm)} RPM`)), section("Internal Temp", span(`${reading(d.temp)} K`)), section("Generated Power", span(reading(d.power)))),
  );
});

// ---- solar_control.ract ----
registerWindow("solar_control", (c) => {
  const d = c.data as { generated: number; angle: number; direction: string; tracking_state: number; tracking_rate: number; rotating_way: string; connected_panels: number; connected_tracker: boolean };
  const adjust = (action: string, by: number, icon: string) => button(c, `${Math.abs(by)}°`, action, { adjust: by }, null, icon);
  const mode = (label: string, to: number, icon: string, state = selected(d.tracking_state === to)) => button(c, label, "tracking", { mode: to }, state, icon);
  c.body.append(
    display(
      "Status",
      section("Generated Power", `${d.generated}W`),
      section("Orientation", span(`${Math.round(d.angle)}° (${d.direction})`)),
      section("Adjust Angle", adjust("angle", -15, "step-backward"), adjust("angle", -5, "backward"), adjust("angle", 5, "forward"), adjust("angle", 15, "step-forward")),
    ),
    display(
      "Tracking",
      section("Tracker Mode", mode("Off", 0, "close"), mode("Timed", 1, "clock-o"), d.connected_tracker ? mode("Auto", 2, "refresh") : mode("Auto", 2, "refresh", BtnState.Disabled)),
      section("Tracking Rate", span(`${Math.round(d.tracking_rate)}°/h (${d.rotating_way})`)),
      section("Adjust Rate", adjust("rate", -180, "fast-backward"), adjust("rate", -30, "step-backward"), adjust("rate", -5, "backward"), adjust("rate", 5, "forward"), adjust("rate", 30, "step-forward"), adjust("rate", 180, "fast-forward")),
    ),
    buttonDisplay(
      "Devices",
      [button(c, "Refresh", "refresh", undefined, null, "refresh")],
      section("Solar Tracker", span(d.connected_tracker ? "Found" : "Not Found", d.connected_tracker ? "good" : "bad")),
      section("Solar Panels", span(`${d.connected_panels} Panels Connected`, d.connected_panels ? "good" : "bad")),
    ),
  );
});

// ---- disposal_unit.ract ----
registerWindow("disposal_unit", (c) => {
  const d = c.data as { flush: boolean; full_pressure: boolean; pressure_charging: boolean; panel_open: boolean; per: number; isai: boolean };
  const state = d.full_pressure ? span("Ready", "good") : d.panel_open ? span("Power Disabled", "bad") : d.pressure_charging ? span("Pressurizing", "average") : span("Off", "bad");
  c.body.append(
    display(
      null,
      section("State", state),
      section("Pressure", bar(0, 100, d.per, "good", `${d.per}%`)),
      section("Handle", button(c, d.flush ? "Disengage" : "Engage", d.flush ? "handle-0" : "handle-1", undefined, when(d.isai || d.panel_open), d.flush ? "toggle-on" : "toggle-off")),
      section("Eject", button(c, "Eject Contents", "eject", undefined, when(d.isai), "sign-out")),
      section("Power", button(c, "", d.pressure_charging ? "pump-0" : "pump-1", undefined, d.panel_open ? BtnState.Disabled : selected(d.pressure_charging), "power-off")),
    ),
  );
});

// ---- vr_sleeper.ract ----
registerWindow("vr_sleeper", (c) => {
  const d = c.data as { vr_avatar: { name: string; status: string; health: number; maxhealth: number } | null; toggle_open: boolean; emagged: boolean; isoccupant: boolean };
  const v = d.vr_avatar;
  const state = v && (v.health > v.maxhealth / 1.5 ? "good" : v.health > v.maxhealth / 3 ? "average" : "bad");
  c.body.append(
    display(
      null,
      d.emagged ? notice(span("Safety restraints disabled.")) : null,
      v
        ? display("Virtual Avatar", section("Name", v.name), section("Status", v.status), section("Health", bar(0, v.maxhealth, v.health, state, `${Math.round(v.health)}/${v.maxhealth}`)))
        : display("Virtual Avatar", "No Virtual Avatar detected"),
      display(
        "VR Commands",
        button(c, `${d.toggle_open ? "Close" : "Open"} the VR Sleeper`, "toggle_open", undefined, null, d.toggle_open ? "times" : "plus"),
        d.isoccupant ? button(c, "Connect to VR", "vr_connect", undefined, null, "signal") : null,
        v ? button(c, "Delete Virtual Avatar", "delete_avatar", undefined, null, "ban") : null,
      ),
    ),
  );
});

// ---- holodeck.ract ----
interface HolodeckProgram {
  name: string;
  type: string;
}
registerWindow("holodeck", (c) => {
  const d = c.data as { default_programs: HolodeckProgram[]; emagged: boolean; emag_programs: HolodeckProgram[]; program: string | null; can_toggle_safety: boolean };
  const programs = (list: HolodeckProgram[], icon?: string) => list.flatMap((p) => [button(c, p.name, "load_program", { type: p.type }, selected(d.program === p.type), icon), h("br")]);
  const safeties = button(c, ["Safeties: ", span(d.emagged ? "OFF" : "ON", d.emagged ? "bad" : "good")], "safety", undefined, when(!d.can_toggle_safety), d.emagged ? "unlock" : "lock");
  c.body.append(buttonDisplay("Default Programs", [safeties], ...programs(d.default_programs)));
  if (d.emagged) c.body.append(display("Dangerous Programs", ...programs(d.emag_programs, "warning")));
});

// ---- gulag_console.ract ----
registerWindow("gulag_console", (c) => {
  const d = c.data as {
    prisoner: { name?: string; crimstat?: string };
    teleporter: { location: string; locked: boolean; state_open: boolean } | null;
    beacon: { location: string } | null;
    id: { name: string | null; goal: number } | null;
    can_teleport: boolean;
  };
  const status = (found: unknown) => span(found ? "Connected" : "Not connected", found ? "good" : "bad");
  const tp = d.teleporter;
  c.body.append(
    display(
      "Labor Camp Teleporter",
      section("Teleporter Status", status(tp)),
      ...(tp
        ? [section("Location", span(tp.location)), section("Locked status", button(c, tp.locked ? "Locked" : "Unlocked", "teleporter_lock", undefined, null, tp.locked ? "lock" : "unlock"), button(c, tp.state_open ? "Open" : "Closed", "toggle_open"))]
        : [button(c, "Scan Teleporter", "scan_teleporter")]),
    ),
    display("Labor Camp Beacon", section("Beacon Status", status(d.beacon)), d.beacon ? section("Location", span(d.beacon.location)) : button(c, "Scan Beacon", "scan_beacon")),
    display(
      "Prisoner details",
      section("Prisoner ID", button(c, d.id ? (d.id.name ?? "") : "-------------", "handle_id")),
      d.id ? section("Set ID goal", button(c, String(d.id.goal), "set_goal")) : null,
      section("Occupant", span(d.prisoner.name || "No Occupant")),
      d.prisoner.name ? section("Criminal Status", span(d.prisoner.crimstat ?? "")) : null,
    ),
    display(null, h("div", { style: "text-align:center" }, button(c, "Process Prisoner", "teleport", undefined, when(!d.can_teleport)))),
  );
});

// ---- gulag_item_reclaimer.ract ----
registerWindow("gulag_item_reclaimer", (c) => {
  const d = c.data as { mobs: { name: string; mob: number }[]; can_reclaim: boolean };
  c.body.append(display("Stored Items", ...d.mobs.map((m) => section(m.name, button(c, "Drop Items", "release_items", { mobref: m.mob }, when(!d.can_reclaim))))));
});

// ---- spawners_menu.ract ----
registerWindow("spawners_menu", (c) => {
  const d = c.data as { spawners: { name: string; desc: string; amount_left: number }[] };
  c.body.append(
    ...d.spawners.map((s) =>
      buttonDisplay(s.name, [button(c, "Jump", "jump", { name: s.name }), button(c, "Spawn", "spawn", { name: s.name })], section("Description", h("span", { html: s.desc })), section("Spawners left", span(String(s.amount_left)))),
    ),
  );
});

// ---- notificationpanel.ract ----
registerWindow("notificationpanel", (c) => {
  const d = c.data as { ignore: { key: string; desc: string; enabled: boolean }[] };
  c.body.append(display("Ghost roles", section("Ignored roles", ...d.ignore.map((i) => button(c, i.desc, "toggle_ignore", { key: i.key }, i.enabled ? BtnState.Danger : null, i.enabled ? "check-square-o" : "square-o")))));
});

// ---- ntos_supermatter_monitor.ract ----
registerWindow("supermatter_monitor", (c) => {
  const d = c.data as { active: boolean; integrity: number; power: number; temperature: number; pressure: number; gases: { name: string; amount: number }[]; supermatters: { area: string; integrity: number; uid: number }[] };
  if (!d.active) {
    const crystals = d.supermatters.flatMap((S) => [section("Area", `${S.area} - (#${S.uid})`), section("Integrity", `${S.integrity} %`), section("Options", button(c, "View Details", "set", { target: S.uid }))]);
    c.body.append(button(c, "Refresh", "refresh"), h("br"), display("Detected Supermatters", ...crystals));
    return;
  }
  const state = d.integrity === 100 ? "good" : d.integrity > 50 ? "average" : "bad";
  c.body.append(
    button(c, "Back to Menu", "clear"),
    h("br"),
    display(
      "Supermatter Status:",
      section("Core Integrity", bar(0, 100, d.integrity, state, `${d.integrity}%`)),
      section("Relative EER", span(`${d.power} MeV/cm3`)),
      section("Temperature", span(`${d.temperature} K`)),
      section("Pressure", span(`${d.pressure} kPa`)),
    ),
    h("hr"),
    h("br"),
    display("Gas Composition:", ...d.gases.map((G) => section(G.name, `${G.amount} %`))),
  );
});
