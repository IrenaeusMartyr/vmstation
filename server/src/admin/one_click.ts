// admin/verbs/one_click_antag.dm and its makeAntag Topic: the one-click antagonist panel. Admins can turn a few willing
// crewmembers into traitors, changelings, revolutionaries, cultists or servants of Ratvar, pull a wizard, nuke team,
// abductors or a revenant in from the ghosts, and send an emergency response team from any /datum/ert template.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Stat } from "../engine/mob";
import { settings } from "../config";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { Human, randomName } from "../game/mobs/human";
import type { AntagTeam } from "../game/antag/antag";
import { CustomObjective } from "../game/antag/objective";
import { CentcomOfficial, Ert, ErtTeam, ertTemplateTypes, makeErtTemplate, type ErtTemplate } from "../game/antag/ert";
import { landmarks } from "../game/jobs";
import { SpecialRole } from "../game/antag/roles";
import { isBannedFrom, pollGhostCandidates } from "../game/ghost_poll";
import { gameOptions } from "../game/gamemodes/game_options";
import type { GameMode } from "../game/gamemodes/game_mode";
import { ChangelingMode } from "../game/gamemodes/changeling";
import { ClockworkCultMode } from "../game/gamemodes/clock_cult";
import { CultMode } from "../game/gamemodes/cult";
import { NuclearMode } from "../game/gamemodes/nuclear";
import { RevolutionMode } from "../game/gamemodes/revolution";
import { TraitorMode } from "../game/gamemodes/traitor";
import { messageAdminsHtml } from "../game/announce";
import { applyPrefsToHuman, outfitPreview, type WindowPreview } from "../game/preferences";
import { SSticker } from "../game/ticker";
import { prompts } from "../game/input";
import { keyName } from "../game/investigate";
import { R_ADMIN, R_FUN } from "./rights";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { pickNTake, shuffle } from "../game/util";
import { mindOf } from "../game/mind";

/** isReadytoRumble(): opted in, on the station, awake, at the keyboard, not already special, not banned */
function readyToRumble(h: Human, p: Player, role: SpecialRole): boolean {
  if (!h.mind || h.mind.specialRole) return false;
  if (!p.prefs?.beSpecial?.includes(role)) return false;
  if (h.z !== world.stationZ) return false;
  // makes sure the player isn't a zombie, brain, or just afk all together
  if (h.stat !== Stat.Conscious || p.isAfk()) return false;
  return !isBannedFrom(p, role);
}

/** The crew who could be this game mode's antagonist, in random order */
function crewCandidates(role: SpecialRole, mode: GameMode): Human[] {
  if (gameOptions.protectRolesFromAntagonist) mode.restrictedJobs.push(...mode.protectedJobs);
  if (gameOptions.protectAssistantFromAntagonist) mode.restrictedJobs.push("Assistant");
  return shuffle([...world.players].flatMap((p) => {
    const h = p.mob;
    return h instanceof Human && readyToRumble(h, p, role) && mode.ageCheck(p) && !mode.restrictedJobs.includes(h.job ?? "") ? [h] : [];
  }));
}

/** makeBody(): a fresh human for a ghost */
function makeBody(p: Player, t: import("../engine/turf").Turf) {
  const h = world.spawn<Human>("/mob/living/carbon/human", t);
  h.name = h.realName = randomName(h.gender ?? "male");
  p.setMob(h);
  return h;
}

function makeCrewAntags(role: SpecialRole, count: number, mode: GameMode, make: (h: Human) => void): boolean {
  const c = crewCandidates(role, mode).slice(0, count);
  for (const h of c) make(h);
  return c.length > 0;
}

type OneClickAction = { label?: string; run(admin: Player): Promise<boolean> | boolean };

/** One of SSevents' events, run as an admin's Trigger Event runs it but with no questions */
async function triggerEvent(id: string): Promise<boolean> {
  return (await import("../game/events/events")).SSevents.trigger(id);
}
/** The panel's entries for antagonist events: key to [event id, label, what the admins are told is being made] */
const EVENT_REPORTS: Record<string, { before: string }> = {};
function antagEvents(list: Record<string, [string, string, string]>): Record<string, OneClickAction> {
  const out: Record<string, OneClickAction> = {};
  for (const [key, [id, label, what]] of Object.entries(list)) {
    out[key] = { label, run: () => triggerEvent(id) };
    EVENT_REPORTS[key] = { before: `is creating ${what}...` };
  }
  return out;
}

