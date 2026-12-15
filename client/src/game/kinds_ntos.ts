// Modular computer windows: the tgui interfaces ntosheader.ract, ntos_*.ract, ntnet_relay.ract, synd_contract.ract
// and computer_fabricator.ract, drawn as written (their ui-display, ui-section, ui-bar and ui-button parts included)
import { h } from "../ui/dom";
import { registerWindow, type WinCtx } from "./windows";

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
  return h("div", { class: "section ntos-display" }, title ? h("h3", null, title) : null, ...kids);
}
/** ui-display with buttons at the right of its title */
export function buttonDisplay(title: string, buttons: Child[], ...kids: Child[]) {
  return h("div", { class: "section ntos-display" }, h("h3", null, title, h("div", { class: "tgui-buttons" }, ...buttons)), ...kids);
}
/** ui-subdisplay */
export function subdisplay(title: string, ...kids: Child[]) {
  return h("div", { class: "ntos-subdisplay" }, h("div", { class: "ntos-subtitle" }, title), ...kids);
}
/** ui-section: a label column and its content */
export function section(label: string | null, ...kids: Child[]) {
  return h("div", { class: "ntos-section" }, label ? h("span", { class: "label ntos-label" }, `${label}:`) : null, h("span", { class: "ntos-content" }, ...kids));
}
/** ui-bar: filled from min to max, coloured by state */
export function bar(min: number, max: number, value: number, state: string | null, text: string) {
  const pct = max - min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return h("div", { class: `bar ntos-bar ${state ?? ""}` }, h("div", { class: "ntos-fill", style: `width:${pct}%` }), h("span", { class: "ntos-bartext" }, text));
}
/** ui-notice */
export function notice(...kids: Child[]) {
  return h("div", { class: "notice" }, ...kids);
}
/** The .item / .itemLabel / .itemContent rows */
function item(...kids: Child[]) {
  return h("div", { class: "ntos-item" }, ...kids);
}
const itemLabel = (t: string) => h("div", { class: "ntos-itemlabel" }, t);
const itemContent = (...kids: Child[]) => h("div", { class: "ntos-itemcontent" }, ...kids);
const icon = (src: string) => h("img", { src: `/assets/program_icons/${src}` });
const lines = (list: string[]) => list.flatMap((t) => [t, h("br")]);

/** ntosheader.ract: battery, signal, charging, station time and the background programs; shutdown, exit and minimize */
function header(c: WinCtx) {
  const d = c.data;
  const cells: Child[] = [];
  if (d.PC_batteryicon && d.PC_showbatteryicon) cells.push(h("td", null, icon(d.PC_batteryicon)));
  if (d.PC_batterypercent && d.PC_showbatteryicon) cells.push(h("td", null, h("b", null, d.PC_batterypercent)));
  if (d.PC_ntneticon) cells.push(h("td", null, icon(d.PC_ntneticon)));
  if (d.PC_apclinkicon) cells.push(h("td", null, icon(d.PC_apclinkicon)));
  if (d.PC_stationtime) cells.push(h("td", null, h("b", null, d.PC_stationtime)));
  for (const P of d.PC_programheaders ?? []) cells.push(h("td", null, icon(P.icon)));
  c.body.append(
    h("div", { class: "ntos-header-left" }, h("table", null, h("tr", null, ...cells))),
    h("div", { class: "ntos-header-right" }, button(c, "Shutdown", "PC_shutdown"), ...(d.PC_showexitprogram ? [button(c, "EXIT PROGRAM", "PC_exit"), button(c, "Minimize Program", "PC_minimize")] : [])),
    h("div", { style: "clear: both" }),
  );
}

// ntos_main.ract
registerWindow("ntos_main", (c) => {
  const d = c.data;
  header(c);
  c.body.append(
    display(
      null,
      h("i", null, "No program loaded. Please select program from list below."),
      h("table", null, ...(d.programs ?? []).map((P: any) => h("tr", null, h("td", null, button(c, P.desc, "PC_runprogram", { name: P.name })), h("td", null, button(c, "", "PC_killprogram", { name: P.name }, P.running ? null : BtnState.Disabled, "times"))))),
      h("br"),
      h("br"),
      // The light button's state goes in its style attribute, so it never shows selected
      ...(d.has_light
        ? [
            button(c, "Toggle Flashlight", "PC_toggle_light"),
            h("br"),
            button(c, ["Change Flashlight Color ", h("span", { style: `border:1px solid #161616; background-color: ${d.comp_light_color};`, html: "&nbsp;&nbsp;&nbsp;" })], "PC_light_color"),
          ]
        : []),
    ),
  );
});

