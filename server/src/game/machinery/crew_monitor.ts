// The crew monitor (game/machinery/computer/crew.dm): what the crew's suit sensors and monitoring nanites say about
// them, from the medbay console, the handheld monitor and the AI's button. The AI can track people from its list
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Under } from "../items/uniforms";
import { Human } from "../mobs/human";
import { AI, canTrack } from "../mobs/silicon";
import { monitored } from "../research/nanites";
import { openUI, type UIHost } from "../ui";
import { Computer } from "./computer";

/** SENSORS_UPDATE_PERIOD: how often the sensor data updates, in milliseconds */
const SENSORS_UPDATE_PERIOD = 10000;
const SENSOR_LIVING = 1;
const SENSOR_VITALS = 2;
const SENSOR_COORDS = 3;

/** Unknowns go after the civilians, and custom jobs at the end */
const UNKNOWN_JOB = 80;
const JOB_ORDER: Record<string, number> = {
  Captain: 0, "Head of Personnel": 50,
  "Head of Security": 10, Warden: 11, "Security Officer": 12, Detective: 13,
  "Chief Medical Officer": 20, Chemist: 21, Geneticist: 22, Virologist: 23, "Medical Doctor": 24,
  "Research Director": 30, Scientist: 31, Roboticist: 32,
  "Chief Engineer": 40, "Station Engineer": 41, "Atmospheric Technician": 42,
  Quartermaster: 51, "Shaft Miner": 52, "Cargo Technician": 53,
  Bartender: 61, Cook: 62, Botanist: 63, Curator: 64, Chaplain: 65, Clown: 66, Mime: 67, Janitor: 68, Lawyer: 69,
  Admiral: 200, "CentCom Commander": 210, Custodian: 211, "Medical Officer": 212, "Research Officer": 213,
  "Emergency Response Team Commander": 220, "Security Response Officer": 221, "Engineer Response Officer": 222, "Medical Response Officer": 223,
  Assistant: 999,
};

interface SensorReading {
  name: string;
  assignment: string;
  ijob: number | null;
  lifeStatus: boolean;
  /** Suffocation, toxin, burn and brute damage */
  vitals: [number, number, number, number] | null;
  area: string | null;
  canTrack: boolean;
}

const cache = new Map<number, { at: number; readings: SensorReading[] }>();

/** update_data(): the readings of a level, kept for ten seconds */
function sensorReadings(z: number): SensorReading[] {
  const last = cache.get(z);
  if (last && world.time <= last.at + SENSORS_UPDATE_PERIOD) return last.readings;
  const readings: SensorReading[] = [];
  for (const H of world.mobs) {
    const pos = H instanceof Human ? H.getTurf() : null;
    if (!(H instanceof Human) || pos?.z !== z) continue;
    const U = H.slots.w_uniform;
    const nanites = monitored.has(H);
    const mode = nanites ? SENSOR_COORDS : U instanceof Under && U.hasSensor > 0 ? U.sensorMode : 0;
    if (mode < SENSOR_LIVING) continue;
    const I = (H.slots.wear_id as (Item & { getId?(): { registeredName: string | null; assignment: string | null } | null }) | null)?.getId?.() ?? null;
    readings.push({
      name: I ? I.registeredName ?? "" : "Unknown",
      assignment: I?.assignment ?? "",
      ijob: I ? JOB_ORDER[I.assignment ?? ""] ?? null : UNKNOWN_JOB,
      lifeStatus: H.stat === Stat.Conscious,
      vitals: mode >= SENSOR_VITALS ? [H.getOxyLoss(), H.getToxLoss(), H.getFireLoss(), H.getBruteLoss()].map(Math.round) as [number, number, number, number] : null,
      area: mode >= SENSOR_COORDS ? pos.area.name : null,
      canTrack: canTrack(H, null),
    });
  }
  readings.sort((a, b) => (a.ijob ?? 0) - (b.ijob ?? 0));
  cache.set(z, { at: world.time, readings });
  return readings;
}

const WINDOW: Pick<UIHost, "uiKind" | "uiSize" | "uiTitle" | "uiData" | "uiAct"> = {
  uiKind: "crewmonitor",
  uiSize: [800, 600],
  uiTitle: () => "crew monitor",
  uiData: (user) => ({ sensors: sensorReadings(user.getTurf()?.z ?? user.z), linkAllowed: user instanceof AI }),
  uiAct: (user, action, params) => {
    if (action !== "select_person" || !(user instanceof AI)) return false;
    user.aiCameraTrackNamed(String(params.name ?? ""));
    return false;
  },
};

/** /obj/machinery/computer/crew */
class CrewMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/crew";
  uiKind = WINDOW.uiKind;
  uiSize = WINDOW.uiSize;
  uiTitle = WINDOW.uiTitle;
  uiData = WINDOW.uiData;
  uiAct = WINDOW.uiAct;
}

/** /obj/item/sensor_device: the handheld crew monitor */
class SensorDevice extends Item implements UIHost {
  override type = "/obj/item/sensor_device";
  uiKind = WINDOW.uiKind;
  uiSize = WINDOW.uiSize;
  uiTitle = WINDOW.uiTitle;
  uiData = WINDOW.uiData;
  uiAct = WINDOW.uiAct;
  uiCanUse(user: Mob) {
    return user.holds(this) && !user.incapacitated();
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
}

/** The AI's button: the AI itself is the window's host */
const aiMonitors = new WeakMap<AI, Atom & UIHost>();
world.events.on("showCrewMonitor", (ai: AI) => {
  let host = aiMonitors.get(ai);
  if (!host) {
    host = Object.assign(Object.create(ai) as AI, WINDOW, { uiWindowKey: "crew", uiCanUse: (user: Mob) => user === ai && !ai.incapacitated() });
    aiMonitors.set(ai, host);
  }
  openUI(ai, host);
});

registerType("/obj/machinery/computer/crew", CrewMonitor);
registerType("/obj/item/sensor_device", SensorDevice);
