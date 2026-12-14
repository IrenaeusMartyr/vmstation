// mapping.dm's verbs: the debug mapping verbs behind Debug verbs - Enable, Camera Range Display, Camera Report,
// Intercom Range Display, the roundstart active turf list and markers, Count Objects On Level and All, Disable all
// communication verbs and Debug Z-Levels; atmosdebug.dm's Check Plumbing and Check Power; manipulate_organs.dm and
// spawnobjasmob.dm
import { escapeHtml as e, type Atom } from "../engine/atom";
import type { Movable } from "../engine/movable";
import { typeExists, subtypesOf, isSubtype } from "../engine/typetree";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { addVerb, debugMappingVerbs, debugMappingEnabled, adminContextItems } from "../game/verbs";
import { registerUI } from "../game/ui";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { adminLookupFlw, adminVerboseJmp } from "../game/admin_links";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { sayState } from "../game/speech";
import { SSair } from "../game/atmos/air";
import { AtmosMachinery } from "../game/atmos/atmosmachinery";
import { SSmachines } from "../controllers/subsystems";
import { Cable, Terminal, type Powernet } from "../game/power/power";
import { Camera } from "../game/machinery/camera";
import { cameranet } from "../game/silicon/cameranet";
import { spaceLevels, Linkage, type SpaceLevel } from "../game/space_transition";
import { Carbon } from "../game/mobs/human";
import { Organ } from "../game/medical/organs";
import { Implant, ImplantCase } from "../game/items/implants";
import { CopyMimic } from "../game/combat/magic";
import { AIStatus } from "../game/mobs/simple";
import { pickClosestPath } from "./view_variables";
import { R_DEBUG, R_SPAWN } from "./rights";

const tally = (name: string) => SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, name);
const usrKey = (p: Player) => keyName(p.mob ?? p.userkey);
const TURN_AROUND = (d: number) => ({ 1: 2, 2: 1, 4: 8, 8: 4, 5: 10, 10: 5, 6: 9, 9: 6 })[d] ?? d;

/** GLOB.admin_verbs_debug_mapping, as the verbs are named here. Dirty Varedits is TESTING only and the line profiler
 *  and Generate job landmarks icons have no counterpart (DM's profiler, and writing landmarks.dmi) */
for (const name of [
  "camera_view", "sec_camera_report", "intercom_view", "air_status", "Cell", "atmosscan", "powerdebug", "count_objects_on_z_level", "count_objects_all",
  "cmd_assume_direct_control", "startSinglo", "set_server_fps", "cmd_admin_grantfullaccess", "cmd_admin_areatest_all", "cmd_admin_areatest_station",
  "cmd_admin_test_atmos_controllers", "cmd_admin_rejuvenate", "show_traitor_panel", "disable_communication", "cmd_show_at_list", "cmd_show_at_markers",
  "manipulate_organs", "debug_z_levels", "place_ruin", "disable_debug_verbs",
]) debugMappingVerbs.add(name);

// ---- mapping.dm ----

/** enable_debug_verbs() */
function enableDebugVerbs(p: Player) {
  if (!p.checkRights(R_DEBUG)) return;
  debugMappingEnabled.add(p);
  tally("Enable Debug Verbs");
}

/** disable_debug_verbs() */
function disableDebugVerbs(p: Player) {
  debugMappingEnabled.delete(p);
  tally("Disable Debug Verbs");
}

/** camera_view(): every turf a camera sees gets the number of cameras seeing it, or they all come off */
function cameraView() {
  let on = false;
  for (const lvl of world.levels) for (const T of lvl.turfs) {
    if (!T) continue;
    if (T.maptext) on = true;
    T.maptext = null;
  }
  if (!on) {
    const seen = new Map<Atom, number>();
    for (const C of cameranet.cameras) if (C instanceof Camera) for (const T of C.canSee()) seen.set(T, (seen.get(T) ?? 0) + 1);
    for (const [T, n] of seen) T.maptext = String(n);
  }
  tally("Show Camera Range");
  tally("Show Camera Range");
}

