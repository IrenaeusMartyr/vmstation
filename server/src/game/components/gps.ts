// GPS (datums/components/gps.dm, items/devices/gps.dm). Anything with a GPS component shows up on GPS units under its
// tag; a GPS unit lists every other tracking signal it can see, with distance and bearing on its own level, and can be
// switched off (invisible to others), renamed, set to manual updates or to its own level only. An EMP knocks it out
// for thirty seconds.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob, NODROP } from "../../engine/mob";
import { distance } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { TimerFlag } from "../../engine/datum";
import { dirTo, type Overlay } from "@vmstation/shared";
import { SSfastprocess } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { prompts } from "../input";
import { closeAllFor, openUI, type UIHost } from "../ui";
import { getAngle } from "../util";

/** uppertext(dir2text()) */
const DIR_NAMES: Record<number, string> = { 1: "NORTH", 2: "SOUTH", 4: "EAST", 8: "WEST", 5: "NORTHEAST", 9: "NORTHWEST", 6: "SOUTHEAST", 10: "SOUTHWEST" };

/** GLOB.GPS_list */
const gpsComponents = new Set<GpsComponent>();
/** GLOB.GPS_list, without the components of things since deleted (QDEL'd with their parent) */
export function gpsList(): GpsComponent[] {
  for (const G of gpsComponents) if (G.parent.destroyed) G.destroy();
  return [...gpsComponents];
}
const componentOf = new WeakMap<Atom, GpsComponent>();

/** /datum/component/gps: shows up on GPS units */
export class GpsComponent {
  gpstag: string;
  tracking = true;
  emped = false;
  constructor(readonly parent: Atom, gpstag = "COM0") {
    this.gpstag = gpstag;
    gpsComponents.add(this);
    componentOf.set(parent, this);
  }
  destroy() {
    gpsComponents.delete(this);
    if (componentOf.get(this.parent) === this) componentOf.delete(this.parent);
  }
}

/** AddComponent(/datum/component/gps, tag) */
export function addGpsComponent(parent: Atom, gpstag: string) {
  componentOf.get(parent)?.destroy();
  return new GpsComponent(parent, gpstag);
}
export function removeGpsComponent(parent: Atom) {
  componentOf.get(parent)?.destroy();
}
export function gpsComponentOf(parent: Atom) {
  return componentOf.get(parent) ?? null;
}

/** /datum/component/gps/item: only these open the window */
export class GpsItemComponent extends GpsComponent {
  /** Automatic updating of the GPS list; can be set to manual */
  updating = true;
  /** If disabled, only GPS signals of the same Z level are shown */
  globalMode = true;
  private readonly working: Overlay;
  private readonly empOverlay: Overlay;

  constructor(override readonly parent: GPS, gpstag = "COM0") {
    super(parent, gpstag);
    this.working = { icon: parent.icon, state: "working" };
    this.empOverlay = { icon: parent.icon, state: "emp" };
    parent.addOverlay(this.working);
    parent.name = `${initial(parent.type, "name")} (${this.gpstag})`;
  }

  onEmpAct() {
    this.emped = true;
    this.parent.cutOverlay(this.working);
    this.parent.addOverlay(this.empOverlay);
    // If a new EMP happens, remove the old timer so it doesn't reactivate early
    this.parent.addTimer(() => this.reboot(), 300, TimerFlag.Unique | TimerFlag.Override, "gps_reboot");
    closeAllFor(this.parent);
  }

  /** reboot(): back on after the EMP */
  reboot() {
    this.emped = false;
    this.parent.cutOverlay(this.empOverlay);
    this.parent.addOverlay(this.working);
  }

  toggletracking(user: Mob) {
    // User not valid to use gps
    if (!(user instanceof Living) || !user.canUseTopic(this.parent, true)) return;
    if (this.emped) return user.toChat("It's busted!");
    if (this.tracking) {
      this.parent.cutOverlay(this.working);
      user.toChat(`${escapeHtml(this.parent.name)} is no longer tracking, or visible to other GPS devices.`);
      this.tracking = false;
    } else {
      this.parent.addOverlay(this.working);
      user.toChat(`${escapeHtml(this.parent.name)} is now tracking, and visible to other GPS devices.`);
      this.tracking = true;
    }
  }

