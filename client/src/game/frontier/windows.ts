// The frontier's windows (docs/2026-12-21-frontier.md): the helm, the sensors, tactical, engineering, requisitions, the
// contracts board and the chart table. The server's side of each is in server/src/game/frontier/consoles.ts and helm.ts.
import { h } from "../../ui/dom";
import { registerWindow, type WinCtx } from "../windows";
import { askConfirm, askText } from "../dialogs";
import { iconImg } from "../icons";
import { StarMap, type Chart, type ChartPick } from "./starmap";
import { clock, credits, dot, gauge, logSection, redraw, section, shipBar, twoPanes, type ShipLine } from "./parts";

/** The window's own chart, made once and told what has moved */
function chart(c: WinCtx, map: Chart, into: HTMLElement, pick: (p: ChartPick) => void): StarMap {
  let M = c.state.map as StarMap | undefined;
  if (!M) {
    M = c.state.map = new StarMap();
    into.append(M.el);
  }
  M.onPick = pick;
  M.set(map);
  return M;
}
const dead = (c: WinCtx) => section(c, "dead", "fr-page", 1, () => [h("p", { class: "bad" }, "This station isn't joined to a ship.")]);
const btn = (label: string, fn: () => void, cls = "", disabled = false, title = "") => h("button", { class: cls, onclick: fn, disabled, title: title || undefined }, label);

// ---- helm ----
interface HelmData {
  ship: ShipLine;
  map: Chart;
  flying: boolean;
  igniting: boolean;
  docking: string | null;
  docked: string | null;
  speed: number;
  top: number;
  heading: string;
  engineEffect: number;
  fuel: number;
  fuelMax: number;
  engines: number;
  fed: number;
  launchCost: number;
  burnCost: number;
  dockCost: number;
  autopilot: string | null;
  towed: boolean;
  status: string;
  hazard: string | null;
  places: { id: string; name: string; color: string; bearing: string; cost: number | null; reach: boolean }[];
  here: { name: string; docks: { id: string; name: string }[]; land: boolean } | null;
  boats: { id: string; name: string; home: boolean; towed: boolean; where: string; berth: string }[];
}
const ROSE: [number, string, string][] = [[9, "\u2196", "north-west"], [1, "\u2191", "north"], [5, "\u2197", "north-east"], [8, "\u2190", "west"], [0, "\u25a0", "brake"], [4, "\u2192", "east"], [10, "\u2199", "south-west"], [2, "\u2193", "south"], [6, "\u2198", "south-east"]];
registerWindow("ship_helm", (c) => {
  const d = c.data as HelmData;
  if (!d.ship) return void dead(c);
  shipBar(c, d.ship);
  const { left, side } = twoPanes(c);
  chart(c, d.map, left, (p) => {
    if (p.kind === "sector") c.act("autopilot", { sector: p.id });
    else if (p.kind === "contact") c.act("course", { contact: p.id });
    else c.act("course", { x: p.x, y: p.y });
  });
  const free = d.flying && !d.docking && !d.towed;
  section(c, "now", "", [d.flying, d.igniting, d.docking, d.docked, d.speed, d.top, d.heading, d.fuel, d.fed, d.engines, d.autopilot, d.status, d.hazard, d.towed], () => [
    h("h3", null, "Under way"),
    h("div", { class: "fr-row" }, h("span", { class: "grow" }, d.igniting ? "Engines igniting" : d.docking ? `Coming in to ${d.docking}` : d.docked ? `Down at ${d.docked}` : d.flying ? `Heading ${d.heading}` : "Down"), h("span", { class: "num" }, `${d.speed} of ${d.top} sectors/min`)),
    h("div", { class: "fr-row" }, gauge("Plasma", d.fuelMax ? d.fuel / d.fuelMax : 0, `${d.fuel} mol`), h("span", { class: "num" }, `${d.fed} of ${d.engines} thrusters fed`)),
    d.autopilot && h("div", { class: "fr-row" }, h("span", { class: "grow gold" }, `Autopilot: ${d.autopilot}`), btn("Let go", () => c.act("autopilot_off"))),
    d.towed && h("p", { class: "gold" }, "Under tow. The helm is locked."),
    d.hazard && h("p", { class: "bad" }, d.hazard),
    d.status && h("p", { class: "dim" }, d.status),
  ], side);
  section(c, "fly", "", [free, d.flying, d.igniting, d.burnCost, d.launchCost], () => [
    d.flying
      ? h("div", null, h("div", { class: "fr-rose" }, ...ROSE.map(([dir, sign, name]) => btn(sign, () => (dir ? c.act("burn", { dir }) : c.act("brake")), dir ? "" : "hot", !free, dir ? `Burn ${name}` : "Brake"))), h("p", { class: "dim", style: "text-align:center" }, `A burn takes ${d.burnCost} mol. Coasting is free.`))
      : h("div", { style: "margin:8px 0" }, btn(d.igniting ? "Igniting\u2026" : "Lift off", () => c.act("launch"), "go", d.igniting), h("span", { class: "dim", style: "margin-left:8px" }, `${d.launchCost} mol`)),
  ], side);
  section(c, "here", "", d.here, () => (d.here ? [
    h("h3", null, d.here.name),
    h("div", { class: "fr-list" }, ...d.here.docks.map((D) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, D.name), btn("Dock", () => c.act("dock", { dock: D.id })))),
      !d.here.docks.length && h("div", { class: "dim" }, "No free berth we fit."),
      d.here.land && h("div", { class: "fr-row" }, h("span", { class: "grow" }, "Open ground"), btn("Pick a spot", () => c.act("designate")))),
  ] : []), side);
  section(c, "places", "", [d.places, d.towed], () => [
    h("h3", null, "Set a course"),
    h("div", { class: "fr-list" }, ...d.places.map((p) => h("div", { class: "fr-row pick", title: p.reach ? "" : "Not enough plasma", onclick: () => c.act("autopilot", { sector: p.id }) }, dot(p.color), h("span", { class: "grow" }, p.name, h("br"), h("span", { class: "dim" }, p.bearing)), h("span", { class: p.reach ? "num" : "num bad" }, p.cost === null ? "no engines" : `${p.cost} mol`)))),
    h("p", { class: "dim" }, "Click the chart: a world to go to it, empty space to go there, a ship to fall in with her, a signal to come up beside it."),
    d.places.length < 4 && h("p", { class: "dim" }, "Worlds go on the chart as the sensors find them. A long scan reaches furthest."),
  ], side);
  section(c, "cutter", "", d.boats, () => d.boats.flatMap((b) => [
    h("h3", null, b.name),
    h("div", { class: "fr-row" }, h("span", { class: "grow dim" }, b.home ? b.berth : b.towed ? "Coming home on the tug's line." : b.where), !b.home && !b.towed && btn("Call her home", () => c.act("boat_home", { id: b.id }))),
  ]), side);
  logSection(c, d.ship, side);
}, true);

