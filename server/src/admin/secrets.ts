// The admin Secrets panel, from admin/secrets.dm: general and admin information (logs, manifests, DNA, laws),
// station controls (renaming, shuttles, thunderdome) and the fun buttons (mass monkeyfication, power
// failures, summon guns and magic, Chinese Cartoons, the floor is lava, egalitarian doors, flipped
// movement, custom portal storms). Questions the original asked with alert() come up as a short list of links.
import { dataCore } from "../game/datacore";
import { world } from "../engine/world";
import { soundToPlayingPlayers } from "../engine/sound";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Item } from "../engine/item";
import { Stat } from "../engine/mob";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { Human } from "../game/mobs/human";
import { Living } from "../game/mobs/living";
import { allSpecies } from "../game/mobs/species";
import { priorityAnnounce, messageAdmins, security } from "../game/announce";
import { stationName, setStationName, newStationName, commandName } from "../game/station_name";
import { powerFailure, powerRestore, powerRestoreQuick } from "../game/power/power_failure";
import { SSticker } from "../game/ticker";
import { JOBS } from "../game/jobs";
import { ACCESS } from "../game/access";
import { settings } from "../config";
import { R_ADMIN, R_DEBUG, R_FUN } from "./rights";
import type { Player } from "../net/player";
import { movementRemap } from "../net/input";
import { secretsLogs } from "./secrets_logs";
import { log, LogCategory } from "../log";
import { pick, rand, shuffle, strippedInput } from "../game/util";
import { mindOf } from "../game/mind";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { prompts } from "../game/input";
import { AdvanceDisease, VIRUS_SYMPTOM_LIMIT, logVirus, makeSymptom, symptomTypes } from "../game/disease/advance";
import { forceContractDisease, hasDisease } from "../game/disease/disease";
import { isStationLevel } from "../game/levels";
import { keyName } from "../game/investigate";
import { subtypesOf } from "../engine/typetree";
import { globalProc, sleep } from "../engine/datum";

type Secret = { label: string; rights: number; run(p: Player, value?: string): void | Promise<void> };

/** A follow-up question with a few answers, like the original alert() */
function ask(p: Player, secret: string, question: string, answers: string[]) {
  const html = `<p>${e(question)}</p>` + answers.map((a) => `<a href='#' data-act='run' data-p='${e(JSON.stringify({ secret, value: a }))}'>${e(a)}</a>`).join(" &middot; ");
  p.openWindow({ id: "secrets:ask", kind: "browse", title: "Secrets", width: 420, height: 180, data: { html } });
}
/** A follow-up text box, like the original input() */
function prompt(p: Player, secret: string, question: string) {
  const html = `<a href='#' data-act='run' data-p='${e(JSON.stringify({ secret }))}' data-prompt='${e(question)}'>${e(question)}</a>`;
  p.openWindow({ id: "secrets:ask", kind: "browse", title: "Secrets", width: 420, height: 140, data: { html } });
}
function show(p: Player, id: string, title: string, html: string, w = 440, h = 410) {
  p.openWindow({ id: `secrets:${id}`, kind: "browse", title, width: w, height: h, data: { html } });
}
const humans = () => [...world.mobs].filter((m): m is Human => m instanceof Human && !m.destroyed);
const onStation = (a: Atom) => a.z === world.stationZ;
const atomsOf = <T extends Atom>(type: string) => [...world.atoms.values()].filter((a) => a.isType(type)) as T[];

// power_failure(), power_restore() and power_restore_quick() live in game/power/power_failure.ts
export { powerFailure, powerRestore, powerRestoreQuick };

// ---- movement keys (SSinput.movement_keys) ----
const DIRS = [1, 5, 4, 6, 2, 10, 8, 9];
const turn = (dir: number, angle: number) => DIRS[(DIRS.indexOf(dir) + Math.round(angle / 45) + 8 * 4) % 8];
const DIR_NAMES: Record<string, number> = { north: 1, south: 2, east: 4, west: 8, northeast: 5, northwest: 9, southeast: 6, southwest: 10 };