// ntos_configuration.ract
registerWindow("ntos_configuration", (c) => {
  const d = c.data;
  header(c);
  const chargeState = (charge: number) => (charge > d.battery.max / 2 ? "good" : charge > d.battery.max / 4 ? "average" : "bad");
  c.body.append(
    display(
      null,
      h("i", null, "Welcome to computer configuration utility. Please consult your system administrator if you have any questions about your device."),
      h("hr"),
      display(
        "Power Supply",
        section("Power Usage", `${d.power_usage}W`),
        ...(d.battery
          ? [section("Battery Status", "Active"), section("Battery Rating", String(d.battery.max)), section("Battery Charge", bar(0, d.battery.max, d.battery.charge, chargeState(d.battery.charge), `${Math.round(d.battery.charge)}/${d.battery.max}`))]
          : [section("Battery Status", "Not Available")]),
      ),
      display("File System", section("Used Capacity", bar(0, d.disk_size, d.disk_used, "good", `${Math.round(d.disk_used)}GQ / ${d.disk_size}GQ`))),
      display(
        "Computer Components",
        ...(d.hardware ?? []).flatMap((H: any) => [
          subdisplay(H.name, h("div", { class: "ntos-caption" }, H.desc), section("State", button(c, H.enabled ? "Enabled" : "Disabled", "PC_toggle_component", { name: H.name }, H.critical ? BtnState.Disabled : null)), H.powerusage ? section("Power Usage", `${H.powerusage}W`) : null),
          h("br"),
        ]),
      ),
    ),
  );
});

// ntos_file_manager.ract
registerWindow("ntos_file_manager", (c) => {
  const d = c.data;
  header(c);
  const fileTable = (files: any[], ops: (F: any) => Child[]) =>
    h("table", null, h("tr", null, h("th", null, "File name"), h("th", null, "File type"), h("th", null, "File size (GQ)"), h("th", null, "Operations")), ...files.map((F) => h("tr", null, h("td", null, F.name), h("td", null, `.${F.type}`), h("td", null, `${F.size}GQ`), h("td", null, ...ops(F)))));
  const lock = (F: any) => (F.undeletable ? BtnState.Disabled : null);
  let body: Child[];
  if (d.error) body = [h("h2", null, "An error has occurred and this program can not continue."), `Additional information: ${d.error}`, h("br"), h("i", null, "Please try again. If the problem persists contact your system administrator for assistance."), button(c, "Restart program", "PRG_closefile")];
  else if (d.filename) body = [h("h2", null, `Viewing file ${d.filename}`), h("div", { class: "ntos-item" }, button(c, "CLOSE", "PRG_closefile"), button(c, "EDIT", "PRG_edit"), button(c, "PRINT", "PRG_printfile")), h("hr"), h("div", { html: d.filedata ?? "" })];
  else
    body = [
      h("h2", null, "Available files (local):"),
      fileTable(d.files ?? [], (F) => [
        button(c, "VIEW", "PRG_openfile", { name: F.name }),
        button(c, "DELETE", "PRG_deletefile", { name: F.name }, lock(F)),
        button(c, "RENAME", "PRG_rename", { name: F.name }, lock(F)),
        button(c, "CLONE", "PRG_clone", { name: F.name }, lock(F)),
        d.usbconnected ? button(c, "EXPORT", "PRG_copytousb", { name: F.name }, lock(F)) : null,
      ]),
      ...(d.usbconnected ? [h("h2", null, "Available files (portable device):"), fileTable(d.usbfiles ?? [], (F) => [button(c, "DELETE", "PRG_usbdeletefile", { name: F.name }, lock(F)), button(c, "IMPORT", "PRG_copyfromusb", { name: F.name }, lock(F))])] : []),
      button(c, "NEW DATA FILE", "PRG_newtextfile"),
    ];
  c.body.append(display(null, ...body));
});

// ntos_net_downloader.ract
registerWindow("ntos_net_downloader", (c) => {
  const d = c.data;
  header(c);
  const entry = (P: any) => [subdisplay(P.filedesc, h("div", { class: "ntos-caption" }, P.fileinfo), section("File name", `${P.filename} (${P.size} GQ)`), section("Compatibility", P.compatibility), button(c, "DOWNLOAD", "PRG_downloadfile", { filename: P.filename }, null, "signal")), h("br")];
  const out: Child[] = [h("i", null, "Welcome to software download utility. Please select which software you wish to download."), h("hr")];
  if (d.error) out.push(display("Download Error", section("Information", d.error), section("Reset Program", button(c, "RESET", "PRG_reseterror", undefined, null, "times"))));
  else if (d.downloadname)
    out.push(display("Download Running", h("i", null, "Please wait..."), section("File name", d.downloadname), section("File description", d.downloaddesc), section("File size", `${d.downloadsize}GQ`), section("Transfer Rate", `${d.downloadspeed} GQ/s`), section("Download progress", bar(0, d.downloadsize, d.downloadcompletion, "good", `${Math.round(d.downloadcompletion)}GQ / ${d.downloadsize}GQ`))));
  if (!d.downloadname && !d.error) {
    out.push(display("File System", section("Used Capacity", bar(0, d.disk_size, d.disk_used, "good", `${Math.round(d.disk_used)}GQ / ${d.disk_size}GQ`))));
    out.push(display("Primary Software Repository", ...(d.downloadable_programs ?? []).flatMap(entry)));
    if (d.hackedavailable) out.push(display("UNKNOWN Software Repository", h("i", null, "Please note that Nanotrasen does not recommend download of software from non-official servers."), ...(d.hacked_programs ?? []).flatMap(entry)));
  }
  out.push(h("br"), h("br"), h("hr"), h("i", null, "NTOS v2.0.4b Copyright Nanotrasen 2557 - 2559"));
  c.body.append(display(null, ...out));
});

