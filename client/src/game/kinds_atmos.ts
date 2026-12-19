// The atmospherics windows, drawn from their tgui interfaces: atmos_pump.ract, atmos_filter.ract, atmos_mixer.ract,
// thermomachine.ract, canister.ract, portable_pump.ract, portable_scrubber.ract, space_heater.ract, cryo.ract, rpd.ract
// and airalarm.ract with its pages
import { h } from "../ui/dom";
import { iconImg } from "./icons";
import { registerWindow, type WinCtx } from "./windows";
import { BtnState, bar, button, buttonDisplay, display, notice, section, subdisplay } from "./tgui_parts";

type Params = Record<string, unknown>;
const when = (disabled: boolean) => (disabled ? BtnState.Disabled : null);
const selected = (on: boolean) => (on ? BtnState.Selected : null);
const span = (text: string, cls?: string | null) => h("span", cls ? { class: cls } : null, text);
const checkbox = (on: boolean) => (on ? "check-square-o" : "square-o");

/** The power switch, as nearly all of them have it */
const power = (c: WinCtx, on: boolean, params?: Params, state: BtnState | null = null) => button(c, on ? "On" : "Off", "power", params, state ?? selected(on), on ? "power-off" : "close");

// ---- atmos_pump.ract: pressure pumps, volume pumps, passive gates and injectors ----
registerWindow("atmos_pump", (c) => {
  const d = c.data as { on: boolean; rate?: number; max_rate?: number; pressure?: number; max_pressure?: number };
  const setting = d.max_rate ? rateSetting(c, d.rate!, d.max_rate) : pressureSetting(c, d.pressure!, d.max_pressure!);
  c.body.append(display(null, section("Power", power(c, d.on)), setting));
});
const rateSetting = (c: WinCtx, rate: number, max: number) =>
  section("Transfer Rate", button(c, "Set", "rate", { rate: "input" }, null, "pencil"), button(c, "Max", "rate", { rate: "max" }, when(rate === max), "plus"), span(`${rate} L/s`));
const pressureSetting = (c: WinCtx, pressure: number, max: number) =>
  section("Output Pressure", button(c, "Set", "pressure", { pressure: "input" }, null, "pencil"), button(c, "Max", "pressure", { pressure: "max" }, when(pressure === max), "plus"), span(`${pressure} kPa`));

// ---- atmos_filter.ract ----
registerWindow("atmos_filter", (c) => {
  const d = c.data as { on: boolean; rate: number; max_rate: number; filter_types: { name: string; id: string; selected: boolean }[] };
  c.body.append(display(null, section("Power", power(c, d.on)), rateSetting(c, d.rate, d.max_rate), section("Filter", ...d.filter_types.map((f) => button(c, f.name, "filter", { mode: f.id }, selected(f.selected))))));
});

// ---- atmos_mixer.ract ----
registerWindow("atmos_mixer", (c) => {
  const d = c.data as { on: boolean; set_pressure: number; max_pressure: number; node1_concentration: number; node2_concentration: number };
  const node = (label: string, action: string, concentration: number) =>
    section(
      label,
      button(c, "", action, { concentration: -0.1 }, when(concentration === 0), "fast-backward"),
      button(c, "", action, { concentration: -0.01 }, when(concentration === 0), "backward"),
      button(c, "", action, { concentration: 0.01 }, when(concentration === 100), "forward"),
      button(c, "", action, { concentration: 0.1 }, when(concentration === 100), "fast-forward"),
      span(`${concentration}%`),
    );
  c.body.append(display(null, section("Power", power(c, d.on)), pressureSetting(c, d.set_pressure, d.max_pressure), node("Node 1", "node1", d.node1_concentration), node("Node 2", "node2", d.node2_concentration)));
});

// ---- thermomachine.ract ----
registerWindow("thermomachine", (c) => {
  const d = c.data as { on: boolean; min: number; max: number; target: number; temperature: number; pressure: number };
  const adjust = (by: number, icon: string) => button(c, "", "target", { adjust: by }, when(d.target === (by < 0 ? d.min : d.max)), icon);
  c.body.append(
    display("Status", section("Temperature", span(`${d.temperature.toFixed(2)} K`)), section("Pressure", span(`${d.pressure.toFixed(2)} kPa`))),
    display(
      "Controls",
      section("Power", power(c, d.on)),
      section("Target Temperature", adjust(-20, "fast-backward"), adjust(-5, "backward"), button(c, d.target.toFixed(2), "target", { target: "input" }, null, "pencil"), adjust(5, "forward"), adjust(20, "fast-forward")),
    ),
  );
});