const ACTIONS: Record<string, OneClickAction> = {
  traitors: { label: "Make Traitors", run: async () => makeCrewAntags(SpecialRole.Traitor, 3, new TraitorMode(), (h) => void import("../game/antag/traitor").then((m) => m.makeTraitor(h))) },
  changelings: { label: "Make Changelings", run: async () => makeCrewAntags(SpecialRole.Changeling, 3, new ChangelingMode(), (h) => void import("../game/antag/changeling").then((m) => m.makeChangeling(h))) },
  revs: { label: "Make Revs", run: async () => {
    const { HeadRevolutionary } = await import("../game/antag/revolution");
    return makeCrewAntags(SpecialRole.Rev, 3, new RevolutionMode(), (h) => {
      // make_Rev()
      const head = new HeadRevolutionary();
      head.giveFlash = true;
      head.giveHud = true;
      const mind = mindOf(h);
      mind.addAntagDatum(head);
      mind.specialRole = SpecialRole.RevHead;
    });
  } },
  cult: { label: "Make Cult", run: async () => {
    const { mindMakeCultist } = await import("../game/antag/cult");
    return makeCrewAntags(SpecialRole.Cultist, 4, new CultMode(), (h) => mindMakeCultist(mindOf(h)));
  } },
  clockcult: { label: "Make Clockwork Cult", run: async () => {
    const { addServant, equipServant } = await import("../game/antag/clockcult");
    return makeCrewAntags(SpecialRole.ServantOfRatvar, 4, new ClockworkCultMode(), (h) => {
      h.toChat("<span class='heavy_brass'>The world before you suddenly glows a brilliant yellow. You hear the whooshing steam and clanking cogs of a billion billion machines, and all at once you see the truth. Ratvar, the Clockwork Justiciar, lies derelict and forgotten in an unseen realm, and he has selected you as one of his harbringers. You are now a servant of Ratvar, and you will bring him back.</span>");
      h.client?.playSoundLocal({ file: "sound/ambience/antag/clockcultalr", volume: 100 });
      addServant(h, true);
      equipServant(h);
    });
  } },
  blob: { label: "Make Blob", run: async (p) => {
    const strength = await prompts.num(p, "Set Blob Resource Gain Rate", "Set Resource Rate", 1);
    if (!strength) return false;
    const did = `${keyName(p.mob ?? p.userkey)} spawned a blob with base resource gain ${strength}.`;
    messageAdminsHtml(e(did));
    log(LogCategory.Admin, did);
    const { SSevents } = await import("../game/events/events");
    return SSevents.trigger("blob");
  } },
  wizard: { label: "Make Wizard (Requires Ghosts)", run: async () => {
    const candidates = await pollGhostCandidates("Do you wish to be considered for the position of a Wizard Foundation 'diplomat'?", SpecialRole.Wizard);
    const p = shuffle(candidates)[0];
    const spot = landmarks("/obj/effect/landmark/start/wizard")[0]?.getTurf() ?? landmarks("/obj/effect/landmark/wizard")[0]?.getTurf();
    if (!p || !spot) return false;
    world.events.emit("makeWizard", makeBody(p, spot));
    return true;
  } },
  nukeops: { label: "Make Nuke Team (Requires Ghosts)", run: async () => {
    const candidates = await pollGhostCandidates("Do you wish to be considered for a nuke team being sent in?", SpecialRole.Operative, { gametypeCheck: new NuclearMode() });
    const chosen = shuffle(candidates).slice(0, 5);
    // At least three operatives, because fewer than that is kinda bad
    if (chosen.length < 3) return false;
    const { NukeOp, NukeOpLeader } = await import("../game/antag/nukeops");
    let nukeTeam: AntagTeam | null = null;
    for (const c of chosen) {
      const newCharacter = makeBody(c, c.mob?.getTurf() ?? world.turfAt(1, 1, world.stationZ)!);
      const mind = mindOf(newCharacter);
      if (!nukeTeam) nukeTeam = mind.addAntagDatum(new NukeOpLeader())?.getTeam() ?? null;
      else mind.addAntagDatum(new NukeOp(), nukeTeam);
    }
    return true;
  } },
  centcom: { label: "Make CentCom Response Team (Requires Ghosts)", run: (admin) => makeEmergencyResponseTeam(admin) },
  abductors: { label: "Make Abductor Team (Requires Ghosts)", run: async () => (await import("../game/events/events")).SSevents.trigger("abductor") },
  revenant: { label: "Make Revenant (Requires Ghost)", run: async () => {
    (await import("../game/antag/revenant")).makeRevenant();
    return true;
  } },
  // Not in the original's panel, where these are only events: every event that makes an antagonist
  aliens: { label: "Make Alien Infestation (Requires Ghosts)", run: () => triggerEvent("alien_infestation") },
  ninja: { label: "Make Space Ninja (Requires Ghost)", run: () => triggerEvent("ninja") },
  ...antagEvents({
    lone_operative: ["operative", "Make Lone Operative (Requires Ghost)", "a lone operative"],
    devil: ["devil", "Make Devil (Requires Ghost)", "a devil"],
    morph: ["morph", "Make Morph (Requires Ghost)", "a morph"],
    nightmare: ["nightmare", "Make Nightmare (Requires Ghost)", "a nightmare"],
    slaughter: ["slaughter", "Make Slaughter Demon (Requires Ghost)", "a slaughter demon"],
    space_dragon: ["space_dragon", "Make Space Dragon (Requires Ghost)", "a space dragon"],
    sentient_disease: ["sentient_disease", "Make Sentient Disease (Requires Ghost)", "a sentient disease"],
    fugitives: ["fugitives", "Make Fugitives (Requires Ghosts)", "fugitives"],
    pirates: ["pirates", "Make Space Pirates (Requires Ghosts)", "space pirates"],
    swarmer: ["spawn_swarmer", "Make Swarmer Shell (Requires Ghost)", "a swarmer shell"],
    obsessed: ["obsessed", "Make Obsessed", "an obsessed crewmember"],
    imposter: ["wiz_imposter", "Make Imposter Wizard (Requires Ghost and a Wizard)", "an imposter wizard"],
  }),
  // Topic only: the panel has no link to this
  deathsquad: { run: (admin) => makeEmergencyResponseTeam(admin, "/datum/ert/deathsquad") },
};