// ntos_net_chat.ract
registerWindow("ntos_net_chat", (c) => {
  const d = c.data;
  header(c);
  const out: Child[] = [];
  if (d.adminmode) out.push(h("h1", null, "ADMINISTRATIVE MODE"));
  const rows = (list: [string, string][]) => h("table", null, ...list.map(([label, act]) => h("tr", null, h("td", null, button(c, label, act)))));
  if (d.title) {
    const controls: [string, string][] = [["Send message", "PRG_speak"], ["Change nickname", "PRG_changename"], ["Toggle administration mode", "PRG_toggleadmin"], ["Leave channel", "PRG_leavechannel"], ["Save log to local drive", "PRG_savelog"]];
    if (d.is_operator) controls.push(["Rename channel", "PRG_renamechannel"], ["Set password", "PRG_setpassword"], ["Delete channel", "PRG_deletechannel"]);
    out.push(
      itemLabel("Current channel: "),
      itemContent(d.title),
      itemLabel("Operator access: "),
      itemContent(h("b", null, d.is_operator ? "Enabled" : "Disabled")),
      itemLabel("Controls: "),
      itemContent(rows(controls)),
      h("b", null, "Chat Window"),
      h("div", { class: "ntos-status", style: "overflow: auto;" }, ...lines((d.messages ?? []).map((M: any) => M.msg))),
      h("b", null, "Connected Users"),
      h("br"),
      ...lines((d.clients ?? []).map((C: any) => C.name)),
    );
  } else {
    out.push(
      h("b", null, "Controls:"),
      rows([["Change nickname", "PRG_changename"], ["New Channel", "PRG_newchannel"], ["Toggle administration mode", "PRG_toggleadmin"]]),
      h("b", null, "Available channels:"),
      h("table", null, ...(d.all_channels ?? []).map((C: any) => h("tr", null, h("td", null, button(c, C.chan, "PRG_joinchannel", { id: String(C.id) }))))),
    );
  }
  c.body.append(display(null, ...out));
});

// ntos_net_transfer.ract
registerWindow("ntos_net_transfer", (c) => {
  const d = c.data;
  header(c);
  let out: Child[];
  if (d.error) out = [h("h2", null, "An error has occurred during operation..."), h("b", null, "Additional information: "), d.error, h("br"), button(c, "Clear", "PRG_reset")];
  else if (d.downloading)
    out = [h("h2", null, "Download in progress..."), itemLabel("Downloaded file: "), itemContent(d.download_name), itemLabel("Download progress: "), itemContent(`${d.download_progress} / ${d.download_size} GQ`), itemLabel("Transfer speed: "), itemContent(`${d.download_netspeed}GQ/s`), itemLabel("Controls: "), itemContent(button(c, "Abort download", "PRG_reset"))];
  else if (d.uploading)
    out = [h("h2", null, "Server enabled"), itemLabel("Connected clients: "), itemContent(String(d.upload_clients)), itemLabel("Provided file: "), itemContent(d.upload_filename), itemLabel("Server password: "), itemContent(d.upload_haspassword ? "ENABLED" : "DISABLED"), itemLabel("Commands: "), itemContent(button(c, "Set password", "PRG_setpassword"), button(c, "Exit server", "PRG_reset"))];
  else if (d.upload_filelist)
    out = [
      h("h2", null, "File transfer server ready. Select file to upload: "),
      h("table", null, h("tr", null, h("th", null, "File name"), h("th", null, "File size"), h("th", null, "Controls")), ...d.upload_filelist.map((F: any) => h("tr", null, h("td", null, F.filename), h("td", null, `${F.size}GQ`), h("td", null, button(c, "Select", "PRG_uploadfile", { id: F.uid === null ? "" : String(F.uid) }))))),
      h("hr"),
      button(c, "Set password", "PRG_setpassword"),
      button(c, "Return", "PRG_reset"),
    ];
  else
    out = [
      h("h2", null, "Available files:"),
      h("table", { border: "1", style: "border-collapse: collapse" }, h("tr", null, ...["Server UID", "File Name", "File Size", "Password Protection", "Operations"].map((t) => h("th", null, t))), ...(d.servers ?? []).map((S: any) => h("tr", null, h("td", null, String(S.uid)), h("td", null, S.filename), h("td", null, `${S.size}GQ`), h("td", null, S.haspassword ? "Enabled" : "Disabled"), h("td", null, button(c, "Download", "PRG_downloadfile", { id: String(S.uid) }))))),
      h("hr"),
      button(c, "Send file", "PRG_uploadmenu"),
    ];
  c.body.append(display(null, ...out));
});