// ---- what the portable machines share ----
interface HeldTank {
  name: string;
  pressure: number;
}
const regulator = (holding: HeldTank | null) => notice(span(`The regulator ${holding ? "is" : "is not"} connected to a tank.`));
const port = (connected: boolean) => section("Port", span(connected ? "Connected" : "Not Connected", connected ? "good" : "average"));
/** `open`: taking the tank out now lets the gas go */
const holdingTank = (c: WinCtx, holding: HeldTank | null, open: boolean) =>
  holding
    ? buttonDisplay("Holding Tank", [button(c, "Eject", "eject", undefined, open ? BtnState.Danger : null, "eject")], section("Label", holding.name), section("Pressure", `${holding.pressure} kPa`))
    : display("Holding Tank", section(null, span("No Holding Tank", "average")));
const pressureRegulator = (c: WinCtx, value: number, min: number, max: number, initial: number) =>
  section(
    "Pressure Regulator",
    button(c, "Reset", "pressure", { pressure: "reset" }, when(value === initial), "refresh"),
    button(c, "Min", "pressure", { pressure: "min" }, when(value <= min), "minus"),
    button(c, "Set", "pressure", { pressure: "input" }, null, "pencil"),
    button(c, "Max", "pressure", { pressure: "max" }, when(value >= max), "plus"),
  );

// ---- canister.ract ----
interface CanisterData {
  portConnected: boolean;
  tankPressure: number;
  releasePressure: number;
  defaultReleasePressure: number;
  minReleasePressure: number;
  maxReleasePressure: number;
  valveOpen: boolean;
  isPrototype: boolean;
  restricted?: boolean;
  timing?: boolean;
  time_left?: number;
  timer_set?: number;
  timer_is_not_default?: boolean;
  timer_is_not_min?: boolean;
  timer_is_not_max?: boolean;
  holdingTank: HeldTank | null;
}
registerWindow("canister", (c) => {
  const d = c.data as CanisterData;
  c.body.append(
    regulator(d.holdingTank),
    buttonDisplay(
      "Canister",
      [button(c, "Relabel", "relabel", undefined, null, "pencil")],
      section("Pressure", span(`${d.tankPressure} kPa`)),
      port(d.portConnected),
      d.isPrototype ? section("Access", button(c, d.restricted ? "Restricted to Engineering" : "Public", "restricted", undefined, BtnState.Caution, d.restricted ? "lock" : "unlock")) : null,
    ),
    display(
      "Valve",
      section("Release Pressure", bar(d.minReleasePressure, d.maxReleasePressure, d.releasePressure, null, `${d.releasePressure} kPa`)),
      pressureRegulator(c, d.releasePressure, d.minReleasePressure, d.maxReleasePressure, d.defaultReleasePressure),
      section("Valve", button(c, d.valveOpen ? "Open" : "Closed", "valve", undefined, d.valveOpen ? (d.holdingTank ? BtnState.Caution : BtnState.Danger) : null, d.valveOpen ? "unlock" : "lock")),
    ),
  );
  if (d.isPrototype) c.body.append(valveTimer(c, d));
  c.body.append(holdingTank(c, d.holdingTank, d.valveOpen));
});
function valveTimer(c: WinCtx, d: CanisterData) {
  const change = (label: string, to: string, disabled: boolean, icon: string) => button(c, label, "timer", { change: to }, when(disabled), icon);
  return display(
    "Valve Toggle Timer",
    d.timing
      ? null
      : section("Adjust Timer", change("Reset", "reset", !d.timer_is_not_default, "refresh"), change("Decrease", "decrease", !d.timer_is_not_min, "minus"), change("Set", "input", true, "pencil"), change("Increase", "increase", !d.timer_is_not_max, "plus")),
    section("Timer", button(c, d.timing ? "On" : "Off", "timer", { change: "toggle_timer" }, d.timing ? BtnState.Danger : BtnState.Caution, "clock-o")),
    section("Time until Valve Toggle", span(String(d.timing ? d.time_left : d.timer_set))),
  );
}

