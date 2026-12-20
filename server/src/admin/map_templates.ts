// Maps put down during a round: map_template_loadverb.dm's Map template - Place and Map Template - Upload over
// SSmapping.map_templates, verify.dm's report on an uploaded map, mapping.dm's Load Away Mission, and explosion.dm's
// Check Bomb Impact
import fs from "node:fs";
import path from "node:path";
import { escapeHtml as e } from "../engine/atom";
import { typeExists } from "../engine/typetree";
import type { Turf } from "../engine/turf";
import { Obj } from "../engine/obj";
import { world, type Level, type MapJson } from "../engine/world";
import type { Player } from "../net/player";
import { DATA, settings } from "../config";
import { log, LogCategory, warn } from "../log";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { registerUI } from "../game/ui";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { adminVerboseJmp } from "../game/admin_links";
import { keyName } from "../game/investigate";
import { ruinTemplates } from "../game/ruins";
import { SHELTERS } from "../game/mining/shelters";
import { shuttleTemplates } from "../game/shuttle/templates";
import { SSshuttle } from "../game/shuttle/emergency";
import { AwayGateway, theGateway } from "../game/machinery/gateway";
import { spiralRangeTurfs } from "../game/explosion";
import { R_ADMIN, R_DEBUG, R_FUN } from "./rights";
import { globalProc } from "../engine/datum";
import { checkAdminHref, hrefToken } from "./holder";

const MAPS = path.join(DATA, "maps");
const usrKey = (p: Player) => keyName(p.mob ?? p.userkey);

/** /datum/map_template: a map to place, which a shuttle's docks and registers as it loads */
interface MapTemplate {
  name: string;
  /** Read when it is wanted: there are a few hundred of them */
  map(): MapJson;
  shuttle: boolean;
}

/** The templates admins have uploaded this round, which stand in for any other of the same name */
const uploaded = new Map<string, MapTemplate>();

/** SSmapping.map_templates: the generic templates by file name, the ruins by name, the shuttles and shelters by id */
export function mapTemplates(): Map<string, MapTemplate> {
  const out = new Map<string, MapTemplate>();
  const add = (name: string, file: string, shuttle = false) => {
    if (fs.existsSync(path.join(MAPS, file))) out.set(name, { name, map: () => world.readMap(file), shuttle });
  };
  for (const f of fs.readdirSync(path.join(MAPS, "templates")).sort()) if (f.endsWith(".json")) add(f, `templates/${f}`);
  for (const r of ruinTemplates("/datum/map_template/ruin/lavaland", "RandomRuins/LavaRuins")) add(r.name, r.file);
  for (const r of ruinTemplates("/datum/map_template/ruin/space", "RandomRuins/SpaceRuins")) add(r.name, r.file);
  for (const id of shuttleTemplates.keys()) add(id, `shuttles/${id}.json`, true);
  for (const [id, S] of Object.entries(SHELTERS)) add(id, S.file);
  for (const [name, T] of uploaded) out.set(name, T);
  return out;
}

/** Where the bottom left corner of a map centred on T goes */
const cornerOf = (T: Turf, [w, h]: MapJson["size"]) => ({ x: T.x - Math.floor(w / 2), y: T.y - Math.floor(h / 2), z: T.z });

/** get_affected_turfs(T, centered = TRUE) */
function affectedTurfs(T: Turf, map: MapJson): Turf[] {
  const at = cornerOf(T, map.size);
  const out: Turf[] = [];
  for (let x = at.x; x < at.x + map.size[0]; x++)
    for (let y = at.y; y < at.y + map.size[1]; y++) {
      const t = world.turfAt(x, y, at.z);
      if (t) out.push(t);
    }
  return out;
}

