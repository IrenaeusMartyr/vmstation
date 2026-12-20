// The Shuttle Manipulator (admin/verbs/shuttlepanel.dm, SSshuttle's ui_data and ui_act): every shuttle's status
// with buttons to jump to it, fly it and hurry its flight along; the shuttle templates by the port they replace;
// and the selected template, previewed out in transit or loaded in place of the shuttle it replaces.
import { escapeHtml as e } from "../engine/atom";
import { world } from "../engine/world";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { messageAdmins } from "../game/announce";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { SSshuttle } from "../game/shuttle/emergency";
import { ShuttleMode, type Shuttle } from "../game/shuttle/shuttle";
import { shuttleTemplates, templateShuttleId, type ShuttleTemplate } from "../game/shuttle/templates";
import { capitalize } from "../game/util";
import { log, warn, LogCategory } from "../log";
import { R_ADMIN } from "./rights";
import type { Player } from "../net/player";

const UI = "shuttle_manipulator";
const WINDOW = `${UI}:panel`;

enum ManipulatorTab {
  Status = "Status",
  Templates = "Templates",
  Modification = "Modification",
}

/** Each admin's open tab, and the port whose templates they're looking at */
const views = new Map<string, { tab: ManipulatorTab; port: string | null }>();

/** shuttlemode2str() (the landing and recharging modes have no name, and show none) */
function shuttleModeStr(mode: ShuttleMode): string {
  switch (mode) {
    case ShuttleMode.Idle:
      return "idle";
    case ShuttleMode.Igniting:
      return "engines charging";
    case ShuttleMode.Recall:
      return "recalled";
    case ShuttleMode.Call:
      return "called";
    case ShuttleMode.Docked:
      return "docked";
    case ShuttleMode.Stranded:
      return "stranded";
    case ShuttleMode.Escape:
      return "escape";
    case ShuttleMode.Endgame:
      return "endgame";
    default:
      return "";
  }
}

/** The emergency shuttle's mode and timer are SSshuttle's */
const clockOf = (M: Shuttle) => (M === SSshuttle.emergency ? SSshuttle : M);

interface ShuttleRow {
  name: string;
  id: string;
  timer: number;
  timeleft: string;
  canFastTravel: boolean;
  canFly: boolean;
  mode: string;
  status: string;
}

function shuttleRow(M: Shuttle): ShuttleRow {
  const clock = clockOf(M);
  const timeleft = clock.timeLeft(1);
  const row: ShuttleRow = {
    name: M.name,
    id: M.id,
    timer: clock.timer,
    timeleft: timeleft > 3600000 ? "Infinity" : clock.getTimerStr(),
    canFastTravel: !!clock.timer && timeleft >= 5000,
    canFly: true,
    mode: clock.mode !== ShuttleMode.Idle ? capitalize(shuttleModeStr(clock.mode)) : "",
    status: M.getDbgStatusText(),
  };
  if (M.portType.startsWith("/obj/docking_port/mobile/emergency")) row.canFly = false;
  else if (!M.destination) row.canFastTravel = false;
  return row;
}

const button = (label: string, act: string, params: Record<string, unknown> = {}, enabled = true, cls = "") =>
  enabled ? `<a href='#' class='${cls}' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${e(label)}</a>` : `<span class='linkOff'>${e(label)}</span>`;

function statusTab(): string {
  let html = "<table width='100%'>";
  for (const M of SSshuttle.shuttles.values()) {
    const L = shuttleRow(M);
    html += `<tr><td>${button("JMP", "jump_to", { type: "mobile", id: L.id })}</td><td>${button("Fly", "fly", { id: L.id }, L.canFly)}</td>`;
    html += `<td>${e(L.name)} (<code>${e(L.id)}</code>)</td><td>${e(L.status)}</td><td>${e(L.mode)}`;
    if (L.timer) html += ` (${e(L.timeleft)}) ${button("Fast Travel", "fast_travel", { id: L.id }, L.canFastTravel)}`;
    html += "</td></tr>";
  }
  return `${html}</table>`;
}

function templateBlock(S: ShuttleTemplate, title: string): string {
  let html = `<div class='statusDisplay'><b>${e(title)}</b><br>`;
  if (S.description) html += `<b>Description:</b> ${e(S.description)}<br>`;
  if (S.adminNotes) html += `<b>Admin Notes:</b> ${e(S.adminNotes)}<br>`;
  return html;
}

function templatesTab(port: string | null): string {
  const byPort = new Map<string, ShuttleTemplate[]>();
  for (const S of shuttleTemplates.values()) {
    if (!byPort.has(S.portId)) byPort.set(S.portId, []);
    byPort.get(S.portId)!.push(S);
  }
  const ports = [...byPort.keys()].sort();
  const shown = port && byPort.has(port) ? port : ports[0];
  let html = ports.map((P) => (P === shown ? `<b>${e(P)}</b>` : button(P, "view_port", { port: P }))).join(" | ") + "<hr>";
  for (const S of byPort.get(shown) ?? []) {
    const selected = SSshuttle.selected === S;
    html += templateBlock(S, S.name) + `${button(selected ? "Selected" : "Select", "select_template", { shuttle_id: templateShuttleId(S) }, true, selected ? "selected" : "")}</div>`;
  }
  return html;
}

