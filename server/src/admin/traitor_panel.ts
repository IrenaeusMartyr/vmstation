// datums/mind.dm traitor_panel() and Topic(), and admin/antag_panel.dm: an admin's view of a mind, with its role,
// each antagonist category (add, remove, the datum's own commands, objectives and memory), the uplink, the common
// memory and the common commands. Opened from the player panel, Check Antagonists and Show Traitor Panel.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { prompts } from "../game/input";
import { messageAdminsHtml } from "../game/announce";
import { keyName } from "../game/investigate";
import { SSticker } from "../game/ticker";
import { MAX_MESSAGE_LEN } from "../game/speech";
import { ALL_JOBS } from "../game/jobs";
import { minds, type Mind } from "../game/mind";
import { Human } from "../game/mobs/human";
import { Living } from "../game/mobs/living";
import { AI, Cyborg } from "../game/mobs/silicon";
import { Trait } from "../engine/traits";
import { antagPrototypes, CustomAntag, type AntagDatum } from "../game/antag/antag";
import {
  AssassinateObjective, CustomObjective, DebrainObjective, DestroyObjective, DownloadObjective, EscapeObjective, HijackObjective, MaroonObjective,
  MartyrObjective, NuclearObjective, ProtectObjective, StealObjective, SurviveObjective, type Objective,
} from "../game/antag/objective";
import { AbsorbObjective } from "../game/antag/changeling";
import { CaptureObjective } from "../game/antag/ninja";
import { equipTraitor } from "../game/antag/traitor";
import { findSyndicateUplink, takeUplink } from "../game/uplink/uplink";
import { R_ADMIN, R_FUN } from "./rights";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { SSblackbox, FeedbackType } from "../game/blackbox";

const WINDOW = "traitorpanel:panel";

/** REF(): a number the panel's links name a mind, an antagonist or an objective by */
let nextRef = 1;
const refIds = new WeakMap<object, number>();
const refs = new Map<number, WeakRef<object>>();
function ref(thing: object): number {
  let id = refIds.get(thing);
  if (id === undefined) {
    id = nextRef++;
    refIds.set(thing, id);
    refs.set(id, new WeakRef(thing));
  }
  return id;
}
function locate(id: unknown): object | null {
  return refs.get(Number(id))?.deref() ?? null;
}