// ---- sensors ----
interface Look {
  id: string;
  name: string;
  color: string;
  kind: string;
  lines: string[];
  near: boolean;
  ours: boolean;
  /** What can be done about a signal, from beside it */
  answers?: { id: string; label: string; no: string | null }[];
}
interface SensorsData {
  ship: ShipLine;
  map: Chart;
  range: number;
  power: number;
  array: boolean;
  contacts: { id: string; name: string; kind: string; color: string; d: number; ours: boolean }[];
  look: Look | null;
  ping: number;
  here: { id: string; name: string; surveyed: boolean; can: boolean } | null;
  surveying: number | null;
  report: { name: string; desc: string; lines: string[]; markers: { name: string; pays: string; holder: string | null; color: string | null; at: string }[] } | null;
  surveyed: { id: string; name: string }[];
  logbook: { title: string; sector: string; note: string; by: string; first: boolean }[];
}
registerWindow("ship_sensors", (c) => {
  const d = c.data as SensorsData;
  if (!d.ship) return void dead(c);
  shipBar(c, d.ship);
  const { left, side } = twoPanes(c);
  chart(c, d.map, left, (p) => (p.kind === "contact" ? c.act("look", { id: p.id }) : p.kind === "sector" && d.surveyed.some((s) => s.id === p.id) && c.act("report", { id: p.id })));
  const hail = async (id: string, name: string) => {
    const text = await askText(`To ${name}:`, "", "Hail");
    if (text) c.act("hail", { id, text });
  };
  section(c, "scan", "", [d.range, d.ping, d.here, d.surveying, d.array], () => [
    h("h3", null, "Instruments"),
    h("div", { class: "fr-row" }, h("span", { class: "grow" }, `Seeing ${d.range} sectors`), btn(d.ping ? `Long scan (${d.ping}s)` : "Long scan", () => c.act("ping"), "", d.ping > 0, "Charts the nearest world we haven't. Everyone near will know we did it.")),
    d.here?.can && h("div", { class: "fr-row" }, h("span", { class: "grow" }, d.surveying !== null ? `Surveying: ${d.surveying}s` : d.here.surveyed ? `${d.here.name} is surveyed` : `Over ${d.here.name}`), btn(d.here.surveyed ? "Survey again" : "Survey", () => c.act("survey"), d.here.surveyed ? "" : "go", d.surveying !== null)),
  ], side);
  section(c, "contacts", "", [d.contacts, d.look?.id], () => [
    h("h3", null, "Contacts"),
    h("div", { class: "fr-list" }, ...(d.contacts.length ? d.contacts.map((x) => h("div", { class: `fr-row pick${d.look?.id === x.id ? " sel" : ""}`, onclick: () => c.act("look", { id: x.id }) }, dot(x.color), h("span", { class: "grow" }, x.name), h("span", { class: "num" }, `${x.d}`))) : [h("div", { class: "dim" }, "Nothing but stars.")])),
  ], side);
  section(c, "look", "", d.look, () => (d.look ? [
    h("h3", null, d.look.name),
    ...d.look.lines.map((l) => h("p", null, l)),
    h("div", { class: "fr-row" }, d.look.kind !== "wreck" && d.look.kind !== "signal" && btn("Hail", () => void hail(d.look!.id, d.look!.name)), d.look.kind === "wreck" && btn("Haul in her hold", () => c.act("haul", { id: d.look!.id }), "go", !d.look.near, d.look.near ? "" : "Come right up to it and stop")),
    d.look.answers?.length ? h("div", { class: "fr-answers" }, ...d.look.answers.map((a) => btn(a.no ? `${a.label} (${a.no})` : a.label, () => c.act("answer", { id: d.look!.id, answer: a.id }), "", !!a.no))) : null,
  ] : []), side);
  section(c, "report", "", [d.report, d.surveyed], () => [
    d.surveyed.length > 0 && h("h3", null, "Surveys"),
    h("div", { class: "fr-row", style: "flex-wrap:wrap" }, ...d.surveyed.map((s) => btn(s.name, () => c.act("report", { id: s.id }), d.report?.name === s.name ? "on" : ""))),
    ...(d.report ? [h("p", null, h("i", null, d.report.desc)), ...d.report.lines.map((l) => h("p", { html: l })), d.report.markers.length > 0 && h("div", { class: "fr-list" }, ...d.report.markers.map((m) => h("div", { class: "fr-row" }, dot(m.color), h("span", { class: "grow" }, m.name, h("br"), h("span", { class: "dim" }, `${m.pays}. ${m.holder ?? "unclaimed"}`)), h("span", { class: "num" }, m.at))))] : []),
  ], side);
  section(c, "logbook", "", d.logbook, () => (d.logbook.length ? [
    h("h3", null, "Written down"),
    h("div", { class: "fr-list" }, ...d.logbook.map((l) => h("div", { title: l.note }, h("b", null, l.title), h("span", { class: "dim" }, ` ${l.sector}, by ${l.by}${l.first ? "" : ". Not the first"}`)))),
  ] : []), side);
  logSection(c, d.ship, side);
}, true);