// ---- the thunderdome: copy_contents_to() from the source arena ----
function resetThunderdome(deleteMobs: boolean) {
  const arena = [...world.areas.values()].find((a) => a.type === "/area/tdome/arena");
  const source = [...world.areas.values()].find((a) => a.type === "/area/tdome/arena_source");
  if (!arena || !source || !arena.turfs.length || !source.turfs.length) return false;
  for (const t of arena.turfs) for (const c of [...t.contents]) {
    if (c instanceof Living) {
      if (deleteMobs) c.qdel();
      continue;
    }
    if (!c.isType("/obj/machinery/camera")) c.qdel();
  }
  const ox = Math.min(...source.turfs.map((t) => t.x)), oy = Math.min(...source.turfs.map((t) => t.y));
  const ax = Math.min(...arena.turfs.map((t) => t.x)), ay = Math.min(...arena.turfs.map((t) => t.y));
  for (const t of source.turfs) {
    const dest = world.turfAt(ax + (t.x - ox), ay + (t.y - oy), arena.turfs[0].z);
    if (!dest) continue;
    for (const c of t.contents) if (!(c instanceof Living) && !c.isType("/obj/machinery/camera")) world.spawn(c.type, dest, { dir: c.dir });
  }
  return true;
}

// ---- custom portal storms ----
interface PortalSettings { typepath: string; amount: number; portalnum: number; delay: number; announce: boolean; announcement: string }
async function customPortal(p: Player, s: PortalSettings) {
  if (s.amount < 1 || s.portalnum < 1) return p.toChat("Number of portals and mobs to spawn must be at least 1");
  const { typeExists } = await import("../engine/typetree");
  if (!typeExists(s.typepath) || !s.typepath.startsWith("/mob/living")) return p.toChat(`Invalid path ${e(s.typepath)}`);
  if (s.announce) {
    soundToPlayingPlayers("sound/magic/lightning_chargeup.ogg");
    await sleep(8000);
    priorityAnnounce(s.announcement.replace(/%STATION%/g, stationName()));
    await sleep(2000);
    soundToPlayingPlayers("sound/magic/lightningbolt.ogg");
  }
  messageAdmins(`${p.userkey} has created a customized portal storm that will spawn ${s.portalnum} portals, each of them spawning ${s.amount} of ${s.typepath}`);
  const turfs = [...world.level(world.stationZ)!.turfs].filter((t) => t && t.isType("/turf/open/floor") && !t.density && t.area.type.startsWith("/area/") && !t.area.type.startsWith("/area/space"));
  for (let i = 1; i <= s.portalnum; i++) {
    globalProc.addTimer(() => {
      const t = pick(turfs);
      if (!t) return;
      for (let j = 0; j < s.amount; j++) world.spawn(s.typepath, t);
      world.fx({ kind: "flick", icon: "icons/obj/tesla_engine/energy_ball", state: "energy_ball_fast", x: t.x, y: t.y, duration: 1500, color: "#00FF00" } as never, t);
      t.playSound("sound/magic/lightningbolt.ogg", rand(80, 100), true);
    }, i * s.delay);
  }
}

// ---- the secrets ----
/** AdminCreateVirus(): an advanced disease of up to six symptoms the admin picks, named, given to someone alive on the station */
async function adminCreateVirus(user: Player) {
  let i = VIRUS_SYMPTOM_LIMIT;
  const D = new AdvanceDisease("/datum/disease/advance", []);
  const symptoms = ["Done", ...symptomTypes()];
  do {
    const symptom = await prompts.choose(user, `Choose a Symptom: Choose a symptom to add (${i} remaining)`, symptoms);
    if (symptom === null) return;
    if (symptom === "Done") i = 0;
    else {
      const S = makeSymptom(symptom);
      if (!D.hasSymptom(S)) {
        D.symptoms.push(S);
        i -= 1;
      }
    }
  } while (i > 0);
  if (!D.symptoms.length) return;
  const newName = strippedInput(await prompts.text(user, "New Name", "Name your new disease.", 1024));
  if (!newName) return;
  D.refresh();
  D.assignName(newName);
  for (const H of shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && m.stat !== Stat.Dead))) {
    if (!isStationLevel(H.z)) continue;
    if (!hasDisease(H, D)) {
      forceContractDisease(H, D);
      break;
    }
  }
  messageAdmins(`${keyName(user.mob)} has triggered a custom virus outbreak of ${D.adminDetails()}`);
  logVirus(`${keyName(user.mob)} has triggered a custom virus outbreak of ${D.adminDetails()}!`);
}

