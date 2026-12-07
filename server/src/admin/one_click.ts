// The one-click antagonist panel and emergency response teams, from admin/verbs/one_click_antag.dm, datums/ert.dm,
// antagonists/ert and antagonists/official. Admins can turn a few willing crewmembers into traitors, changelings,
// revolutionaries, cultists or servants of Ratvar, pull a wizard, nuke team, abductors, a revenant, aliens or a
// ninja in from the ghosts, and send an ERT (any of the original templates, customised) from CentCom.
import { stationName } from "../game/station_name";
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Item } from "../engine/item";
import { Stat } from "../engine/mob";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { Human, randomName } from "../game/mobs/human";
import { AntagDatum, Objective } from "../game/antag/antag";
import { equipOutfit, landmarks } from "../game/jobs";
import { pollGhosts } from "../game/ghost_poll";
import { messageAdmins } from "../game/announce";
import { R_FUN } from "./rights";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { shuffle } from "../game/util";
import { mindOf } from "../game/mind";

/** isReadytoRumble(): opted in, on the station, awake, not already special, not banned */
function readyToRumble(h: Human, role: string, restricted: string[], onStation = true, conscious = true) {
  const p = h.client as unknown as Player | null;
  if (!p || h.mind?.isAntag()) return false;
  if (!p.prefs?.beSpecial?.includes(role)) return false;
  if (onStation && h.z !== world.stationZ) return false;
  if (conscious && h.stat !== Stat.Conscious) return false;
  if (p.roleBans?.has(role) || p.roleBans?.has("Syndicate")) return false;
  return !restricted.includes(h.job ?? "");
}
const SECURITY_JOBS = ["Security Officer", "Warden", "Detective", "Head of Security", "Captain"];
const crewCandidates = (role: string, restricted: string[]) => shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && readyToRumble(m, role, restricted)));

/** makeBody(): a fresh human for a ghost */
function makeBody(p: Player, t: import("../engine/turf").Turf) {
  const h = world.spawn<Human>("/mob/living/carbon/human", t);
  h.name = h.realName = randomName(h.gender ?? "male");
  p.setMob(h);
  return h;
}

async function makeCrewAntags(role: string, count: number, restricted: string[], make: (h: Human) => void) {
  const c = crewCandidates(role, restricted).slice(0, count);
  for (const h of c) make(h);
  return c.length > 0;
}

