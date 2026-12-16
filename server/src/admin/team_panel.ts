// admin/team_panel.dm: the admins' list of antagonist teams (Check Teams, from Check Antagonists). Each team can be
// renamed, deleted once empty, messaged, given or stripped of objectives and members, and run its own commands; an
// admin can make a custom team, whose Force HUD marks its members with any icon from the HUD sheet
import { escapeHtml as e } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { world } from "../engine/world";
import { iconStates } from "../engine/iconpaths";
import { registerUI } from "../game/ui";
import { prompts } from "../game/input";
import { messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSticker } from "../game/ticker";
import { MAX_MESSAGE_LEN } from "../game/speech";
import type { Mind } from "../game/mind";
import { AntagTeam, allTeams, CustomAntag, type AntagDatum } from "../game/antag/antag";
import { AntagHud, allAntagHuds, setAntagHud } from "../game/antag/antag_hud";
import { adminObjectiveList } from "./traitor_panel";
import { R_ADMIN } from "./rights";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";

const WINDOW = "teampanel:panel";

const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

/** stripped_input() */
const stripped = (t: string | null) => e(t ?? "").slice(0, MAX_MESSAGE_LEN - 1).trim();

/** /datum/team/custom: made by the panel, with a HUD an admin can force on its members */
class CustomTeam extends AntagTeam {
  override type = "/datum/team/custom";
  customHud: AntagHud | null = null;
  customHudState = "traitor";

  override addMember(member: Mind): void {
    super.addMember(member);
    if (this.customHud) {
      this.customHud.joinHud(member.current);
      setAntagHud(member.current, this.customHudState);
    }
  }

  override removeMember(member: Mind): void {
    super.removeMember(member);
    this.customHud?.leaveHud(member.current);
  }

  override getAdminCommands() {
    const commands = super.getAdminCommands();
    commands.set("Force HUD", (admin: Mob) => this.adminForceHud(admin));
    return commands;
  }

  /** admin_force_hud(): so admin-made teams can tell each other apart */
  private async adminForceHud(user: Mob) {
    const newHudState = await prompts.choose(user, "Custom HUD: Choose hud icon state", iconStates("icons/mob/hud"));
    if (!newHudState) return;
    this.customHudState = newHudState;
    this.customHud = new AntagHud(true);
    // Shown in the admins' combo HUD
    allAntagHuds.push(this.customHud);
    for (const M of this.members) {
      this.customHud.joinHud(M.current);
      setAntagHud(M.current, this.customHudState);
    }
  }
}

/** team_listing() */
function teamListing(): string {
  let content = "";
  allTeams.forEach((T) => {
    const team = { team: T.id };
    content += `<h3>${e(T.name)} - ${T.type}</h3>`;
    content += link("rename_team", "Rename", team) + link("delete_team", "Delete", team) + link("communicate", "Communicate", team);
    for (const command of T.getAdminCommands().keys()) content += link("command", e(command), { ...team, command });
    content += "<br>Objectives:<br><ol>";
    T.objectives.forEach((O, j) => (content += `<li>${e(O.explanationText)} - ${link("remove_objective", "Remove", { ...team, tobjective: j })}</li>`));
    content += `</ol>${link("add_objective", "Add Objective", team)}<br>Members: <br><ul>`;
    T.members.forEach((M, j) => (content += `<li>${e(M.name ?? "")} - ${link("remove_member", "Remove Member", { ...team, tmember: j })}</li>`));
    content += `</ul>${link("add_member", "Add Member", team)}<hr>`;
  });
  content += `${link("create_team", "Create Team")}<br>`;
  return content;
}

/** check_teams() */
export async function checkTeams(p: Player) {
  if (!SSticker.hasRoundStarted()) {
    if (p.mob) await prompts.alert(p.mob, "The game hasn't started yet!", "", ["OK"]);
    return;
  }
  p.openWindow({ id: WINDOW, kind: "browse", title: "Team Listing", width: 500, height: 500, data: { html: teamListing() } });
}

const adminLog = (text: string) => log(LogCategory.Admin, text);

/** admin_add_objective(): on every member's datum for this team, or a custom one made for them */
async function adminAddObjective(T: AntagTeam, user: Mob) {
  const list = adminObjectiveList();
  const selected = await prompts.choose(user, "Objective type: Select objective type:", [...list.keys()]);
  const selectedType = selected ? list.get(selected) : undefined;
  if (!selectedType) return;
  const O = new selectedType();
  O.team = T;
  await O.adminEdit(user);
  if (!T.objectives.includes(O)) T.objectives.push(O);
  let customAntagName: string | null = null;
  for (const M of T.members) {
    let teamAntag: AntagDatum | null = null;
    for (const A of M.antagDatums) if (A.getTeam() === T) teamAntag = A;
    if (!teamAntag) {
      teamAntag = new CustomAntag();
      if (!customAntagName) customAntagName = stripped(await prompts.text(user, "Custom antag", "Custom team antagonist name:", MAX_MESSAGE_LEN, "Antagonist")) || "Team Member";
      teamAntag.name = customAntagName;
      M.addAntagDatum(teamAntag, T);
    }
    if (!teamAntag.objectives.includes(O)) teamAntag.objectives.push(O);
  }
  messageAdminsHtml(`${e(keyName(user))} added objective "${e(O.explanationText)}" to ${e(T.name)}`);
  adminLog(`${keyName(user)} added objective "${O.explanationText}" to ${T.name}`);
}