const SECRETS: Record<string, Secret> = {
  // General
  admin_log: { label: "Admin Log", rights: 0, run: (p) => show(p, "adminlog", "Admin Log", "<b>Admin Log</b><hr>" + (secretsLogs.admin.length ? secretsLogs.admin.map((l) => `<li>${e(l)}</li>`).join("") : "No-one has done anything this round!")) },
  show_admins: { label: "Show Admin List", rights: 0, run: (p) => show(p, "admins", "Current admins", "<b>Current admins:</b><hr>" + [...new Set(world.clients().filter((pl) => pl.rank).map((pl) => `${e(pl.userkey)} - ${e(String(pl.rank))}`))].join("<br>"), 600, 500) },
  // Admin
  clear_virus: { label: "Cure all diseases currently in existence", rights: R_ADMIN, run: async (p, v) => {
    if (v !== "Yes") return ask(p, "clear_virus", "Are you sure you want to cure all disease?", ["Yes", "Cancel"]);
    const { cure } = await import("../game/disease/disease");
    for (const m of world.mobs) if (m instanceof Living) cure(m);
    messageAdmins(`${p.userkey} has cured all diseases.`);
  } },
  list_bombers: { label: "Bombing List", rights: R_ADMIN, run: (p) => show(p, "bombers", "Bombing List", "<b>Bombing List</b><hr>" + secretsLogs.bombers.map((l) => e(l)).join("<br>")) },
  list_signalers: { label: "Show last signalers", rights: R_ADMIN, run: (p) => show(p, "signalers", "Signalers", `<b>Showing last ${secretsLogs.signalers.length} signalers.</b><hr>` + secretsLogs.signalers.map((l) => e(l)).join("<br>"), 800, 500) },
  list_lawchanges: { label: "Show last law changes", rights: R_ADMIN, run: (p) => show(p, "lawchanges", "Law changes", `<b>Showing last ${secretsLogs.lawChanges.length} law changes.</b><hr>` + secretsLogs.lawChanges.map((l) => e(l)).join("<br>"), 800, 500) },
  showailaws: { label: "Show AI Laws", rights: R_ADMIN, run: (p) => {
    const rows: string[] = [];
    for (const m of world.mobs) {
      const laws = (m as Atom & { laws?: { zeroth: string | null; ion: string[]; inherent: string[]; supplied: string[] } }).laws;
      if (!laws || !m.isType("/mob/living/silicon")) continue;
      const lines = [...(laws.zeroth ? [`0. ${laws.zeroth}`] : []), ...laws.ion.map((l) => `###. ${l}`), ...laws.inherent.map((l, i) => `${i + 1}. ${l}`), ...laws.supplied.filter(Boolean).map((l, i) => `${laws.inherent.length + i + 1}. ${l}`)];
      rows.push(`<b>${e(m.name)}</b> (${e(m.userkey ?? "no key")})${m.stat === Stat.Dead ? " (DEAD)" : ""}<br>${lines.map(e).join("<br>")}`);
    }
    show(p, "ailaws", "AI Laws", rows.join("<hr>") || "No silicons.", 600, 500);
  } },
  showgm: { label: "Show Game Mode", rights: R_ADMIN, run: (p) => p.toChat(SSticker.phase === "lobby" ? "The game hasn't started yet!" : SSticker.mode ? `The game mode is ${e(SSticker.mode.name)}` : "For some reason there's a SSticker, but not a game mode") },
  manifest: { label: "Show Crew Manifest", rights: R_ADMIN, run: (p) => show(p, "manifest", "Crew Manifest", "<b>Showing Crew Manifest.</b><hr><table cellspacing=5><tr><th>Name</th><th>Position</th></tr>" + dataCore.general.map((t) => `<tr><td>${t.fields.name}</td><td>${t.fields.rank}</td></tr>`).join("") + "</table>") },
  DNA: { label: "List DNA (Blood)", rights: R_ADMIN, run: (p) => show(p, "dna", "DNA", "<b>Showing DNA from blood.</b><hr><table cellspacing=5><tr><th>Name</th><th>DNA</th><th>Blood Type</th></tr>" + humans().filter((h) => h.userkey).map((h) => `<tr><td>${e(h.name)}</td><td>${e(String(h.dnaUE ?? ""))}</td><td>${e(String((h as Human & { bloodType?: string }).bloodType ?? ""))}</td></tr>`).join("") + "</table>") },
  fingerprints: { label: "List Fingerprints", rights: R_ADMIN, run: (p) => show(p, "fingerprints", "Fingerprints", "<b>Showing Fingerprints.</b><hr><table cellspacing=5><tr><th>Name</th><th>Fingerprints</th></tr>" + humans().filter((h) => h.userkey).map((h) => `<tr><td>${e(h.name)}</td><td>${e(String(h.fingerprint ?? ""))}</td></tr>`).join("") + "</table>") },
  ctfbutton: { label: "Enable/Disable CTF", rights: R_ADMIN, run: (p) => {
    if (!secretsHooks.toggleCtf) return p.toChat("Capture the flag isn't available.");
    secretsHooks.toggleCtf(p);
  } },
  tdomereset: { label: "Reset Thunderdome to default state", rights: R_ADMIN, run: (p, v) => {
    if (!v) return ask(p, "tdomereset", "Clear all mobs?", ["Yes", "No", "Cancel"]);
    if (v === "Cancel") return;
    log(LogCategory.Admin, `${p.userkey} reset the thunderdome to default with delete_mobs==${v}.`);
    messageAdmins(`${p.userkey} reset the thunderdome to default with delete_mobs==${v}.`);
    if (!resetThunderdome(v === "Yes")) p.toChat("There's no thunderdome on this map.");
  } },
  set_name: { label: "Rename Station Name", rights: R_ADMIN, run: (p, v) => {
    if (v === undefined) return prompt(p, "set_name", "Please input a new name for the station.");
    const name = v.trim().slice(0, 100);
    if (!name) return;
    setStationName(name);
    log(LogCategory.Admin, `${p.userkey} renamed the station to "${name}".`);
    messageAdmins(`${p.userkey} renamed the station to: ${name}.`);
    priorityAnnounce(`${commandName()} has renamed the station to "${name}".`);
  } },
  reset_name: { label: "Reset Station Name", rights: R_ADMIN, run: (p) => {
    const name = newStationName();
    setStationName(name);
    log(LogCategory.Admin, `${p.userkey} reset the station name.`);
    messageAdmins(`${p.userkey} reset the station name.`);
    priorityAnnounce(`${commandName()} has renamed the station to "${name}".`);
  } },
  // Shuttles
  moveferry: { label: "Move Ferry", rights: R_ADMIN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Send CentCom Ferry"]);
    return toggleShuttle(p, "ferry", "ferry_home", "ferry_away", "the CentCom ferry");
  } },
  togglearrivals: { label: "Toggle Arrivals Ferry", rights: R_ADMIN, run: async (p) => {
    const { SSshuttle } = await import("../game/shuttle/emergency");
    const a = SSshuttle.arrivals;
    if (!a) return p.toChat("<span class='admin'>There is no arrivals shuttle</span>");
    a.permaDocked = !a.permaDocked;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_toggle", 1, ["Permadock Arrivals Shuttle", a.permaDocked ? "Enabled" : "Disabled"]);
    messageAdmins(`${p.userkey} ${a.permaDocked ? "stopped" : "started"} the arrivals shuttle`);
  } },
  moveminingshuttle: { label: "Move Mining Shuttle", rights: R_ADMIN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Send Mining Shuttle"]);
    return toggleShuttle(p, "mining", "mining_home", "mining_away", "mining shuttle");
  } },
  movelaborshuttle: { label: "Move Labor Shuttle", rights: R_ADMIN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Send Labor Shuttle"]);
    return toggleShuttle(p, "laborcamp", "laborcamp_home", "laborcamp_away", "labor shuttle");
  } },
  // Fun
  virus: { label: "Trigger a Virus Outbreak", rights: R_FUN, run: async (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Virus Outbreak"]);
    const how = await prompts.alert(p, "Do you want this to be a random disease or do you have something in mind?", "", ["Make Your Own", "Random", "Choose"]);
    if (how === "Make Your Own") return adminCreateVirus(p);
    if (how !== "Random" && how !== "Choose") return;
    let virus: string | null = null;
    if (how === "Choose") virus = await prompts.choose(p, "BIOHAZARD: Choose the virus to spread", ["/datum/disease", ...subtypesOf("/datum/disease")]);
    const { adminDiseaseOutbreak } = await import("../game/events/station_events");
    const E = adminDiseaseOutbreak(virus);
    // the event waits while the admin decides whether the crew hears of it
    if (E.announceWhen > 0) {
      E.processing = false;
      if ((await prompts.alert(p, "Would you like to alert the crew?", "Alert", ["Yes", "No"])) === "No") E.announceWhen = -1;
      E.processing = true;
    }
  } },
  monkey: { label: "Turn all humans into monkeys", rights: R_FUN, run: async (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Monkeyize All Humans"]);
    const { monkeyize } = await import("../game/mobs/transform");
    for (const h of humans()) void monkeyize(h);
    world.broadcast(`<b>A secret has been activated by ${e(p.userkey)}!</b>`);
  } },
  anime: { label: "Chinese Cartoons", rights: R_FUN, run: (p, v) => {
    if (!v) return ask(p, "anime", "Would you like to have the clothes be changed?", ["Yes", "No", "Yes (Nodrop)", "Cancel"]);
    if (v === "Cancel") return;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Chinese Cartoons"]);
    messageAdmins(`${p.userkey} made everything kawaii.`);
    const HONORIFICS: Record<string, string[]> = { male: ["kun"], female: ["chan", "tan"], neuter: ["san"], plural: ["san"] };
    const seifuku = [...new Set([...atomsOf<Atom>("/obj/item/clothing/under/costume/schoolgirl").map((a) => a.type)])];
    for (const h of humans()) {
      h.client?.sendSound({ file: "sound/ai/animes.ogg", volume: 100 });
      if (h.speciesId !== "human") {
        h.toChat("You're not kawaii enough for this.");
        continue;
      }
      const names = h.realName.split(" ");
      const forename = names.length > 1 ? names[1] : names[0];
      h.realName = h.name = `${forename}-${pick(HONORIFICS[h.gender] ?? HONORIFICS.plural)}`;
      if (v !== "No") {
        const path = seifuku.length ? pick(seifuku) : "/obj/item/clothing/under/costume/schoolgirl";
        const old = h.slots.w_uniform;
        if (old) {
          h.unequip(old, true);
          old.qdel();
        }
        const uni = world.spawn<Item>(path, h);
        h.equipToSlot(uni, "w_uniform", true);
        if (v === "Yes (Nodrop)") uni.itemFlags |= 2;
      }
      h.updateIcon();
    }
  } },
  allspecies: { label: "Change the species of all humans", rights: R_FUN, run: (p, v) => {
    if (!v) return ask(p, "allspecies", "Please choose a new species", allSpecies().map((s) => s.id));
    if (!allSpecies().some((s) => s.id === v)) return;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Mass Species Change", v]);
    log(LogCategory.Admin, `${p.userkey} turned all humans into ${v}`);
    messageAdmins(`${p.userkey} turned all humans into ${v}`);
    for (const h of humans()) h.setSpecies(v);
  } },
  power: { label: "Make all areas powered", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Power All APCs"]);
    messageAdmins(`${p.userkey} made all areas powered`);
    powerRestore();
  } },
  unpower: { label: "Make all areas unpowered", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Depower All APCs"]);
    messageAdmins(`${p.userkey} made all areas unpowered`);
    powerFailure();
  } },
  quickpower: { label: "Power all SMES", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Power All SMESs"]);
    messageAdmins(`${p.userkey} made all SMESs powered`);
    powerRestoreQuick();
  } },
  tripleAI: { label: "Triple AI mode (needs to be used in the lobby)", rights: R_FUN, run: (p) => {
    if (SSticker.phase !== "lobby") return p.toChat("This option is currently only usable during pregame. This may change at a later date.");
    const ai = JOBS.get("AI");
    if (!ai) return p.toChat("Unable to locate the AI job");
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Triple AI"]);
    tripleAI = !tripleAI;
    ai.spawnPositions = tripleAI ? 3 : 1;
    ai.totalPositions = Math.max(ai.totalPositions, ai.spawnPositions);
    p.toChat(tripleAI ? "There will be an AI Triumvirate at round start." : "Only one AI will be spawned at round start.");
    messageAdmins(`${p.userkey} has toggled ${tripleAI ? "on" : "off"} triple AIs at round start.`);
  } },
  traitor_all: { label: "Everyone is the traitor", rights: R_FUN, run: async (p, v) => {
    if (SSticker.phase !== "playing") return p.toChat("The game hasn't started yet!");
    if (v === undefined) return prompt(p, "traitor_all", "Enter an objective");
    const text = v.trim().slice(0, 1024);
    if (!text) return;
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Traitor All", text]);
    const { Traitor } = await import("../game/antag/traitor");
    const { CustomObjective } = await import("../game/antag/objective");
    for (const m of world.mobs) {
      if (!(m instanceof Human) || m.stat === Stat.Dead || !m.client || m.mind?.isAntag()) continue;
      const t = new Traitor();
      t.giveObjectives = false;
      t.objectives.push(new CustomObjective(m.mind ?? mindOf(m), text));
      mindOf(m).addAntagDatum(t);
    }
    messageAdmins(`${p.userkey} used everyone is a traitor secret. Objective is ${text}`);
  } },
  guns: { label: "Summon Guns", rights: R_FUN, run: async (p, v) => {
    if (!v) return ask(p, "guns", "Do you want this to create survivors antagonists?", ["No Antags", "Some Antags", "All Antags!"]);
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Summon Guns"]);
    const { rightAndWrong } = await import("../game/antag/wizard");
    rightAndWrong("guns", p.mob as Human, v === "All Antags!" ? 100 : v === "Some Antags" ? 25 : 0);
  } },
  magic: { label: "Summon Magic", rights: R_FUN, run: async (p, v) => {
    if (!v) return ask(p, "magic", "Do you want this to create survivors antagonists?", ["No Antags", "Some Antags", "All Antags!"]);
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Summon Magic"]);
    const { rightAndWrong } = await import("../game/antag/wizard");
    rightAndWrong("magic", p.mob as Human, v === "All Antags!" ? 100 : v === "Some Antags" ? 25 : 0);
  } },
  events: { label: "Summon Events (Toggle)", rights: R_FUN, run: async (p, v) => {
    const { SSevents } = await import("../game/events/events");
    if (!v) return ask(p, "events", SSevents.wizardMode ? "What would you like to do?" : "Do you want to toggle summon events on?", SSevents.wizardMode ? ["Intensify Summon Events", "Turn Off Summon Events", "Nothing"] : ["Yes", "No"]);
    if (v === "Yes" || v === "Intensify Summon Events") {
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Summon Events", v === "Yes" ? "Activate" : "Intensify"]);
      SSevents.summonEvents();
    } else if (v === "Turn Off Summon Events") {
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Summon Events", "Disable"]);
      SSevents.wizardMode = false;
      SSevents.frequencyLower = 500;
      SSevents.frequencyUpper = 1000;
    }
  } },
  onlyone: { label: "There can only be one!", rights: R_FUN, run: async (p) => {
    if (SSticker.phase !== "playing") return p.toChat("The game hasn't started yet!");
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["There Can Be Only One"]);
    const hl = await import("../game/antag/highlander");
    hl.onlyOne(p);
    soundToPlayingPlayers("sound/misc/highlander.ogg");
  } },
  delayed_onlyone: { label: "There can only be one! (40-second delay)", rights: R_FUN, run: async (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["There Can Be Only One"]);
    const hl = await import("../game/antag/highlander");
    hl.onlyOneDelayed(p);
    soundToPlayingPlayers("sound/misc/highlander_delayed.ogg");
  } },
  retardify: { label: "Make all players retarded", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Mass Braindamage"]);
    for (const pl of world.players) {
      const h = pl.mob;
      if (!(h instanceof Human)) continue;
      h.toChat("<span class='boldannounce'>You suddenly feel stupid.</span>");
      h.adjustOrganLoss("brain", 60, 80);
    }
    messageAdmins(`${p.userkey} made everybody retarded`);
  } },
  eagles: { label: "Egalitarian Station Mode", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Egalitarian Station"]);
    for (const d of atomsOf<Atom & { reqAccess: number[] | null; reqOneAccess: number[] | null }>("/obj/machinery/door/airlock")) {
      const area = d.getTurf()?.area;
      if (!onStation(d) || !area || ["/area/bridge", "/area/crew_quarters", "/area/security/prison"].some((t) => area.isType(t))) continue;
      d.reqAccess = [];
      d.reqOneAccess = [];
    }
    messageAdmins(`${p.userkey} activated Egalitarian Station mode`);
    priorityAnnounce("CentCom airlock control override activated. Please take this time to get acquainted with your coworkers.", "", "sound/ai/commandreport");
  } },
  ancap: { label: "Anarcho-Capitalist Station Mode", rights: R_FUN, run: async (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Anarcho-capitalist Station"]);
    const econ = await import("../game/economy");
    econ.economyFlags.fullAncap = !econ.economyFlags.fullAncap;
    messageAdmins(`${p.userkey} toggled Anarcho-capitalist mode`);
    priorityAnnounce(econ.economyFlags.fullAncap ? "The NAP is now in full effect." : "The NAP has been revoked.", "", "sound/ai/commandreport");
  } },
  blackout: { label: "Break all lights", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Break All Lights"]);
    messageAdmins(`${p.userkey} broke all lights`);
    for (const l of atomsOf<Atom & { breakLightTube(): void }>("/obj/machinery/light")) l.breakLightTube();
  } },
  whiteout: { label: "Fix all lights", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Fix All Lights"]);
    messageAdmins(`${p.userkey} fixed all lights`);
    for (const l of atomsOf<Atom & { fix(): void }>("/obj/machinery/light")) l.fix();
  } },
  floorlava: { label: "The floor is lava! (DANGEROUS: extremely lame)", rights: R_FUN, run: async () => {
    const { SSweather } = await import("../game/weather");
    SSweather.runWeather("/datum/weather/floor_is_lava");
  } },
  dorf: { label: "Dwarf Beards", rights: R_FUN, run: (p) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Dwarf Beards"]);
    for (const h of humans()) {
      h.facialHairStyle = "Dward Beard";
      h.updateIcon();
    }
    messageAdmins(`${p.userkey} activated dorf mode`);
  } },
  customportal: { label: "Spawn a custom portal storm", rights: R_FUN, run: (p, v) => {
    if (v === undefined) return prompt(p, "customportal", "Mob path, number per portal, number of portals, delay (ms), announce? e.g. /mob/living/simple_animal/hostile/poison/bees,1,10,5000,yes");
    const [typepath, amount, portalnum, delay, ann] = v.split(",").map((x) => x.trim());
    void customPortal(p, { typepath: typepath || "/mob/living/simple_animal/hostile/poison/bees", amount: Number(amount) || 1, portalnum: Number(portalnum) || 10, delay: Number(delay) || 5000, announce: (ann ?? "yes").toLowerCase().startsWith("y"), announcement: "Massive bluespace anomaly detected en route to %STATION%. Brace for impact." });
  } },
  flipmovement: { label: "Flip client movement directions", rights: R_FUN, run: (p, v) => {
    if (!v) return ask(p, "flipmovement", "Flip all movement controls?", ["Yes", "Cancel"]);
    if (v !== "Yes") return;
    for (const d of DIRS) movementRemap.set(d, turn(movementRemap.get(d) ?? d, 180));
    messageAdmins(`${p.userkey} has flipped all movement directions.`);
  } },
  randommovement: { label: "Randomize client movement directions", rights: R_FUN, run: (p, v) => {
    if (!v) return ask(p, "randommovement", "Randomize all movement controls?", ["Yes", "Cancel"]);
    if (v !== "Yes") return;
    for (const d of DIRS) movementRemap.set(d, turn(movementRemap.get(d) ?? d, 45 * rand(1, 8)));
    messageAdmins(`${p.userkey} has randomized all movement directions.`);
  } },
  custommovement: { label: "Set each movement direction manually", rights: R_FUN, run: (p, v) => {
    if (v === undefined) return prompt(p, "custommovement", "New directions for north, south, east, west, e.g. south,north,west,east");
    const names = v.split(",").map((x) => x.trim().toLowerCase());
    [1, 2, 4, 8].forEach((d, i) => {
      const nd = DIR_NAMES[names[i]];
      if (nd) movementRemap.set(d, nd);
    });
    messageAdmins(`${p.userkey} has configured all movement directions.`);
  } },
  resetmovement: { label: "Reset movement directions to default", rights: R_FUN, run: (p, v) => {
    if (!v) return ask(p, "resetmovement", "Are you sure you want to reset movement keys to default?", ["Yes", "Cancel"]);
    if (v !== "Yes") return;
    movementRemap.clear();
    messageAdmins(`${p.userkey} has reset all movement keys.`);
  } },
  changebombcap: { label: "Change bomb cap", rights: R_FUN, run: (p, v) => {
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "admin_secrets_fun_used", 1, ["Bomb Cap"]);
    if (v === undefined) return prompt(p, "changebombcap", `What would you like the new bomb cap to be? (the light damage range, above 4; now ${settings.game.bombCap.light})`);
    const light = Number(v);
    if (!Number.isFinite(light) || light < 4) return;
    // CONFIG_SET(number/bombcap): devastation a quarter, heavy half
    settings.game.bombCap.light = light;
    settings.game.bombCap.heavy = Math.round(light / 2);
    settings.game.bombCap.devastation = Math.round(light / 4);
    messageAdmins(`${p.userkey} changed the bomb cap to ${settings.game.bombCap.devastation}, ${settings.game.bombCap.heavy}, ${settings.game.bombCap.light}`);
  } },
  // Debug
  maint_access_engiebrig: { label: "Change all maintenance doors to engie/brig access only", rights: R_DEBUG, run: (p) => {
    for (const d of atomsOf<Atom & { reqAccess: number[] | null; reqOneAccess: number[] | null }>("/obj/machinery/door/airlock/maintenance")) {
      if (!d.reqAccess?.includes(ACCESS.maint_tunnels)) continue;
      d.reqAccess = [];
      d.reqOneAccess = [ACCESS.brig, ACCESS.engine];
    }
    messageAdmins(`${p.userkey} made all maint doors engineering and brig access-only.`);
  } },
  maint_access_brig: { label: "Change all maintenance doors to brig access only", rights: R_DEBUG, run: (p) => {
    for (const d of atomsOf<Atom & { reqAccess: number[] | null }>("/obj/machinery/door/airlock/maintenance")) {
      if (d.reqAccess?.includes(ACCESS.maint_tunnels)) d.reqAccess = [ACCESS.brig];
    }
    messageAdmins(`${p.userkey} made all maint doors brig access-only.`);
  } },
  infinite_sec: { label: "Remove cap on security officers", rights: R_DEBUG, run: (p) => {
    const j = JOBS.get("Security Officer");
    if (!j) return;
    j.totalPositions = -1;
    j.spawnPositions = -1;
    messageAdmins(`${p.userkey} has removed the cap on security officers.`);
  } },
};
export let tripleAI = false;
/** Things the panel drives that live elsewhere (capture the flag) */
export const secretsHooks = { toggleCtf: null as null | ((p: Player) => void) };

