// The Server Schedule panel, which /vm/station adds: admins with SERVER rights set the weekly hours the server is
// open, in their browser's time zone (game/server_schedule.ts)
import type { Player } from "../net/player";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { scheduleInfo, scheduleSettings, setSchedule } from "../game/server_schedule";
import { R_SERVER } from "./rights";

const UI = "serverschedule";
const WINDOW = `${UI}:panel`;

function panelData() {
  return { ...scheduleSettings(), info: scheduleInfo() };
}

function openPanel(p: Player) {
  p.openWindow({ id: WINDOW, kind: UI, title: "Server Schedule", width: 560, height: 520, data: panelData() });
}

registerUI(UI, (p, action, params) => {
  if (!p.checkRights(R_SERVER)) return;
  if (action === "save") {
    const refused = setSchedule(p, params.schedule);
    if (refused) p.toChat(`<span class='warning'>${refused}</span>`);
  } else if (action !== "refresh") return;
  p.updateWindow(WINDOW, panelData());
});

addVerb({ name: "server_schedule", label: "Server Schedule", category: "Server", rights: R_SERVER, run: (p) => openPanel(p) });