/** Topic()'s team_command and the team's own Topic */
registerUI("teampanel", async (p, action, params) => {
  if (!p.checkRights(R_ADMIN)) return;
  const usr = p.mob;
  if (!usr) return;
  // locate(href_list["team"]) in GLOB.antagonist_teams
  const T = allTeams.find((x) => x.id === Number(params.team)) ?? null;
  switch (action) {
    case "create_team": {
      const teamName = stripped(await prompts.text(usr, "", "Team name ?", MAX_MESSAGE_LEN));
      if (!teamName) break;
      const C = new CustomTeam();
      C.name = teamName;
      // The original names the admin datum ("userkey's admin datum (rank)") rather than the team here
      const holder = `${p.userkey}'s admin datum (${p.rank})`;
      messageAdminsHtml(`${e(keyName(usr))} created new ${e(holder)} antagonist team.`);
      adminLog(`${keyName(usr)} created new ${holder} antagonist team.`);
      break;
    }
    case "rename_team": {
      if (!T) break;
      const oldName = T.name;
      const teamName = stripped(await prompts.text(usr, "Team rename", "new team name ?", MAX_MESSAGE_LEN, oldName));
      if (!teamName) break;
      T.name = teamName;
      messageAdminsHtml(`${e(keyName(usr))} renamed ${e(oldName)} team to ${e(T.name)}`);
      adminLog(`${keyName(usr)} renamed ${oldName} team to ${T.name}`);
      break;
    }
    case "communicate": {
      if (!T) break;
      const message = await prompts.text(usr, "Team Message", "Message for the team ?", MAX_MESSAGE_LEN);
      if (!message) break;
      for (const M of T.members) M.current?.toChat(message);
      messageAdminsHtml(`${e(keyName(usr))} messaged ${e(T.name)} team with : ${e(message)}`);
      adminLog(`Team Message: ${keyName(usr)} -> ${T.name} team : ${message}`);
      break;
    }
    case "delete_team":
      if (!T) break;
      // Blocked while there are members left, until objectives are handled for them
      if (T.members.length > 0) usr.toChat("Team has members left, remove them first and make sure you know what you're doing.");
      else T.qdel();
      break;
    case "add_objective":
      if (T) await adminAddObjective(T, usr);
      break;
    case "remove_objective": {
      const O = T?.objectives[Number(params.tobjective)];
      if (!T || !O) break;
      for (const M of T.members) for (const A of M.antagDatums) A.objectives = A.objectives.filter((x) => x !== O);
      T.objectives = T.objectives.filter((x) => x !== O);
      messageAdminsHtml(`${e(keyName(usr))} removed objective "${e(O.explanationText)}" from ${e(T.name)}`);
      adminLog(`${keyName(usr)} removed objective "${O.explanationText}" from ${T.name}`);
      break;
    }
    case "add_member": {
      if (!T) break;
      const minds = new Map<string, Mind>();
      for (const M of world.mobs) if (M.mind && ![...minds.values()].includes(M.mind)) minds.set(`${M.mind.name ?? M.mind.userkey ?? "mind"} (${minds.size + 1})`, M.mind);
      const choice = await prompts.choose(usr, "New team member: Select new member:", [...minds.keys()]);
      const value = choice ? minds.get(choice) : undefined;
      if (!value) break;
      messageAdminsHtml(`${e(keyName(usr))} added ${e(value.userkey ?? "")}/(${e(value.name ?? "")}) as a member of ${e(T.name)} team`);
      adminLog(`${keyName(usr)} added ${value.userkey}/(${value.name}) as a member of ${T.name} team`);
      T.addMember(value);
      break;
    }
    case "remove_member": {
      const M = T?.members[Number(params.tmember)];
      if (!T || !M) break;
      messageAdminsHtml(`${e(keyName(usr))} removed ${e(M.userkey ?? "")}/(${e(M.name ?? "")}) from ${e(T.name)} team`);
      adminLog(`${keyName(usr)} removed ${M.userkey}/(${M.name}) from ${T.name} team`);
      T.removeMember(M);
      break;
    }
    case "command":
      // The team's own Topic: its command runs, and the panel is not redrawn
      if (T) await T.getAdminCommands().get(String(params.command))?.(usr);
      return;
    default:
      return;
  }
  await checkTeams(p);
});