function modificationTab(): string {
  const S = SSshuttle.selected;
  if (!S) return "<span class='bad'>No shuttle selected.</span>";
  let html = `${templateBlock(S, `Selected: ${S.name}`)}</div>`;
  const existing = SSshuttle.existingShuttle;
  if (existing) {
    const L = shuttleRow(existing);
    html += `<div class='statusDisplay'><b>Existing Shuttle: ${e(L.name)}</b><br>Status: ${e(L.status)}${L.timer ? ` (${e(L.timeleft)})` : ""} ${button("Jump To", "jump_to", { type: "mobile", id: L.id })}</div>`;
  } else html += "<div class='statusDisplay'><b>Existing Shuttle: None</b></div>";
  const id = templateShuttleId(S);
  return `${html}${button("Preview", "preview", { shuttle_id: id })} ${button("Load", "load", { shuttle_id: id }, true, "bad")}`;
}

function panelData(p: Player) {
  const view = views.get(p.userkey) ?? { tab: ManipulatorTab.Status, port: null };
  const tabs = Object.values(ManipulatorTab).map((t) => (t === view.tab ? `<b>${t}</b>` : button(t, "tab", { tab: t }))).join(" | ");
  const body = view.tab === ManipulatorTab.Status ? statusTab() : view.tab === ManipulatorTab.Templates ? templatesTab(view.port) : modificationTab();
  return { html: `${tabs}<hr>${body}` };
}

function openPanel(p: Player) {
  p.openWindow({ id: WINDOW, kind: "browse", title: "Shuttle Manipulator", width: 800, height: 600, data: panelData(p) });
}

const findShuttle = (id: unknown) => [...SSshuttle.shuttles.values()].find((M) => M.id === id) ?? null;

/** ui_act() */
async function act(p: Player, action: string, params: Record<string, unknown>) {
  if (!p.checkRights(R_ADMIN)) return;
  const user = p.mob;
  if (!user) return;
  const view = views.get(p.userkey) ?? { tab: ManipulatorTab.Status, port: null };
  views.set(p.userkey, view);
  const S = shuttleTemplates.get(String(params.shuttle_id ?? ""));
  switch (action) {
    case "tab":
      if (Object.values(ManipulatorTab).includes(params.tab as ManipulatorTab)) view.tab = params.tab as ManipulatorTab;
      break;
    case "view_port":
      view.port = String(params.port ?? "");
      break;
    case "select_template":
      if (S) {
        SSshuttle.existingShuttle = SSshuttle.getShuttle(S.portId);
        SSshuttle.selected = S;
      }
      break;
    case "jump_to":
      if (params.type === "mobile") {
        const M = findShuttle(params.id);
        const T = M && world.turfAt(M.x, M.y, M.z);
        if (T) user.forceMove(T);
      }
      break;
    case "fly":
      await findShuttle(params.id)?.adminFlyShuttle(user);
      break;
    case "fast_travel": {
      const M = findShuttle(params.id);
      const clock = M && clockOf(M);
      if (M && clock && clock.timer && clock.timeLeft(1) >= 5000) {
        clock.setTimer(5000);
        messageAdmins(`${p.userkey} fast travelled ${M.name}`);
        log(LogCategory.Admin, `${p.userkey} fast travelled ${M.name}`);
        SSblackbox.recordFeedback(FeedbackType.Text, "shuttle_manipulator", 1, M.name);
      }
      break;
    }
    case "preview":
      if (S) {
        SSshuttle.unloadPreview();
        SSshuttle.loadTemplate(S);
        const preview = SSshuttle.previewShuttle;
        if (preview) {
          SSshuttle.previewTemplate = S;
          const T = world.turfAt(preview.x, preview.y, preview.z);
          if (T) user.forceMove(T);
        }
      }
      break;
    case "load":
      // With no existing shuttle and no backup shuttle the two match, and nothing loads
      if (SSshuttle.existingShuttle === SSshuttle.backupShuttle) {
        warn("The shuttle that the selected shuttle will replace is the backup shuttle. Backup shuttle is required to be intact for round sanity.");
      } else if (S) {
        const mdp = SSshuttle.actionLoad(S);
        if (mdp) {
          const T = world.turfAt(mdp.x, mdp.y, mdp.z);
          if (T) user.forceMove(T);
          messageAdmins(`${p.userkey} loaded ${mdp.name} with the shuttle manipulator.`);
          log(LogCategory.Admin, `${p.userkey} loaded ${mdp.name} with the shuttle manipulator.`);
          SSblackbox.recordFeedback(FeedbackType.Text, "shuttle_manipulator", 1, mdp.name);
        }
      }
      break;
    default:
      return;
  }
  p.updateWindow(WINDOW, panelData(p));
}

registerUI(UI, act);
addVerb({ name: "shuttle_manipulator", label: "Shuttle Manipulator", category: "Admin", rights: R_ADMIN, run: (p) => openPanel(p) });