/** SSshuttle.toggleShuttle() untimed; the admins hear of it only when it docked */
async function toggleShuttle(p: Player, id: string, home: string, away: string, what: string) {
  const { SSshuttle } = await import("../game/shuttle/emergency");
  if (SSshuttle.toggleShuttle(id, home, away, false)) return;
  messageAdmins(`${p.userkey} moved ${what}`);
  log(LogCategory.Admin, `${p.userkey} moved the ${what.replace(/^the /, "")}`);
}

const SECTIONS: [string, number, string[]][] = [
  ["General Secrets", 0, ["admin_log", "show_admins"]],
  ["Admin Secrets", R_ADMIN, ["clear_virus", "list_bombers", "list_signalers", "list_lawchanges", "showailaws", "showgm", "manifest", "DNA", "fingerprints", "ctfbutton", "tdomereset", "set_name", "reset_name"]],
  ["Shuttles", R_ADMIN, ["moveferry", "togglearrivals", "moveminingshuttle", "movelaborshuttle"]],
  ["Fun Secrets", R_FUN, ["virus", "monkey", "anime", "allspecies", "power", "unpower", "quickpower", "tripleAI", "traitor_all", "guns", "magic", "events", "onlyone", "delayed_onlyone", "retardify", "eagles", "ancap", "blackout", "whiteout", "floorlava", "dorf", "customportal", "flipmovement", "randommovement", "custommovement", "resetmovement", "changebombcap"]],
  ["Security Level Elevated", R_DEBUG, ["maint_access_engiebrig", "maint_access_brig", "infinite_sec"]],
];