// ---- tactical ----
interface TacticalData {
  ship: ShipLine;
  map: Chart;
  gunPower: number;
  generator: boolean;
  truce: boolean;
  contacts: { id: string; name: string; color: string; d: number; kind: string }[];
  target: (Look & { d: number }) | null;
  guns: { id: number; label: string; kind: string; range: number; loaded: string[]; holds: number; no: string | null; wait: number; reload: number }[];
  pods: { id: number; riders: string[]; ready: boolean; wait: number }[];
  podRange: number;
  surface: { name: string; markers: { id: number; name: string; holder: string | null }[] } | null;
}
const SHELLS: Record<string, string> = { slug: "iron slug", breacher: "breaching shell", ion: "ion shell", missile: "missile" };
registerWindow("ship_tactical", (c) => {
  const d = c.data as TacticalData;
  if (!d.ship) return void dead(c);
  shipBar(c, d.ship);
  const { left, side } = twoPanes(c);
  const M = chart(c, d.map, left, (p) => p.kind === "contact" && c.act("target", { id: p.id }));
  M.rings = [...new Set(d.guns.map((g) => g.range))].map((r) => ({ r, color: "rgba(255,110,80,0.32)" }));
  const S = d.ship;
  section(c, "stance", "", [S.shieldsUp, S.silent, S.alert, d.truce, d.generator], () => [
    h("div", { class: "fr-row" }, btn(S.shieldsUp ? "Lower shields" : "Raise shields", () => c.act("shields"), S.shieldsUp ? "on" : "go", !d.generator), btn(S.silent ? "End silence" : "Run silent", () => c.act("silent"), S.silent ? "on" : ""), btn(S.alert ? "Stand down" : "Red alert", () => c.act("alert"), "hot")),
    d.truce && h("p", { class: "gold" }, "Under Candlewick's lamp. Guns stay in."),
  ], side);
  section(c, "targets", "", [d.contacts, d.target?.id], () => [
    h("h3", null, "Targets"),
    h("div", { class: "fr-list" }, ...(d.contacts.length ? d.contacts.map((x) => h("div", { class: `fr-row pick${d.target?.id === x.id ? " sel" : ""}`, onclick: () => c.act("target", { id: x.id }) }, dot(x.color), h("span", { class: "grow" }, x.name), h("span", { class: "num" }, `${x.d}`))) : [h("div", { class: "dim" }, "Nobody in sight.")])),
    ...(d.target ? d.target.lines.map((l) => h("p", { class: "dim" }, l)) : []),
  ], side);
  section(c, "guns", "", [d.guns, d.target?.id, d.target?.d], () => [
    h("h3", null, "Guns"),
    ...d.guns.map((g) => {
      const far = !!d.target && d.target.d > g.range;
      const holds = g.holds ? (g.loaded.length ? g.loaded.map((k) => SHELLS[k] ?? k).join(", ") : "empty: load by hand") : "needs no shell";
      return h("div", { class: "fr-gun" }, h("span", null, g.label[0].toUpperCase() + g.label.slice(1)), h("span", { class: "shells" }, `${holds}. Reaches ${g.range}`), btn(g.no ? (g.wait ? `${g.wait}s` : g.no) : far ? "Too far" : "Fire", () => c.act("fire", { gun: g.id }), "hot", !!g.no || !d.target || far));
    }),
    d.guns.length > 1 && btn("Fire everything that bears", () => c.act("salvo"), "hot", !d.target || !d.guns.some((g) => !g.no)),
  ], side);
  section(c, "pods", "", [d.pods, d.surface, d.target?.id, d.target?.kind], () => (d.pods.length ? [
    h("h3", null, "Boarding pods"),
    ...d.pods.map((p, i) => h("div", { class: "fr-list", style: "margin-bottom:6px" },
      h("div", { class: "fr-row" }, h("span", { class: "grow" }, `Tube ${i + 1}: ${p.ready ? (p.riders.length ? p.riders.join(", ") : "nobody strapped in") : `next pod in ${p.wait}s`}`)),
      p.ready && p.riders.length > 0 && h("div", { class: "fr-row", style: "flex-wrap:wrap" },
        d.target?.kind === "ship" && btn(`Board ${d.target.name}`, () => c.act("board", { pod: p.id }), "hot"),
        d.surface && btn(`Drop on ${d.surface.name}`, () => c.act("drop", { pod: p.id })),
        ...(d.surface?.markers ?? []).map((m) => btn(m.name, () => c.act("drop", { pod: p.id, marker: m.id }), "", false, m.holder ? `Held by ${m.holder}` : "Unclaimed"))))),
  ] : []), side);
  logSection(c, d.ship, side);
}, true);

