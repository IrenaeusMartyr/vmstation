// reopen_roundstart_suicide_roles() from game/gamemodes/game_mode.dm: the jobs of whoever killed themselves as the
// round began open again, with a report to the command staff if the server asks for one.
import { world } from "../../engine/world";
import { CIVILIAN_POSITIONS, COMMAND_POSITIONS, ENGINEERING_POSITIONS, JOBS, MEDICAL_POSITIONS, SCIENCE_POSITIONS, SECURITY_POSITIONS, SUPPLY_POSITIONS } from "../jobs";
import { printCommandReport } from "../machinery/comms";
import { Living } from "../mobs/living";
import { stationName } from "../station_name";
import { gameOptions } from "./game_options";

export function reopenRoundstartSuicideRoles(): void {
  const valid = new Set([...ENGINEERING_POSITIONS, ...MEDICAL_POSITIONS, ...SCIENCE_POSITIONS, ...SUPPLY_POSITIONS, ...CIVILIAN_POSITIONS, ...SECURITY_POSITIONS]);
  for (const title of COMMAND_POSITIONS) {
    if (gameOptions.reopenRoundstartSuicideRolesCommandPositions) valid.add(title);
    else valid.delete(title);
  }
  const reopened: string[] = [];
  for (const L of world.mobs) {
    if (!(L instanceof Living) || !L.suiciding || L.destroyed) continue;
    const title = (L as Living & { job?: string | null }).job;
    const J = title && valid.has(title) ? JOBS.get(title) : undefined;
    if (!J) continue;
    J.currentPositions = Math.max(J.currentPositions - 1, 0);
    reopened.push(J.title);
  }
  if (!gameOptions.reopenRoundstartSuicideRolesCommandReport || !reopened.length) return;
  printCommandReport(
    `<font size = 3><b>Central Command Human Resources Board</b><br>Notice of Personnel Change</font><hr>To personnel management staff aboard ${stationName()}:<br><br>` +
      "Our medical staff have detected a series of anomalies in the vital sensors of some of the staff aboard your station.<br><br>" +
      "Further investigation into the situation on our end resulted in us discovering a series of rather... unforturnate decisions that were made on the part of said staff.<br><br>" +
      "As such, we have taken the liberty to automatically reopen employment opportunities for the positions of the crew members who have decided not to partake in our research. " +
      "We will be forwarding their cases to our employment review board to determine their eligibility for continued service with the company " +
      "(and of course the continued storage of cloning records within the central medical backup server.)<br><br>" +
      `<i>The following positions have been reopened on our behalf:<br><br>${reopened.join("<br>")}</i>`,
    "Central Command Personnel Update",
  );
}