/** sec_camera_report() */
function secCameraReport(p: Player) {
  const CL = [...cameranet.cameras].filter((C): C is Camera => C instanceof Camera);
  let output = "<B>Camera Abnormalities Report</B><HR>\n<B>The following abnormalities have been detected. The ones in red need immediate attention: Some of those in black may be intentional.</B><BR><ul>";
  for (const C1 of CL) {
    for (const C2 of CL) {
      if (C1 === C2) continue;
      if (C1.cTag === C2.cTag) output += `<li><font color='red'>c_tag match for cameras at ${adminVerboseJmp(C1)} and ${adminVerboseJmp(C2)} - c_tag is ${e(C1.cTag ?? "")}</font></li>`;
      if (C1.loc === C2.loc && C1.dir === C2.dir && C1.pixelX === C2.pixelX && C1.pixelY === C2.pixelY) output += `<li><font color='red'>FULLY overlapping cameras at ${adminVerboseJmp(C1)} Networks: ${e(JSON.stringify(C1.network))} and ${e(JSON.stringify(C2.network))}</font></li>`;
      if (C1.loc === C2.loc) output += `<li>Overlapping cameras at ${adminVerboseJmp(C1)} Networks: ${e(JSON.stringify(C1.network))} and ${e(JSON.stringify(C2.network))}</li>`;
    }
    const T = C1.getTurf()?.getStep(TURN_AROUND(C1.dir)) ?? null;
    if (!T || !T.density) {
      if (!T?.contents.some((A) => A.isType("/obj/structure/grille"))) {
        // W.dir in list(5,6,9,10) binds tighter than ==, as written
        const windowCheck = !!T?.contents.some((W) => W.isType("/obj/structure/window") && W.dir === TURN_AROUND(C1.dir));
        if (!windowCheck) output += `<li><font color='red'>Camera not connected to wall at ${adminVerboseJmp(C1)} Network: ${e(JSON.stringify(C1.network))}</font></li>`;
      }
    }
  }
  output += "</ul>";
  p.openWindow({ id: "airreport", kind: "browse", title: "Camera Report", width: 1000, height: 500, data: { html: output } });
  tally("Show Camera Report");
}

/** intercom_range_display_status */
let intercomRangeDisplayStatus = false;
/** intercom_view(): markers on every turf an intercom hears */
function intercomView() {
  intercomRangeDisplayStatus = !intercomRangeDisplayStatus;
  for (const M of [...world.atoms.values()]) if (M.isType("/obj/effect/debugging/marker")) M.qdel();
  if (intercomRangeDisplayStatus) {
    for (const I of [...world.atoms.values()]) {
      if (!I.isType("/obj/item/radio/intercom")) continue;
      const IT = I.getTurf();
      if (!IT) continue;
      for (const T of world.turfsInRange(IT, 7)) {
        if (T === IT) continue;
        // orange(7), then only what view(7, I.loc) has
        if (world.inView(I, T, 7)) world.spawn("/obj/effect/debugging/marker", T);
      }
    }
  }
  tally("Show Intercom Range");
}

/** cmd_show_at_list() */
function showAtList(p: Player) {
  let dat = "<b>Coordinate list of Active Turfs at Roundstart</b>\n\t <br>Real-time Active Turfs list you can see in Air Subsystem at active_turfs var<br>";
  for (const T of SSair.activeTurfsStartlist) dat += `${adminVerboseJmp(T)}\n<br>`;
  p.openWindow({ id: "at_list", kind: "browse", title: "Active Turfs", width: 480, height: 600, data: { html: dat } });
  tally("Show Roundstart Active Turfs");
}

/** cmd_show_at_markers() */
function showAtMarkers(p: Player) {
  let count = 0;
  for (const AT of [...world.atoms.values()]) {
    if (!AT.isType("/obj/effect/abstract/marker/at")) continue;
    AT.qdel();
    count++;
  }
  if (count) p.toChat(`${count} AT markers removed.`);
  else {
    for (const t of SSair.activeTurfsStartlist) {
      world.spawn("/obj/effect/abstract/marker/at", t);
      count++;
    }
    p.toChat(`${count} AT markers placed.`);
  }
  tally("Show Roundstart Active Turf Markers");
}

/** text2path() */
const text2path = (t: string) => (typeExists(t.trim()) ? t.trim() : null);

