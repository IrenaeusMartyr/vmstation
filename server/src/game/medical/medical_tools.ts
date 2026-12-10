// Medical odds and ends from the original that had no behaviour yet:
//  - the handheld crew monitor (sensor_device.dm): the crew monitoring console in your pocket
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { crewMonitorData } from "../machinery/consoles";
import { openUI, type UIHost } from "../ui";

export class SensorDevice extends Item implements UIHost {
  override type = "/obj/item/sensor_device";
  uiKind = "crewmonitor";
  uiSize: [number, number] = [520, 520];
  uiData() {
    return crewMonitorData();
  }
  uiAct() {
    return false;
  }
  uiCanUse(user: Mob) {
    return user.holds(this) && !user.incapacitated();
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
}

registerType("/obj/item/sensor_device", SensorDevice);