// ---- engineering ----
interface EngineeringData {
  plant: PlantData | null;
  faults: { name: string; where: string; wants: string; worse: boolean }[];
  ship: ShipLine;
  output: number;
  full: number;
  max: number;
  power: { id: string; given: number; gets: number; effect: number; does: string }[];
  frame: number;
  frameMax: number;
  crippled: boolean;
  fuel: number;
  fuelMax: number;
  speed: number;
  machines: { name: string; where: string; state: number; broken: boolean }[];
}
const SYSTEM_NAMES: Record<string, string> = { engines: "Engines", shields: "Shields", guns: "Guns", sensors: "Sensors" };
/** The reactor, as the station sees it: enough to run it by, but not to tend it */
interface PlantData {
  rods: (number | null)[];
  throttle: string;
  lit: boolean;
  heat: number;
  coolant: number;
  cells: number;
  interlock: boolean;
  tune: number;
  inTune: boolean;
  boost: number;
  boostCost: number;
  minutes: number;
  idle: boolean;
  wont: string | null;
}
const STOPS: [string, string, string][] = [["banked", "Banked", "Two fifths of her power, and the rods hardly burn"], ["easy", "Easy", "Four fifths of her power for three fifths of the rods"], ["full", "Full", "What she was built to give"], ["over", "Wide open", "A third more, twice the heat and near twice the rods"]];
const heatColour = (n: number) => (n >= 80 ? "var(--fr-bad)" : n >= 65 ? "#e8c04a" : "#58c8f2");
const rodCells = (rods: (number | null)[]) => h("span", { class: "fr-rods" }, ...rods.map((r) => h("i", { class: r === null ? "none" : r <= 0.02 ? "spent" : "", title: r === null ? "No rod" : `${Math.round(r * 100)}%` }, h("i", { style: `height:${Math.round((r ?? 0) * 100)}%` }))));
const throttleRow = (c: WinCtx, d: PlantData) => h("div", { class: "fr-row fr-stops" }, ...STOPS.map(([id, name, does]) => btn(name, () => c.act("throttle", { to: id }), `${d.throttle === id ? "on" : ""}${id === "over" ? " hot" : ""}`, false, does)));
function plantSection(c: WinCtx, d: PlantData, page: HTMLElement) {
  section(c, "plant", "", d, () => [
    h("h3", null, d.lit ? "Reactor" : "Reactor: out"),
    h("div", { class: "fr-row", style: "flex-wrap:wrap" }, rodCells(d.rods), h("span", { class: "num" }, d.lit ? (d.minutes ? `${d.minutes} minutes in the rods` : "") : "on the cells"),
      gauge("Heat", d.heat / 100, `${d.heat}`, heatColour(d.heat)), gauge("Coolant", d.coolant / 100, `${d.coolant}%`), gauge("Cells", d.cells / 100, `${d.cells}%`), h("span", { class: d.inTune ? "good" : "dim" }, d.inTune ? "In tune: a unit to the good" : `${d.tune}% in tune`)),
    throttleRow(c, d),
    h("div", { class: "fr-row" }, btn(d.boost ? `Cells open: ${d.boost}s` : "Open the cells", () => c.act("boost"), "", d.boost > 0 || d.cells < d.boostCost, `Three more units for half a minute, for ${d.boostCost}% of the cells`), d.lit && btn("Put it out", async () => { if (await askConfirm("Drop the rods and put the reactor out? She will be on her cells until it is lit again, by hand.")) c.act("scram"); }, "hot"), h("span", { class: "dim grow" }, d.idle ? "Nothing is drawing on it in dock: it burns as if banked." : "Tuning, rods and lighting are done at the reactor.")),
    d.wont && h("p", { class: "gold" }, d.wont),
  ], page);
}
registerWindow("ship_engineering", (c) => {
  const d = c.data as EngineeringData;
  if (!d.ship) return void dead(c);
  shipBar(c, d.ship);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  if (d.plant) plantSection(c, d.plant, page);
  section(c, "faults", "", d.faults, () => (d.faults.length ? [
    h("h3", { class: "bad" }, "Faults"),
    h("div", { class: "fr-list" }, ...d.faults.map((f) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, f.name[0].toUpperCase() + f.name.slice(1), h("span", { class: "dim" }, `  ${f.where}`)), f.worse && h("span", { class: "bad" }, "getting worse"), h("span", { class: "gold" }, `wants ${f.wants}`)))),
  ] : []), page);
  const used = d.power.reduce((n, p) => n + p.given, 0);
  section(c, "power", "", [d.power, d.output, d.full], () => [
    h("h3", null, `Reactor: ${d.output} of ${d.full} units. ${Math.max(0, d.output - used)} spare`),
    used > d.output && h("p", { class: "bad" }, "More has been promised than there is. Everything is running short."),
    h("div", { class: "fr-power" }, ...d.power.flatMap((p) => [
      h("b", null, SYSTEM_NAMES[p.id]),
      h("div", { class: "fr-cells" }, btn("0", () => c.act("power", { system: p.id, units: 0 }), "", p.given === 0, "Cut its power"), ...Array.from({ length: d.max }, (_, i) => btn("", () => c.act("power", { system: p.id, units: i + 1 }), i < p.given ? (i < p.gets ? "lit" : "lit short") : "", i >= p.given && i + 1 - p.given > d.output - used, `${i + 1} units`))),
      h("span", { class: "dim" }, p.does),
    ])),
    h("div", { class: "fr-row", style: "margin-top:10px" }, h("span", { class: "dim" }, "Set for"), ...["cruising", "battle", "surveying", "running"].map((id) => btn(id, () => c.act("preset", { id })))),
  ], page);
  section(c, "frame", "", [d.frame, d.frameMax, d.crippled, d.fuel, d.fuelMax], () => [
    h("h3", null, "Hull"),
    h("div", { class: "fr-row" }, gauge("Frame", d.frame / d.frameMax, `${d.frame} of ${d.frameMax}`), gauge("Plasma", d.fuelMax ? d.fuel / d.fuelMax : 0, `${d.fuel} of ${d.fuelMax} mol`)),
    h("p", { class: "dim" }, d.frame < d.frameMax ? "Feed metal or plasteel into this station's press to brace the frame. Holes in the deck want mending where they are." : "The frame is sound."),
  ], page);
  section(c, "machines", "", d.machines, () => [
    h("h3", null, "Machines"),
    h("div", { class: "fr-list" }, ...d.machines.map((m) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, m.name[0].toUpperCase() + m.name.slice(1), h("span", { class: "dim" }, `  ${m.where}`)), m.broken ? h("span", { class: "bad" }, "wrecked: cable, then weld") : gauge("", m.state / 100, `${m.state}%`)))),
  ], page);
  logSection(c, d.ship, page);
}, true);