const ACTIONS: Record<string, { label: string; run(admin: Player): Promise<boolean> | boolean }> = {
  traitors: { label: "Make Traitors", run: async () => makeCrewAntags("traitor", 3, ["Cyborg", "AI", ...SECURITY_JOBS], (h) => void import("../game/antag/traitor").then((m) => m.makeTraitor(h))) },
  changelings: { label: "Make Changelings", run: async () => makeCrewAntags("changeling", 3, ["Cyborg", "AI", ...SECURITY_JOBS], (h) => void import("../game/antag/changeling").then((m) => m.makeChangeling(h))) },
  revs: { label: "Make Revs", run: async () => {
    const { Revolutionary } = await import("../game/antag/revolution");
    return makeCrewAntags("revolutionary", 3, ["Cyborg", "AI", "Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer", "Quartermaster", "Warden", "Security Officer", "Detective"], (h) => {
      const r = new Revolutionary();
      r.head = true;
      mindOf(h).addAntagDatum(r);
      const flash = world.spawn<Item>("/obj/item/assembly/flash/handheld", h.getTurf());
      if (!h.putInHands(flash, false)) (h.slots.back as Item & { storageInsert?(i: Item, u: null, s: boolean): boolean } | null)?.storageInsert?.(flash, null, true);
    });
  } },
  cult: { label: "Make Cult", run: async () => {
    const { makeCultist, equipCultist } = await import("../game/antag/cult");
    return makeCrewAntags("cultist", 4, ["Cyborg", "AI", "Chaplain", ...SECURITY_JOBS], (h) => {
      makeCultist(h);
      equipCultist(h);
    });
  } },
  clockcult: { label: "Make Clockwork Cult", run: async () => {
    const { addServant, equipServant } = await import("../game/antag/clockcult");
    return makeCrewAntags("servant_of_ratvar", 4, ["Cyborg", "AI", "Chaplain", ...SECURITY_JOBS], (h) => {
      h.toChat("<span class='heavy_brass'>The world before you suddenly glows a brilliant yellow. You hear the whooshing steam and clanking cogs of a billion billion machines, and all at once you see the truth. Ratvar, the Clockwork Justiciar, lies derelict and forgotten in an unseen realm, and he has selected you as one of his harbringers. You are now a servant of Ratvar, and you will bring him back.</span>");
      h.client?.sendSound({ file: "sound/ambience/antag/clockcultalr", volume: 100 });
      addServant(h, true);
      equipServant(h);
    });
  } },
  blob: { label: "Make Blob", run: async () => {
    const { SSevents } = await import("../game/events/events");
    return SSevents.trigger("blob");
  } },
  wizard: { label: "Make Wizard (Requires Ghosts)", run: async () => {
    const candidates = await pollGhosts("Do you wish to be considered for the position of a Wizard Foundation 'diplomat'?", 30);
    const p = shuffle(candidates)[0];
    const spot = landmarks("/obj/effect/landmark/start/wizard")[0]?.getTurf() ?? landmarks("/obj/effect/landmark/wizard")[0]?.getTurf();
    if (!p || !spot) return false;
    world.events.emit("makeWizard", makeBody(p, spot));
    return true;
  } },
  nukeops: { label: "Make Nuke Team (Requires Ghosts)", run: async () => {
    const candidates = shuffle(await pollGhosts("Do you wish to be considered for a nuke team being sent in?", 30)).slice(0, 5);
    // at least 3 nuke agents, because less than that is kinda bad
    if (candidates.length < 3) return false;
    const { NukeOp, nukeState } = await import("../game/antag/nukeops");
    const { giveUplink, NUCLEAR_MODE } = await import("../game/antag/traitor");
    if (!nukeState.code) nukeState.code = String(10000 + Math.floor(Math.random() * 90000));
    const lead = landmarks("/obj/effect/landmark/start/nukeop_leader")[0]?.getTurf();
    const ops = landmarks("/obj/effect/landmark/start/nukeop").map((l) => l.getTurf()!);
    candidates.forEach((p, i) => {
      const t = i === 0 ? lead ?? ops[0] : ops[i % Math.max(1, ops.length)] ?? lead;
      if (!t) return;
      const h = makeBody(p, t);
      equipOutfit(h, i === 0 ? "/datum/outfit/syndicate/leader" : "/datum/outfit/syndicate");
      const op = new NukeOp();
      op.leader = i === 0;
      mindOf(h).addAntagDatum(op);
      const radio = h.slots.ears;
      if (radio) giveUplink(radio, h, i === 0 ? 40 : 15, true, NUCLEAR_MODE);
    });
    return true;
  } },
  centcom: { label: "Make CentCom Response Team (Requires Ghosts)", run: (admin) => {
    ertSetup(admin, "centcom_official");
    return true;
  } },
  abductors: { label: "Make Abductor Team (Requires Ghosts)", run: async () => (await import("../game/events/events")).SSevents.trigger("abductor") },
  revenant: { label: "Make Revenant (Requires Ghost)", run: async () => (await import("../game/events/events")).SSevents.trigger("revenant") },
  aliens: { label: "Make Aliens (Requires Ghosts)", run: async () => (await import("../game/events/events")).SSevents.trigger("alien_infestation") },
  ninja: { label: "Make Space Ninja (Requires Ghosts)", run: async () => (await import("../game/events/events")).SSevents.trigger("ninja") },
};