// ntos_net_monitor.ract
registerWindow("ntos_net_monitor", (c) => {
  const d = c.data;
  header(c);
  const onoff = (v: unknown) => (v ? "ENABLED" : "DISABLED");
  const fw: [string, unknown, number][] = [["Software Downloads", d.config_softwaredownload, 1], ["Peer to Peer Traffic", d.config_peertopeer, 2], ["Communication Systems", d.config_communication, 3], ["Remote System Control", d.config_systemcontrol, 4]];
  c.body.append(
    display(
      null,
      display(
        "WIRELESS CONNECTIVITY",
        section("Active NTNetRelays", h("b", null, String(d.ntnetrelays))),
        ...(d.ntnetrelays
          ? [section("System status", h("b", null, d.ntnetstatus ? "ENABLED" : "DISABLED")), section("Control", button(c, "TOGGLE", "toggleWireless", undefined, null, "plus")), h("br"), h("br"), h("i", null, "Caution - Disabling wireless transmitters when using wireless device may prevent you from re-enabling them again!")]
          : [h("br"), h("p", null, "Wireless coverage unavailable, no relays are connected.")]),
      ),
      display("FIREWALL CONFIGURATION", h("table", null, h("tr", null, h("th", null, "PROTOCOL"), h("th", null, "STATUS"), h("th", null, "CONTROL")), ...fw.map(([name, on, id]) => h("tr", null, h("td", null, name), h("td", null, onoff(on)), h("td", null, button(c, "TOGGLE", "toggle_function", { id: String(id) })))))),
      display(
        "SECURITY SYSTEMS",
        ...(d.idsalarm ? [notice(h("h1", null, "NETWORK INCURSION DETECTED")), h("i", null, "An abnormal activity has been detected in the network. Please verify system logs for more information")] : []),
        section("Intrusion Detection System", h("b", null, onoff(d.idsstatus))),
        section("Maximal Log Count", h("b", null, String(d.ntnetmaxlogs))),
        section("Controls"),
        h("table", null, ...[["RESET IDS", "resetIDS"], ["TOGGLE IDS", "toggleIDS"], ["SET LOG LIMIT", "updatemaxlogs"], ["PURGE LOGS", "purgelogs"]].map(([t, a]) => h("tr", null, h("td", null, button(c, t, a))))),
        subdisplay("System Logs", h("div", { class: "ntos-status", style: "overflow: auto;" }, ...lines((d.ntnetlogs ?? []).map((L: any) => L.entry)))),
      ),
    ),
  );
});

/** ui-linegraph: each series over the stored points, x in seconds ago */
function linegraph(series: number[][], legend: string[], colors: string[], height: number, xfactor: number, yunit: string, xunit: string) {
  const NS = "http://www.w3.org/2000/svg";
  const width = 600;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "ntos-linegraph");
  const all = series.flat();
  const ymax = Math.max(1, ...all);
  const npts = Math.max(2, ...series.map((s) => s.length));
  series.forEach((s, i) => {
    const pts = s.map((y, x) => `${(x / (npts - 1)) * width},${height - (y / ymax) * (height - 10)}`).join(" ");
    const line = document.createElementNS(NS, "polyline");
    line.setAttribute("points", pts);
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", colors[i]);
    line.setAttribute("stroke-width", "2");
    svg.append(line);
  });
  return h(
    "div",
    null,
    svg,
    h("div", { class: "ntos-legend" }, ...legend.map((L, i) => h("span", { style: `color:${colors[i]}; margin-right: 12px` }, `■ ${L}`)), ` (max ${Math.round(ymax)} ${yunit}, ${Math.round((npts - 1) * xfactor)} ${xunit})`),
  );
}

// ntos_power_monitor.ract
registerWindow("ntos_power_monitor", (c) => {
  const d = c.data;
  header(c);
  const chargingState = (s: number) => (s === 2 ? "good" : s === 1 ? "average" : "bad");
  const chargingMode = (s: number) => (s === 2 ? "Full" : s === 1 ? "Charging" : "Draining");
  const channel = (s: number) => h("span", { class: s >= 2 ? "good" : "bad" }, `${s >= 2 ? "On" : "Off"} [`, h("span", null, s === 1 || s === 3 ? "Auto" : "Manual"), "]");
  const history = d.history ?? {};
  const graph = Object.keys(history).map((k) => history[k] as number[]);
  c.body.append(
    display("Network", linegraph(graph, ["Available", "Load"], ["rgb(0, 102, 0)", "rgb(153, 0, 0)"], 500, d.interval, "W", "seconds ago")),
    display(
      "Areas",
      h("div", { class: "ntos-section ntos-row" }, h("span", { class: "label ntos-label" }), ...["Area", "Charge", "Load", "Status", "Equipment", "Lighting", "Environment"].map((t) => h("div", { class: "ntos-cell" }, t))),
      ...(d.areas ?? []).map((A: any) =>
        h("div", { class: "ntos-section ntos-row" }, h("span", { class: "label ntos-label" }, A.name), h("div", { class: "ntos-cell" }, `${Math.round(A.charge)} %`), h("div", { class: "ntos-cell" }, A.load), h("div", { class: "ntos-cell" }, h("span", { class: chargingState(A.charging) }, chargingMode(A.charging))), h("div", { class: "ntos-cell" }, channel(A.eqp)), h("div", { class: "ntos-cell" }, channel(A.lgt)), h("div", { class: "ntos-cell" }, channel(A.env))),
      ),
    ),
  );
});

// ntos_station_alert.ract
registerWindow("ntos_station_alert", (c) => {
  const d = c.data;
  header(c);
  for (const [cls, list] of Object.entries((d.alarms ?? {}) as Record<string, string[]>)) c.body.append(display(`${cls} Alarms`, h("ul", null, ...(list.length ? list.map((A) => h("li", null, A)) : [h("li", null, "System Nominal")]))));
});