// ---- portable_pump.ract ----
registerWindow("portable_pump", (c) => {
  const d = c.data as { on: boolean; direction: string; connected: boolean; pressure: number; target_pressure: number; default_pressure: number; min_pressure: number; max_pressure: number; holding: HeldTank | null };
  const out = d.direction === "out";
  c.body.append(
    regulator(d.holding),
    display("Status", section("Pressure", span(`${d.pressure} kPa`)), port(d.connected)),
    display(
      "Pump",
      section("Power", power(c, d.on)),
      section("Direction", button(c, out ? "Out" : "In", "direction", undefined, null, out ? "sign-out" : "sign-in")),
      section("Target Pressure", bar(d.min_pressure, d.max_pressure, d.target_pressure, null, `${d.target_pressure} kPa`)),
      pressureRegulator(c, d.target_pressure, d.min_pressure, d.max_pressure, d.default_pressure),
    ),
    holdingTank(c, d.holding, d.on),
  );
});

// ---- scrubbing_types.ract: the gases a scrubber takes out ----
interface FilterType {
  gas_id: string;
  gas_name: string;
  enabled: boolean;
}
const filters = (c: WinCtx, id_tag: string | number, types: FilterType[]) => types.map((f) => button(c, f.gas_name, "toggle_filter", { id_tag, val: f.gas_id }, selected(f.enabled), checkbox(f.enabled)));

// ---- portable_scrubber.ract ----
registerWindow("portable_scrubber", (c) => {
  const d = c.data as { on: boolean; connected: boolean; pressure: number; id_tag: number; filter_types: FilterType[]; holding: HeldTank | null };
  c.body.append(
    regulator(d.holding),
    display("Status", section("Pressure", span(`${d.pressure} kPa`)), port(d.connected)),
    display("Filter", section("Power", power(c, d.on))),
    holdingTank(c, d.holding, d.on),
    display("Filters", ...filters(c, d.id_tag, d.filter_types)),
  );
});

// ---- space_heater.ract ----
registerWindow("space_heater", (c) => {
  const d = c.data as { open: boolean; on: boolean; mode: "heat" | "cool" | "auto"; hasPowercell: boolean; powerLevel: number; targetTemp: number; minTemp: number; maxTemp: number; currentTemp: number | null };
  const adjust = (by: number, icon: string) => button(c, "", "target", { adjust: by }, when(by < 0 ? d.targetTemp <= d.minTemp : d.targetTemp >= d.maxTemp), icon);
  const mode = (to: typeof d.mode, label: string, icon: string) => button(c, label, "mode", { mode: to }, selected(d.mode === to), icon);
  c.body.append(
    buttonDisplay(
      "Power",
      d.open ? [button(c, "Eject", "eject", undefined, when(!d.hasPowercell), "eject")] : [],
      section("Power", power(c, d.on, undefined, when(!d.hasPowercell))),
      section("Cell", d.hasPowercell ? bar(0, 100, d.powerLevel, null, `${d.powerLevel}%`) : span("No Cell", "bad")),
    ),
    display(
      "Thermostat",
      section("Current Temperature", span(`${d.currentTemp ?? "N/A"}°C`)),
      section("Target Temperature", span(`${d.targetTemp}°C`)),
      d.open ? section("Adjust Target", adjust(-20, "fast-backward"), adjust(-5, "backward"), button(c, "Set", "target", { target: "input" }, null, "pencil"), adjust(5, "forward"), adjust(20, "fast-forward")) : null,
      section("Mode", ...(d.open ? [mode("heat", "Heat", "long-arrow-up"), mode("cool", "Cool", "long-arrow-down"), mode("auto", "Auto", "arrows-v")] : [span(d.mode[0].toUpperCase() + d.mode.slice(1))])),
    ),
  );
});