function openOneClick(p: Player) {
  const html = Object.entries(ACTIONS).map(([k, a]) => `<a href='#' data-act='make' data-p='${e(JSON.stringify({ antag: k }))}'>${e(a.label)}</a>`).join("<br>");
  p.openWindow({ id: "oneclick:panel", kind: "browse", title: "Quick-Create Antagonist", width: 400, height: 400, data: { html } });
}
registerUI("oneclick", async (p, _action, params) => {
  if (!p.checkRights(R_FUN)) return;
  const a = ACTIONS[String(params.antag)];
  if (!a) return;
  log(LogCategory.Admin, `${p.ckey} used one-click antag: ${a.label}`);
  messageAdmins(`${e(p.ckey)} is creating antagonists: ${e(a.label)}`);
  const ok = await a.run(p);
  p.toChat(ok ? `<span class='adminnotice'>${e(a.label)}: done.</span>` : `<span class='adminnotice'>${e(a.label)}: failed (not enough candidates).</span>`);
});
addVerb({ name: "one_click_antag", label: "Create Antagonist", category: "Fun", rights: R_FUN, run: (p) => openOneClick(p) });

// ---- emergency response teams ----
interface ErtTemplate {
  code: string;
  teamsize: number;
  opendoors: boolean;
  leader: string;
  roles: string[];
  renameTeam?: string;
  mission: string;
  polldesc?: string;
}
/** /datum/antagonist/ert roles: name, rank and outfit */
const ROLES: Record<string, { name: string; role: string; outfit: string; holy?: boolean }> = {
  security: { name: "Emergency Response Officer", role: "Security Officer", outfit: "/datum/outfit/ert/security" },
  security_red: { name: "Emergency Response Officer", role: "Security Officer", outfit: "/datum/outfit/ert/security/alert" },
  engineer: { name: "Emergency Response Officer", role: "Engineer", outfit: "/datum/outfit/ert/engineer" },
  engineer_red: { name: "Emergency Response Officer", role: "Engineer", outfit: "/datum/outfit/ert/engineer/alert" },
  medic: { name: "Emergency Response Officer", role: "Medical Officer", outfit: "/datum/outfit/ert/medic" },
  medic_red: { name: "Emergency Response Officer", role: "Medical Officer", outfit: "/datum/outfit/ert/medic/alert" },
  commander: { name: "Emergency Response Officer", role: "Commander", outfit: "/datum/outfit/ert/commander" },
  commander_red: { name: "Emergency Response Officer", role: "Commander", outfit: "/datum/outfit/ert/commander/alert" },
  deathsquad: { name: "Deathsquad Trooper", role: "Trooper", outfit: "/datum/outfit/death_commando" },
  deathsquad_leader: { name: "Deathsquad Officer", role: "Officer", outfit: "/datum/outfit/death_commando" },
  medic_inquisitor: { name: "Emergency Response Officer", role: "Medical Officer", outfit: "/datum/outfit/ert/medic/inquisitor" },
  security_inquisitor: { name: "Emergency Response Officer", role: "Security Officer", outfit: "/datum/outfit/ert/security/inquisitor" },
  chaplain_inquisitor: { name: "Emergency Response Officer", role: "Chaplain", outfit: "/datum/outfit/ert/chaplain/inquisitor", holy: true },
  commander_inquisitor: { name: "Emergency Response Officer", role: "Commander", outfit: "/datum/outfit/ert/commander/inquisitor", holy: true },
  janitor: { name: "Emergency Response Officer", role: "Janitor", outfit: "/datum/outfit/ert/janitor" },
  janitor_heavy: { name: "Emergency Response Officer", role: "Heavy Duty Janitor", outfit: "/datum/outfit/ert/janitor/heavy" },
  official: { name: "CentCom Official", role: "CentCom Official", outfit: "/datum/outfit/centcom_official" },
};
const TEMPLATES: Record<string, ErtTemplate> = {
  blue: { code: "Blue", teamsize: 5, opendoors: false, leader: "commander", roles: ["security", "medic", "engineer"], mission: "Assist the station." },
  amber: { code: "Amber", teamsize: 5, opendoors: true, leader: "commander", roles: ["security", "medic", "engineer"], mission: "Assist the station." },
  red: { code: "Red", teamsize: 5, opendoors: true, leader: "commander_red", roles: ["security_red", "medic_red", "engineer_red"], mission: "Assist the station." },
  deathsquad: { code: "Delta", teamsize: 5, opendoors: true, leader: "deathsquad_leader", roles: ["deathsquad"], renameTeam: "Deathsquad", mission: "Leave no witnesses.", polldesc: "an elite Nanotrasen Strike Team" },
  centcom_official: { code: "Green", teamsize: 1, opendoors: false, leader: "official", roles: ["official"], renameTeam: "CentCom Officials", get mission() { return `Conduct a routine performance review of ${stationName()} and its Captain.`; }, polldesc: "a CentCom Official" },
  inquisition: { code: "", teamsize: 5, opendoors: true, leader: "commander_inquisitor", roles: ["chaplain_inquisitor", "security_inquisitor", "medic_inquisitor"], renameTeam: "Inquisition", mission: "Destroy any traces of paranormal activity aboard the station.", polldesc: "a Nanotrasen paranormal response team" },
  janitor: { code: "", teamsize: 4, opendoors: false, leader: "janitor_heavy", roles: ["janitor", "janitor_heavy"], renameTeam: "Janitor", mission: "Clean up EVERYTHING.", polldesc: "a Nanotrasen Janitorial Response Team" },
};
const pollDesc = (t: ErtTemplate) => t.polldesc ?? `a Code ${t.code} Nanotrasen Emergency Response Team`;