const link = (act: string, label: string, params: Record<string, unknown>, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;

/** GLOB.admin_objective_list: the objectives an admin can pick, by name */
const ADMIN_OBJECTIVES: readonly (new () => Objective)[] = [
  AssassinateObjective, MaroonObjective, DebrainObjective, ProtectObjective, DestroyObjective, HijackObjective, EscapeObjective, SurviveObjective,
  MartyrObjective, StealObjective, DownloadObjective, NuclearObjective, CaptureObjective, AbsorbObjective, CustomObjective,
];
let objectiveList: Map<string, new () => Objective> | null = null;
/** GLOB.admin_objective_list, generated on first use */
export function adminObjectiveList(): Map<string, new () => Objective> {
  return (objectiveList ??= generateAdminObjectiveList());
}
function generateAdminObjectiveList(): Map<string, new () => Objective> {
  return new Map(ADMIN_OBJECTIVES.map((O) => [new O().name, O]));
}

/** antag_panel(): the datum's commands, its own data, its objectives and its memory */
function antagPanel(A: AntagDatum): string {
  const owner = A.owner!;
  const commands = [...A.getAdminCommands().keys()].map((command) => link("command", e(command), { antag: ref(A), command })).join(" | ");
  const data = A.antagPanelData();
  let objectives = "<i><b>Objectives</b></i>:<br>";
  if (!A.objectives.length) objectives += "EMPTY<br>";
  else
    A.objectives.forEach((O, i) => {
      const toggle = `<font color=${O.completed ? "green" : "red"}>${O.completed ? "Mark as incomplete" : "Mark as complete"}</font>`;
      objectives += `<B>${i + 1}</B>: ${e(O.explanationText)} ${link("obj_edit", "Edit", { mind: ref(owner), obj: ref(O) })} ${link("obj_delete", "Delete", { mind: ref(owner), obj: ref(O) })} ${link("obj_completed", toggle, { mind: ref(owner), obj: ref(O) })}<br>`;
    });
  objectives += `${link("obj_add", "Add objective", { mind: ref(owner), antag: ref(A) })}<br>`;
  objectives += `${link("obj_announce", "Announce objectives", { mind: ref(owner) })}<br>`;
  const memory = `<b>Memory:</b><br>${A.antagMemory}<br>${link("antag_memory_edit", "Edit memory", { antag: ref(A) })}<br>`;
  return [commands, data, objectives, memory].filter(Boolean).join("<br>");
}

/** get_special_statuses() */
function specialStatuses(mind: Mind): string {
  const result: string[] = [];
  const current = mind.current;
  if (!current) result.push("<span class='bad'>No body!</span>");
  if (current instanceof Living && current.hasTrait(Trait.Mindshield)) result.push("<span class='good'>Mindshielded</span>");
  if (current instanceof Cyborg && current.emagged) result.push("<span class='bad'>Emagged</span>");
  return result.join(" | ");
}

/** get_common_admin_commands(). The cyborg's link says "Unemag", which the Topic never matches, as in the original */
function commonAdminCommands(mind: Mind): string {
  let out = "<span>Common Commands:</span>";
  const current = mind.current;
  if (current instanceof Human) out += link("common", "undress", { mind: ref(mind), common: "undress" });
  else if (current instanceof Cyborg) {
    if (current.emagged) out += link("silicon", "Unemag", { mind: ref(mind), silicon: "Unemag" });
  } else if (current instanceof AI && current.connectedRobots.some((R) => R.emagged)) out += link("silicon", "Unemag slaved cyborgs", { mind: ref(mind), silicon: "unemagcyborgs" });
  return out;
}

/** traitor_panel() */
export function traitorPanel(admin: Player, mind: Mind): void {
  if (!SSticker.hasRoundStarted()) {
    admin.toChat("Not before round-start!");
    return;
  }
  const current = mind.current;
  let out = `<B>${e(mind.name ?? "")}</B>${current && current.realName !== mind.name ? ` (as ${e(current.realName)})` : ""}<br>`;
  out += `Mind currently owned by key: ${e(mind.userkey ?? "")} ${mind.active ? "(synced)" : "(not synced)"}<br>`;
  out += `Assigned role: ${e(mind.assignedRole ?? "")}. ${link("role_edit", "Edit", { mind: ref(mind) })}<br>`;
  out += `Faction and special role: <b><font color='red'>${e(mind.specialRole ?? "")}</font></b><br>`;
  const statuses = specialStatuses(mind);
  if (statuses) out += `${statuses}<br>`;

  const sections = new Map<string, string>();
  const prioritySections: string[] = [];
  for (const [category, prototypes] of antagPrototypes()) {
    const header = [`<i><b>${e(category)}:</b></i>`];
    let currentAntag: AntagDatum | null = null;
    const possible: string[] = [];
    for (const prototype of prototypes) {
      const A = mind.hasAntagDatum(prototype.constructor as new () => AntagDatum);
      if (A) {
        // Subtypes of the one already shown are skipped
        if (!currentAntag) currentAntag = A;
      } else if (prototype.showInAntagpanel) {
        if (prototype.canBeOwned(mind)) possible.push(`<a href='#' data-act='add_antag' data-p='${e(JSON.stringify({ mind: ref(mind), type: prototype.type }))}' title='${e(prototype.type)}'>${e(prototype.name)}</a>`);
        else possible.push(`<a class='linkOff'>${e(prototype.name)}</a>`);
      }
    }
    if (!currentAntag) {
      // A category with nothing to show is left out
      if (!possible.length) continue;
      header.push("<span class='highlight'>None</span>", ...possible);
    } else {
      prioritySections.push(category);
      header.push(`<span class='bad'>${e(currentAntag.name)}</span>`, link("remove_antag", "Remove", { mind: ref(mind), antag: ref(currentAntag) }));
    }
    // Without one of the category, the first prototype shown says whether it's enabled in the preferences
    const prefSource = currentAntag ?? prototypes.find((P) => P.showInAntagpanel)!;
    if (prefSource.jobRank) header.push(prefSource.enabledInPreferences(mind) ? "Enabled in Prefs" : "Disabled in Prefs");
    let section = `${header.join(" | ")}<br>`;
    if (currentAntag) section += antagPanel(currentAntag);
    sections.set(category, section);
  }
  for (const s of prioritySections) out += sections.get(s);
  for (const [s, section] of sections) if (!prioritySections.includes(s)) out += section;
  out += "<br>";

  // Uplink
  if (current instanceof Human) {
    let uplinkInfo = "<i><b>Uplink</b></i>:";
    const U = findSyndicateUplink(mind);
    if (U) {
      uplinkInfo += link("common", "take", { mind: ref(mind), common: "takeuplink" });
      if (admin.checkRights(R_FUN)) uplinkInfo += `, ${link("common", String(U.telecrystals), { mind: ref(mind), common: "crystals" })} TC`;
      else uplinkInfo += `, ${U.telecrystals} TC`;
    } else uplinkInfo += link("common", "give", { mind: ref(mind), common: "uplink" });
    out += `${uplinkInfo}.<br>`;
  }
  out += `<span>Common Memory:</span>${mind.memory}${link("memory_edit", "Edit Memory", { mind: ref(mind) })}<br>`;
  out += commonAdminCommands(mind);
  admin.openWindow({ id: WINDOW, kind: "browse", title: "", width: 600, height: 600, data: { html: out } });
}

/** add_antag_wrapper(): a fresh datum, which admin_add gives or not */
async function addAntagWrapper(mind: Mind, type: string, user: Mob): Promise<void> {
  const prototype = [...antagPrototypes().values()].flat().find((P) => P.type === type);
  if (!prototype) return;
  const newAntag = new (prototype.constructor as new () => AntagDatum)();
  try {
    await newAntag.adminAdd(mind, user);
  } catch (err) {
    // A runtime in admin_add, as the original has for datums that need more than a bare new
    console.warn(`admin_add of ${type} failed`, err);
  }
}

/** The objective with this ref, and the antagonist holding it */
function findObjective(mind: Mind, id: unknown): [AntagDatum, Objective] | null {
  const O = locate(id);
  for (const A of mind.antagDatums) if (A.objectives.includes(O as Objective)) return [A, O as Objective];
  return null;
}

/** /datum/mind/Topic() and /datum/antagonist/Topic() */
registerUI("traitorpanel", async (p, action, params) => {
  if (!p.checkRights(R_ADMIN)) return;
  const usr = p.mob;
  if (!usr) return;
  // The antagonist's own Topic: its memory and its admin commands
  if (action === "antag_memory_edit" || action === "command") {
    const A = locate(params.antag) as AntagDatum | null;
    const persistentOwner = A?.owner;
    if (!A || !persistentOwner) return;
    if (action === "antag_memory_edit") await A.editMemory(usr);
    else await A.getAdminCommands().get(String(params.command))?.(usr);
    traitorPanel(p, persistentOwner);
    return;
  }
  const mind = locate(params.mind) as Mind | null;
  if (!mind || !minds.includes(mind)) return;
  const who = keyName(usr);
  const currentName = mind.current?.name ?? "";
  switch (action) {
    case "add_antag":
      await addAntagWrapper(mind, String(params.type), usr);
      break;
    case "remove_antag": {
      const A = locate(params.antag) as AntagDatum | null;
      if (!A || !mind.antagDatums.includes(A)) {
        p.toChat("<span class='warning'>Invalid antagonist ref to be removed.</span>");
        return;
      }
      A.adminRemove(usr);
      break;
    }
    case "role_edit": {
      const newRole = await prompts.choose(usr, "Select new role", [...ALL_JOBS]);
      if (!newRole) return;
      mind.assignedRole = newRole;
      break;
    }
    case "memory_edit": {
      const newMemo = await prompts.text(usr, "Memory", "Write new memory", MAX_MESSAGE_LEN);
      if (newMemo === null) return;
      mind.memory = e(newMemo).slice(0, MAX_MESSAGE_LEN - 1);
      break;
    }
    case "obj_edit":
    case "obj_add": {
      let targetAntag: AntagDatum | null = null;
      let oldObjective: Objective | null = null;
      let objectivePos = -1;
      if (action === "obj_edit") {
        const found = findObjective(mind, params.obj);
        if (!found) {
          p.toChat("Invalid objective.");
          return;
        }
        [targetAntag, oldObjective] = found;
        objectivePos = targetAntag.objectives.indexOf(oldObjective);
      } else {
        const X = locate(params.antag) as AntagDatum | null;
        if (X && mind.antagDatums.includes(X)) targetAntag = X;
        if (!targetAntag) {
          if (!mind.antagDatums.length) targetAntag = mind.addAntagDatum(new CustomAntag());
          else if (mind.antagDatums.length === 1) targetAntag = mind.antagDatums[0];
          else {
            const NEW = "(new custom antag)";
            const choice = await prompts.choose(usr, "Which antagonist gets the objective:", [...mind.antagDatums.map((A) => A.name), NEW]);
            if (!choice) return;
            targetAntag = choice === NEW ? mind.addAntagDatum(new CustomAntag()) : (mind.antagDatums.find((A) => A.name === choice) ?? null);
          }
        }
      }
      if (!targetAntag) return;
      const list = adminObjectiveList();
      const selectedName = await prompts.choose(usr, "Select objective type:", [...list.keys()]);
      const selectedType = selectedName ? list.get(selectedName) : undefined;
      if (!selectedType) return;
      if (!oldObjective) {
        // Add a new one
        const newObjective = new selectedType();
        newObjective.owner = mind;
        await newObjective.adminEdit(usr);
        targetAntag.objectives.push(newObjective);
        messageAdminsHtml(`${e(who)} added a new objective for ${e(currentName)}: ${e(newObjective.explanationText)}`);
        log(LogCategory.Admin, `${who} added a new objective for ${currentName}: ${newObjective.explanationText}`);
      } else {
        let newObjective: Objective;
        if (oldObjective.constructor === selectedType) {
          // Edit the old one
          await oldObjective.adminEdit(usr);
          newObjective = oldObjective;
        } else {
          // Replace it, in the same place
          newObjective = new selectedType();
          newObjective.owner = mind;
          await newObjective.adminEdit(usr);
          targetAntag.objectives.splice(objectivePos, 1, newObjective);
        }
        messageAdminsHtml(`${e(who)} edited ${e(currentName)}'s objective to ${e(newObjective.explanationText)}`);
        log(LogCategory.Admin, `${who} edited ${currentName}'s objective to ${newObjective.explanationText}`);
      }
      break;
    }
    case "obj_delete": {
      const found = findObjective(mind, params.obj);
      if (!found) {
        p.toChat("Invalid objective.");
        return;
      }
      const [A, objective] = found;
      A.objectives.splice(A.objectives.indexOf(objective), 1);
      messageAdminsHtml(`${e(who)} removed an objective for ${e(currentName)}: ${e(objective.explanationText)}`);
      log(LogCategory.Admin, `${who} removed an objective for ${currentName}: ${objective.explanationText}`);
      break;
    }
    case "obj_completed": {
      const found = findObjective(mind, params.obj);
      if (!found) {
        p.toChat("Invalid objective.");
        return;
      }
      const objective = found[1];
      objective.completed = !objective.completed;
      log(LogCategory.Admin, `${who} toggled the win state for ${currentName}'s objective: ${objective.explanationText}`);
      break;
    }
    case "silicon": {
      const current = mind.current;
      if (params.silicon === "unemag" && current instanceof Cyborg) {
        current.setEmagged(false);
        messageAdminsHtml(`${e(who)} has unemag'ed ${e(current.name)}.`);
        log(LogCategory.Admin, `${who} has unemag'ed ${current.name}.`);
      } else if (params.silicon === "unemagcyborgs" && current instanceof AI) {
        for (const R of current.connectedRobots) R.setEmagged(false);
        messageAdminsHtml(`${e(who)} has unemag'ed ${e(current.name)}'s Cyborgs.`);
        log(LogCategory.Admin, `${who} has unemag'ed ${current.name}'s Cyborgs.`);
      }
      break;
    }
    case "common": {
      const current = mind.current;
      switch (params.common) {
        case "undress":
          // dropItemToGround(W, TRUE): forced, so everything comes off
          if (current)
            for (const W of [...current.contents]) {
              if (!(W instanceof Item)) continue;
              current.unequip(W, true);
              const T = current.getTurf();
              if (!W.destroyed && T) W.forceMove(T);
            }
          break;
        case "takeuplink":
          takeUplink(mind);
          // Any memory of it goes too
          mind.memory = "";
          log(LogCategory.Admin, `${who} removed ${currentName}'s uplink.`);
          break;
        case "crystals": {
          if (!p.checkRights(R_FUN)) break;
          const U = findSyndicateUplink(mind);
          if (!U) break;
          const crystals = await prompts.num(usr, "Syndicate uplink", `Amount of telecrystals for ${mind.userkey ?? ""}`);
          if (crystals === null) break;
          U.telecrystals = crystals;
          messageAdminsHtml(`${e(who)} changed ${e(currentName)}'s telecrystal count to ${crystals}.`);
          log(LogCategory.Admin, `${who} changed ${currentName}'s telecrystal count to ${crystals}.`);
          break;
        }
        case "uplink":
          if (!equipTraitor(mind)) {
            p.toChat("<span class='danger'>Equipping a syndicate failed!</span>");
            log(LogCategory.Admin, `${who} tried and failed to give ${currentName} an uplink.`);
          } else log(LogCategory.Admin, `${who} gave ${currentName} an uplink.`);
          break;
      }
      break;
    }
    case "obj_announce":
      mind.announceObjectives();
      break;
    default:
      return;
  }
  traitorPanel(p, mind);
});

/** show_traitor_panel(): a mob's mind */
export function showTraitorPanel(p: Player, M: Mob): void {
  if (!M.mind) {
    p.toChat("This mob has no mind!");
    return;
  }
  traitorPanel(p, M.mind);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Traitor Panel");
}

addVerb({
  name: "show_traitor_panel",
  label: "Show Traitor Panel",
  category: "Admin",
  rights: R_ADMIN,
  run: async (p) => {
    if (!p.mob) return;
    const mobs = new Map([...world.mobs].map((M) => [`${M.name} (${M.type})`, M]));
    const choice = await prompts.choose(p.mob, "Show Traitor Panel", [...mobs.keys()]);
    const M = choice ? mobs.get(choice) : undefined;
    if (M) showTraitorPanel(p, M);
  },
});
