// Keycard authentication devices: two heads, two devices, two swipes. One picks red alert or emergency maint
// access, someone at another device confirms within 2 seconds. Ported from security_levels/keycard_authentication.dm
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { openUI, updateUIs, type UIHost } from "../ui";
import { security, setSecurityLevel, minorAnnounce, messageAdmins, SEC_LEVELS } from "../announce";
import { Airlock } from "./airlock";
import { deadchatBroadcast, deadchatName } from "../speech";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";
import { getAreaName } from "../util";

export enum KeycardEvent {
  RedAlert = "Red Alert",
  EmergencyMaint = "Emergency Maintenance Access",
  BsaUnlock = "Bluespace Artillery Unlock",
}
export const keycardState = { emergencyAccess: false, bsaUnlock: false };

const devices = new Set<KeycardAuth>();

export class KeycardAuth extends Machinery implements UIHost {
  override type = "/obj/machinery/keycard_auth";
  event: KeycardEvent | null = null;
  /** The device that asked for confirmation (when we're lit up) */
  eventSource: KeycardAuth | null = null;
  triggerer: Mob | null = null;
  waiting = false;
  uiKind = "keycard";
  uiSize: [number, number] = [375, 170];
  override initialize() {
    super.initialize();
    devices.add(this);
  }
  override qdel() {
    devices.delete(this);
    super.qdel();
  }
  override attackHand(user: Mob) {
    if (user.isType("/mob/living/simple_animal")) return user.toChat("<span class='warning'>You are too primitive to use this device!</span>"), true;
    openUI(user, this);
    return true;
  }
  uiData() {
    return {
      waiting: this.waiting,
      authRequired: this.eventSource?.event ?? null,
      redAlert: SEC_LEVELS.indexOf(security.level) >= SEC_LEVELS.indexOf("red"),
      emergencyMaint: keycardState.emergencyAccess,
      bsaUnlock: keycardState.bsaUnlock,
    };
  }
  uiAct(user: Mob, action: string) {
    if (this.waiting || !this.allowed(user)) return false;
    switch (action) {
      case "red_alert":
        if (!this.eventSource) this.sendEvent(KeycardEvent.RedAlert, user);
        return true;
      case "emergency_maint":
        if (!this.eventSource) this.sendEvent(KeycardEvent.EmergencyMaint, user);
        return true;
      case "bsa_unlock":
        if (!this.eventSource) this.sendEvent(KeycardEvent.BsaUnlock, user);
        return true;
      case "auth_swipe":
        if (this.eventSource) {
          this.eventSource.triggerEvent(user);
          this.eventSource = null;
        }
        return true;
    }
    return false;
  }
  sendEvent(e: KeycardEvent, user: Mob) {
    this.triggerer = user;
    this.event = e;
    this.waiting = true;
    for (const d of devices) if (d !== this && d.z === this.z) d.lightUp(this);
    this.addTimer(() => {
      this.triggerer = null;
      this.event = null;
      this.waiting = false;
      updateUIs(this);
    }, 2000);
  }
  lightUp(source: KeycardAuth) {
    this.iconState = "auth_on";
    this.eventSource = source;
    updateUIs(this);
    this.addTimer(() => {
      this.iconState = "auth_off";
      this.eventSource = null;
      updateUIs(this);
    }, 2000);
  }
  /** The second swipe landed: do the thing */
  triggerEvent(confirmer: Mob) {
    const e = this.event;
    const by = this.triggerer;
    if (!e || !by) return;
    log(LogCategory.Game, `${by.userkey} triggered and ${confirmer.userkey} confirmed event ${e}`);
    messageAdmins(`${by.userkey} triggered and ${confirmer.userkey} confirmed event ${e}`);
    deadchatBroadcast(` triggered ${e} at ${deadchatName(getAreaName(by))}.`, deadchatName(by.name), { follow: by });
    deadchatBroadcast(` confirmed ${e} at ${deadchatName(getAreaName(confirmer))}.`, deadchatName(confirmer.name), { follow: confirmer });
    if (e === KeycardEvent.RedAlert) setSecurityLevel("red");
    else if (e === KeycardEvent.EmergencyMaint) makeMaintAllAccess();
    else if (e === KeycardEvent.BsaUnlock) {
      keycardState.bsaUnlock = !keycardState.bsaUnlock;
      minorAnnounce(`Bluespace Artillery firing protocols have been ${keycardState.bsaUnlock ? "unlocked" : "locked"}`, "Weapons Systems Update:");
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "keycard_auths", 1, ["bluespace artillery", keycardState.bsaUnlock ? "unlocked" : "locked"]);
    }
  }
}

function maintDoors() {
  return [...world.instancesOf(Airlock)].filter((a) => !!a.getTurf()?.area?.type.startsWith("/area/maintenance"));
}
export function makeMaintAllAccess() {
  for (const d of maintDoors()) {
    d.emergency = true;
    d.updateIcon();
  }
  minorAnnounce("Access restrictions on maintenance and external airlocks have been lifted.", "Attention! Station-wide emergency declared!");
  keycardState.emergencyAccess = true;
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "keycard_auths", 1, ["emergency maintenance access", "enabled"]);
}
export function revokeMaintAllAccess() {
  for (const d of maintDoors()) {
    d.emergency = false;
    d.updateIcon();
  }
  minorAnnounce("Access restrictions in maintenance areas have been restored.", "Attention! Station-wide emergency rescinded:");
  keycardState.emergencyAccess = false;
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "keycard_auths", 1, ["emergency maintenance access", "disabled"]);
}

registerType("/obj/machinery/keycard_auth", KeycardAuth);