class MissionObjective extends Objective {
  constructor(owner: AntagDatum, public explanation: string) {
    super(owner);
    this.completed = true;
  }
  check() {
    return true;
  }
}
/** /datum/antagonist/ert */
export class ErtMember extends AntagDatum {
  role = "";
  leader = false;
  mission = "";
  outfit = "";
  /** The chaplain and the inquisitor commander are holy */
  holy = false;
  /** /datum/antagonist/ert/official: a lone CentCom official with a different briefing */
  official = false;
  override onGain() {
    this.objectives.push(new MissionObjective(this, this.mission));
    this.equipErt();
    super.onGain();
    if (this.holy && this.owner) this.owner.isHoly = true;
  }
  /** equipERT(), then update_name(): "<rank> <name>" */
  private equipErt() {
    const h = this.body;
    if (!(h instanceof Human)) return;
    equipOutfit(h, this.outfit);
    h.name = h.realName = `${this.role} ${h.realName}`;
  }
  override greet() {
    const h = this.body;
    if (!h) return;
    h.toChat(`<B><font size=3 color=red>You are the ${e(this.name)}.</font></B>`);
    if (this.official) {
      h.toChat(`Central Command is sending you to ${e(stationName())} with the task: ${e(this.mission)}`);
      return;
    }
    let desc = `Your squad is being sent on a mission to ${stationName()} by Nanotrasen's Security Division.`;
    desc += this.leader ? " Lead your squad to ensure the completion of the mission. Board the shuttle when your team is ready." : " Follow orders given to you by your squad leader.";
    if (!this.leader && this.name !== "Deathsquad Trooper") desc += "Avoid civilian casualties when possible.";
    desc += `<BR><B>Your Mission</B> : ${e(this.mission)}`;
    h.toChat(desc);
  }
}