// ntos_supermatter_monitor.ract
registerWindow("ntos_supermatter_monitor", (c) => {
  const d = c.data;
  header(c);
  const integState = (v: number) => (v === 100 ? "good" : v > 50 ? "average" : "bad");
  if (d.active) {
    // bigState() reads an undefined variable, so the readings never take a colour
    c.body.append(
      button(c, "Back to Menu", "PRG_clear"),
      h("br"),
      display("Supermatter Status:", section("Core Integrity", bar(0, 100, d.SM_integrity, integState(d.SM_integrity), `${d.SM_integrity}%`)), section("Relative EER", h("span", null, `${d.SM_power} MeV/cm3`)), section("Temperature", h("span", null, `${d.SM_ambienttemp} K`)), section("Pressure", h("span", null, `${d.SM_ambientpressure} kPa`))),
      h("hr"),
      h("br"),
      display("Gas Composition:", ...(d.gases ?? []).map((G: any) => section(G.name, `${G.amount} %`))),
    );
  } else {
    c.body.append(button(c, "Refresh", "PRG_refresh"), h("br"), display("Detected Supermatters", ...(d.supermatters ?? []).flatMap((S: any) => [section("Area", `${S.area_name} - (#${S.uid})`), section("Integrity", `${S.integrity} %`), section("Options", button(c, "View Details", "PRG_set", { target: String(S.uid) }))])));
  }
});

// ntos_ai_restorer.ract
registerWindow("ntos_ai_restorer", (c) => {
  const d = c.data;
  header(c);
  if (d.restoring) c.body.append(notice(h("span", null, "Reconstruction in progress!")));
  const healthState = d.health > 70 ? "good" : d.health > 50 ? "average" : "bad";
  const out: Child[] = [item(itemLabel("Inserted AI:"), itemContent(button(c, d.name ? d.name : "---", "PRG_eject", undefined, d.nocard ? BtnState.Disabled : null, "eject")))];
  if (d.error) out.push(h("b", null, `ERROR: ${d.error}`));
  else
    out.push(
      h("h2", null, "System Status"),
      item(
        itemLabel("Current AI:"),
        itemContent(d.name),
        itemLabel("Status:"),
        itemContent(d.isDead ? "Nonfunctional" : "Functional"),
        itemLabel("System Integrity:"),
        itemContent(bar(0, 100, d.health, healthState, `${Math.round(d.health)}%`)),
        itemLabel("Active Laws:"),
        // The laws come with their font tags, which the interface escapes
        itemContent(h("table", null, ...(d.ai_laws ?? []).map((L: string) => h("tr", null, h("td", null, h("span", { class: "highlight" }, L)))))),
        // Its state is put in the style attribute, so the button is never disabled
        section("Operations", button(c, "Begin Reconstruction", "PRG_beginReconstruction", undefined, null, "plus")),
      ),
    );
  c.body.append(display(null, ...out));
});