/** count_objects_on_z_level() */
async function countObjectsOnZLevel(p: Player) {
  const level = await prompts.text(p, "Level?", "Which z-level?", 16, "");
  if (!level) return;
  const numLevel = Number.parseFloat(level);
  if (!numLevel || !Number.isFinite(numLevel)) return;
  const typeText = await prompts.text(p, "Path?", "Which type path?", 256, "");
  if (!typeText) return;
  const typePath = text2path(typeText);
  if (!typePath) return;
  let count = 0;
  for (const A of world.atoms.values()) {
    if (!A.isType(typePath)) continue;
    let B: Atom = A;
    while (!B.loc?.isTurf()) {
      if (B.loc) B = B.loc;
      else break;
    }
    if (B.z === numLevel) count++;
  }
  world.broadcast(`There are ${count} objects of type ${e(typePath)} on z-level ${numLevel}`);
  tally("Count Objects Zlevel");
}

/** count_objects_all() */
async function countObjectsAll(p: Player) {
  const typeText = await prompts.text(p, "", "Which type path?", 256, "");
  if (!typeText) return;
  const typePath = text2path(typeText);
  if (!typePath) return;
  let count = 0;
  for (const A of world.atoms.values()) if (A.isType(typePath)) count++;
  world.broadcast(`There are ${count} objects of type ${e(typePath)} in the game world`);
  tally("Count Objects All");
}

/** disable_communication() */
function disableCommunication(p: Player) {
  sayState.disabled = !sayState.disabled;
  if (sayState.disabled) messageAdmins(`${p.key} used 'Disable all communication verbs', killing all communication methods.`);
  else messageAdmins(`${p.key} used 'Disable all communication verbs', restoring all communication methods.`);
}

/** debug_z_levels() */
function debugZLevels(p: Player) {
  const zList = spaceLevels();
  const maxz = world.levels.length;
  const maxx = Math.max(0, ...world.levels.map((l) => l.width));
  const maxy = Math.max(0, ...world.levels.map((l) => l.height));
  const messages: string[] = [`<b>World</b>: ${maxx} x ${maxy} x ${maxz}<br>`];
  const linkedLevels: SpaceLevel[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let z = 1; z <= Math.max(maxz, zList.length); z++) {
    if (z > zList.length) {
      messages.push(`<b>${z}</b>: Unmanaged (out of bounds)<br>`);
      continue;
    }
    const S = zList[z - 1];
    if (!S) {
      messages.push(`<b>${z}</b>: Unmanaged (null)<br>`);
      continue;
    }
    let linkage: string;
    switch (S.linkage) {
      case undefined:
        linkage = "no linkage";
        break;
      case Linkage.SelfLooping:
        linkage = "self-looping";
        break;
      case Linkage.Crosslinked:
        linkage = `linked at (${S.xi}, ${S.yi})`;
        linkedLevels.push(S);
        minX = Math.min(minX, S.xi);
        minY = Math.min(minY, S.yi);
        maxX = Math.max(maxX, S.xi);
        maxY = Math.max(maxY, S.yi);
        break;
      default:
        linkage = `unknown linkage '${S.linkage ?? ""}'`;
    }
    messages.push(`<b>${z}</b>: ${e(S.level.name)}, ${linkage}, traits: ${e(JSON.stringify([S.level.trait]))}<br>`);
    if (S.level.z !== z) messages.push(`-- z_value is ${S.level.z}, should be ${z}<br>`);
    if (!S.level.name) messages.push("-- name not set<br>");
    if (z > maxz) messages.push("-- exceeds max z");
  }
  const grid = new Map<string, number>();
  for (const S of linkedLevels) grid.set(`${S.xi},${S.yi}`, S.level.z);
  messages.push("<table border='1'>");
  for (let y = maxY; y >= minY; y--) {
    const part: string[] = [];
    for (let x = minX; x <= maxX; x++) part.push(String(grid.get(`${x},${y}`) ?? ""));
    messages.push(`<tr><td>${part.join("</td><td>")}</td></tr>`);
  }
  messages.push("</table>");
  p.toChat(messages.join(""));
}

// ---- atmosdebug.dm ----