interface ErtSettings { template: string; teamsize: number; mission: string; polldesc: string; enforceHuman: boolean; openArmory: boolean }
const pending = new Map<Player, ErtSettings>();
function ertSetup(p: Player, template: string) {
  const t = TEMPLATES[template];
  const s: ErtSettings = pending.get(p) && pending.get(p)!.template === template ? pending.get(p)! : { template, teamsize: t.teamsize, mission: t.mission, polldesc: pollDesc(t), enforceHuman: true, openArmory: t.opendoors };
  pending.set(p, s);
  const a = (act: string, label: string, extra = "") => `<a href='#' data-act='${act}' data-p='{}'${extra}>${label}</a>`;
  const tl = Object.keys(TEMPLATES).map((k) => `<a href='#' data-act='template' data-p='${e(JSON.stringify({ t: k }))}'>${k === template ? `<b>${k}</b>` : k}</a>`).join(" ");
  const html = `<b>Customize ERT</b><hr>Template: ${tl}<br>Team Size: ${s.teamsize} ${a("teamsize", "(set)", " data-prompt='Team size'")}<br>Mission: ${e(s.mission)} ${a("mission", "(set)", " data-prompt='Mission'")}<br>Ghost poll description: ${e(s.polldesc)} ${a("polldesc", "(set)", " data-prompt='Poll description'")}<br>Enforce human authority: ${a("human", s.enforceHuman ? "Yes" : "No")}<br>Open armory doors: ${a("armory", s.openArmory ? "Yes" : "No")}<hr>${a("send", "<b>Ok</b>")}`;
  p.openWindow({ id: "ert:setup", kind: "browse", title: "Customize ERT", width: 600, height: 320, data: { html } });
}
registerUI("ert", async (p, action, params) => {
  if (!p.checkRights(R_FUN)) return;
  const s = pending.get(p);
  if (action === "template" && TEMPLATES[String(params.t)]) return ertSetup(p, String(params.t));
  if (!s) return;
  const v = typeof params.value === "string" ? params.value.trim() : "";
  if (action === "teamsize" && Number(v) > 0) s.teamsize = Math.min(20, Math.floor(Number(v)));
  if (action === "mission" && v) s.mission = v.slice(0, 300);
  if (action === "polldesc" && v) s.polldesc = v.slice(0, 200);
  if (action === "human") s.enforceHuman = !s.enforceHuman;
  if (action === "armory") s.openArmory = !s.openArmory;
  if (action !== "send") return ertSetup(p, s.template);
  p.closeWindow("ert:setup");
  pending.delete(p);
  const n = await makeErt(s);
  p.toChat(`<span class='adminnotice'>${n ? `${n} responders sent.` : "No ghosts volunteered."}</span>`);
});

/** makeEmergencyresponseteam() */
export async function makeErt(s: ErtSettings, volunteers?: Player[]) {
  const t = TEMPLATES[s.template];
  const candidates = shuffle([...(volunteers ?? (await pollGhosts(`Do you wish to be considered for ${s.polldesc} ?`, 30)))]);
  if (!candidates.length) return 0;
  const spawns = landmarks("/obj/effect/landmark/ert_spawn").map((l) => l.getTurf()!).filter(Boolean);
  let numagents = Math.min(s.teamsize, candidates.length);
  let spawned = 0;
  while (numagents && candidates.length) {
    // not enough spawn points: this one's unlucky
    if (numagents > spawns.length) {
      numagents--;
      continue;
    }
    const p = candidates.shift()!;
    const h = makeBody(p, spawns[numagents - 1]);
    if (s.enforceHuman && h.species.id !== "human") h.setSpecies("human");
    const roleKey = numagents === 1 ? t.leader : t.roles[(numagents - 1) % t.roles.length];
    const r = ROLES[roleKey];
    const a = new ErtMember();
    a.official = roleKey === "official";
    a.outfit = r.outfit;
    a.holy = !!r.holy;
    a.name = r.name;
    a.role = r.role;
    a.leader = numagents === 1;
    a.mission = s.mission;
    mindOf(h).addAntagDatum(a);
    log(LogCategory.Game, `${p.ckey} has been selected as an ${r.name}`);
    numagents--;
    spawned++;
  }
  if (spawned) messageAdmins(`${e(s.polldesc)} has spawned with the mission: ${e(s.mission)}`);
  // Open the armory doors
  if (s.openArmory) for (const d of world.atoms.values()) if (d.isType("/obj/machinery/door/poddoor/ert")) (d as typeof d & { open?(): void }).open?.();
  return spawned;
}
addVerb({ name: "make_ert", label: "Make Emergency Response Team", category: "Fun", rights: R_FUN, run: (p) => ertSetup(p, "amber") });
addVerb({ name: "make_deathsquad", label: "Make Deathsquad", category: "Fun", rights: R_FUN, run: (p) => ertSetup(p, "deathsquad") });