// ---- the reactor itself ----
interface ReactorData extends PlantData {
  dead?: boolean;
  sealed?: boolean;
  broken: boolean;
  output: number;
  full: number;
  dials: [number, number, number];
  wants: [number, number, number];
  top: number;
}
const DIAL_NAMES: [string, string, string][] = [["feed", "Feed", "How tall the wave stands"], ["field", "Field", "How close its crests are"], ["phase", "Phase", "Where it is in its swing"]];
/** The field on a scope: where it is, over where it wants to be */
function drawScope(cv: HTMLCanvasElement, d: ReactorData, now: number) {
  const g = cv.getContext("2d")!;
  const [w, hh] = [cv.width, cv.height];
  g.fillStyle = "#07120f";
  g.fillRect(0, 0, w, hh);
  g.strokeStyle = "rgba(125,255,176,0.10)";
  g.beginPath();
  for (let x = 0; x <= w; x += w / 10) g.moveTo(x, 0), g.lineTo(x, hh);
  for (let y = 0; y <= hh; y += hh / 6) g.moveTo(0, y), g.lineTo(w, y);
  g.stroke();
  const wave = (n: number[], colour: string, width: number, shake: number) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const a = (x / w) * Math.PI * 2;
      const y = hh / 2 + (0.1 + (n[0] / d.top) * 0.34) * hh * Math.sin(a * (1.4 + n[1] * 0.13) + n[2] * 0.3) + shake * Math.sin(x * 0.7 + now / 60);
      if (x) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  };
  wave(d.wants, "rgba(255,191,85,0.55)", 5, 0);
  wave(d.dials, d.lit ? (d.inTune ? "#c9ffe0" : "#7dffb0") : "#3f6b55", 2, d.lit ? (100 - d.tune) / 14 : 0);
}
registerWindow("ship_reactor", (c) => {
  const d = c.data as ReactorData;
  if (d.dead) return void dead(c);
  if (!c.state.page) c.body.append((c.state.page = h("div", { class: "fr-page" })));
  const page = c.state.page as HTMLElement;
  if (d.sealed) {
    section(c, "sealed", "", [d.output, d.full, d.broken], () => [h("h3", null, `${d.output} of ${d.full} units`), h("p", null, d.broken ? "It is wrecked. Run cable through it, then weld it." : "A cutter's reactor is a sealed unit. There is a plate on it that says so, and another that says who to write to.")], page);
    return;
  }
  c.state.reactor = d;
  section(c, "core", "", [d.rods, d.lit, d.heat, d.coolant, d.cells, d.minutes, d.output, d.broken, d.wont], () => [
    h("h3", null, d.broken ? "Wrecked" : d.lit ? `Lit: ${d.output} units, built for ${d.full}` : "Out"),
    h("div", { class: "fr-row", style: "flex-wrap:wrap" }, rodCells(d.rods), h("span", { class: "num" }, d.minutes ? `${d.minutes} minutes left` : ""), gauge("Heat", d.heat / 100, `${d.heat}`, heatColour(d.heat)), gauge("Coolant", d.coolant / 100, `${d.coolant}%`), gauge("Cells", d.cells / 100, `${d.cells}%`)),
    h("p", { class: d.wont ? "gold" : "dim" }, d.wont ?? "Use a fresh rod on it to change the worst of the four."),
  ], page);
  section(c, "throttle", "", d.throttle, () => [throttleRow(c, d)], page);
  if (!c.state.scope) {
    const cv = h("canvas", { width: 560, height: 170, class: "fr-scope" }) as HTMLCanvasElement;
    c.state.scope = cv;
    const holder = h("div", null, h("h3", null, "The field"), h("p", { class: "dim" }, "Bring the green line onto the amber one. It wanders off again, sooner when she is pushed or knocked about."), cv);
    page.append(holder);
    const run = (now: number) => {
      if (!cv.isConnected) return;
      drawScope(cv, c.state.reactor as ReactorData, now);
      requestAnimationFrame(run);
    };
    requestAnimationFrame(run);
  }
  section(c, "dials", "", [d.dials, d.tune, d.top], () => [
    ...DIAL_NAMES.map(([id, name, does], i) => h("div", { class: "fr-row fr-dial", title: does }, h("b", null, name), btn("\u2212", () => c.act("dial", { dial: id, to: d.dials[i] - 1 }), "", d.dials[i] <= 0), h("input", { type: "range", min: 0, max: d.top, step: 1, value: d.dials[i], onchange: (ev: Event) => c.act("dial", { dial: id, to: Number((ev.target as HTMLInputElement).value) }) }), btn("+", () => c.act("dial", { dial: id, to: d.dials[i] + 1 }), "", d.dials[i] >= d.top), h("span", { class: "num" }, `${d.dials[i]}`))),
    h("p", { class: d.inTune ? "good" : "dim" }, d.inTune ? "In tune: a unit more to share, for fewer rods." : `${d.tune}% in tune. From 95% she gives a unit more; the further off, the more she burns and the hotter she runs.`),
  ], page);
  section(c, "levers", "", [d.lit, d.wont, d.interlock, d.boost, d.cells, d.coolant], () => [
    h("h3", null, "Levers"),
    h("div", { class: "fr-row", style: "flex-wrap:wrap" },
      d.lit ? btn("Drop the rods", () => c.act("scram"), "hot", false, "Put it out, now") : btn("Light it", () => c.act("light"), "go", !!d.wont, d.wont ?? "Four seconds, and a twelfth of the cells"),
      btn("Flush coolant", () => c.act("flush"), "", d.coolant < 25, "Forty off the heat, a quarter off the tank, and everyone near sees it"),
      btn(d.boost ? `Cells open: ${d.boost}s` : "Open the cells", () => c.act("boost"), "", d.boost > 0 || d.cells < d.boostCost, `Three more units for half a minute, for ${d.boostCost}% of the cells`),
      btn("Turn the crank", () => c.act("crank"), "", d.cells >= 100, "Four in the hundred to a turn. Keep still while you do it"),
      btn(d.interlock ? "Pull the interlock" : "Put the interlock back", async () => { if (!d.interlock || (await askConfirm("With the interlock out it won't put itself out when it overheats. It will come apart. Pull it?"))) c.act("interlock"); }, d.interlock ? "" : "on")),
    !d.interlock && h("p", { class: "bad" }, "The interlock is out. Past a hundred, she comes apart."),
  ], page);
}, true);