// ---- cryo.ract ----
interface CryoOccupant {
  name: string;
  stat: string;
  statstate: string;
  health: number;
  minHealth: number;
  maxHealth: number;
  bruteLoss: number;
  oxyLoss: number;
  toxLoss: number;
  fireLoss: number;
  bodyTemperature: number;
  temperaturestatus: string;
}
registerWindow("cryo", (c) => {
  const d = c.data as { isOperating: boolean; hasOccupant: boolean; isOpen: boolean; autoEject: boolean; occupant: CryoOccupant | null; cellTemperature: number; isBeakerLoaded: boolean; beakerContents: { name: string; volume: number }[] };
  const o = d.occupant;
  const damage = (label: string, amount: number) => section(label, bar(0, o!.maxHealth, amount, "bad", String(amount)));
  const contents = d.beakerContents.length ? d.beakerContents.flatMap((r) => [span(`${r.volume} units of ${r.name}`, "highlight"), h("br")]) : [span("Beaker Empty", "bad")];
  c.body.append(
    display(
      "Occupant",
      section("Occupant", span(o?.name || "No Occupant")),
      ...(o
        ? [
            section("State", span(o.stat, o.statstate)),
            section("Temperature", span(`${o.bodyTemperature} K`, o.temperaturestatus)),
            section("Health", bar(o.minHealth, o.maxHealth, o.health, o.health >= 0 ? "good" : "average", String(o.health))),
            damage("Brute", o.bruteLoss),
            damage("Respiratory", o.oxyLoss),
            damage("Toxin", o.toxLoss),
            damage("Burn", o.fireLoss),
          ]
        : []),
    ),
    display(
      "Cell",
      section("Power", power(c, d.isOperating, undefined, when(d.isOpen))),
      section("Temperature", span(`${d.cellTemperature} K`)),
      section("Door", button(c, d.isOpen ? "Open" : "Closed", "door", undefined, null, d.isOpen ? "unlock" : "lock"), button(c, d.autoEject ? "Auto" : "Manual", "autoeject", undefined, null, d.autoEject ? "sign-out" : "sign-in")),
    ),
    buttonDisplay("Beaker", [button(c, "Eject", "ejectbeaker", undefined, when(!d.isBeakerLoaded), "eject")], section("Contents", ...(d.isBeakerLoaded ? contents : [span("No Beaker", "average")]))),
  );
});

// ---- rpd.ract ----
const enum RpdCategory {
  Atmospherics,
  Disposals,
  TransitTubes,
  Plumbing,
  Belts,
}
const enum RpdMode {
  Build = 1,
  Wrench = 2,
  Destroy = 4,
  Paint = 8,
}
interface RpdPreview {
  selected: boolean;
  dir: number;
  dir_name: string;
  icon_state: string;
  flipped: boolean;
}
interface RpdData {
  category: RpdCategory;
  piping_layer: number;
  ducting_layer: number;
  icon: string | null;
  preview_rows: RpdPreview[][];
  categories: { cat_name: string; recipes: { pipe_name: string; pipe_index: number; selected: boolean }[] }[];
  selected_color: string;
  paint_colors: string[];
  belt_id: string;
  mode: number;
  locked: boolean;
}
const DUCT_LAYERS = [1, 2, 4, 8, 16];
registerWindow("rpd", (c) => {
  const d = c.data as RpdData;
  const preview = (p: RpdPreview) => {
    const picture = d.icon && d.category !== RpdCategory.Belts ? iconImg(d.icon, p.icon_state, { dir: p.dir, size: 32, title: p.dir_name }) : p.dir_name;
    return button(c, picture, "setdir", { dir: p.dir, flipped: p.flipped ? 1 : 0 }, selected(p.selected));
  };
  const mode = (label: string, flag: RpdMode) => button(c, label, "mode", { mode: flag }, null, checkbox(!!(d.mode & flag)));
  const category = (label: string, to: RpdCategory) => button(c, label, "category", { category: to }, selected(d.category === to), checkbox(d.category === to));
  const piping = d.category === RpdCategory.Atmospherics;
  const ducting = d.category === RpdCategory.Plumbing;
  const belts = d.category === RpdCategory.Belts;
  c.body.append(
    ...[
      display("Direction", ...d.preview_rows.map((row) => section(null, ...row.map(preview)))),
      piping || ducting ? display("Color", ...d.paint_colors.map((colour) => button(c, colour, "color", { paint_color: colour }, selected(colour === d.selected_color)))) : null,
      display("Utilities", mode("Build", RpdMode.Build), belts ? null : mode("Wrench", RpdMode.Wrench), mode("Destroy", RpdMode.Destroy), piping ? mode("Paint", RpdMode.Paint) : null),
      d.locked ? null : display("Category", section(null, category("Atmospherics", RpdCategory.Atmospherics), category("Disposals", RpdCategory.Disposals), category("Transit Tubes", RpdCategory.TransitTubes))),
      piping ? section("Piping Layer", ...[1, 2, 3].map((layer) => button(c, String(layer), "piping_layer", { piping_layer: layer }, selected(d.piping_layer === layer)))) : null,
      ducting ? section("Ducting Layer", ...DUCT_LAYERS.map((layer, i) => button(c, String(i + 1), "ducting_layer", { ducting_layer: layer }, selected(d.ducting_layer === layer)))) : null,
      ...d.categories.map((cat) => display(cat.cat_name, ...cat.recipes.map((r) => section(null, button(c, r.pipe_name, "pipe_type", { pipe_type: r.pipe_index, category: cat.cat_name }, selected(r.selected)))))),
      belts ? section("Belt ID", button(c, "Set", "belt_id", { belt_id: "input" }, null, "pencil"), span(d.belt_id)) : null,
    ].filter((el) => el !== null),
  );
});