/** The makeAntag Topic's admin messages: said before it starts (if anything), then on success and on failure. The
 * ninja and aliens report before they run and say nothing after. A failure is logged as "failed to <failed>". */
const REPORTS: Record<string, { before?: string; success?: string; failure?: string; failed?: string }> = {
  traitors: { success: "created traitors.", failure: "tried to create traitors. Unfortunately, there were no candidates available.", failed: "create traitors" },
  changelings: { success: "created changelings.", failure: "tried to create changelings. Unfortunately, there were no candidates available.", failed: "create changelings" },
  revs: { success: "started a revolution.", failure: "tried to start a revolution. Unfortunately, there were no candidates available.", failed: "start a revolution" },
  cult: { success: "started a cult.", failure: "tried to start a cult. Unfortunately, there were no candidates available.", failed: "start a cult" },
  wizard: { before: "is creating a wizard...", success: "created a wizard.", failure: "tried to create a wizard. Unfortunately, there were no candidates available.", failed: "create a wizard" },
  nukeops: { before: "is creating a nuke team...", success: "created a nuke team.", failure: "tried to create a nuke team. Unfortunately, there were not enough candidates available.", failed: "create a nuke team" },
  ninja: { before: "spawned a ninja." },
  aliens: { before: "started an alien infestation." },
  deathsquad: { before: "is creating a death squad...", success: "created a death squad.", failure: "tried to create a death squad. Unfortunately, there were not enough candidates available.", failed: "create a death squad" },
  blob: {},
  centcom: { before: "is creating a CentCom response team...", success: "created a CentCom response team.", failure: "tried to create a CentCom response team. Unfortunately, there were not enough candidates available.", failed: "create a CentCom response team" },
  abductors: { before: "is creating an abductor team...", success: "created an abductor team.", failure: "tried to create an abductor team. Unfortunatly there were not enough candidates available.", failed: "create an abductor team" },
  clockcult: { success: "started a clockwork cult.", failure: "tried to start a clockwork cult. Unfortunately, there were no candidates available.", failed: "start a clockwork cult" },
  revenant: { success: "created a revenant.", failure: "tried to create a revenant. Unfortunately, there were no candidates available.", failed: "create a revenant" },
  ...EVENT_REPORTS,
};