// ---- requisitions ----
interface TradeData {
  ship: ShipLine;
  credits: number;
  harbour: boolean;
  pads: number;
  wares: { id: string; name: string; desc: string; group: string; cost: number }[];
  stores: { id: string; name: string; count: number }[];
  lots: { name: string; count: number; worth: number }[];
  beacons: { id: string; name: string }[];
  catalogue: { groups: string[]; group: string; find: string; more: number; packs: { id: string; name: string; desc: string; has: string; cost: number; secret: boolean }[] };
  refits: { yard: boolean; room: number; known: number; list: { id: string; name: string; desc: string; does: string; cost: number; finds: number; own: string | null; fitted: boolean; back: number }[] };
  hands: {
    limit: number;
    mine: { id: string; name: string; trade: string; doing: string; ship: string; health: number; wage: number }[];
    coming: string[];
    ashore: { id: string; name: string; trade: string; does: string; about: string; cost: number; wage: number }[];
  };
}
/** What Candlewick's yard will do to her, and what it has */
function refits(c: WinCtx, d: TradeData) {
  const R = d.refits;
  const fitted = R.list.filter((x) => x.fitted).length;
  const card = (x: (typeof R.list)[number]) => {
    const short = R.known < x.finds;
    return h("div", { class: `fr-ware${x.fitted ? " fitted" : ""}` }, h("b", null, x.name, x.own && h("span", { class: "own" }, `${x.own} only`)), h("span", { class: "does" }, x.does), h("p", null, x.desc),
      h("footer", null, x.fitted ? h("span", { class: "good" }, "Fitted") : h("span", { class: "gold" }, credits(x.cost)), !x.fitted && x.finds > 0 && h("span", { class: short ? "bad" : "dim" }, `${x.finds} in the log`),
        x.fitted ? btn(`Take out, ${credits(x.back)} back`, async () => { if (await askConfirm(`Have the yard take out the ${x.name.toLowerCase()} for ${credits(x.back)}?`)) c.act("unfit", { id: x.id }); }, "", !R.yard) : btn("Fit it", () => c.act("refit", { id: x.id }), "", !R.yard || short || fitted >= R.room || x.cost > d.credits)));
  };
  return [
    h("p", { class: "dim" }, R.yard ? "The yard at Candlewick, alongside. It works while you wait." : "The yard is at Candlewick: she has to be lying in harbour for any of this."),
    h("p", null, `${fitted} of ${R.room} refits in her. ${R.known} entr${R.known === 1 ? "y" : "ies"} in our logbook.`),
    h("div", { class: "fr-wares" }, ...R.list.map(card)),
  ];
}
/** The old station's supply catalogue, a department at a time or by what is looked for */
function catalogue(c: WinCtx, d: TradeData, to: string) {
  const K = d.catalogue;
  return [
    h("nav", { class: "fr-depts" }, ...K.groups.map((g) => btn(g, () => { const box = c.body.querySelector<HTMLInputElement>(".fr-find"); if (box) box.value = ""; c.act("browse", { group: g }); }, !K.find && g === K.group ? "on" : ""))),
    K.packs.length ? h("div", { class: "fr-wares" }, ...K.packs.map((p) => h("div", { class: "fr-ware" }, h("b", null, p.name, p.secret && h("span", { class: "own" }, "under the counter")), p.desc && h("p", null, p.desc), h("p", { class: "has" }, p.has),
      h("footer", null, h("span", { class: "gold" }, credits(p.cost)), btn("Order", () => c.act("pack", { id: p.id, to }), "", p.cost > d.credits || !d.pads))))) : h("p", { class: "dim" }, "Nothing like that in it."),
    K.more > 0 && h("p", { class: "dim" }, `And ${K.more} more. Look for something narrower.`),
  ];
}
/** The crew hall: who is on our books, and who is ashore and looking */
function hands(c: WinCtx, d: TradeData) {
  const H = d.hands;
  const face = (id: string) => iconImg("icons/vm/space/fr_hires", id, { size: 48 });
  const out = H.mine.length + H.coming.length;
  return [
    h("p", { class: "dim" }, "People from Candlewick's crew hall, for the posts nobody has filled. They come out by launch and land on the cargo pad. Click one with an empty hand to give them orders. Wages are every ten minutes."),
    h("h3", null, `On our books: ${out} of ${H.limit}`),
    out ? h("div", { class: "fr-list" },
      ...H.mine.map((m) => h("div", { class: "fr-row fr-hand" }, face(m.id), h("span", { class: "grow" }, h("b", null, m.name), h("span", { class: "dim" }, `  ${m.trade}, ${m.ship}`), h("div", { class: "does" }, m.doing)),
        m.health < 100 && h("span", { class: m.health < 50 ? "bad" : "dim" }, `${m.health}%`), h("span", { class: "gold" }, credits(m.wage)), btn("Let go", async () => { if (await askConfirm(`Let ${m.name} go?`)) c.act("dismiss", { id: m.id }); }))),
      ...H.coming.map((n) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, n), h("span", { class: "dim" }, "on the way over")))) : h("p", { class: "dim" }, "Nobody."),
    h("h3", null, "Ashore, and looking"),
    H.ashore.length ? h("div", { class: "fr-wares" }, ...H.ashore.map((p) => h("div", { class: "fr-ware fr-person" }, face(p.id), h("b", null, p.name, h("span", { class: "own" }, p.trade)), h("span", { class: "does" }, p.does), h("p", null, p.about),
      h("footer", null, h("span", { class: "gold" }, credits(p.cost)), h("span", { class: "dim" }, `then ${credits(p.wage)}`), btn("Sign on", () => c.act("hire", { id: p.id }), "", p.cost > d.credits || out >= H.limit || !d.pads))))) : h("p", { class: "dim" }, "The hall is empty. Somebody will turn up."),
  ];
}
registerWindow("ship_requisitions", (c) => {
  const d = c.data as TradeData;
  if (!d.ship) return void dead(c);
  shipBar(c, d.ship);
  const groups = [...new Set(d.wares.map((w) => w.group))];
  const tabs = ["Sell", ...groups, "Catalogue", "Hands", "Refits"];
  const tab = (c.state.tab ??= groups[0]) as string;
  section(c, "tabs", "fr-tabs", [tab, d.credits], () => [
    ...tabs.map((t) => btn(t, () => { c.state.tab = t; redraw(c); }, t === tab ? "on" : "")),
    h("span", { class: "gold", style: "margin-left:auto;font-size:16px" }, credits(d.credits)),
  ]);
  section(c, "find", "", [tab === "Catalogue"], () => {
    if (tab !== "Catalogue") return [];
    let wait = 0;
    const box = h("input", { type: "search", class: "fr-find", placeholder: "Look for something in it", value: d.catalogue.find, oninput: () => { clearTimeout(wait); wait = window.setTimeout(() => c.act("browse", { group: (c.data as TradeData).catalogue.group, find: box.value }), 250); } }) as HTMLInputElement;
    return [box];
  });
  section(c, "page", "fr-page", [tab, tab === "Catalogue" && d.catalogue, d.lots, d.beacons, c.state.to, d.stores, d.credits, d.harbour, d.pads, tab === "Refits" && d.refits, tab === "Hands" && d.hands], () => {
    if (tab === "Refits") return refits(c, d);
    if (tab === "Hands") return hands(c, d);
    const note = !d.pads ? h("p", { class: "bad" }, "No working cargo pad aboard. Nothing can come or go.") : h("p", { class: "dim" }, d.harbour ? "Lying at Candlewick: harbour prices, and orders are on the pad in seconds." : "Out of harbour: a carrier brings it, in about a minute, for a quarter more.");
    const to = d.beacons.some((b) => b.id === c.state.to) ? (c.state.to as string) : "";
    const where = d.beacons.length > 0 && h("div", { class: "fr-row" }, h("span", { class: "dim" }, "Deliver to"), ...[{ id: "", name: "The cargo pad" }, ...d.beacons].map((b) => btn(b.name, () => { c.state.to = b.id; redraw(c); }, b.id === to ? "on" : "")));
    if (tab === "Catalogue") return [note, where, ...catalogue(c, d, to)];
    if (tab !== "Sell") return [note, where, h("div", { class: "fr-wares" }, ...d.wares.filter((w) => w.group === tab).map((w) => h("div", { class: "fr-ware" }, h("b", null, w.name), h("p", null, w.desc), h("footer", null, h("span", { class: "gold" }, credits(w.cost)), btn("Order", () => c.act("order", { id: w.id, to }), "", w.cost > d.credits || !d.pads)))))];
    const total = d.lots.reduce((n, l) => n + l.worth, 0);
    return [
      h("h3", null, "On the cargo pad"),
      d.lots.length ? h("div", { class: "fr-list" }, ...d.lots.map((l) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, `${l.count} ${l.name}`), h("span", { class: l.worth ? "gold" : "dim" }, l.worth ? credits(l.worth) : "no buyer")))) : h("p", { class: "dim" }, "Nothing. Set ore, sheets, food, hides or curios on the pad and they will be priced here."),
      h("div", { class: "fr-row" }, btn(`Sell for ${credits(total)}`, () => c.act("sell"), "go", !total)),
      h("h3", null, "Put by at our markers"),
      h("div", { class: "fr-list" }, ...d.stores.map((s) => h("div", { class: "fr-row" }, h("span", { class: "grow" }, `${s.count} crate${s.count === 1 ? "" : "s"} of ${s.name}`), btn("Send for one", () => c.act("collect", { id: s.id }), "", !s.count || !d.pads)))),
      h("p", { class: "dim" }, "A marker we hold for seven minutes puts by a crate of whatever its ground is good for."),
    ];
  });
}, true);