// ntos_card.ract
registerWindow("ntos_card", (c) => {
  const d = c.data;
  header(c);
  c.body.append(
    ...(d.have_id_slot ? [button(c, "Access Modification", "PRG_switchm", { target: "mod" }, d.mmode === 1 ? BtnState.Disabled : null, "home")] : []),
    button(c, "Job Management", "PRG_switchm", { target: "manage" }, d.mmode === 2 ? BtnState.Disabled : null, "folder-open"),
    button(c, "Crew Manifest", "PRG_switchm", { target: "manifest" }, !d.mmode ? BtnState.Disabled : null, "folder-open"),
    ...(d.have_printer ? [button(c, "Print", "PRG_print", undefined, !d.mmode || (d.has_id && d.mmode === 1) ? null : BtnState.Disabled, "print")] : []),
  );
  if (!d.mmode) {
    c.body.append(item(h("h2", null, "Crew Manifest"), h("br"), "Please use security record computer to modify entries.", h("br"), h("br")), ...(d.manifest ?? []).map((M: any) => item(`${M.name} - ${M.rank}`)));
    return;
  }
  if (d.mmode === 2) {
    c.body.append(
      item(h("h2", null, "Job Management")),
      h(
        "table",
        null,
        h("tr", null, ...["Job", "Slots", "Open job", "Close job"].map((t) => h("td", { style: "width:25%" }, h("b", null, t)))),
        ...(d.slots ?? []).map((S: any) => h("tr", null, h("td", null, S.title), h("td", null, `${S.current}/${S.total}`), h("td", null, button(c, S.desc_open, "PRG_open_job", { target: S.title }, S.status_open ? null : BtnState.Disabled), h("br")), h("td", null, button(c, S.desc_close, "PRG_close_job", { target: S.title }, S.status_close ? null : BtnState.Disabled)))),
      ),
    );
    return;
  }
  c.body.append(item(h("h2", null, "Access Modification")));
  if (!d.has_id) c.body.append(h("span", { class: "bad" }, h("i", null, "Please insert the ID into the terminal to proceed.")), h("br"));
  c.body.append(item(itemLabel("Target Identity:"), itemContent(button(c, d.id_name, "PRG_eject", { target: "id" }, null, "eject"))), item(itemLabel("Auth Identity:"), itemContent(button(c, d.auth_name, "PRG_eject", { target: "auth" }, null, "eject"))), h("hr"));
  if (!d.authenticated || !d.has_id) return;
  c.body.append(item(h("h2", null, "Details")));
  if (d.minor) {
    c.body.append(item(itemLabel("Registered Name:"), itemContent(d.id_owner)), item(itemLabel("Rank:"), itemContent(d.id_rank)), item(itemLabel("Demote:"), itemContent(button(c, `Demote ${d.id_owner}`, "PRG_terminate", undefined, d.id_rank === "Unassigned" ? BtnState.Disabled : null, "cog"))));
  } else {
    c.body.append(item(itemLabel("Registered Name:"), itemContent(button(c, d.id_owner, "PRG_edit", { name: "1" }, null, "pencil-alt"))), item(h("h2", null, "Assignment")), button(c, d.assignments ? "Hide assignments" : "Show assignments", "PRG_togglea", undefined, null, "cog"));
    if (d.assignments) {
      const jobs = (list: any[]) => (list ?? []).map((J: any) => button(c, J.display_name, "PRG_assign", { assign_target: J.job }, d.id_rank === J.job ? BtnState.Selected : null));
      // The header colours are quoted inside the style, so none of them apply
      const row = (title: string, ...kids: Child[]) => h("tr", null, h("th", null, title), h("td", null, ...kids));
      c.body.append(
        item(
          h(
            "table",
            null,
            row("Command", button(c, "Captain", "PRG_assign", { assign_target: "Captain" }, d.id_rank === "Captain" ? BtnState.Selected : null)),
            row("Special", button(c, "Custom", "PRG_assign", { assign_target: "Custom" })),
            row("Engineering", ...jobs(d.engineering_jobs)),
            row("Medical", ...jobs(d.medical_jobs)),
            row("Science", ...jobs(d.science_jobs)),
            row("Security", ...jobs(d.security_jobs)),
            row("Cargo", ...jobs(d.cargo_jobs)),
            row("Civilian", ...jobs(d.civilian_jobs)),
            d.centcom_access ? row("CentCom", ...jobs(d.centcom_jobs)) : null,
          ),
        ),
      );
    }
  }
  const accessButton = (A: any) => h("div", { class: "ntos-wide" }, button(c, A.desc, "PRG_access", { access_target: String(A.ref), allowed: String(A.allowed) }, A.allowed ? BtnState.Toggle : null));
  if (d.centcom_access) c.body.append(item(h("h2", null, "Central Command")), h("div", { class: "ntos-item", style: "width: 100%" }, ...(d.all_centcom_access ?? []).map(accessButton)));
  else
    c.body.append(
      item(h("h2", null, d.station_name)),
      h("div", { class: "ntos-item", style: "width: 100%" }, ...(d.regions ?? []).map((R: any) => h("div", { style: "float: left; width: 175px; min-height: 250px" }, h("div", { class: "average" }, button(c, h("b", null, R.name), "PRG_regsel", { region: String(R.regid) }, R.selected ? BtnState.Toggle : null)), h("br"), ...(R.accesses ?? []).map(accessButton)))),
      h("div", { style: "clear: both" }),
    );
});

// ntos_revelation.ract
registerWindow("ntos_revelation", (c) => {
  const d = c.data;
  header(c);
  c.body.append(
    display(
      null,
      item(
        itemLabel("Payload status:"),
        itemContent(d.armed ? "ARMED" : "DISARMED"),
        itemLabel("Controls:"),
        itemContent(
          h(
            "table",
            null,
            h("tr", null, h("td", null, button(c, "OBFUSCATE PROGRAM NAME", "PRG_obfuscate"))),
            h("tr", null, h("td", null, button(c, d.armed ? "DISARM" : "ARM", "PRG_arm", undefined, d.armed ? BtnState.Danger : null), button(c, "ACTIVATE", "PRG_activate", undefined, d.armed ? null : BtnState.Disabled, "radiation"))),
          ),
        ),
      ),
    ),
  );
});

// ntos_net_dos.ract
registerWindow("ntos_net_dos", (c) => {
  const d = c.data;
  header(c);
  let out: Child[];
  if (d.error) out = [`##SYSTEM ERROR: ${d.error}`, button(c, "RESET", "PRG_reset")];
  else if (d.target) out = [`##DoS traffic generator active. Tx: ${d.speed}GQ/s`, h("br"), ...lines((d.dos_strings ?? []).map((S: any) => S.nums)), button(c, "ABORT", "PRG_reset")];
  else
    out = [
      "##DoS traffic generator ready. Select target device.",
      h("br"),
      `Targeted device ID: ${d.focus ? d.focus : "None"}`,
      button(c, "EXECUTE", "PRG_execute"),
      h("div", { style: "clear:both" }),
      "Detected devices on network:",
      h("br"),
      ...(d.relays ?? []).map((R: any) => button(c, String(R.id), "PRG_target_relay", { targid: String(R.id) })),
    ];
  c.body.append(display(null, ...out));
});

// ntnet_relay.ract
registerWindow("ntnet_relay", (c) => {
  const d = c.data;
  if (d.dos_crashed)
    c.body.append(
      display(
        "Relay",
        h("h2", null, "NETWORK BUFFERS OVERLOADED"),
        h("h3", null, "Overload Recovery Mode"),
        h("i", null, "This system is suffering temporary outage due to overflow of traffic buffers. Until buffered traffic is processed, all further requests will be dropped. Frequent occurences of this error may indicate insufficient hardware capacity of your network. Please contact your network planning department for instructions on how to resolve this issue."),
        h("h3", null, "ADMINISTRATIVE OVERRIDE"),
        h("b", null, " CAUTION - Data loss may occur "),
        button(c, "Purge buffered traffic", "restart", undefined, null, "signal"),
      ),
    );
  else c.body.append(display("Relay", section("Relay status", button(c, d.enabled ? "ENABLED" : "DISABLED", "toggle", undefined, null, "power-off")), section("Network buffer status", `${d.dos_overload} / ${d.dos_capacity} GQ`)));
});