// ---- airalarm.ract ----
const enum AlarmScreen {
  Home = "home",
  Vents = "vents",
  Scrubbers = "scrubbers",
  Modes = "modes",
  Thresholds = "thresholds",
}
const MODE_SCRUBBING = 1;
const MODE_PANIC = 3;
interface AlarmVent {
  id_tag: string;
  long_name: string;
  power: boolean;
  checks: number;
  excheck: boolean;
  incheck: boolean;
  direction: string;
  external: number;
  internal: number;
  extdefault: boolean;
  intdefault: boolean;
}
interface AlarmScrubber {
  id_tag: string;
  long_name: string;
  power: boolean;
  scrubbing: boolean;
  widenet: boolean;
  filter_types: FilterType[];
}
interface AlarmData {
  locked: boolean;
  siliconUser: boolean;
  emagged: boolean;
  danger_level: number;
  atmos_alarm: boolean;
  fire_alarm: boolean;
  environment_data: { name: string; value: number; unit: string; danger_level: number }[];
  vents?: AlarmVent[];
  scrubbers?: AlarmScrubber[];
  mode?: number;
  modes?: { name: string; mode: number; selected: boolean; danger: boolean }[];
  thresholds?: { name: string; settings: { env: string; val: string; selected: number }[] }[];
}
const dangerClass = (level: number) => ["good", "average", "bad"][level] ?? "good";