/** atmosscan(): Check Plumbing. Pipes and manifolds are components here too, so they are listed once each */
function atmosscan(p: Player) {
  if (!p.rank) return p.toChat("Only administrators may use this command.");
  tally("Check Plumbing");
  // all plumbing - yes, some things might get stated twice, doesn't matter
  // GLOB.machines
  for (const pipe of world.atoms.values()) {
    if (!(pipe instanceof AtmosMachinery)) continue;
    if (pipe.z && (!pipe.nodes.length || pipe.nodes.includes(null))) p.toChat(`Unconnected ${e(pipe.name)} located at ${adminVerboseJmp(pipe)}`);
  }
}

/** powerdebug(): Check Power */
function powerdebug(p: Player) {
  if (!p.rank) return p.toChat("Only administrators may use this command.");
  tally("Check Power");
  const results: string[] = [];
  for (const PN of SSmachines.powernets as Set<unknown> as Set<Powernet>) {
    const cables = [...PN.cables];
    if (!PN.nodes.size && cables.length > 1) results.push(`Powernet with no nodes! (number ${PN.number}) - example cable at ${adminVerboseJmp(cables[0])}`);
    if (cables.length < 10 && cables.length > 1) results.push(`Powernet with fewer than 10 cables! (number ${PN.number}) - example cable at ${adminVerboseJmp(cables[0])}`);
  }
  for (const lvl of world.levels) for (const T of lvl.turfs) {
    if (!T) continue;
    let foundOne = false;
    for (const C of T.contents) {
      if (!(C instanceof Cable)) continue;
      if (foundOne) results.push(`Doubled wire at ${adminVerboseJmp(C)}`);
      else foundOne = true;
    }
    const term = T.contents.find((A) => A instanceof Terminal);
    if (term && !T.contents.some((A) => A instanceof Cable)) results.push(`Unwired terminal at ${adminVerboseJmp(term)}`);
  }
  p.toChat(results.join("\n"));
}

// ---- manipulate_organs.dm ----

/** manipulate_organs() */
async function manipulateOrgans(p: Player, C: Atom | null) {
  if (!(C instanceof Carbon)) return;
  const operation = await prompts.choose(p, "Select organ operation.", ["add organ", "add implant", "drop organ/implant", "remove organ/implant", "cancel"]);
  if (!operation) return;
  const organs = new Map<string, string | Organ | Implant>();
  switch (operation) {
    case "add organ": {
      for (const path of subtypesOf("/obj/item/organ")) organs.set(path.replace("/obj/item/organ/", ":"), path);
      const choice = await prompts.choose(p, "Select organ type:", [...organs.keys()]);
      if (!choice) return;
      const organ = world.spawn<Organ>(organs.get(choice) as string, null);
      organ.insert(C);
      log(LogCategory.Admin, `${usrKey(p)} has added organ ${organ.type} to ${keyName(C)}`);
      messageAdminsHtml(`${e(usrKey(p))} has added organ ${e(organ.type)} to ${adminLookupFlw(C)}`);
      break;
    }
    case "add implant": {
      for (const path of subtypesOf("/obj/item/implant")) organs.set(path.replace("/obj/item/implant/", ":"), path);
      const choice = await prompts.choose(p, "Select implant type:", [...organs.keys()]);
      if (!choice) return;
      const organ = world.spawn<Implant>(organs.get(choice) as string, null);
      organ.implant(C);
      log(LogCategory.Admin, `${usrKey(p)} has added implant ${organ.type} to ${keyName(C)}`);
      messageAdminsHtml(`${e(usrKey(p))} has added implant ${e(organ.type)} to ${adminLookupFlw(C)}`);
      break;
    }
    case "drop organ/implant":
    case "remove organ/implant": {
      for (const I of Carbon.internalOrgans?.(C) ?? []) if (I instanceof Organ) organs.set(`${I.name} (${I.type})`, I);
      for (const I of C.implants) organs.set(`${I.name} (${I.type})`, I);
      const choice = await prompts.choose(p, "Select organ/implant:", [...organs.keys()]);
      if (!choice) return;
      const organ = organs.get(choice);
      if (!organ || typeof organ === "string") return;
      log(LogCategory.Admin, `${usrKey(p)} has removed ${organ.type} from ${keyName(C)}`);
      messageAdminsHtml(`${e(usrKey(p))} has removed ${e(organ.type)} from ${adminLookupFlw(C)}`);
      let I: Implant | null = null;
      if (organ instanceof Organ) organ.remove(C);
      else {
        I = organ;
        I.removed(C);
      }
      organ.forceMove(C.getTurf());
      if (operation === "remove organ/implant") organ.qdel();
      else if (I) {
        // Put the implant in case
        const kase = world.spawn<ImplantCase>("/obj/item/implantcase", C.getTurf());
        kase.imp = I;
        I.forceMove(kase);
        kase.updateIcon();
      }
      break;
    }
  }
}