/** load(T, centered = TRUE): false when it doesn't fit on the level */
export function loadTemplate(template: MapTemplate, T: Turf): boolean {
  const map = template.map();
  const at = cornerOf(T, map.size);
  const lvl = world.level(T.z);
  if (!lvl || !world.turfAt(at.x, at.y, at.z) || at.x + map.size[0] > lvl.width || at.y + map.size[1] > lvl.height) return false;
  if (template.shuttle) {
    if (!SSshuttle.placeTemplate(template.name, map, at)) return false;
  } else world.loadTemplate(map, at.x, at.y, at.z);
  log(LogCategory.Game, `${template.name} loaded at ${at.x},${at.y},${at.z}`);
  return true;
}

/** map_template_load() */
async function mapTemplatePlace(p: Player) {
  if (!p.mob) return;
  const templates = mapTemplates();
  const picked = await prompts.choose(p.mob, "Place Map Template: Choose a Map Template to place at your CURRENT LOCATION", [...templates.keys()]);
  const template = picked ? templates.get(picked) : undefined;
  const T = p.mob?.getTurf();
  if (!template || !T) return;
  const preview = affectedTurfs(T, template.map());
  for (const t of preview) p.images.set(t, [...(p.images.get(t) ?? []), { icon: "icons/turf/overlays", state: "greenOverlay", layer: 100 }]);
  if ((await prompts.alert(p.mob, "Confirm location.", "Template Confirm", ["Yes", "No"])) === "Yes") {
    if (loadTemplate(template, T)) messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} has placed a map template (${e(template.name)}) at ${adminVerboseJmp(world.turfAt(T.x, T.y, T.z))}</span>`);
    else p.toChat("Failed to place map");
  }
  for (const t of preview) p.images.delete(t);
}

// ---- verify.dm ----

/** /datum/map_report */
class MapReport {
  badPaths = new Map<string, string[]>();
  badKeys = new Map<string, string[]>();
  /** Whether this map can be loaded safely despite the errors */
  loadable = true;
  tag = "";
  constructor(public originalPath: string) {}

  private bad(key: string, message: string) {
    this.badKeys.set(key, [...(this.badKeys.get(key) ?? []), message]);
  }

  /** check_for_errors(): null for a map with nothing wrong with it */
  static check(map: MapJson, file: string): MapReport | null {
    const report = new MapReport(file || "Untitled");
    for (const [key, cell] of Object.entries(map.keys)) {
      let turfs = 0;
      let areas = 0;
      for (const { type } of cell) {
        const turf = type.startsWith("/turf/");
        const area = type.startsWith("/area/");
        if (!typeExists(type)) {
          report.badPaths.set(type, [...(report.badPaths.get(type) ?? []), key]);
          if (turf || area) report.loadable = false;
        } else if (turf) turfs++;
        else if (area) areas++;
      }
      if (!turfs) {
        report.loadable = false;
        report.bad(key, "no turf");
      } else if (turfs > 1) report.bad(key, `${turfs} stacked turfs`);
      if (areas !== 1) {
        report.loadable = false;
        report.bad(key, `${areas} areas instead of 1`);
      }
    }
    if (!report.badPaths.size && !report.badKeys.size && report.loadable) return null;
    // Kept around so it can be referenced later
    report.tag = `mapreport_${reports.size + 1}`;
    reports.set(report.tag, report);
    return report;
  }

  /** show_to() */
  showTo(p: Player) {
    let html = `<p>Report for map file <tt>${e(this.originalPath)}</tt></p>`;
    if (!this.loadable) html += "<p><b>Not loadable</b>: some tiles are missing their turfs or areas.</p>";
    if (this.badPaths.size) {
      html += "<p>Bad paths: <ol>";
      for (const [type, keys] of this.badPaths) html += `<li><tt>${e(type)}</tt>: used in (${keys.length}): <tt>${keys.map(e).join("</tt>, <tt>")}</tt>`;
      html += "</ol></p>";
    }
    if (this.badKeys.size) {
      html += "<p>Bad keys: <ul>";
      for (const [key, messages] of this.badKeys) html += `<li><tt>${e(key)}</tt>${messages.length === 1 ? `: ${e(messages[0])}` : `<ul><li>${messages.map(e).join("</li><li>")}</li></ul>`}</li>`;
      html += "</ul></p>";
    }
    p.openWindow({ id: this.tag, kind: "byond", title: "Map Report", width: 600, height: 400, data: { html } });
  }
  link(label: string) {
    return `<a href='#' data-action='ui' data-ui='mapreport' data-act='show' data-p='${e(JSON.stringify(hrefToken({ id: this.tag })))}'>${label}</a>`;
  }
}
const reports = new Map<string, MapReport>();
registerUI("mapreport", (p, action, params) => {
  // map_report/Topic(): the admin's token is checked too
  if (action === "show" && p.checkRights(R_ADMIN) && checkAdminHref(p, params)) reports.get(String(params.id))?.showTo(p);
});

/** An uploaded file as a map, or null when it isn't one */
export function parseMap(text: string): MapJson | null {
  let map: MapJson;
  try {
    map = JSON.parse(text);
  } catch {
    return null;
  }
  const size = map?.size;
  if (!Array.isArray(size) || size.length < 2 || size.some((n) => !Number.isInteger(n) || n < 1)) return null;
  if (!map.keys || typeof map.keys !== "object" || !Object.values(map.keys).every((cell) => Array.isArray(cell) && cell.every((a) => typeof a?.type === "string"))) return null;
  if (!Array.isArray(map.levels) || !map.levels.length || !map.levels.every((rows) => Array.isArray(rows) && rows.every((r) => typeof r === "string"))) return null;
  map.name = String(map.name ?? "");
  return map;
}

/** map_template_upload() */
async function mapTemplateUpload(p: Player) {
  if (!p.mob) return;
  const file = await prompts.file(p.mob, "Upload Map Template", "Choose a Map Template to upload to template storage");
  if (!file) return;
  const name = e(file.name);
  if (!file.name.endsWith(".json")) return void p.toChat(`<span class='warning'>Filename must end in '.json': ${name}</span>`);
  const kind = await prompts.alert(p.mob, "What kind of map is this?", "Map type", ["Normal", "Shuttle", "Cancel"]);
  if (kind !== "Normal" && kind !== "Shuttle") return;
  const map = parseMap(file.text);
  if (!map) return void p.toChat(`<span class='warning'>Map template '${name}' failed to parse properly.</span>`);
  const report = MapReport.check(map, file.name);
  if (report) {
    report.showTo(p);
    p.toChat(`<span class='warning'>Map template '${name}' ${report.link("failed validation")}.</span>`);
    if (!report.loadable) return void (await prompts.alert(p.mob, "The map failed validation and cannot be loaded.", "Map Errors", ["Oh Darn"]));
    if ((await prompts.alert(p.mob, "The map failed validation, would you like to load it anyways?", "Map Errors", ["Cancel", "Upload Anyways"])) !== "Upload Anyways") return;
  }
  uploaded.set(file.name, { name: file.name, map: () => map, shuttle: kind === "Shuttle" });
  const size = `${map.size[0]}x${map.size[1]}`;
  messageAdminsHtml(`<span class='adminnotice'>${e(usrKey(p))} has uploaded a map template '${name}' (${size})${report ? ` - ${report.link("validation report")}` : ""}.</span>`);
  p.toChat(`<span class='notice'>Map template '${name}' ready to place (${size})</span>`);
}

// ---- mapping.dm ----

/** admin_away(): an away mission loaded by hand, and the station's gateway tuned to it at once */
async function loadAwayMission(p: Player) {
  if (!p.mob) return;
  if (!theGateway && (await prompts.alert(p.mob, "There's no home gateway on the station. You sure you want to continue ?", "Uh oh", ["Yes", "No"])) !== "Yes") return;
  const missions = settings.game.awayMissions ?? [];
  const answer = await prompts.choose(p.mob, "Away: What kind ? ", [...missions, "Custom"]);
  if (!answer) return;
  let awayName = answer;
  let map: MapJson | null = null;
  if (answer === "Custom") {
    const file = await prompts.file(p.mob, "File", "Pick file:");
    if (!file) return;
    awayName = `${file.name} custom`;
    map = parseMap(file.text);
  }
  p.toChat(`<span class='notice'>Loading ${e(awayName)}...</span>`);
  let awayLevel: Level | null = null;
  try {
    if (map || answer !== "Custom") awayLevel = world.loadMap(map ?? answer, "away")[0];
  } catch (err) {
    warn(`away mission ${awayName} failed to load: ${(err as Error).message}`);
  }
  messageAdmins(`Admin ${usrKey(p)} has loaded ${awayName} away mission.`);
  log(LogCategory.Admin, `Admin ${usrKey(p)} has loaded ${awayName} away mission.`);
  if (!awayLevel) return void messageAdmins(`Loading ${awayName} failed!`);
  // Link station gate with away gate and remove wait time
  if (theGateway) {
    theGateway.awaygate = [...world.instancesOf(AwayGateway)].find((G) => G.z === awayLevel.z) ?? null;
    theGateway.wait = world.time;
  }
}

// ---- explosion.dm ----

const BOMBS: Record<string, [number, number, number]> = { "Small Bomb": [1, 2, 3], "Medium Bomb": [2, 3, 4], "Big Bomb": [3, 5, 7] };

/** check_bomb_impacts(): how far a bomb here would reach, painted on the floor for ten seconds */
async function checkBombImpacts(p: Player) {
  if (!p.mob) return;
  const reactionary = (await prompts.alert(p.mob, "Use reactionary explosions?", "Check Bomb Impact", ["Yes", "No"])) === "Yes";
  const epicenter = p.mob?.getTurf();
  if (!epicenter) return;
  const choice = await prompts.choose(p.mob, "Bomb Size?", [...Object.keys(BOMBS), "Custom Bomb"]);
  if (!choice) return;
  let ranges = BOMBS[choice];
  if (!ranges) {
    const range = async (which: string) => (await prompts.num(p.mob!, "Check Bomb Impact", `${which} range (Tiles):`)) ?? 0;
    ranges = [await range("Devastation"), await range("Heavy impact"), await range("Light impact")];
  }
  const [dev, heavy, light] = ranges;
  const wipe = spiralRangeTurfs(Math.min(Math.max(dev, heavy, light), 127), epicenter);
  for (const T of wipe) {
    let dist = Math.hypot(T.x - epicenter.x, T.y - epicenter.y);
    if (reactionary) {
      // What stands on the tile itself is counted again for each step back to the middle
      const onTile = T.contents.reduce((n, O) => n + (O instanceof Obj ? O.getExplosionBlock() : 0), 0);
      let { x, y } = T;
      while (x !== epicenter.x || y !== epicenter.y) {
        x += Math.sign(epicenter.x - x);
        y += Math.sign(epicenter.y - y);
        const TT = world.turfAt(x, y, T.z);
        if (TT?.density) dist += TT.explosionBlock;
        dist += onTile;
      }
    }
    if (dist < dev) [T.color, T.maptext] = ["#ff0000", "Dev"];
    else if (dist < heavy) [T.color, T.maptext] = ["#ffff00", "Heavy"];
    else if (dist < light) [T.color, T.maptext] = ["#0000ff", "Light"];
  }
  globalProc.addTimer(() => {
    for (const T of wipe) [T.color, T.maptext] = [null, null];
  }, 10000);
}

addVerb({ name: "map_template_load", label: "Map template - Place", category: "Debug", rights: R_DEBUG, run: (p) => mapTemplatePlace(p) });
addVerb({ name: "map_template_upload", label: "Map Template - Upload", category: "Debug", rights: R_DEBUG, run: (p) => mapTemplateUpload(p) });
addVerb({ name: "check_bomb_impacts", label: "Check Bomb Impact", category: "Debug", rights: R_DEBUG, run: (p) => checkBombImpacts(p) });
addVerb({ name: "admin_away", label: "Load Away Mission", category: "Fun", rights: R_FUN, run: (p) => loadAwayMission(p) });