// synd_contract.ract
const CONTRACT_INTRO = [
  "We've identified potentional high-value targets that are currently assigned to your mission area. They are believed to hold valuable information which could be of immediate importance to our organisation.",
  "Listed below are all of the contracts available to you. You are to bring the specified target to the designated drop-off, and contact us via this uplink. We will send a specialised extraction unit to put the body into.",
  "We want targets alive - but we will sometimes pay slight amounts if they're not, you just won't recieve the shown bonus. You can redeem your payment through this uplink in the form of raw telecrystals, which can be put into your regular Syndicate uplink to purchase whatever you may need. We provide you with these crystals the moment you send the target up to us, which can be collected at anytime through this system.",
  "Targets extracted will be ransomed back to the station once their use to us is fulfilled, with us providing you a small percentage cut. You may want to be mindful of them identifying you when they come back. We provide you with the standard contractor loadout, which will help cover your identity.",
];
registerWindow("synd_contract", (c) => {
  const d = c.data;
  header(c);
  const inner = h("div", { style: "position:relative;" });
  if (d.error)
    inner.append(
      h(
        "div",
        { style: "position:absolute; margin:auto; padding:5px; top:2px; background-color: black; border: 1px solid #750000; text-align:center; z-index: 5000;" },
        h("div", { style: "color:white; font-weight: bold; font-style: italic; margin-bottom: 10px" }, d.error),
        h("div", { style: "text-align:center; margin-bottom:3px" }, button(c, "Confirm", "PRG_clear_error")),
      ),
    );
  if (!d.logged_in) inner.append(h("div", { style: "text-align:center" }, button(c, "Assign", "PRG_login"), h("br"), d.error ? d.error : null));
  else if (d.page === "CONTRACTS") {
    // The cancel and extraction buttons check a name the page doesn't have, so they never disable
    const row = (C: any, action: string, label: string) => h("tr", null, h("td", null, C.target ?? ""), h("td", null, `${C.payout} (+${C.payout_bonus}) TC`), h("td", null, C.dropoff ?? ""), h("td", null, button(c, label, action, { contract_id: String(C.id) })));
    const rows = (d.contracts ?? []).flatMap((C: any) => {
      if (d.ongoing_contract) return C.status === 2 || C.status === 3 || C.status === 4 ? [row(C, "PRG_contract_abort", "Cancel")] : [];
      return C.status !== 5 && C.status !== 6 ? [row(C, "PRG_contract-accept", "Accept")] : [];
    });
    inner.append(
      h("div", { style: "position:absolute; top:2px; right:2px" }, button(c, h("div", { style: "padding-top:6px; padding-bottom:3px" }, h("i", { class: "fas fa-satellite-dish fa-3x" })), "PRG_contractor_hub")),
      h("div", { style: "text-align:center" }, h("h1", null, "Welcome Agent..."), h("br"), h("h3", null, `Current status: Onboard ${d.station_name}.`)),
      ...CONTRACT_INTRO.map((p) => h("p", null, p)),
      h("p", null, `You have ${d.redeemable_tc} TC to redeem. `, button(c, "Collect", "PRG_redeem_TC")),
      ...(d.ongoing_contract ? [h("div", { style: "text-align:center; margin-bottom:3px" }, button(c, "Call Extraction", "PRG_call_extraction"))] : []),
      h("table", { style: "text-align:center;", border: "2", cellspacing: "0", width: "100%" }, h("tr", null, h("th", null, "Target"), h("th", null, "Payment"), h("th", null, "Drop-Off"), h("th")), ...rows),
      ...(d.ongoing_contract ? [h("div", { style: "text-align:center;" }, display("Dropoff Locator", `Current Location: ${d.current_location}`, h("br"), `Dropoff Location: ${d.dropoff_direction}`))] : []),
    );
  } else {
    inner.append(
      h("div", { style: "position:absolute; top:2px; left:2px" }, button(c, "Back", "PRG_hub_back", undefined, null, "arrow-left")),
      h("div", { style: "position:absolute; top:2px; right:2px" }, `Contractor Rep: ${d.contract_rep}`),
      h("br"),
      h("br"),
      h("p", null, "The items available on the Hub are available only to contractors. They are bought using Contractor Rep, with one Rep being given on the completion of a contract."),
      h(
        "div",
        null,
        ...(d.contractor_hub_items ?? [])
          .filter((I: any) => I.limited !== 0)
          .map((I: any) =>
            h(
              "div",
              { style: "margin-top:10px; border: 1px solid white" },
              h("div", { style: "text-align:center; margin-top:5px; margin-bottom:3px" }, `${I.name} - ${I.cost} Rep`),
              h("div", { style: "text-align:center; margin-top: 10px" }, h("i", { class: `fas ${I.item_icon} fa-3x` })),
              h("div", { style: "text-align:center; padding:15px" }, h("p", null, I.desc)),
              h("div", { style: "text-align:center; margin-bottom:5px" }, button(c, I.limited !== -1 ? `Purchase - ${I.limited} remaining` : "Purchase", "buy_hub", { item: I.name, cost: String(I.cost) })),
            ),
          ),
      ),
    );
  }
  c.body.append(display(null, inner));
});

