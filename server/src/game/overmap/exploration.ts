// The exploration console on the station's bridge (a departure, docs/2026-12-20-space.md): the overmap as the
// station's sensors see it, a survey of each charted sector, a long-range scan that charts the nearest uncharted one,
// and the station's own ships with what plasma they have left, a button to call each home, and a tug for one that
// has run dry.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { spaceScreen } from "./sprites";
import { CARDINALS } from "@vmstation/shared";
import { Computer } from "../machinery/computer";
import { BROKEN } from "../machinery/machinery";
import { ShuttleConsole } from "../shuttle/console";
import { docks } from "../shuttle/shuttle";
import { LevelTrait } from "../levels";
import type { UIHost } from "../ui";
import { warn } from "../../log";
import { overmapTable, sectorMark, shipMarks } from "./helm";
import { ADVANCED_STATION_SHUTTLES, sectors, ships, inSpace, currentSector, docksFor, ownDestinations, setAutopilot, bearing, tow, type OvermapShip } from "./overmap";
import { fuelOf } from "./engines";
import { rand } from "../util";

export const EXPLORATION = "/obj/machinery/computer/exploration";
defineType("/obj/item/circuitboard/computer/exploration", "/obj/item/circuitboard/computer", { name: "Exploration Console (Computer Board)", iconState: "command", buildPath: { $type: EXPLORATION } });
defineType(EXPLORATION, "/obj/machinery/computer", {
  name: "exploration console",
  desc: "The station's long-range sensors: the sector, what's in it, and where the station's ships are.",
  iconScreen: "comm_monitor",
  iconKeyboard: "tech_key",
  lightColor: "#7DE1E1",
  circuit: { $type: "/obj/item/circuitboard/computer/exploration" },
});

/** How far the station's sensors see ships */
const SENSOR_RANGE = 5;
/** How long between long-range scans */
const SCAN_COOLDOWN = 1800;
/** How long the tug takes to be ready again after it's sent */
const TUG_COOLDOWN = 3000;
/** world.time the station's one tug is next free */
let tugReady = 0;

export class ExplorationConsole extends Computer implements UIHost {
  /** Its own screen: a sweep, and the four worlds it may find */
  protected override screenOverlays() {
    return this.stat & BROKEN ? super.screenOverlays() : spaceScreen("exploration");
  }
  override type = EXPLORATION;
  uiKind = "browse";
  uiSize: [number, number] = [520, 720];
  /** The sector whose survey is shown */
  surveying: string | null = null;
  nextScan = 0;
  lastScan = "";

  uiTitle() {
    return "Exploration";
  }

  private origin() {
    return sectors.get("station") ?? null;
  }