function openOneClick(p: Player) {
  const html = Object.entries(ACTIONS)
    .filter(([, a]) => a.label)
    .map(([k, a]) => `<a href='#' data-act='make' data-p='${e(JSON.stringify({ antag: k }))}'>${e(a.label!)}</a><br>`)
    .join("");
  p.openWindow({ id: "oneclick:panel", kind: "browse", title: "Quick-Create Antagonist", width: 400, height: 400, data: { html } });
}
/** The makeAntag Topic: one of the panel's antagonists made, with the admins told how it went */
async function makeAntag(p: Player, key: string) {
  // The verbs that open the panel need FUN, and so does what it sends: ADMIN alone (a moderator) makes no antagonists
  if (!p.checkRights(R_FUN)) return;
  if (!SSticker.mode) return p.toChat("<span class='danger'>Not until the round starts!</span>");
  const a = ACTIONS[key];
  if (!a) return;
  const who = keyName(p.mob ?? p.userkey);
  const report = (text: string | undefined) => {
    if (!text) return;
    messageAdminsHtml(`${e(who)} ${e(text)}`);
    log(LogCategory.Admin, `${who} ${text}`);
  };
  const r = REPORTS[key];
  report(r.before);
  const ok = await a.run(p);
  if (ok) report(r.success);
  else if (r.failure) {
    messageAdminsHtml(`${e(who)} ${e(r.failure)}`);
    log(LogCategory.Admin, `${who} failed to ${r.failed}.`);
  }
}
registerUI("oneclick", (p, _action, params) => makeAntag(p, String(params.antag)));
addVerb({ name: "one_click_antag", label: "Create Antagonist", category: "Admin", rights: R_FUN, run: (p) => openOneClick(p) });
// Each of the panel's antagonists, as a verb of the Admin Panel
for (const [key, a] of Object.entries(ACTIONS)) {
  if (a.label) addVerb({ name: `one_click_${key}`, label: a.label, category: "Create Antagonist", rights: R_FUN, panelOnly: true, run: (p) => makeAntag(p, key) });
}

// ---- emergency response teams ----
/** The Customize ERT window's settings (presentpreflikepicker's mainsettings) */
interface ErtSettings {
  template: ErtTemplate;
  teamsize: number;
  mission: string;
  polldesc: string;
  enforceHuman: boolean;
  openArmory: boolean;
}

/** Each admin's open Customize ERT window, and what it resolves with */
const pending = new Map<Player, { s: ErtSettings; done(s: ErtSettings | null): void }>();

/** makeERTTemplateModified(): a new template resets the size, mission, poll description and armory doors */
function settingsFor(template: ErtTemplate, enforceHuman: boolean): ErtSettings {
  return { template, teamsize: template.teamsize, mission: template.mission, polldesc: template.polldesc, enforceHuman, openArmory: template.opendoors };
}

/** makeERTPreviewIcon(): the leader's outfit, on a dummy */
function ertPreview(template: ErtTemplate): WindowPreview | null {
  const leader = new template.leaderRole();
  if (leader instanceof Ert) return outfitPreview(leader.outfit);
  return leader instanceof CentcomOfficial ? outfitPreview("/datum/outfit/centcom_official") : null;
}

function showErtWindow(p: Player, s: ErtSettings) {
  const link = (act: string, label: string, extra = "") => `<a href='#' data-act='${act}' data-p='{}'${extra}>${label}</a>`;
  const yesNo = (v: boolean) => (v ? "Yes" : "No");
  const templates = ertTemplateTypes()
    .map((t) => `<a href='#' data-act='template' data-p='${e(JSON.stringify({ t }))}'>${t === s.template.type ? `<b>${t}</b>` : t}</a>`)
    .join("<br>");
  const html = `<b>Customize ERT</b><hr>Template:<br>${templates}<br><br>Team Size: ${s.teamsize} ${link("teamsize", "(set)", " data-prompt='Team Size'")}<br>Mission: ${e(s.mission)} ${link("mission", "(set)", " data-prompt='Mission'")}<br>Ghost poll description: ${e(s.polldesc)} ${link("polldesc", "(set)", " data-prompt='Ghost poll description'")}<br>Enforce human authority: ${link("human", yesNo(s.enforceHuman))}<br>Open armory doors: ${link("armory", yesNo(s.openArmory))}<hr><div data-preview='photoshoot'></div><hr>${link("send", "<b>Ok</b>")}`;
  p.openWindow({ id: ERT_WINDOW, kind: "browse", title: "Customize ERT", width: 600, height: 540, data: { html, preview: ertPreview(s.template) } });
}
const ERT_WINDOW = "ert:setup";

