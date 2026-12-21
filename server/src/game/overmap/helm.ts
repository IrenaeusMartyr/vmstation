// The helm of an advanced shuttle (a departure, docs/2026-12-20-space.md), after Baystation12's helm console: the
// overmap, the ship's speed and heading, a burn in any of eight directions, the brake, the autopilot, and, stopped
// over a sector, its docks. It is a navigation computer too, so it designates landing spots of its own anywhere on
// the sector's levels its turfs allow. Each advanced shuttle's own console is swapped for one as it becomes a ship.
import { NORTH, SOUTH, EAST, WEST, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { ShuttleDocker } from "../shuttle/docker";
import { ShuttleConsole } from "../shuttle/console";
import { DockStatus, ShuttleMode, docks, type Shuttle } from "../shuttle/shuttle";
import { SSshuttle } from "../shuttle/emergency";
import { openUI, type UIHost } from "../ui";
import { warn } from "../../log";
import {
  OVERMAP_SIZE, sectors, ships, overmapHooks, shipOf, inSpace, speedOf, maxSpeed, engineCount, currentSector, canApproach, docksFor, launch, burn,
  brake, dock, setAutopilot, dirName, bearing, launchCost, courseCost, LOW_FUEL, type OvermapShip, type Sector,
} from "./overmap";
import { BURN_FUEL, DOCK_FUEL, fuelOf, readyThrusters } from "./engines";
import { spaceScreen } from "./sprites";
import { rand } from "../util";

export const HELM = "/obj/machinery/computer/camera_advanced/shuttle_docker/helm";
defineType(HELM, "/obj/machinery/computer/camera_advanced/shuttle_docker", {
  name: "helm control console",
  desc: "Flies a ship across the sector: engines, heading, autopilot and docking, and a landing designator.",
  iconScreen: "shuttle",
  iconKeyboard: "tech_key",
  lightColor: "#7DE1E1",
  viewRange: 12,
});

/** What a helm lands on: the navigation computer's turfs and the planets' ground */
const LANDING_TURFS = [
  "/turf/open/space", "/turf/open/floor/plating", "/turf/open/lava", "/turf/open/floor/grass", "/turf/open/floor/planetary", "/turf/open/water/planetary",
];

/** One sector or ship drawn in a cell of the overmap */
interface Mark {
  x: number;
  y: number;
  symbol: string;
  color: string;
  title: string;
  bold?: boolean;
}

/** The overmap as a table: charted sectors, and the ships the viewer can see */
export function overmapTable(marks: Mark[], cell = 22): string {
  const at = new Map<string, Mark[]>();
  for (const m of marks) {
    const k = `${Math.round(m.x)},${Math.round(m.y)}`;
    at.set(k, [...(at.get(k) ?? []), m]);
  }
  let html = `<table style='border-collapse:collapse;background:#05070f;margin:4px auto'>`;
  for (let y = OVERMAP_SIZE - 1; y >= 0; y--) {
    html += "<tr>";
    for (let x = 0; x < OVERMAP_SIZE; x++) {
      const here = at.get(`${x},${y}`) ?? [];
      const title = here.map((m) => m.title).join(", ");
      const inner = here.slice(0, 2).map((m) => `<span style='color:${m.color};${m.bold ? "font-weight:bold;" : ""}'>${m.symbol}</span>`).join("");
      html += `<td title='${e(title)}' style='width:${cell}px;height:${cell}px;border:1px solid #1b2a44;text-align:center;font-size:13px;line-height:${cell}px;padding:0'>${inner}</td>`;
    }
    html += "</tr>";
  }
  return `${html}</table>`;
}

export function sectorMark(s: Sector): Mark {
  return { x: s.x, y: s.y, symbol: s.symbol, color: s.color, title: s.name };
}

/** Ships a sensor at (x, y) sees: within range, and not hiding */
export function shipMarks(viewer: OvermapShip | null, x: number, y: number, range: number): Mark[] {
  const out: Mark[] = [];
  for (const S of ships.values()) {
    if (S === viewer) continue;
    if (S.stealth || Math.hypot(S.x - x, S.y - y) > range) continue;
    out.push({ x: S.x, y: S.y, symbol: "&#9650;", color: "#e0e070", title: S.shuttle.name });
  }
  return out;
}

/** What the frontier's helm shows and does instead (frontier/helm.ts) */
export const helmHooks = {
  data: null as null | ((S: OvermapShip) => object | null),
  act: null as null | ((S: OvermapShip, helm: Helm, user: Mob, action: string, params: Record<string, unknown>) => boolean | null),
};

const ARROWS: [number, string][][] = [
  [[NORTHWEST, "&#8662;"], [NORTH, "&#8657;"], [NORTHEAST, "&#8663;"]],
  [[WEST, "&#8656;"], [0, "Brake"], [EAST, "&#8658;"]],
  [[SOUTHWEST, "&#8665;"], [SOUTH, "&#8659;"], [SOUTHEAST, "&#8664;"]],
];

const link = (act: string, label: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;

/** /obj/machinery/computer/ship/helm */
export class Helm extends ShuttleDocker implements UIHost {
  /** Its own screen: stars, a world off the bow and the course laid in */
  protected override screenOverlays() {
    return this.stat & BROKEN ? super.screenOverlays() : spaceScreen("helm");
  }
  override type = HELM;
  uiKind = "browse";
  uiSize: [number, number] = [520, 700];
  /** The docks its shuttle's own console listed */
  possibleDestinations = "";
  /** The sector the landing designator was last opened on: a new one starts it afresh */
  private eyeSector: string | null = null;

  override initialize() {
    super.initialize();
    this.landingTurfs = [...LANDING_TURFS];
    if (helmHooks.data) {
      this.uiKind = "ship_helm";
      this.uiSize = [900, 660];
    }
  }

  ship(): OvermapShip | null {
    return shipOf(this.shuttle());
  }

  shuttle(): Shuttle | null {
    return SSshuttle.getShuttle(this.shuttleId);
  }

  uiTitle() {
    return this.shuttle()?.name ?? "helm";
  }

  /** The window, not the designator: that's a link in it */
  override attackHand(user: Mob): boolean {
    if (this.stat & (NOPOWER | BROKEN)) return true;
    if (this.jammed) return user.toChat("<span class='warning'>The Syndicate is jamming the console!</span>"), true;
    if (!this.canInteract(user)) return false;
    return openUI(user, this);
  }

  override attackRobot(user: Mob): boolean {
    return this.attackHand(user);
  }

  uiData() {
    const S = this.ship();
    const sh = S?.shuttle;
    if (S && helmHooks.data) {
      const data = helmHooks.data(S);
      if (data) return data;
    }
    if (!S || !sh) return { html: "<center><b>Warning: Shuttle connection severed!</b></center>" };
    const here = currentSector(S);
    const flying = inSpace(S);
    let dat = `<h3 style='margin:2px 0'>${e(sh.name)}</h3>`;
    const engines = engineCount(S);
    const docked = !flying && sh.currentDock ? docks.get(sh.currentDock) : null;
    let where: string;
    if (!flying) where = `Docked at ${e(docked?.name ?? "an unknown place")}${here ? ` (${e(here.name)})` : ""}`;
    else if (sh.destination) where = `Docking at ${e(docks.get(sh.destination)?.name ?? sh.destination)}`;
    else where = here && Math.hypot(S.x - here.x, S.y - here.y) < 0.5 ? `Over ${e(here.name)}` : "Open space";
    dat += `<b>Position:</b> ${S.x.toFixed(1)}, ${S.y.toFixed(1)}. ${where}<br>`;
    if (sh.mode === ShuttleMode.Igniting) dat += "<b>Engines igniting...</b><br>";
    dat += `<b>Speed:</b> ${(speedOf(S) * 10).toFixed(2)} of ${(maxSpeed(S) * 10).toFixed(2)} sectors a minute &mdash; <b>Heading:</b> ${dirName(S.heading)}<br>`;
    // The engines and what they have to burn
    const { fuel, capacity } = fuelOf(sh);
    const ready = readyThrusters(sh).length;
    const part = capacity ? fuel / capacity : 0;
    const colour = part < LOW_FUEL ? "#ff5050" : part < 0.4 ? "#e0c040" : "#60d070";
    dat += `<b>Thrusters:</b> ${ready} of ${engines} fed &mdash; <b>Plasma:</b> <span style='color:${colour}'>${Math.round(fuel)} of ${Math.round(capacity)} mol (${Math.round(part * 100)}%)</span><br>`;
    dat += `<div style='background:#101828;border:1px solid #1b2a44;height:8px;margin:2px 0'><div style='background:${colour};height:8px;width:${Math.round(Math.min(1, part) * 100)}%'></div></div>`;
    if (!engines) dat += "<span style='color:#ff5050'>No working engines: a thruster needs an engine heater beside it.</span><br>";
    else if (!flying) dat += `<span style='color:#888'>Lifting off from here burns ${launchCost(S) * engines} mol; a second of full thrust ${BURN_FUEL * engines}; setting down ${DOCK_FUEL * engines}. Coasting is free.</span><br>`;
    if (S.towed) dat += "<b style='color:#e0c040'>Under tow.</b><br>";
    if (S.autopilot) dat += `<b>Autopilot:</b> ${e(sectors.get(S.autopilot.sector)?.name ?? "?")}${S.autopilot.dock ? `, then ${e(docks.get(S.autopilot.dock)?.name ?? S.autopilot.dock)}` : ""} ${link("autopilot_off", "[Disengage]")}<br>`;
    if (S.status) dat += `<i>${e(S.status)}</i><br>`;
    const marks = [...[...sectors.values()].filter((s) => s.known).map(sectorMark), ...shipMarks(S, S.x, S.y, 4), { x: S.x, y: S.y, symbol: "&#9650;", color: "#60ff80", title: `${sh.name} (you)`, bold: true }];
    dat += overmapTable(marks);
    if (!flying) {
      dat += sh.mode === ShuttleMode.Idle ? `<p style='text-align:center'>${link("launch", "<b>[Launch]</b>")}</p>` : "";
    } else if (!sh.destination) {
      dat += "<table style='margin:0 auto'>";
      for (const row of ARROWS) dat += `<tr>${row.map(([d, label]) => `<td style='text-align:center;padding:2px 6px'>${d ? link("burn", label, { dir: d }) : link("brake", label)}</td>`).join("")}</tr>`;
      dat += "</table>";
    }
    // Where to go
    const known = [...sectors.values()].filter((s) => s.known && s !== here);
    if (known.length && sh.mode !== ShuttleMode.Igniting && !sh.destination) {
      dat += "<b>Autopilot to:</b><br>";
      dat += known.map((s) => `${link("autopilot", e(s.name), { sector: s.id })} <span style='color:#888'>(${bearing(S.x, S.y, s.x, s.y)}, about ${Math.ceil(courseCost(S, s) * engines)} mol)</span>`).join("<br>");
      dat += "<br>";
    }
    // What's here
    if (here && canApproach(S) && !sh.destination && sh.mode !== ShuttleMode.Igniting) {
      dat += `<hr><b>${e(here.name)}</b><br>`;
      const ds = docksFor(S, here).filter((D) => D.mapId !== sh.currentDock);
      for (const D of ds) dat += `${link("dock", `Dock at ${e(D.name)}`, { dock: String(D.mapId) })}<br>`;
      if (!ds.length) dat += "<i>No free docks this ship fits.</i><br>";
      if (here.levels.length && here.kind !== "void") dat += `${link("designate", "Designate a landing spot")}<br>`;
    } else if (flying && !sh.destination && here) dat += `<hr><i>Stop over ${e(here.name)} to dock or land.</i>`;
    return { html: dat };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (action === "mach_close") return false;
    const S = this.ship();
    if (!S) return false;
    if (!this.allowed(user)) {
      user.toChat("<span class='danger'>Access denied.</span>");
      return false;
    }
    // A key that did something clicks; one that was refused buzzes
    const key = (ok: boolean) => this.playSound(ok ? `sound/machines/terminal_button0${rand(1, 8)}.ogg` : "sound/machines/buzz-sigh.ogg", ok ? 35 : 30, ok);
    if (S.towed && action !== "designate") {
      key(false);
      S.status = "Under tow: the helm is locked until the tug lets go.";
      return true;
    }
    const dealt = helmHooks.act?.(S, this, user, action, params);
    if (dealt !== null && dealt !== undefined) {
      key(dealt);
      return true;
    }
    switch (action) {
      case "launch": {
        const ok = launch(S, user);
        if (ok) this.say("Engines igniting. Please stand away from the doors.");
        key(ok);
        return true;
      }
      case "burn":
        key(burn(S, Number(params.dir)));
        return true;
      case "brake":
        key(brake(S));
        return true;
      case "autopilot": {
        const sector = sectors.get(String(params.sector));
        if (!sector?.known) return false;
        const ok = setAutopilot(S, sector.id, null, user);
        if (ok) this.playSound("sound/machines/terminal_prompt_confirm.ogg", 35);
        else key(false);
        return true;
      }
      case "autopilot_off":
        S.autopilot = null;
        S.status = "Autopilot disengaged.";
        key(true);
        return true;
      case "dock": {
        const ok = dock(S, String(params.dock), user);
        if (ok) this.say("Docking procedures initiated.");
        key(ok);
        return true;
      }
      case "designate":
        key(true);
        this.openDesignator(user, S);
        return true;
    }
    return false;
  }

  /** The navigation computer's eye, on the levels of the sector it's over or docked in */
  private openDesignator(user: Mob, S: OvermapShip) {
    const here = currentSector(S);
    if (!here || !canApproach(S)) return;
    this.zLock = [...here.levels];
    // Its docks there are places to jump the eye to
    for (const [id, D] of docks) if (here.levels.includes(D.z) && D.mapId !== S.shuttle.currentDock) this.jumpPorts.add(id);
    if (this.eyeSector !== here.id && this.eyeobj) this.eyeobj.eyeInitialized = false;
    this.eyeSector = here.id;
    super.attackHand(user);
  }

  /** A landing spot designated: the helm offers it as a dock at once */
  override async placeLandingSpot() {
    const placed = await super.placeLandingSpot();
    const S = this.ship();
    if (placed && S) S.status = "Landing spot designated: it is in the sector's docks.";
    return placed;
  }
}
registerType(HELM, Helm);

/** A shuttle becoming a ship: its own console aboard becomes the helm, and a navigation computer aboard goes into it */
function fitHelm(S: OvermapShip) {
  const sh = S.shuttle;
  const aboard = sh.turfs().flatMap((t) => [...t.contents]);
  if (aboard.some((a) => a instanceof Helm && a.shuttleId === sh.id)) return;
  const consoles = aboard.filter((a): a is ShuttleConsole => a instanceof ShuttleConsole && a.shuttleId === sh.id);
  const dockers = aboard.filter((a): a is ShuttleDocker => a instanceof ShuttleDocker && !(a instanceof Helm) && a.shuttleId === sh.id);
  const spot = consoles[0] ?? dockers[0];
  if (!spot?.loc) return warn(`overmap: ${sh.id} has no console aboard for a helm`);
  const nav = dockers[0];
  const helm = world.spawn<Helm>(HELM, spot.loc, { dir: spot.dir, pixelX: spot.pixelX, pixelY: spot.pixelY });
  helm.shuttleId = sh.id;
  helm.possibleDestinations = consoles.map((c) => c.possibleDestinations).find(Boolean) ?? "";
  helm.shuttlePortId = nav?.shuttlePortId || `${sh.id}_custom`;
  helm.shuttlePortName = nav?.shuttlePortName ?? "custom location";
  if (nav) {
    [helm.xOffset, helm.yOffset, helm.viewRange, helm.designateTime, helm.seeHidden] = [nav.xOffset, nav.yOffset, nav.viewRange, nav.designateTime, nav.seeHidden];
    for (const id of nav.jumpPorts) helm.jumpPorts.add(id);
  }
  if (consoles[0]) consoles[0].qdel();
  for (const D of dockers) D.qdel();
}
overmapHooks.fitHelm = fitHelm;

/** The helm says it aloud, with its sound, for whoever is aboard */
overmapHooks.announce = (S, message, sound) => {
  const helm = [...world.instancesOf(Helm)].find((H) => H.shuttleId === S.shuttle.id && !H.destroyed && !(H.stat & (NOPOWER | BROKEN)));
  if (!helm) return;
  if (sound) helm.playSound(sound, 50);
  helm.say(message);
};

/** The docks a ship's consoles list, its helm's among them */
overmapHooks.destinations = (sh: Shuttle) => {
  const out = new Set<string>();
  const add = (list: string) => list.split(";").forEach((id) => id && out.add(id));
  for (const C of world.instancesOf(ShuttleConsole)) if (C.shuttleId === sh.id) add(C.possibleDestinations);
  for (const H of world.instancesOf(Helm)) if (H.shuttleId === sh.id) add(H.possibleDestinations);
  return [...out];
};

/** A dock a ship can take only if it fits there */
export function fits(sh: Shuttle, dockId: string) {
  const s = sh.canDock(dockId);
  return s === DockStatus.CanDock || s === DockStatus.AlreadyDocked;
}