export function openSecrets(p: Player) {
  let html = "<b>The first rule of adminbuse is: you don't talk about the adminbuse.</b><hr>";
  for (const [title, rights, ids] of SECTIONS) {
    if (rights && !p.checkRights(rights)) continue;
    html += `<b>${e(title)}</b><br><br>` + ids.map((id) => `<a href='#' data-act='run' data-p='${e(JSON.stringify({ secret: id }))}'>${e(SECRETS[id].label)}</a>`).join("<br>") + "<br><br>";
  }
  p.openWindow({ id: "secrets:panel", kind: "browse", title: "Secrets", width: 500, height: 640, data: { html } });
}

/** Secrets_topic() */
export async function runSecret(p: Player, id: string, value?: string) {
  const s = SECRETS[id];
  if (!s || (s.rights && !p.checkRights(s.rights))) return;
  await s.run(p, value);
  log(LogCategory.Admin, `${p.userkey} used secret ${id}${value !== undefined ? ` (${value})` : ""}`);
  secretsLogs.admin.push(`${p.userkey} used secret ${id}`);
}
registerUI("secrets", (p, action, params) => {
  if (action !== "run") return;
  return runSecret(p, String(params.secret), params.value === undefined ? undefined : String(params.value));
});
addVerb({ name: "secrets", label: "Secrets", category: "Admin", rights: 0, available: (p) => !!p.rank && p.isAdmin(), run: (p) => openSecrets(p) });
// Each secret is a verb of the Admin Panel's too, under its section of the Secrets panel
for (const [title, rights, ids] of SECTIONS) {
  for (const id of ids) {
    if (!SECRETS[id]) continue;
    addVerb({ name: `secret_${id}`, label: SECRETS[id].label, category: `Secrets: ${title}`, rights: SECRETS[id].rights || rights, panelOnly: true, available: (p) => !!p.rank && p.isAdmin(), run: (p) => runSecret(p, id) });
  }
}
void security;