registerUI("ert", (p, action, params) => {
  const open = pending.get(p);
  if (!open) return;
  const s = open.s;
  const v = typeof params.value === "string" ? params.value : "";
  switch (action) {
    case "template": {
      const t = makeErtTemplate(String(params.t));
      if (t) open.s = settingsFor(t, s.enforceHuman);
      break;
    }
    case "teamsize":
      if (v.trim() && Number.isFinite(Number(v))) s.teamsize = Number(v);
      break;
    case "mission":
      s.mission = v;
      break;
    case "polldesc":
      s.polldesc = v;
      break;
    case "human":
      s.enforceHuman = !s.enforceHuman;
      break;
    case "armory":
      s.openArmory = !s.openArmory;
      break;
    case "send":
      pending.delete(p);
      p.closeWindow(ERT_WINDOW);
      open.done(open.s);
      return;
  }
  showErtWindow(p, open.s);
});
world.events.on("uiClosed", (p: Player, id: string) => {
  if (id !== ERT_WINDOW) return;
  const open = pending.get(p);
  pending.delete(p);
  open?.done(null);
});

/** makeEmergencyresponseteam(): customise the template, then poll the ghosts and send them in */
export async function makeEmergencyResponseTeam(admin: Player, templateType = "/datum/ert/centcom_official"): Promise<boolean> {
  const template = makeErtTemplate(templateType);
  if (!template) return false;
  const s = settingsFor(template, settings.game.enforceHumanAuthority);
  pending.get(admin)?.done(null);
  const chosen = await new Promise<ErtSettings | null>((done) => {
    pending.set(admin, { s, done });
    showErtWindow(admin, s);
  });
  return chosen ? sendErt(chosen) : false;
}

/** The second half of makeEmergencyresponseteam(): the team, its mission, and a body for each volunteer */
export async function sendErt(s: ErtSettings, candidates?: Player[]): Promise<boolean> {
  const ertemplate = { ...s.template, teamsize: s.teamsize, mission: s.mission, polldesc: s.polldesc, enforceHuman: s.enforceHuman, opendoors: s.openArmory };
  candidates = [...(candidates ?? (await pollGhostCandidates(`Do you wish to be considered for ${ertemplate.polldesc} ?`, "deathsquad")))];
  if (!candidates.length) return false;
  let numagents = Math.min(ertemplate.teamsize, candidates.length);
  // Create the team, and its objective
  const ertTeam = new ErtTeam();
  if (ertemplate.renameTeam) ertTeam.name = ertemplate.renameTeam;
  const missionobj = new CustomObjective(null, ertemplate.mission);
  missionobj.team = ertTeam;
  missionobj.completed = true;
  ertTeam.objectives.push(missionobj);
  ertTeam.mission = missionobj;

  const spawnpoints = landmarks("/obj/effect/landmark/ert_spawn").flatMap((l) => l.getTurf() ?? []);
  let teamSpawned = 0;
  while (numagents && candidates.length) {
    // This one's unlucky: not enough spawn points
    if (numagents > spawnpoints.length) {
      numagents--;
      continue;
    }
    const spawnloc = spawnpoints[numagents - 1];
    const chosen = pickNTake(candidates)!;
    if (!chosen.userkey) continue;
    // The body
    const operative = world.spawn<Human>("/mob/living/carbon/human", spawnloc);
    applyPrefsToHuman(operative, chosen);
    chosen.setMob(operative);
    // The original also tests "!changesource_flags & ERT_SPAWN", which its precedence makes always false
    if (ertemplate.enforceHuman) operative.setSpecies("human");
    // The antagonist datum: the leader last, the roles in turn before
    const Role = numagents === 1 ? ertemplate.leaderRole : ertemplate.roles[(numagents - 1) % ertemplate.roles.length];
    const ertAntag = new Role();
    const mind = mindOf(operative);
    mind.addAntagDatum(ertAntag, ertTeam);
    mind.assignedRole = ertAntag.name;
    log(LogCategory.Game, `${keyName(operative)} has been selected as an ${ertAntag.name}`);
    numagents--;
    teamSpawned++;
  }
  if (teamSpawned) messageAdminsHtml(`${e(ertemplate.polldesc)} has spawned with the mission: ${e(ertemplate.mission)}`);
  // Open the armory doors
  if (ertemplate.opendoors) for (const d of world.atoms.values()) if (d.isType("/obj/machinery/door/poddoor/ert")) (d as typeof d & { open?(): void }).open?.();
  return true;
}