registerWindow("airalarm", (c) => {
  const d = c.data as AlarmData;
  c.body.append(
    d.siliconUser
      ? notice(section("Interface Lock", button(c, d.locked ? "Engaged" : "Disengaged", "lock", undefined, null, d.locked ? "lock" : "unlock")))
      : notice(span(`Swipe an ID card to ${d.locked ? "unlock" : "lock"} this interface.`)),
    alarmStatus(d),
  );
  if (d.locked && !d.siliconUser) return;
  const screens: Record<AlarmScreen, () => HTMLElement> = {
    [AlarmScreen.Home]: () => alarmHome(c, d),
    [AlarmScreen.Vents]: () => alarmVents(c, d.vents ?? []),
    [AlarmScreen.Scrubbers]: () => alarmScrubbers(c, d.scrubbers ?? []),
    [AlarmScreen.Modes]: () => alarmPage(c, "Operating Modes", ...(d.modes ?? []).map((m) => section(null, button(c, m.name, "mode", { mode: m.mode }, m.selected ? (m.danger ? BtnState.Danger : BtnState.Selected) : null, checkbox(m.selected))))),
    [AlarmScreen.Thresholds]: () => alarmThresholds(c, d),
  };
  c.body.append(screens[(c.state.screen as AlarmScreen) ?? AlarmScreen.Home]());
});
/** airalarm/status.ract */
function alarmStatus(d: AlarmData) {
  const bold = (cls: string) => (cls === "good" ? cls : `${cls} bold`);
  const rows = d.environment_data.length
    ? [
        ...d.environment_data.map((e) => section(e.name, span(`${e.value.toFixed(2)}${e.unit}`, dangerClass(e.danger_level)))),
        section("Local Status", span(["Optimal", "Caution", "Danger (Internals Required)"][d.danger_level] ?? "Optimal", bold(dangerClass(d.danger_level)))),
        section("Area Status", span(d.atmos_alarm ? "Atmosphere Alarm" : d.fire_alarm ? "Fire Alarm" : "Nominal", d.atmos_alarm || d.fire_alarm ? "bad bold" : "good")),
      ]
    : [section("Warning", span("Cannot obtain air sample for analysis.", "bad bold"))];
  return display("Air Status", ...rows, d.emagged ? section("Warning", span("Safety measures offline. Device may exhibit abnormal behavior.", "bad bold")) : null);
}
/** tgui:view: the page is the window's own, the server doesn't hear of it */
function viewButton(c: WinCtx, label: string, screen: AlarmScreen, icon: string) {
  const show = () => {
    c.state.screen = screen;
    window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  };
  return h("button", { onclick: show }, h("i", { class: `fa fa-${icon}` }), " ", label);
}
const alarmPage = (c: WinCtx, title: string, ...kids: (Node | null)[]) => buttonDisplay(title, [viewButton(c, "Back", AlarmScreen.Home, "arrow-left")], ...kids);
function alarmHome(c: WinCtx, d: AlarmData) {
  const panic = d.mode === MODE_PANIC;
  const warning = (on: boolean) => (on ? "exclamation-triangle" : "exclamation");
  return display(
    "Air Controls",
    section(null, button(c, "Area Atmosphere Alarm", d.atmos_alarm ? "reset" : "alarm", undefined, d.atmos_alarm ? BtnState.Caution : null, warning(d.atmos_alarm))),
    section(null, button(c, "Panic Siphon", "mode", { mode: panic ? MODE_SCRUBBING : MODE_PANIC }, panic ? BtnState.Danger : null, warning(panic))),
    h("br"),
    section(null, viewButton(c, "Vent Controls", AlarmScreen.Vents, "sign-out")),
    section(null, viewButton(c, "Scrubber Controls", AlarmScreen.Scrubbers, "filter")),
    section(null, viewButton(c, "Operating Mode", AlarmScreen.Modes, "cog")),
    section(null, viewButton(c, "Alarm Thresholds", AlarmScreen.Thresholds, "bar-chart")),
  );
}
function alarmVents(c: WinCtx, vents: AlarmVent[]) {
  const target = (v: AlarmVent, which: "internal" | "external", value: number, isDefault: boolean) =>
    section(
      `${which === "internal" ? "Internal" : "External"} Target Pressure`,
      button(c, value.toFixed(0), `set_${which}_pressure`, { id_tag: v.id_tag }, null, "pencil"),
      button(c, "Reset", `reset_${which}_pressure`, { id_tag: v.id_tag }, when(isDefault), "refresh"),
    );
  const list = vents.map((v) =>
    subdisplay(
      v.long_name,
      section("Power", power(c, v.power, { id_tag: v.id_tag, val: v.power ? 0 : 1 })),
      section("Mode", span(v.direction === "release" ? "Pressurizing" : "Siphoning")),
      section("Pressure Regulator", button(c, "Internal", "incheck", { id_tag: v.id_tag, val: v.checks }, selected(v.incheck), "sign-in"), button(c, "External", "excheck", { id_tag: v.id_tag, val: v.checks }, selected(v.excheck), "sign-out")),
      v.incheck ? target(v, "internal", v.internal, v.intdefault) : null,
      v.excheck ? target(v, "external", v.external, v.extdefault) : null,
    ),
  );
  return alarmPage(c, "Vent Controls", ...(list.length ? list : [span("Error: No vents connected.", "bad")]));
}
function alarmScrubbers(c: WinCtx, scrubbers: AlarmScrubber[]) {
  const list = scrubbers.map((s) => {
    const toggled = (on: boolean) => ({ id_tag: s.id_tag, val: on ? 0 : 1 });
    return subdisplay(
      s.long_name,
      section("Power", power(c, s.power, toggled(s.power))),
      section("Mode", button(c, s.scrubbing ? "Scrubbing" : "Siphoning", "scrubbing", toggled(s.scrubbing), s.scrubbing ? null : BtnState.Danger, s.scrubbing ? "filter" : "sign-in")),
      section("Range", button(c, s.widenet ? "Expanded" : "Normal", "widenet", toggled(s.widenet), selected(s.widenet), s.widenet ? "expand" : "compress")),
      section("Filters", ...filters(c, s.id_tag, s.filter_types)),
    );
  });
  return alarmPage(c, "Scrubber Controls", ...(list.length ? list : [span("Error: No scrubbers connected.", "bad")]));
}
function alarmThresholds(c: WinCtx, d: AlarmData) {
  const heading = (text: string, cls: string) => h("th", null, span(text, cls));
  const rows = (d.thresholds ?? []).map((t) => h("tr", null, h("th", null, t.name), ...t.settings.map((s) => h("td", null, button(c, s.selected.toFixed(2), "threshold", { env: s.env, var: s.val })))));
  return alarmPage(c, "Alarm Thresholds", h("table", null, h("tr", null, h("th"), heading("min2", "bad"), heading("min1", "average"), heading("max1", "average"), heading("max2", "bad")), ...rows));
}