// ---- spawnobjasmob.dm ----

const OBJASMOB_WINDOW = "objasmob:settings";
/** The Customize mob window's mainsettings, and what each admin is spawning */
interface ObjAsMobSettings {
  name: string;
  maxhealth: string;
  access: string;
  objtype: string;
  googlyeyes: string;
  disableai: string;
  idledamage: string;
  dropitem: string;
  mobtype: string;
  userkey: string;
}
const pendingObjAsMob = new Map<Player, ObjAsMobSettings>();

/** presentpreflikepicker(): the settings, each editable, and Ok */
function showObjAsMob(p: Player, s: ObjAsMobSettings) {
  const row = (k: keyof ObjAsMobSettings, desc: string, kind: "string" | "number" | "datum" | "boolean" | "userkey") => {
    const v = e(s[k]);
    const input = kind === "boolean" ? `<select name='${k}'><option${s[k] === "Yes" ? " selected" : ""}>Yes</option><option${s[k] === "No" ? " selected" : ""}>No</option></select>` : `<input type='text' name='${k}' value='${v}'>`;
    return `<tr><td>${desc}:</td><td>${input}</td></tr>`;
  };
  const html = `<form><table>${row("name", "Name", "string")}${row("maxhealth", "Max. health", "number")}${row("access", "Access ID", "datum")}${row("objtype", "Base obj type", "datum")}${row("googlyeyes", "Googly eyes", "boolean")}${row("disableai", "Disable AI", "boolean")}${row("idledamage", "Damaged while idle", "boolean")}${row("dropitem", "Drop obj on death", "boolean")}${row("mobtype", "Base mob type", "datum")}${row("userkey", "userkey", "userkey")}</table><input type='submit' value='Ok'></form>`;
  p.openWindow({ id: OBJASMOB_WINDOW, kind: "byond", title: "Customize mob", width: 450, height: 420, data: { html } });
}

/** spawn_objasmob() */
async function spawnObjasmob(p: Player, object: string | null) {
  if (!p.checkRights(R_SPAWN)) return;
  const chosen = await pickClosestPath(p, object, ["/obj"]);
  if (!chosen) return;
  const s: ObjAsMobSettings = {
    name: "Bob",
    maxhealth: "100",
    access: "Default",
    objtype: chosen,
    googlyeyes: "No",
    disableai: "Yes",
    idledamage: "No",
    dropitem: "Yes",
    mobtype: "/mob/living/simple_animal/hostile/mimic/copy",
    userkey: "none",
  };
  pendingObjAsMob.set(p, s);
  showObjAsMob(p, s);
}