  uiData() {
    const data: Record<string, unknown> = { power: this.tracking, tag: this.gpstag, updating: this.updating, globalmode: this.globalMode };
    // Do not bother scanning if the GPS is off or EMPed
    if (!this.tracking || this.emped) return data;
    const curr = this.parent.getTurf();
    if (!curr) return data;
    data.current = `${curr.area.name} (${curr.x}, ${curr.y}, ${curr.z})`;
    const signals: Record<string, unknown>[] = [];
    for (const G of gpsList()) {
      if (G.emped || !G.tracking || G === this) continue;
      const pos = G.parent.getTurf();
      if (!pos || (!this.globalMode && pos.z !== curr.z)) continue;
      const signal: Record<string, unknown> = { entrytag: G.gpstag, area: pos.area.name, coord: `${pos.x}, ${pos.y}, ${pos.z}` };
      // Distance and direction for the same z-level only
      if (pos.z === curr.z) signalBearing(signal, curr, pos);
      signals.push(signal);
    }
    data.signals = signals;
    return data;
  }

  async uiAct(user: Mob, action: string) {
    switch (action) {
      case "rename": {
        const a = await prompts.text(user, this.parent.name, "Please enter desired tag.", 1024, this.gpstag);
        if (a === null) return false;
        this.gpstag = escapeHtml(a).slice(0, 19);
        this.parent.name = `global positioning system (${this.gpstag})`;
        return true;
      }
      case "power":
        this.toggletracking(user);
        return true;
      case "updating":
        this.updating = !this.updating;
        return true;
      case "globalmode":
        this.globalMode = !this.globalMode;
        return true;
    }
    return false;
  }
}

/** Distance, bearing and compass direction between two turfs on one level */
function signalBearing(signal: Record<string, unknown>, curr: Turf, pos: Turf) {
  signal.dist = Math.max(distance(curr, pos), 0);
  signal.degrees = Math.round(getAngle(curr, pos));
  const direction = DIR_NAMES[dirTo(curr.x, curr.y, pos.x, pos.y)];
  if (!direction) {
    signal.direction = "CENTER";
    signal.degrees = "N/A";
  } else signal.direction = direction;
}

/** /obj/item/gps */
export class GPS extends Item implements UIHost {
  override type = "/obj/item/gps";
  gpstag = "COM0";
  gps!: GpsItemComponent;
  uiKind = "gps";

  override initialize() {
    super.initialize();
    this.gps = new GpsItemComponent(this, this.gpstag);
  }
  override destroy() {
    this.gps?.destroy();
    super.destroy();
  }

  uiTitle() {
    return "Global Positioning System";
  }
  get uiSize(): [number, number] {
    // Variable window height, depending on how many GPS units there are to show
    return [600, 300 + gpsList().length * 20];
  }
  /** ui.set_autoupdate(updating) */
  uiAutoUpdate() {
    return this.gps.updating;
  }
  uiData() {
    return this.gps.uiData();
  }
  uiAct(user: Mob, action: string) {
    return this.gps.uiAct(user, action);
  }

  override attackSelf(user: Mob) {
    if (this.gps.emped) return user.toChat(`${escapeHtml(this.name)} fizzles weakly.`);
    openUI(user, this);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Alt-click to switch it ${this.gps.tracking ? "off" : "on"}.</span>`);
    return out;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.gps.onEmpAct();
  }
  override altClick(user: Mob) {
    this.gps.toggletracking(user);
    return true;
  }
}

/** /obj/item/gps/cyborg: stuck in the module */
export class CyborgGPS extends GPS {
  override type = "/obj/item/gps/cyborg";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
}

/** /obj/item/gps/visible_debug: leaves the coordinates on every turf it passes over */
export class VisibleDebugGPS extends GPS {
  override type = "/obj/item/gps/visible_debug";
  tagged: Turf[] = [];
  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
  }
  process() {
    const T = this.getTurf();
    if (!T) return;
    // RANDOM_COLOUR
    T.color = `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0")}`;
    T.maptext = `${T.x},${T.y},${T.z}`;
    if (!this.tagged.includes(T)) this.tagged.push(T);
    T.changed();
  }
  clear() {
    while (this.tagged.length) {
      const T = this.tagged.pop()!;
      T.color = (initial<string>(T.type, "color") as string | undefined) ?? null;
      T.maptext = "";
      T.changed();
    }
  }
  override destroy() {
    this.clear();
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
}

registerType("/obj/item/gps", GPS);
registerType("/obj/item/gps/cyborg", CyborgGPS);
registerType("/obj/item/gps/visible_debug", VisibleDebugGPS);
void world;