  uiData() {
    const home = this.origin();
    const ox = home?.x ?? 0;
    const oy = home?.y ?? 0;
    const known = [...sectors.values()].filter((s) => s.known);
    let dat = "<h3 style='margin:2px 0'>Sector Overview</h3>";
    dat += overmapTable([...known.map(sectorMark), ...shipMarks(null, ox, oy, SENSOR_RANGE)]);
    dat += "<b>Charted sectors</b><br>";
    for (const s of known) dat += `${s.survey ? `<a href='#' data-act='survey' data-p='${e(JSON.stringify({ sector: s.id }))}'>${e(s.name)}</a>` : e(s.name)} <span style='color:#888'>(${bearing(ox, oy, s.x, s.y)})</span><br>`;
    const S = this.surveying ? sectors.get(this.surveying) : null;
    if (S?.survey) dat += `<div style='border:1px solid #3a4a6a;padding:4px;margin:4px 0'><b>Survey: ${e(S.name)}</b><br><i>${e(S.desc)}</i><br>${S.survey().join("<br>")}</div>`;
    const uncharted = [...sectors.values()].filter((s) => !s.known && s.kind !== "void").length;
    const wait = Math.max(0, Math.ceil((this.nextScan - world.time) / 10));
    dat += `<br><b>Long-range scan:</b> ${uncharted ? `${uncharted} sector${uncharted === 1 ? "" : "s"} uncharted. ` : "Nothing left to chart. "}${wait ? `Recharging (${wait}s).` : uncharted ? "<a href='#' data-act='scan'>[Scan]</a>" : ""}<br>`;
    if (this.lastScan) dat += `<i>${e(this.lastScan)}</i><br>`;
    dat += "<hr><b>Station ships</b><br>";
    const own = [...ships.values()].filter((V) => ADVANCED_STATION_SHUTTLES.includes(V.shuttle.id));
    if (!own.length) dat += "<i>None.</i>";
    for (const V of own) {
      const { fuel, capacity } = fuelOf(V.shuttle);
      const part = capacity ? fuel / capacity : 0;
      const p = e(JSON.stringify({ ship: V.shuttle.id }));
      dat += `${e(V.shuttle.name)}: ${e(statusOf(V))} &mdash; <span style='color:${part < 0.15 ? "#ff5050" : part < 0.4 ? "#e0c040" : "#60d070"}'>plasma ${Math.round(part * 100)}%</span>`;
      if (V.towed) dat += " <i>(under tow)</i>";
      else if (homeDock(V) && !atHome(V)) dat += ` <a href='#' data-act='recall' data-p='${p}'>[Recall]</a> <a href='#' data-act='tug' data-p='${p}'>[Send tug]</a>`;
      dat += "<br>";
    }
    const tugWait = Math.max(0, Math.ceil((tugReady - world.time) / 10));
    dat += `<span style='color:#888'>The tug brings home a ship that can't fly, slowly. ${tugWait ? `It is refitting (${tugWait}s).` : "It is ready."}</span>`;
    return { html: dat };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.allowed(user)) {
      user.toChat("<span class='danger'>Access denied.</span>");
      return false;
    }
    const deny = () => this.playSound("sound/machines/buzz-sigh.ogg", 30);
    switch (action) {
      case "survey":
        this.surveying = String(params.sector);
        this.playSound(`sound/machines/terminal_button0${rand(1, 8)}.ogg`, 35, true);
        return true;
      case "scan":
        if (!this.longRangeScan()) deny();
        return true;
      case "recall": {
        const V = ships.get(String(params.ship));
        const dockId = V && homeDock(V);
        if (!V || !dockId || V.towed) return false;
        if (setAutopilot(V, "station", dockId, user)) {
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 35);
          this.say(`${V.shuttle.name} recalled to the station.`);
        } else {
          deny();
          this.say(`${V.shuttle.name} can't come: ${V.status}`);
        }
        return true;
      }
      case "tug": {
        const V = ships.get(String(params.ship));
        const dockId = V && homeDock(V);
        if (!V || !dockId || V.towed || !ADVANCED_STATION_SHUTTLES.includes(V.shuttle.id)) return false;
        if (world.time < tugReady) {
          deny();
          this.say("The tug is still refitting.");
          return true;
        }
        if (tow(V, "station", dockId)) {
          tugReady = world.time + TUG_COOLDOWN;
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 35);
          this.say(`Tug dispatched for ${V.shuttle.name}.`);
        } else deny();
        return true;
      }
    }
    return false;
  }

  /** Charts the nearest uncharted sector, the void last of all */
  longRangeScan() {
    if (world.time < this.nextScan) return false;
    const home = this.origin();
    if (!home) return false;
    const found = [...sectors.values()].filter((s) => !s.known).sort((a, b) => (a.kind === "void" ? 1 : 0) - (b.kind === "void" ? 1 : 0) || Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y))[0];
    this.nextScan = world.time + SCAN_COOLDOWN;
    if (!found) {
      this.lastScan = "The scan found nothing new.";
      this.playSound("sound/machines/scanbuzz.ogg", 40);
      return true;
    }
    found.known = true;
    this.lastScan = `Long-range scan complete: ${found.name}, ${bearing(home.x, home.y, found.x, found.y)}.`;
    this.playSound("sound/machines/ping.ogg", 50);
    this.say(`New sector charted: ${found.name}.`);
    return true;
  }
}
registerType(EXPLORATION, ExplorationConsole);

/** Where a ship is, as the console says it */
function statusOf(V: OvermapShip) {
  const sh = V.shuttle;
  if (!inSpace(V)) return `docked at ${docks.get(sh.currentDock ?? "")?.name ?? "an unknown place"}${currentSector(V) ? ` (${currentSector(V)!.name})` : ""}`;
  if (V.autopilot) return `in flight to ${sectors.get(V.autopilot.sector)?.name ?? "somewhere"}`;
  return `in space at ${V.x.toFixed(1)}, ${V.y.toFixed(1)}`;
}

/** The dock on the station a ship is called home to: the first of its own destinations there it fits */
function homeDock(V: OvermapShip): string | null {
  const station = sectors.get("station");
  if (!station) return null;
  const own = new Set(ownDestinations(V.shuttle));
  return docksFor(V, station).map((D) => String(D.mapId)).find((id) => own.has(id)) ?? null;
}
const atHome = (V: OvermapShip) => !inSpace(V) && currentSector(V)?.id === "station";

/** Each station's bridge gets one: in place of its mining shuttle console, or else beside one of its computers */
export function placeExplorationConsoles() {
  for (const lvl of world.levelsWithTrait(LevelTrait.Station)) {
    const onBridge = (t: Turf | null) => !!t && t.z === lvl.z && t.area.type.startsWith("/area/bridge");
    if ([...world.instancesOf(ExplorationConsole)].some((C) => onBridge(C.getTurf()))) continue;
    const mining = [...world.instancesOf(ShuttleConsole)].find((C) => onBridge(C.getTurf()) && C.shuttleId === "mining");
    if (mining?.loc) {
      world.spawn(EXPLORATION, mining.loc, { dir: mining.dir });
      mining.qdel();
      continue;
    }
    const computers = [...world.instancesOf(Computer)].filter((C) => onBridge(C.getTurf()));
    let placed = false;
    for (const C of computers) {
      const T = C.getTurf()!;
      for (const d of CARDINALS) {
        const N = T.getStep(d);
        // Beside it in a row, facing the same way, with room in front for whoever uses it
        if (!N || !onBridge(N) || N.density || N.contents.some((a) => a.density) || d === C.dir || d === (C.dir === 1 ? 2 : C.dir === 2 ? 1 : C.dir === 4 ? 8 : 4)) continue;
        const front = N.getStep(C.dir);
        if (!front || front.density) continue;
        world.spawn(EXPLORATION, N, { dir: C.dir });
        placed = true;
        break;
      }
      if (placed) break;
    }
    if (!placed) warn(`overmap: no room on ${lvl.name}'s bridge for an exploration console`);
  }
}