registerUI("objasmob", (p, action, params) => {
  const s = pendingObjAsMob.get(p);
  if (!s || action !== "topic") return;
  pendingObjAsMob.delete(p);
  p.closeWindow(OBJASMOB_WINDOW);
  for (const k of Object.keys(s) as (keyof ObjAsMobSettings)[]) if (typeof params[k] === "string") s[k] = params[k] as string;
  const usr = p.mob;
  const T = usr?.getTurf() ?? null;
  const chosenObj = text2path(s.objtype);
  const basemobPath = text2path(s.mobtype);
  // as written, the bad paths are only reported and the spawn goes ahead
  if (!basemobPath || !isSubtype(basemobPath, "/mob/living/simple_animal/hostile/mimic/copy") || !chosenObj || !isSubtype(chosenObj, "/obj")) p.toChat("Mob or object path invalid");
  if (!basemobPath || !chosenObj) return;
  const basemob = world.spawn<CopyMimic>(basemobPath, T);
  // Initialize(mapload, copy, creator, destroy_original, no_googlies)
  if (s.googlyeyes !== "Yes") basemob.overlayGooglyEyes = false;
  basemob.copyObject(world.spawn<Movable>(chosenObj, T), usr ?? null, s.dropitem !== "Yes");
  if (s.disableai === "Yes") basemob.toggleAi(AIStatus.Off);
  if (s.idledamage === "No") basemob.idledamage = false;
  if (s.access) {
    const newaccess = text2path(s.access);
    if (newaccess) basemob.accessCard = world.spawn(newaccess, null) as CopyMimic["accessCard"];
  }
  const maxhealth = Number(s.maxhealth);
  if (s.maxhealth && maxhealth > 0) basemob.maxHealth = maxhealth;
  if (s.name) basemob.name = basemob.realName = s.name;
  if (s.userkey !== "none") basemob.userkey = s.userkey;
  log(LogCategory.Admin, `${usrKey(p)} spawned a sentient object-mob ${basemob.name} from ${chosenObj} at ${areaCoord(usr)}`);
  tally("Spawn object-mob");
});

// ---- the verbs ----

addVerb({ name: "enable_debug_verbs", label: "Debug verbs - Enable", category: "Debug", rights: R_DEBUG, available: (p) => !debugMappingEnabled.has(p), run: (p) => enableDebugVerbs(p) });
addVerb({ name: "disable_debug_verbs", label: "Debug verbs - Disable", category: "Debug", rights: R_DEBUG, run: (p) => disableDebugVerbs(p) });
addVerb({ name: "camera_view", label: "Camera Range Display", category: "Mapping", rights: R_DEBUG, run: () => cameraView() });
addVerb({ name: "sec_camera_report", label: "Camera Report", category: "Mapping", rights: R_DEBUG, run: (p) => secCameraReport(p) });
addVerb({ name: "intercom_view", label: "Intercom Range Display", category: "Mapping", rights: R_DEBUG, run: () => intercomView() });
addVerb({ name: "cmd_show_at_list", label: "Show roundstart AT list", category: "Mapping", rights: R_DEBUG, run: (p) => showAtList(p) });
addVerb({ name: "cmd_show_at_markers", label: "Show roundstart AT markers", category: "Mapping", rights: R_DEBUG, run: (p) => showAtMarkers(p) });
addVerb({ name: "count_objects_on_z_level", label: "Count Objects On Level", category: "Mapping", rights: R_DEBUG, run: (p) => void countObjectsOnZLevel(p) });
addVerb({ name: "count_objects_all", label: "Count Objects All", category: "Mapping", rights: R_DEBUG, run: (p) => void countObjectsAll(p) });
addVerb({ name: "disable_communication", label: "Disable all communication verbs", category: "Mapping", rights: R_DEBUG, run: (p) => disableCommunication(p) });
addVerb({ name: "debug_z_levels", label: "Debug Z-Levels", category: "Mapping", rights: R_DEBUG, run: (p) => debugZLevels(p) });
addVerb({ name: "atmosscan", label: "Check Plumbing", category: "Mapping", rights: R_DEBUG, run: (p) => atmosscan(p) });
addVerb({ name: "powerdebug", label: "Check Power", category: "Mapping", rights: R_DEBUG, run: (p) => powerdebug(p) });
addVerb({ name: "manipulate_organs", label: "Manipulate Organs", category: "hidden", rights: R_DEBUG, run: (p, a) => void manipulateOrgans(p, world.get(Number(a.id)) ?? null) });
addVerb({ name: "spawn_objasmob", label: "Spawn object-mob", category: "Debug", rights: R_SPAWN, run: (p, a) => void spawnObjasmob(p, typeof a.object === "string" ? a.object : null) });

adminContextItems.push((p, target) => {
  const items: { label: string; verb: string; args: Record<string, unknown> }[] = [];
  if (target instanceof Carbon && p.checkRights(R_DEBUG) && debugMappingEnabled.has(p)) items.push({ label: "Manipulate Organs", verb: "manipulate_organs", args: { id: target.id } });
  return items;
});