// computer_fabricator.ract
const FABRICATOR_HELP: [string, string][] = [
  ["Battery", " allows your device to operate without external utility power source. Advanced batteries increase battery life."],
  ["Hard Drive", " stores file on your device. Advanced drives can store more files, but use more power, shortening battery life."],
  ["Network Card", " allows your device to wirelessly connect to stationwide NTNet network. Basic cards are limited to on-station use, while advanced cards can operate anywhere near the station, which includes the asteroid outposts."],
  ["Processor Unit", " is critical for your device's functionality. It allows you to run programs from your hard drive. Advanced CPUs use more power, but allow you to run more programs on background at once."],
  ["Tesla Relay", " is an advanced wireless power relay that allows your device to connect to nearby area power controller to provide alternative power source. This component is currently unavailable on tablet computers due to size restrictions."],
  ["Nano Printer", " is device that allows for various paperwork manipulations, such as, scanning of documents or printing new ones. This device was certified EcoFriendlyPlus and is capable of recycling existing paper for printing purposes."],
  ["Card Reader", " adds a slot that allows you to manipulate RFID cards. Please note that this is not necessary to allow the device to read your identification, it is just necessary to manipulate other cards."],
];
registerWindow("computer_fabricator", (c) => {
  const d = c.data;
  c.body.append(button(c, "Clear Order", "clean_order", undefined, null, "circle"), h("br"), h("br"), h("i", null, "Your new computer device you always dreamed of is just four steps away..."), h("hr"));
  const choice = (label: string, action: string, key: string, value: number, current: number) => h("td", null, button(c, label, action, { [key]: String(value) }, current === value ? BtnState.Selected : null));
  if (d.state === 0) c.body.append(item(h("h2", null, "Step 1: Select your device type"), button(c, "Laptop", "pick_device", { pick: "1" }, null, "calculator"), " ", button(c, "LTablet", "pick_device", { pick: "2" }, null, "calculator")));
  else if (d.state === 1) {
    const row = (title: string, ...cells: Child[]) => h("tr", null, h("td", null, h("b", null, title)), ...cells);
    c.body.append(
      item(
        h("h2", null, "Step 2: Personalise your device"),
        h(
          "table",
          null,
          row("Current Price:", h("td", null, `${d.totalprice}C`)),
          row("Battery:", choice("Standard", "hw_battery", "battery", 1, d.hw_battery), choice("Upgraded", "hw_battery", "battery", 2, d.hw_battery), choice("Advanced", "hw_battery", "battery", 3, d.hw_battery)),
          row("Hard Drive:", choice("Standard", "hw_disk", "disk", 1, d.hw_disk), choice("Upgraded", "hw_disk", "disk", 2, d.hw_disk), choice("Advanced", "hw_disk", "disk", 3, d.hw_disk)),
          row("Network Card:", choice("None", "hw_netcard", "netcard", 0, d.hw_netcard), choice("Standard", "hw_netcard", "netcard", 1, d.hw_netcard), choice("Advanced", "hw_netcard", "netcard", 2, d.hw_netcard)),
          row("Nano Printer:", choice("None", "hw_nanoprint", "print", 0, d.hw_nanoprint), choice("Standard", "hw_nanoprint", "print", 1, d.hw_nanoprint)),
          row("Card Reader:", choice("None", "hw_card", "card", 0, d.hw_card), choice("Standard", "hw_card", "card", 1, d.hw_card)),
        ),
        // No tablets
        d.devtype !== 2
          ? h(
              "table",
              null,
              row("Processor Unit:", choice("Standard", "hw_cpu", "cpu", 1, d.hw_cpu), choice("Advanced", "hw_cpu", "cpu", 2, d.hw_cpu)),
              row("Tesla Relay:", choice("None", "hw_tesla", "tesla", 0, d.hw_tesla), choice("Standard", "hw_tesla", "tesla", 1, d.hw_tesla)),
            )
          : null,
        h("table", null, row("Confirm Order:", h("td", null, button(c, "CONFIRM", "confirm_order")))),
        h("hr"),
        ...FABRICATOR_HELP.flatMap(([b, t]) => [h("b", null, b), t, h("br")]),
      ),
    );
  } else if (d.state === 2)
    c.body.append(
      h("h2", null, "Step 3: Payment"),
      h("b", null, "Your device is now ready for fabrication.."),
      h("br"),
      h("i", null, "Please ensure the required amount of credits are in the machine, then press purchase."),
      h("br"),
      h("i", null, "Current credits: ", h("b", null, `${d.credits}C`)),
      h("br"),
      h("i", null, "Total price: ", h("b", null, `${d.totalprice}C`)),
      h("br"),
      h("br"),
      button(c, "PURCHASE", "purchase", undefined, d.credits >= d.totalprice ? null : BtnState.Disabled),
    );
  else if (d.state === 3) c.body.append(h("h2", null, "Step 4: Thank you for your purchase"), h("br"), h("b", null, "Should you experience any issues with your new device, contact your local network admin for assistance."));
});