// ---- contracts ----
interface Job {
  id: string;
  kind: string;
  title: string;
  from: string;
  desc: string;
  credits: number;
  influence: number;
  done: number;
  need: number;
  goods: boolean;
  left: number;
}
interface ContractsData {
  ship: ShipLine | null;
  faction: { name: string; color: string } | null;
  limit: number;
  mine: Job[];
  open: Job[];
  others: { title: string; by: string; color: string }[];
}
registerWindow("ship_contracts", (c) => {
  const d = c.data as ContractsData;
  shipBar(c, d.ship);
  const job = (j: Job, mine: boolean) => h("div", { class: "fr-job" },
    h("header", null, h("b", null, j.title), h("span", { class: "gold" }, credits(j.credits)), h("span", null, `+${j.influence} influence`)),
    h("p", null, j.desc),
    h("footer", null, h("span", { class: "grow dim" }, mine ? `${j.kind === "hold" ? `Held ${clock(j.done)} of ${clock(j.need)}` : `${j.done} of ${j.need}`}. ${clock(j.left)} left` : `For ${j.from}`),
      mine && j.goods && btn("Hand in what is on the pad", () => c.act("hand", { id: j.id }), "go"),
      mine ? btn("Give it up", async () => { if (await askConfirm(`Give up "${j.title}"? It goes back on the board.`)) c.act("drop", { id: j.id }); }) : btn("Take it", () => c.act("take", { id: j.id }), "go", !d.faction || d.mine.length >= d.limit)));
  section(c, "page", "fr-page", [d.mine, d.open, d.others], () => [
    d.mine.length > 0 && h("h3", null, `Ours, ${d.mine.length} of ${d.limit}`),
    ...d.mine.map((j) => job(j, true)),
    h("h3", null, "On the board"),
    ...(d.open.length ? d.open.map((j) => job(j, false)) : [h("p", { class: "dim" }, "Bare wood and old nails. More goes up every minute or so.")]),
    d.others.length > 0 && h("h3", null, "Taken by others"),
    ...d.others.map((o) => h("div", { class: "fr-row" }, dot(o.color), h("span", { class: "grow" }, o.title), h("span", { class: "dim" }, o.by))),
  ]);
}, true);

// ---- the chart table ----
interface TableData {
  map: Chart;
  standings: { target: number; secondsLeft: number | null; factions: { id: string; name: string; color: string; influence: number; markers: number }[] };
  worlds: { name: string; color: string; desc: string; markers: { name: string; pays: string; holder: string | null; color: string | null }[] | null }[];
  work: { title: string; done: number; need: number }[];
  orders: { name: string; act: number; acts: number; title: string; text: string; pays: [number, number] | null; orders: { title: string; text: string; done: boolean; has: number; need: number }[] } | null;
  signs: { enough: number; have: number; done: string | null; words: { world: string; word: string | null; color: string }[] } | null;
  accords: { speaks: boolean; cost: number; others: { id: string; name: string; color: string; crew: number; there: boolean; with: string | null; ours: boolean; offered: boolean; offers: boolean }[] } | null;
}
registerWindow("reach_table", (c) => {
  const d = c.data as TableData;
  const { left, side } = twoPanes(c);
  chart(c, d.map, left, () => {});
  const S = d.standings;
  section(c, "race", "", [S.factions, S.secondsLeft === null ? null : Math.floor(S.secondsLeft / 5)], () => [
    h("h3", null, `First to ${S.target} influence takes the Reach`),
    h("div", { class: "fr-race" }, ...S.factions.map((f) => h("div", { class: "lane", style: `--c:${f.color}`, title: `${f.markers} markers held` }, h("span", { style: `color:${f.color}` }, f.name), h("span", { class: "track" }, h("i", { style: `width:${Math.min(100, (f.influence / S.target) * 100)}%` })), h("span", { class: "n" }, String(f.influence))))),
    S.secondsLeft !== null && h("p", { class: "dim" }, `The survey closes in ${clock(S.secondsLeft)}.`),
  ], side);
  const O = d.orders;
  if (O) section(c, "orders", "", O, () => [
    h("h3", null, `${O.name}: ${O.title}`, h("span", { class: "dim", style: "float:right;font-weight:normal" }, O.act > O.acts ? "" : `act ${O.act} of ${O.acts}`)),
    h("p", { class: "dim" }, O.text),
    h("div", { class: "fr-list" }, ...O.orders.map((x) => h("div", { class: "fr-order" + (x.done ? " done" : "") }, h("div", { class: "fr-row" }, h("b", { class: "grow" }, x.title), h("span", { class: "num" }, x.done ? "done" : x.need === 100 ? `${x.has}%` : x.need > 1 ? `${x.has} / ${x.need}` : "")), x.done ? null : h("p", { class: "dim" }, x.text)))),
    O.pays && h("p", { class: "dim" }, `Each is worth ${O.pays[0]} influence and ${O.pays[1]} credits.`),
  ], side);
  const Q = d.signs;
  if (Q && (Q.have || Q.done)) section(c, "signs", "", Q, () => [
    h("h3", null, "What the Builders asked"),
    h("div", { class: "fr-signs" }, ...Q.words.map((w) => h("span", { class: w.word ? "on" : "", style: `--c:${w.color}`, title: w.world }, w.word ?? "?"))),
    h("p", { class: "dim" }, Q.done ? `It has been answered. ${Q.done}` : Q.have < Q.enough ? `One word to a world, on the oldest thing there. ${Q.enough - Q.have} more might be enough to hear the question.` : "It is a question, and it is asked at the tenth door, in the keel of the Vigil. It takes one answer."),
  ], side);
  const A = d.accords;
  if (A) section(c, "accords", "", A, () => [
    h("h3", null, "Accords"),
    ...A.others.map((o) => h("div", { class: "fr-row" }, dot(o.color), h("span", { class: "grow" }, o.name),
      o.ours ? btn("Break it", async () => { if (await askConfirm(`Break our accord with ${o.name}? It costs ${A.cost} influence, and everybody will hear of it.`)) c.act("break"); }, "danger", !A.speaks)
        : o.with ? h("span", { class: "dim" }, `with ${o.with}`) : o.offered ? h("span", { class: "dim" }, "offered") : o.offers ? btn("Take their offer", () => c.act("offer", { to: o.id }), "go", !A.speaks) : btn("Offer", () => c.act("offer", { to: o.id }), "", !A.speaks || !o.there || A.others.some((x) => x.ours)))),
    h("p", { class: "dim" }, A.speaks ? "No guns, no drawn flags, and each other's ships on the chart, until one side breaks it." : "The captain or the mate speaks for a crew."),
  ], side);
  section(c, "worlds", "", d.worlds, () => [
    h("h3", null, "Worlds"),
    ...d.worlds.map((w) => h("div", { class: "fr-list", style: "margin-bottom:6px" }, h("div", { class: "fr-row", title: w.desc }, dot(w.color), h("b", { class: "grow" }, w.name), !w.markers && h("span", { class: "dim" }, "not surveyed")), ...(w.markers ?? []).map((m) => h("div", { class: "fr-row" }, dot(m.color), h("span", { class: "grow" }, m.name), h("span", { class: "dim" }, m.holder ?? m.pays))))),
  ], side);
}, true);
export type { ChartPick };
