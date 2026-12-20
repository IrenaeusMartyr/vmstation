// Airlocks, ported from game/machinery/doors/airlock.dm and datums/wires/airlock.dm: power that a cut or pulsed wire
// takes away for a minute and that comes back a second at a time, electrification, the AI's control and hacking back
// in, bolts, emergency access, safeties and speed, the security plating over the wires, door charges and pinned notes,
// welding, prying, the emag, and the AI's airlock window
import type { Rcd } from "../items/rcd";
import { RcdMode, type RcdVals } from "../rcd_defines";
import type { Overlay } from "@vmstation/shared";
import { EAST, NORTH, SOUTH, WEST, dirTo, turnDir } from "@vmstation/shared";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob, Intent, inRange } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { EMAGGED, NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { dmiPath } from "../../engine/iconpaths";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { type UIHost, openUI } from "../ui";
import { SSradio, Signal, RadioFrequency, RADIO_AIRLOCK, FREQ_ATMOS_ALARMS, RADIO_TO_AIRALARM } from "../radio_frequency";
import { addFingerprint, addHiddenprint } from "../forensics";
import { electrocuteMob } from "../power/power";
import { newStack } from "../items/items";
import { hallucinate } from "../hallucination";
import { keyName, timeStamp } from "../investigate";
import { distance } from "../../engine/movable";
import {
  Wires, attemptWireInteraction, isWireTool,
  WIRE_POWER1, WIRE_POWER2, WIRE_BACKUP1, WIRE_BACKUP2, WIRE_OPEN, WIRE_BOLTS, WIRE_IDSCAN, WIRE_AI, WIRE_SHOCK, WIRE_SAFETY, WIRE_TIMING, WIRE_LIGHT, WIRE_ZAP1, WIRE_ZAP2,
} from "../wires";
import { Door, airlocks, MACHINE_NOT_ELECTRIFIED, MACHINE_ELECTRIFIED_PERMANENT, MACHINE_DEFAULT_ELECTRIFY_TIME, OPEN_DOOR_LAYER, CLOSED_DOOR_LAYER } from "./doors";
import { NOPOWER, BROKEN } from "./machinery";
import { airUpdate } from "../atmos/air";

/** The airlock's drawn states */
enum AirlockState {
  Closed = 1,
  Closing,
  Open,
  Opening,
  Deny,
  Emag,
}

/** security_level: how well the wires are covered */
export enum AirlockSecurity {
  /** wires not secured */
  None = 0,
  /** a simple metal cover (welder) */
  Metal,
  /** sliced inner plating (crowbar), back to none */
  PlasteelInnerSliced,
  /** the outer plating removed, the second layer left (welder) */
  PlasteelInner,
  /** sliced outer plating (crowbar) */
  PlasteelOuterSliced,
  /** the first layer of plasteel (welder) */
  PlasteelOuter,
  /** fully secured, an electrified grille over the panel (wirecutters) */
  Plasteel,
}

/** AIRLOCK_INTEGRITY_N, and how much reinforcing multiplies it */
const AIRLOCK_INTEGRITY_N = 300;
const AIRLOCK_INTEGRITY_MULTIPLIER = 1.5;
/** damage deflection, normal and reinforced */
const AIRLOCK_DAMAGE_DEFLECTION_N = 21;
const AIRLOCK_DAMAGE_DEFLECTION_R = 30;
/** aiControlDisabled: 0 normal, 1 locked out, 2 overridden through the wire, -1 previously overridden */
enum AiControl {
  PreviouslyOverridden = -1,
  Normal = 0,
  LockedOut = 1,
  Overridden = 2,
}
/** The paintjobs the airlock painter offers: icon, overlays and the assembly it comes apart into */
const PAINTJOBS: Readonly<Record<string, readonly [string, string, string]>> = {
  Standard: ["icons/obj/doors/airlocks/station/public", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly"],
  Public: ["icons/obj/doors/airlocks/station2/glass", "icons/obj/doors/airlocks/station2/overlays", "/obj/structure/door_assembly/door_assembly_public"],
  Engineering: ["icons/obj/doors/airlocks/station/engineering", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_eng"],
  Atmospherics: ["icons/obj/doors/airlocks/station/atmos", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_atmo"],
  Security: ["icons/obj/doors/airlocks/station/security", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_sec"],
  Command: ["icons/obj/doors/airlocks/station/command", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_com"],
  Medical: ["icons/obj/doors/airlocks/station/medical", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_med"],
  Research: ["icons/obj/doors/airlocks/station/research", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_research"],
  Freezer: ["icons/obj/doors/airlocks/station/freezer", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_fre"],
  Science: ["icons/obj/doors/airlocks/station/science", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_science"],
  Virology: ["icons/obj/doors/airlocks/station/virology", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_viro"],
  Mining: ["icons/obj/doors/airlocks/station/mining", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_min"],
  Maintenance: ["icons/obj/doors/airlocks/station/maintenance", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_mai"],
  External: ["icons/obj/doors/airlocks/external/external", "icons/obj/doors/airlocks/external/overlays", "/obj/structure/door_assembly/door_assembly_ext"],
  "External Maintenance": ["icons/obj/doors/airlocks/station/maintenanceexternal", "icons/obj/doors/airlocks/station/overlays", "/obj/structure/door_assembly/door_assembly_extmai"],
};
/** Glass airlocks can't be painted as freezers */
const GLASS_PAINTJOBS = Object.keys(PAINTJOBS).filter((k) => k !== "Freezer");

const e = escapeHtml;
const isAdminGhost = (M: Mob | null) => !!M && M.isType("/mob/dead/observer") && M.hasUnlimitedAccess();

/** /datum/wires/airlock */
export class AirlockWires extends Wires {
  override holderType = "/obj/machinery/door/airlock";
  override properName = "Airlock";
  constructor(private readonly A: Airlock) {
    super(A, [WIRE_POWER1, WIRE_POWER2, WIRE_BACKUP1, WIRE_BACKUP2, WIRE_OPEN, WIRE_BOLTS, WIRE_IDSCAN, WIRE_AI, WIRE_SHOCK, WIRE_SAFETY, WIRE_TIMING, WIRE_LIGHT, WIRE_ZAP1, WIRE_ZAP2]);
    this.addDuds(2);
    this.setup();
  }

  /** interactable(): the electrified panel shocks anyone but a silicon; otherwise the panel must be open */
  override interactable(user: Mob) {
    const A = this.A;
    if (!(user instanceof Silicon) && A.isElectrified() && A.shock(user, 100)) return false;
    return A.panelOpen;
  }

  override getStatus() {
    const A = this.A;
    return [
      `The door bolts ${A.locked ? "have fallen!" : "look up."}`,
      `The test light is ${A.hasPower() ? "on" : "off"}.`,
      `The AI connection light is ${A.aiControlDisabled || A.emagged ? "off" : "on"}.`,
      `The check wiring light is ${A.safe ? "off" : "on"}.`,
      `The timer is powered ${A.autoclose ? "on" : "off"}.`,
      `The speed light is ${A.normalspeed ? "on" : "off"}.`,
      `The emergency light is ${A.emergency ? "on" : "off"}.`,
    ];
  }

  override onPulse(wire: string, user: Mob | null = null) {
    const A = this.A;
    switch (wire) {
      // pulse to lose power
      case WIRE_POWER1:
      case WIRE_POWER2:
        A.loseMainPower();
        break;
      // pulse to lose backup power
      case WIRE_BACKUP1:
      case WIRE_BACKUP2:
        A.loseBackupPower();
        break;
      // pulse to open the door (not emagged, and the ID wire cut or no access needed)
      case WIRE_OPEN:
        if (A.emagged) return;
        if (!A.requiresID() || A.checkAccess(null)) {
          if (A.density) void A.open();
          else void A.close();
        }
        break;
      // pulse to toggle the bolts (but only raise them with power)
      case WIRE_BOLTS:
        if (!A.locked) A.bolt();
        else if (A.hasPower()) A.unbolt();
        A.updateIcon();
        break;
      // pulse to turn off emergency access and flash the red lights
      case WIRE_IDSCAN:
        if (A.hasPower() && A.density) {
          void A.doAnimate("deny");
          if (A.emergency) {
            A.emergency = false;
            A.updateIcon();
          }
        }
        break;
      // pulse to block the AI for a second, by the same rules as cutting
      case WIRE_AI:
        if (A.aiControlDisabled === AiControl.Normal) A.aiControlDisabled = AiControl.LockedOut;
        else if (A.aiControlDisabled === AiControl.PreviouslyOverridden) A.aiControlDisabled = AiControl.Overridden;
        A.addTimer(() => {
          if (A.aiControlDisabled === AiControl.LockedOut) A.aiControlDisabled = AiControl.Normal;
          else if (A.aiControlDisabled === AiControl.Overridden) A.aiControlDisabled = AiControl.PreviouslyOverridden;
        }, 1000);
        break;
      // pulse to shock the door for thirty seconds
      case WIRE_SHOCK:
        if (!A.secondsElectrified) A.setElectrified(MACHINE_DEFAULT_ELECTRIFY_TIME, user);
        break;
      case WIRE_SAFETY:
        A.safe = !A.safe;
        if (!A.density) void A.close();
        break;
      case WIRE_TIMING:
        A.normalspeed = A.normalspeed ? 0 : 1;
        break;
      case WIRE_LIGHT:
        A.lights = !A.lights;
        A.updateIcon();
        break;
    }
  }

  override onCut(wire: string, mend: boolean, user: Mob | null = null) {
    const A = this.A;
    switch (wire) {
      // cut to lose power, mend both to get it back
      case WIRE_POWER1:
      case WIRE_POWER2:
        if (mend && !this.isCut(WIRE_POWER1) && !this.isCut(WIRE_POWER2)) A.regainMainPower();
        else A.loseMainPower();
        if (user) A.shock(user, 50);
        break;
      // cut to lose backup power, mend both to get it back
      case WIRE_BACKUP1:
      case WIRE_BACKUP2:
        if (mend && !this.isCut(WIRE_BACKUP1) && !this.isCut(WIRE_BACKUP2)) A.regainBackupPower();
        else A.loseBackupPower();
        if (user) A.shock(user, 50);
        break;
      // cut to drop the bolts; mending does nothing
      case WIRE_BOLTS:
        if (!mend) A.bolt();
        break;
      // cut to lock the AI out, mend to let it back in
      case WIRE_AI:
        if (mend) {
          if (A.aiControlDisabled === AiControl.LockedOut) A.aiControlDisabled = AiControl.Normal;
          else if (A.aiControlDisabled === AiControl.Overridden) A.aiControlDisabled = AiControl.PreviouslyOverridden;
        } else {
          if (A.aiControlDisabled === AiControl.Normal) A.aiControlDisabled = AiControl.LockedOut;
          else if (A.aiControlDisabled === AiControl.PreviouslyOverridden) A.aiControlDisabled = AiControl.Overridden;
        }
        break;
      // cut to shock the door, mend to stop it
      case WIRE_SHOCK:
        if (mend) {
          if (A.secondsElectrified) A.setElectrified(MACHINE_NOT_ELECTRIFIED, user);
        } else if (A.secondsElectrified !== MACHINE_ELECTRIFIED_PERMANENT) A.setElectrified(MACHINE_ELECTRIFIED_PERMANENT, user);
        break;
      // cut to disable the safeties, mend to restore them
      case WIRE_SAFETY:
        A.safe = mend;
        break;
      // cut to stop it closing by itself, mend to restore it
      case WIRE_TIMING:
        A.autoclose = mend;
        if (A.autoclose && !A.density) void A.close();
        break;
      // cut to turn off the lights, mend to restore them
      case WIRE_LIGHT:
        A.lights = mend;
        A.updateIcon();
        break;
      // ouch
      case WIRE_ZAP1:
      case WIRE_ZAP2:
        if (user) A.shock(user, 50);
        break;
    }
  }
}

/** /obj/machinery/door/airlock */
export class Airlock extends Door implements UIHost {
  override type = "/obj/machinery/door/airlock";
  override autoclose: boolean | number = true;
  override assemblytype: unknown = "/obj/structure/door_assembly";
  normalIntegrity = AIRLOCK_INTEGRITY_N;
  /** security_level */
  securityLevel = AirlockSecurity.None;
  aiControlDisabled = AiControl.Normal;
  /** hackProof: the AI can't hack back in */
  hackProof = false;
  /** seconds until the main and backup power come back */
  secondsMainPowerLost = 0;
  secondsBackupPowerLost = 0;
  spawnPowerRestoreRunning = false;
  /** lights: the bolt lights */
  lights = true;
  aiDisabledIdScanner = false;
  aiHacking = false;
  /** closeOtherId: cyclelinking for airlocks that aren't in line with their partner */
  closeOtherId: string | null = null;
  closeOther: Airlock | null = null;
  justzap = false;
  /** The airlock electronics it was built with */
  electronics: Item | null = null;
  /** shockCooldown: when it can next shock someone */
  shockCooldown = 0;
  /** charge: a door charge that goes off when it's next opened */
  charge: Item | null = null;
  /** note: a paper or photo pinned to it */
  note: Item | null = null;
  detonated = false;
  abandoned = false;
  doorOpen = "sound/machines/airlock.ogg";
  doorClose = "sound/machines/airlockclose.ogg";
  doorDeni = "sound/machines/deniedbeep.ogg";
  boltUp = "sound/machines/boltsup.ogg";
  boltDown = "sound/machines/boltsdown.ogg";
  noPower = "sound/machines/doorclick.ogg";
  /** previous_airlock: the assembly the mineral plating went on */
  previousAirlock: unknown = "/obj/structure/door_assembly";
  /** airlock_material: the filling, "glass" for glass airlocks */
  airlockMaterial: string | null = null;
  overlaysFile = "icons/obj/doors/airlocks/station/overlays";
  noteOverlayFile = "icons/obj/doors/airlocks/station/overlays";
  cyclelinkeddir = 0;
  cyclelinkedairlock: Airlock | null = null;
  shuttledocked = false;
  /** delayed_close_requested: it shuts as soon as it's done opening */
  delayedCloseRequested = false;
  /** air_tight: dense the moment it starts closing */
  airTight = false;
  pryingSoHard = false;
  wires: AirlockWires | null = null;
  /** The drawn state (update_icon's state) */
  private drawnState = AirlockState.Closed;
  /** id_tag: what door buttons and access controllers know it by */
  idTag = "";
  /** airlock_control.dm: an id_tag and frequency put it under radio control */
  frequency = 0;
  radioConnection: RadioFrequency | null = null;
  uiKind = "ai_airlock";
  uiSize: [number, number] = [550, 456];

  override initialize() {
    super.initialize();
    this.wires = new AirlockWires(this);
    if (this.frequency) this.setFrequency(this.frequency);
    if (this.closeOtherId !== null) this.addTimer(() => this.updateOtherId(), 500);
    if (this.glass) this.airlockMaterial = "glass";
    if (this.securityLevel > AirlockSecurity.Metal) {
      this.objIntegrity = this.normalIntegrity * AIRLOCK_INTEGRITY_MULTIPLIER;
      this.maxIntegrity = this.normalIntegrity * AIRLOCK_INTEGRITY_MULTIPLIER;
    } else {
      this.objIntegrity = this.normalIntegrity;
      this.maxIntegrity = this.normalIntegrity;
    }
    if (this.damageDeflection === AIRLOCK_DAMAGE_DEFLECTION_N && this.securityLevel > AirlockSecurity.Metal) this.damageDeflection = AIRLOCK_DAMAGE_DEFLECTION_R;
  }

  /** LateInitialize(): cyclelinking, and the abandoned maintenance doors' roll */
  lateInitialize() {
    if (this.cyclelinkeddir) this.cyclelinkairlock();
    if (this.abandoned) {
      const outcome = rand(1, 100);
      if (outcome <= 9) {
        const here = this.getTurf();
        if (here) {
          for (const T of world.turfsInRange(this, 2)) {
            if (!T.isType("/turf/closed")) continue;
            here.placeOnTop(T.type);
            this.qdel();
            return;
          }
          here.placeOnTop("/turf/closed/wall");
        }
        this.qdel();
        return;
      }
      if (outcome <= 11) {
        this.lights = false;
        this.locked = true;
      } else if (outcome <= 15) this.locked = true;
      else if (outcome <= 23) this.welded = true;
      else if (outcome <= 30) this.panelOpen = true;
    }
    this.updateIcon();
  }

  /** connect_to_shuttle(): a tagged airlock's tag gets the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    if (this.idTag) this.idTag = `${idnum}${this.idTag}`;
  }

  /** update_other_id() */
  updateOtherId() {
    for (const A of airlocks) {
      if (A instanceof Airlock && A.closeOtherId === this.closeOtherId && A !== this) {
        this.closeOther = A;
        break;
      }
    }
  }

  /** The airlocks on this tile and those around it */
  private airlocksAround(): Airlock[] {
    return [...world.turfsInRange(this, 1)].flatMap((t) => t.contents.filter((c): c is Airlock => c instanceof Airlock));
  }
  /** beforeShuttleMove(): it and the airlocks it was docked to shut before the shuttle leaves */
  override beforeShuttleMove() {
    super.beforeShuttleMove();
    for (const A of this.airlocksAround()) {
      A.shuttledocked = false;
      A.airTight = true;
      void A.close();
    }
  }
  /** afterShuttleMove(): next to an airlock of somewhere else, neither of them cycles */
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    const area = this.getTurf()?.area;
    for (const A of this.airlocksAround()) {
      if (A === this || A.getTurf()?.area === area) continue;
      this.shuttledocked = true;
      A.shuttledocked = true;
    }
  }
  /** The airlock it cycles with stays the same one */
  override shuttleRotate(rotation: number) {
    super.shuttleRotate(rotation);
    if (this.cyclelinkeddir) this.cyclelinkeddir = turnDir(this.cyclelinkeddir, rotation);
  }

  /** cyclelinkairlock(): walk in the link direction, up to a screen, for a door that points back */
  cyclelinkairlock() {
    if (this.cyclelinkedairlock) {
      this.cyclelinkedairlock.cyclelinkedairlock = null;
      this.cyclelinkedairlock = null;
    }
    if (!this.cyclelinkeddir) return;
    let limit = 7;
    let T = this.getTurf();
    let found: Airlock | null = null;
    do {
      T = T?.getStep(this.cyclelinkeddir) ?? null;
      found = (T?.contents.find((c): c is Airlock => c instanceof Airlock) ?? null);
      if (found && found.cyclelinkeddir !== dirTo(found.x, found.y, this.x, this.y)) found = null;
      limit--;
    } while (!found && limit);
    if (!found) {
      log(LogCategory.Game, `[mapping] ${this.name} at ${this.x},${this.y},${this.z} failed to find a valid airlock to cyclelink with!`);
      return;
    }
    found.cyclelinkedairlock = this;
    this.cyclelinkedairlock = found;
  }

  /** check_access_ntnet() */
  checkAccessNtnet(passkey: number[]) {
    return !this.requiresID() || this.checkAccessList(passkey);
  }

  /** ntnet_receive(): a door remote's packet */
  ntnetReceive(data: { data: string; dataSecondary: string; passkey: number[] }) {
    // powered, and accepting control packets
    if (!this.hasPower() || !this.canAIControl()) return;
    if (!this.checkAccessNtnet(data.passkey)) return;
    const command = data.data.toLowerCase();
    const value = data.dataSecondary.toLowerCase();
    switch (command) {
      case "open":
        if (value === "on" && !this.density) return;
        if (value === "off" && this.density) return;
        if (this.density) void this.open();
        else void this.close();
        break;
      case "bolt":
        if (value === "on" && this.locked) return;
        if (value === "off" && !this.locked) return;
        if (this.locked) this.unbolt();
        else this.bolt();
        break;
      case "emergency":
        if (value === "on" && this.emergency) return;
        if (value === "off" && !this.emergency) return;
        this.emergency = !this.emergency;
        this.updateIcon();
        break;
    }
  }

  override lock() {
    this.bolt();
  }

  /** bolt() */
  bolt() {
    if (this.locked) return;
    this.locked = true;
    this.playSound(this.boltDown, 30, false, 3);
    this.audibleMessage("<span class='italics'>You hear a click from the bottom of the door.</span>", 1);
    this.updateIcon();
  }

  override unlock() {
    this.unbolt();
  }

  /** unbolt() */
  unbolt() {
    if (!this.locked) return;
    this.locked = false;
    this.playSound(this.boltUp, 30, false, 3);
    this.audibleMessage("<span class='italics'>You hear a click from the bottom of the door.</span>", 1);
    this.updateIcon();
  }

  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    if (this.charge) {
      this.charge.qdel();
      this.charge = null;
    }
    this.electronics?.qdel();
    this.electronics = null;
    if (this.cyclelinkedairlock) {
      if (this.cyclelinkedairlock.cyclelinkedairlock === this) this.cyclelinkedairlock.cyclelinkedairlock = null;
      this.cyclelinkedairlock = null;
    }
    if (this.idTag) world.events.emit("airlockRemoved", this);
    this.note?.qdel();
    if (this.frequency) SSradio.removeObject(this, this.frequency);
    super.destroy();
  }

  override handleAtomDel(A: Atom) {
    if (A === this.note) {
      this.note = null;
      this.updateIcon();
    }
  }

  /** bumpopen(): electrified airlocks zap you when you bump them open */
  override bumpopen(user: Mob | null) {
    if (user && !(user instanceof Silicon)) {
      if (this.isElectrified()) {
        if (this.justzap) return;
        if (this.shock(user, 100)) {
          this.justzap = true;
          this.addTimer(() => void (this.justzap = false), 1000);
          return;
        }
      } else if (user instanceof Human && user.hallucination && prob(1) && !this.operating) {
        const G = user.slots.gloves as (Item & { siemensCoefficient?: number }) | null;
        // not insulated
        if (G && G.siemensCoefficient) {
          hallucinate(user, "shock");
          return;
        }
      }
    }
    const other = this.cyclelinkedairlock;
    if (other && !this.shuttledocked && !this.emergency && !other.shuttledocked && !other.emergency && this.allowed(user)) {
      if (other.operating) other.delayedCloseRequested = true;
      else other.addTimer(() => void other.close(), 200);
    }
    super.bumpopen(user);
  }

  /** isElectrified() */
  isElectrified() {
    return this.secondsElectrified !== MACHINE_NOT_ELECTRIFIED;
  }

  /** canAIControl() */
  canAIControl(_user: Atom | null = null) {
    return this.aiControlDisabled !== AiControl.LockedOut && !this.isAllPowerCut();
  }

  /** canAIHack() */
  canAIHack() {
    return this.aiControlDisabled === AiControl.LockedOut && !this.hackProof && !this.isAllPowerCut();
  }

  override hasPower() {
    return (!this.secondsMainPowerLost || !this.secondsBackupPowerLost) && !(this.stat & NOPOWER);
  }

  override requiresID() {
    return !(this.wires?.isCut(WIRE_IDSCAN) || this.aiDisabledIdScanner);
  }

  /** isAllPowerCut() */
  isAllPowerCut() {
    const W = this.wires;
    if (!W) return false;
    return (W.isCut(WIRE_POWER1) || W.isCut(WIRE_POWER2)) && (W.isCut(WIRE_BACKUP1) || W.isCut(WIRE_BACKUP2));
  }

  /** regainMainPower() */
  regainMainPower() {
    if (this.secondsMainPowerLost > 0) this.secondsMainPowerLost = 0;
    this.updateIcon();
  }

  /** handlePowerRestore(): a second at a time back, unless the wires are cut */
  private async handlePowerRestore() {
    let cont = true;
    while (cont) {
      await this.sleep(1000);
      if (this.destroyed) return;
      cont = false;
      if (this.secondsMainPowerLost > 0) {
        if (!this.wires?.isCut(WIRE_POWER1) && !this.wires?.isCut(WIRE_POWER2)) {
          this.secondsMainPowerLost -= 1;
          this.updateUsrDialog();
        }
        cont = true;
      }
      if (this.secondsBackupPowerLost > 0) {
        if (!this.wires?.isCut(WIRE_BACKUP1) && !this.wires?.isCut(WIRE_BACKUP2)) {
          this.secondsBackupPowerLost -= 1;
          this.updateUsrDialog();
        }
        cont = true;
      }
    }
    this.spawnPowerRestoreRunning = false;
    this.updateUsrDialog();
    this.updateIcon();
  }

  /** loseMainPower(): a minute without main power, and at least ten seconds without backup; each call starts
   *  another countdown, running or not */
  loseMainPower() {
    if (this.secondsMainPowerLost <= 0) {
      this.secondsMainPowerLost = 60;
      if (this.secondsBackupPowerLost < 10) this.secondsBackupPowerLost = 10;
    }
    if (!this.spawnPowerRestoreRunning) this.spawnPowerRestoreRunning = true;
    void this.handlePowerRestore();
    this.updateIcon();
  }

  /** loseBackupPower() */
  loseBackupPower() {
    if (this.secondsBackupPowerLost < 60) this.secondsBackupPowerLost = 60;
    if (!this.spawnPowerRestoreRunning) this.spawnPowerRestoreRunning = true;
    void this.handlePowerRestore();
    this.updateIcon();
  }

  /** regainBackupPower() */
  regainBackupPower() {
    if (this.secondsBackupPowerLost > 0) this.secondsBackupPowerLost = 0;
    this.updateIcon();
  }

  /** shock(): a chance of electrocuting them, if it has power and hasn't shocked anyone in the last second */
  shock(user: Mob, prb: number): boolean {
    if (!this.hasPower()) return false;
    if (this.shockCooldown > world.time) return false;
    if (!prob(prb)) return false;
    doSparks(5, true, this);
    if (electrocuteMob(user, this.getTurf()?.area ?? null, this, 1, true)) {
      this.shockCooldown = world.time + 1000;
      return true;
    }
    return false;
  }

  override updateIcon() {
    this.setAirlockState(0);
  }

  /** update_icon(state, override): nothing while it moves, unless told */
  private setAirlockState(state: AirlockState | 0, override = false) {
    if (this.operating && !override) return;
    if (state === 0) state = this.density ? AirlockState.Closed : AirlockState.Open;
    // AIRLOCK_DENY drawn without power draws nothing new
    if (state === AirlockState.Deny && !this.hasPower()) return;
    this.drawnState = state;
    this.iconState = state === AirlockState.Open || state === AirlockState.Closed ? "" : "nonexistenticonstate";
    super.updateIcon();
  }

  override updateIconState() {}

  /** set_airlock_overlays() and check_unres() */
  override buildOverlays(): Overlay[] {
    this.overlaysFile = dmiPath(this.overlaysFile);
    this.noteOverlayFile = dmiPath(this.noteOverlayFile);
    const o: Overlay[] = [];
    const notetype = this.noteType();
    const file = this.overlaysFile;
    const add = (icon: string | null, state: string | null, layer: number, plane?: number) => {
      if (icon && state) o.push(plane === undefined ? { icon, state, layer } : { icon, state, layer, plane });
    };
    let frame: string | null = null;
    let filling: [string, string] | null = null;
    let lights: string | null = null;
    let panel: string | null = null;
    let weld: string | null = null;
    let damag: string | null = null;
    let sparks: string | null = null;
    let note: string | null = null;
    const fill = (st: string): [string, string] => (this.airlockMaterial ? [file, `${this.airlockMaterial}_${st}`] : [this.icon, `fill_${st}`]);
    const panelState = (st: string) => (this.panelOpen ? (this.securityLevel ? `panel_${st}_protected` : `panel_${st}`) : null);
    const damaged = () => (this.objIntegrity < this.integrityFailure ? "sparks_broken" : this.objIntegrity < 0.75 * this.maxIntegrity ? "sparks_damaged" : null);
    switch (this.drawnState) {
      case AirlockState.Closed:
        frame = "closed";
        filling = fill("closed");
        panel = panelState("closed");
        if (this.welded) weld = "welded";
        damag = damaged();
        if (this.lights && this.hasPower()) {
          if (this.locked) lights = "lights_bolts";
          else if (this.emergency) lights = "lights_emergency";
        }
        if (this.note) note = notetype;
        break;
      case AirlockState.Deny:
        frame = "closed";
        filling = fill("closed");
        panel = panelState("closed");
        damag = damaged();
        if (this.welded) weld = "welded";
        lights = "lights_denied";
        if (this.note) note = notetype;
        break;
      case AirlockState.Emag:
        frame = "closed";
        sparks = "sparks";
        filling = fill("closed");
        panel = panelState("closed");
        damag = damaged();
        if (this.welded) weld = "welded";
        if (this.note) note = notetype;
        break;
      case AirlockState.Closing:
        frame = "closing";
        filling = fill("closing");
        if (this.lights && this.hasPower()) lights = "lights_closing";
        panel = panelState("closing");
        if (this.note) note = `${notetype}_closing`;
        break;
      case AirlockState.Open:
        frame = "open";
        filling = fill("open");
        panel = panelState("open");
        if (this.objIntegrity < 0.75 * this.maxIntegrity) damag = "sparks_open";
        if (this.note) note = `${notetype}_open`;
        break;
      case AirlockState.Opening:
        frame = "opening";
        filling = fill("opening");
        if (this.lights && this.hasPower()) lights = "lights_opening";
        panel = panelState("opening");
        if (this.note) note = `${notetype}_opening`;
        break;
    }
    add(this.icon, frame, 0.1);
    if (filling) add(filling[0], filling[1], 0.2);
    // the lights glow above the dark
    add(file, lights, 0.3, 16);
    add(file, panel, 0.4);
    add(file, weld, 0.5);
    add(file, sparks, 0.6);
    add(file, damag, 0.7);
    add(this.noteOverlayFile, note, 0.8);
    // check_unres(): which sides anyone can open it from
    if (this.hasPower() && this.unresSides) {
      const unres: [number, string, number, number][] = [[NORTH, "unres_n", 0, 32], [SOUTH, "unres_s", 0, -32], [EAST, "unres_e", 32, 0], [WEST, "unres_w", -32, 0]];
      for (const [dir, state, px, py] of unres) {
        if (!(this.unresSides & dir)) continue;
        o.push({ icon: "icons/obj/doors/airlocks/station/overlays", state, layer: 0.9, px, py });
      }
      this.lightRange = 2;
      this.lightPower = 1;
    } else this.lightRange = 0;
    return o;
  }

  override async doAnimate(animation: string) {
    switch (animation) {
      case "opening":
        this.setAirlockState(AirlockState.Opening);
        break;
      case "closing":
        this.setAirlockState(AirlockState.Closing);
        break;
      case "deny":
        if (!this.stat) {
          this.setAirlockState(AirlockState.Deny);
          this.playSound(this.doorDeni, 50, false, 3);
          await this.sleep(600);
          this.setAirlockState(AirlockState.Closed);
        }
        break;
    }
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.emagged) l.push("<span class='warning'>Its access panel is smoking slightly.</span>");
    if (this.charge && !this.panelOpen && inRange(user, this, 1)) l.push("<span class='warning'>The maintenance panel seems haphazardly fastened.</span>");
    if (this.charge && this.panelOpen) l.push("<span class='warning'>Something is wired up to the airlock's electronics!</span>");
    if (this.note) {
      if (!inRange(user, this, 1)) l.push(`There's a ${e(this.note.name)} pinned to the front. You can't read it from here.`);
      else {
        l.push(`There's a ${e(this.note.name)} pinned to the front...`);
        l.push(...this.note.examine(user));
      }
    }
    if (this.panelOpen) {
      switch (this.securityLevel) {
        case AirlockSecurity.None: l.push("Its wires are exposed!"); break;
        case AirlockSecurity.Metal: l.push("Its wires are hidden behind a welded metal cover."); break;
        case AirlockSecurity.PlasteelInnerSliced: l.push("There is some shredded plasteel inside."); break;
        case AirlockSecurity.PlasteelInner: l.push("Its wires are behind an inner layer of plasteel."); break;
        case AirlockSecurity.PlasteelOuterSliced: l.push("There is some shredded plasteel inside."); break;
        case AirlockSecurity.PlasteelOuter: l.push("There is a welded plasteel cover hiding its wires."); break;
        case AirlockSecurity.Plasteel: l.push("There is a protective grille over its panel."); break;
      }
    } else if (this.securityLevel) l.push(this.securityLevel === AirlockSecurity.Metal ? "It looks a bit stronger." : "It looks very robust.");
    // (!stat & BROKEN): !stat is 0 or 1, never BROKEN's bit, so only a stat-less airlock shows these
    if (user instanceof Silicon && (Number(!this.stat) & BROKEN)) {
      l.push(`<span class='notice'>Shift-click ${e(this.name)} to ${this.density ? "open" : "close"} it.</span>`);
      l.push(`<span class='notice'>Ctrl-click ${e(this.name)} to ${this.locked ? "raise" : "drop"} its bolts.</span>`);
      l.push(`<span class='notice'>Alt-click ${e(this.name)} to ${this.secondsElectrified ? "un-electrify" : "permanently electrify"} it.</span>`);
      l.push(`<span class='notice'>Ctrl-Shift-click ${e(this.name)} to ${this.emergency ? "disable" : "enable"} emergency access.</span>`);
    }
    return l;
  }

  /** attack_ai(): hacking back in when locked out, then the airlock window */
  override attackAI(user: Mob) {
    if (!this.canAIControl(user)) {
      if (this.canAIHack()) {
        void this.hack(user);
        return true;
      }
      user.toChat("<span class='warning'>Airlock AI control has been blocked with a firewall. Unable to hack.</span>");
    }
    if (this.emagged) {
      user.toChat("<span class='warning'>Unable to interface: Airlock is unresponsive.</span>");
      return true;
    }
    if (this.detonated) {
      user.toChat("<span class='warning'>Unable to interface. Airlock control panel damaged.</span>");
      return true;
    }
    openUI(user, this);
    return true;
  }

  /** attack_robot(): the machine's own, the wires when the panel's open and the airlock window otherwise */
  override attackRobot(user: Mob) {
    if (this.panelOpen && attemptWireInteraction(this, user)) return true;
    if (!(user instanceof Living) || !user.canUseTopic(this)) return false;
    openUI(user, this);
    return true;
  }

  /** hack(): the AI's way back in, step by step */
  async hack(user: Mob) {
    if (this.aiHacking) return;
    this.aiHacking = true;
    const restored = () => {
      if (this.canAIControl(user)) {
        user.toChat("Alert cancelled. Airlock control has been restored without our assistance.");
        this.aiHacking = false;
        return true;
      }
      if (!this.canAIHack()) {
        user.toChat("Connection lost! Unable to hack airlock.");
        this.aiHacking = false;
        return true;
      }
      return false;
    };
    user.toChat("Airlock AI control has been blocked. Beginning fault-detection.");
    await this.sleep(5000);
    if (restored()) return;
    user.toChat("Fault confirmed: airlock control wire disabled or cut.");
    await this.sleep(2000);
    user.toChat("Attempting to hack into airlock. This may take some time.");
    await this.sleep(20000);
    if (restored()) return;
    user.toChat("Upload access confirmed. Loading control program into airlock software.");
    await this.sleep(17000);
    if (restored()) return;
    user.toChat("Transfer complete. Forcing airlock to execute program.");
    await this.sleep(5000);
    // disable blocked control
    this.aiControlDisabled = AiControl.Overridden;
    user.toChat("Receiving control information from airlock.");
    await this.sleep(1000);
    // bring up the airlock dialog
    this.aiHacking = false;
    if (user && !user.destroyed) this.attackAI(user);
  }

  /** attack_animal(): electrified, it shocks them too */
  override attackAnimal(user: Parameters<Door["attackAnimal"]>[0]) {
    const r = super.attackAnimal(user);
    if (this.isElectrified()) this.shock(user, 100);
    return r;
  }

  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }

  override attackHand(user: Mob): boolean {
    if (!(user instanceof Silicon || isAdminGhost(user)) && this.isElectrified() && this.shock(user, 100)) return true;
    // vmstation: the brain damaged no longer headbutt airlocks (the original did, 40% of the time)
    return super.attackHand(user);
  }

  /** attempt_wire_interaction(): not through the plating */
  attemptWireInteraction(user: Mob): boolean {
    if (this.securityLevel) {
      user.toChat("<span class='warning'>Wires are protected!</span>");
      return false;
    }
    return attemptWireInteraction(this, user);
  }

  /** electrified_loop(): a second off at a time; it ends permanent if changed to that midway */
  private async electrifiedLoop() {
    while (this.secondsElectrified > MACHINE_NOT_ELECTRIFIED) {
      await this.sleep(1000);
      if (this.destroyed) return;
      this.secondsElectrified--;
      this.updateUsrDialog();
    }
    if (this.secondsElectrified === MACHINE_NOT_ELECTRIFIED) this.setElectrified(MACHINE_NOT_ELECTRIFIED);
    else this.setElectrified(MACHINE_ELECTRIFIED_PERMANENT);
    this.updateUsrDialog();
  }

  /** attackby() */
  override async attackBy(C: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (!(user instanceof Silicon) && !isAdminGhost(user) && this.isElectrified() && this.shock(user, 75)) return true;
    addFingerprint(this, user);
    if (this.panelOpen) {
      switch (this.securityLevel) {
        case AirlockSecurity.None:
          if (C.isType("/obj/item/stack/sheet/metal") || C.isType("/obj/item/stack/sheet/plasteel")) {
            const S = C as Item & { amount: number; use(n: number): boolean };
            const plasteel = C.isType("/obj/item/stack/sheet/plasteel");
            if (S.amount < 2) return user.toChat(`<span class='warning'>You need at least 2 ${plasteel ? "plasteel" : "metal"} sheets to reinforce ${e(this.name)}.</span>`), true;
            user.toChat(`<span class='notice'>You start reinforcing ${e(this.name)}.</span>`);
            if (await user.doAfter(2000, this)) {
              if (!this.panelOpen || !S.use(2)) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} reinforces the ${e(this.name)} with ${plasteel ? "plasteel" : "metal"}.</span>`, `<span class='notice'>You reinforce the ${e(this.name)} with ${plasteel ? "plasteel" : "metal"}.</span>`);
              if (plasteel) {
                this.securityLevel = AirlockSecurity.Plasteel;
                this.modifyMaxIntegrity(this.normalIntegrity * AIRLOCK_INTEGRITY_MULTIPLIER);
                this.damageDeflection = AIRLOCK_DAMAGE_DEFLECTION_R;
              } else this.securityLevel = AirlockSecurity.Metal;
              this.updateIcon();
            }
            return true;
          }
          break;
        case AirlockSecurity.Metal:
          if (C.toolBehaviour === "welder") {
            if (!C.toolStartCheck(user, 2)) return true;
            user.toChat("<span class='notice'>You begin cutting the panel's shielding...</span>");
            if (await C.useTool(this, user, 4000, 50, 2)) {
              if (!this.panelOpen) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} cuts through the ${e(this.name)}'s shielding.</span>`, `<span class='notice'>You cut through the ${e(this.name)}'s shielding.</span>`, "<span class='italics'>You hear welding.</span>");
              this.securityLevel = AirlockSecurity.None;
              newStack("/obj/item/stack/sheet/metal", user.getTurf(), 2);
              this.updateIcon();
            }
            return true;
          }
          break;
        case AirlockSecurity.PlasteelInnerSliced:
          if (C.toolBehaviour === "crowbar") {
            user.toChat("<span class='notice'>You start removing the inner layer of shielding...</span>");
            if (await C.useTool(this, user, 4000, 100)) {
              if (!this.panelOpen || this.securityLevel !== AirlockSecurity.PlasteelInnerSliced) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} remove the ${e(this.name)}'s shielding.</span>`, `<span class='notice'>You remove the ${e(this.name)}'s inner shielding.</span>`);
              this.securityLevel = AirlockSecurity.None;
              this.modifyMaxIntegrity(this.normalIntegrity);
              this.damageDeflection = AIRLOCK_DAMAGE_DEFLECTION_N;
              newStack("/obj/item/stack/sheet/plasteel", user.getTurf(), 1);
              this.updateIcon();
            }
            return true;
          }
          break;
        case AirlockSecurity.PlasteelInner:
          if (C.toolBehaviour === "welder") {
            if (!C.toolStartCheck(user, 2)) return true;
            user.toChat("<span class='notice'>You begin cutting the inner layer of shielding...</span>");
            if (await C.useTool(this, user, 4000, 50, 2)) {
              if (!this.panelOpen) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} cuts through the ${e(this.name)}'s shielding.</span>`, `<span class='notice'>You cut through the ${e(this.name)}'s shielding.</span>`, "<span class='italics'>You hear welding.</span>");
              this.securityLevel = AirlockSecurity.PlasteelInnerSliced;
            }
            return true;
          }
          break;
        case AirlockSecurity.PlasteelOuterSliced:
          if (C.toolBehaviour === "crowbar") {
            user.toChat("<span class='notice'>You start removing outer layer of shielding...</span>");
            if (await C.useTool(this, user, 4000, 100)) {
              if (!this.panelOpen || this.securityLevel !== AirlockSecurity.PlasteelOuterSliced) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} remove the ${e(this.name)}'s shielding.</span>`, `<span class='notice'>You remove the ${e(this.name)}'s shielding.</span>`);
              this.securityLevel = AirlockSecurity.PlasteelInner;
              newStack("/obj/item/stack/sheet/plasteel", user.getTurf(), 1);
            }
            return true;
          }
          break;
        case AirlockSecurity.PlasteelOuter:
          if (C.toolBehaviour === "welder") {
            if (!C.toolStartCheck(user, 2)) return true;
            user.toChat("<span class='notice'>You begin cutting the outer layer of shielding...</span>");
            if (await C.useTool(this, user, 4000, 50, 2)) {
              if (!this.panelOpen) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} cuts through the ${e(this.name)}'s shielding.</span>`, `<span class='notice'>You cut through the ${e(this.name)}'s shielding.</span>`, "<span class='italics'>You hear welding.</span>");
              this.securityLevel = AirlockSecurity.PlasteelOuterSliced;
            }
            return true;
          }
          break;
        case AirlockSecurity.Plasteel:
          if (C.toolBehaviour === "wirecutter") {
            // the protective grille of wiring is electrified
            if (this.hasPower() && this.shock(user, 60)) return true;
            user.toChat("<span class='notice'>You start cutting through the outer grille.</span>");
            if (await C.useTool(this, user, 1000, 100)) {
              if (!this.panelOpen) return true;
              user.visibleMessage(`<span class='notice'>${e(user.name)} cut through the ${e(this.name)}'s outer grille.</span>`, `<span class='notice'>You cut through the ${e(this.name)}'s outer grille.</span>`);
              this.securityLevel = AirlockSecurity.PlasteelOuter;
            }
            return true;
          }
          break;
      }
    }
    if (C.toolBehaviour === "screwdriver") {
      if (this.panelOpen && this.detonated) return user.toChat(`<span class='warning'>${e(this.name)} has no maintenance panel!</span>`), true;
      this.panelOpen = !this.panelOpen;
      user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance panel of the airlock.</span>`);
      C.playToolSound(this);
      this.updateIcon();
      return true;
    }
    if (C.toolBehaviour === "wirecutter" && this.note) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} cuts down ${e(this.note.name)} from ${e(this.name)}.</span>`, `<span class='notice'>You remove ${e(this.note.name)} from ${e(this.name)}.</span>`);
      C.playToolSound(this);
      this.note.forceMove(user.getTurf());
      this.note = null;
      this.updateIcon();
      return true;
    }
    if (isWireTool(C) && this.panelOpen) {
      this.attemptWireInteraction(user);
      return true;
    }
    if (C.isType("/obj/item/pai_cable")) {
      (C as Item & { plugin?(m: Atom, u: Mob): void }).plugin?.(this, user);
      return true;
    }
    if (C.isType("/obj/item/airlock_painter")) {
      this.changePaintjob(C, user);
      return true;
    }
    if (C.isType("/obj/item/doorCharge")) {
      if (!this.panelOpen || this.securityLevel) return user.toChat(`<span class='warning'>The maintenance panel must be open to apply ${e(C.name)}!</span>`), true;
      if (this.emagged) return true;
      if (this.charge && !this.detonated) return user.toChat("<span class='warning'>There's already a charge hooked up to this door!</span>"), true;
      if (this.detonated) return user.toChat("<span class='warning'>The maintenance panel is destroyed!</span>"), true;
      user.toChat(`<span class='warning'>You apply ${e(C.name)}. Next time someone opens the door, it will explode.</span>`);
      this.panelOpen = false;
      this.updateIcon();
      user.transferItemTo(C, this);
      this.charge = C;
      return true;
    }
    if (C.isType("/obj/item/paper") || C.isType("/obj/item/photo")) {
      if (this.note) return user.toChat("<span class='warning'>There's already something pinned to this airlock! Use wirecutters to remove it.</span>"), true;
      if (!user.transferItemTo(C, this)) return user.toChat(`<span class='warning'>For some reason, you can't attach ${e(C.name)}!</span>`), true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} pins ${e(C.name)} to ${e(this.name)}.</span>`, `<span class='notice'>You pin ${e(C.name)} to ${e(this.name)}.</span>`);
      this.note = C;
      this.updateIcon();
      return true;
    }
    return super.attackBy(C, user, params);
  }

  /** try_to_weld(): welding it shut on anything but help intent; on help, repairing it */
  override async tryToWeld(W: Item, user: Mob) {
    if (this.operating || !this.density) return;
    const weldChecks = () => !this.operating && this.density;
    if (user.intent !== Intent.Help) {
      if (!W.toolStartCheck(user, 0)) return;
      user.visibleMessage(`${e(user.name)} is ${this.welded ? "unwelding" : "welding"} the airlock.`, `<span class='notice'>You begin ${this.welded ? "unwelding" : "welding"} the airlock...</span>`, "<span class='italics'>You hear welding.</span>");
      if (await W.useTool(this, user, 4000, 50, 0, weldChecks)) {
        this.welded = !this.welded;
        user.visibleMessage(`${e(user.name)} has ${this.welded ? "welded shut" : "unwelded"} ${e(this.name)}.`, `<span class='notice'>You ${this.welded ? "weld the airlock shut" : "unweld the airlock"}.</span>`);
        this.updateIcon();
      }
      return;
    }
    if (this.objIntegrity < this.maxIntegrity) {
      if (!W.toolStartCheck(user, 0)) return;
      user.visibleMessage(`${e(user.name)} is welding the airlock.`, "<span class='notice'>You begin repairing the airlock...</span>", "<span class='italics'>You hear welding.</span>");
      if (await W.useTool(this, user, 4000, 50, 0, weldChecks)) {
        this.objIntegrity = this.maxIntegrity;
        this.stat &= ~BROKEN;
        user.visibleMessage(`${e(user.name)} has repaired ${e(this.name)}.`, "<span class='notice'>You finish repairing the airlock.</span>");
        this.updateIcon();
      }
    } else user.toChat("<span class='notice'>The airlock doesn't need repairing.</span>");
  }

  /** try_to_crowbar(): the door charge, taking out the electronics, forcing it unpowered, and the jaws of life */
  override async tryToCrowbar(I: Item, user: Mob) {
    const beingcrowbarred = I.toolBehaviour === "crowbar";
    if (this.panelOpen && this.charge) {
      user.toChat(`<span class='notice'>You carefully start removing ${e(this.charge.name)} from ${e(this.name)}...</span>`);
      if (!(await I.useTool(this, user, 15000, 50))) {
        user.toChat(`<span class='warning'>You slip and ${e(this.charge.name)} detonates!</span>`);
        this.charge.exAct(1);
        if (user instanceof Living) user.paralyze(6000);
        return;
      }
      user.visibleMessage(`<span class='notice'>${e(user.name)} removes ${e(this.charge.name)} from ${e(this.name)}.</span>`, `<span class='notice'>You gently pry out ${e(this.charge.name)} from ${e(this.name)} and unhook its wires.</span>`);
      this.charge.forceMove(user.getTurf());
      this.charge = null;
      return;
    }
    if (!this.securityLevel && beingcrowbarred && this.panelOpen && (this.emagged || (this.density && this.welded && !this.operating && !this.hasPower() && !this.locked))) {
      user.visibleMessage(`${e(user.name)} removes the electronics from the airlock assembly.`, "<span class='notice'>You start to remove electronics from the airlock assembly...</span>");
      if (await I.useTool(this, user, 4000, 100)) {
        this.deconstruct(true, user);
        return;
      }
    } else if (this.hasPower()) user.toChat("<span class='warning'>The airlock's motors resist your efforts to force it!</span>");
    else if (this.locked) user.toChat("<span class='warning'>The airlock's bolts prevent it from being forced!</span>");
    else if (!this.welded && !this.operating) {
      // being fireaxe'd
      if (I.isType("/obj/item/twohanded/fireaxe") && !(I as Item & { wielded?: boolean }).wielded) {
        user.toChat("<span class='warning'>You need to be wielding the fire axe to do that!</span>");
        return;
      }
      void (this.density ? this.open(2) : this.close(2));
    }
    if (I.isType("/obj/item/crowbar/power")) {
      // like sticking a fork in a power socket
      if (this.isElectrified()) {
        this.shock(user, 100);
        return;
      }
      // already open
      if (!this.density) return;
      if (this.locked) return user.toChat("<span class='warning'>The bolts are down, it won't budge!</span>");
      if (this.welded) return user.toChat("<span class='warning'>It's welded, it won't budge!</span>");
      if (this.hasPower() && !this.pryingSoHard) {
        // is it aliens or just the CE being a dick?
        this.playSound("sound/machines/airlock_alien_prying.ogg", 100, true);
        this.pryingSoHard = true;
        if (await user.doAfter(5000, this)) {
          void this.open(2);
          if (this.density && !(await this.open(2))) user.toChat(`<span class='warning'>Despite your attempts, ${e(this.name)} refuses to open.</span>`);
        }
        this.pryingSoHard = false;
      }
    }
  }

  /** open(forced): 0 needs power and the open wire, 1 doesn't, 2 is forced and skips the emag check and sound */
  override async open(forced = 0): Promise<boolean> {
    if (this.operating || this.welded || this.locked) return false;
    if (!forced && (!this.hasPower() || this.wires?.isCut(WIRE_OPEN))) return false;
    if (this.charge && !this.detonated) {
      this.panelOpen = true;
      this.setAirlockState(AirlockState.Opening);
      this.visibleMessage(`<span class='warning'>${e(this.name)}'s panel is blown off in a spray of deadly shrapnel!</span>`);
      const charge = this.charge;
      charge.forceMove(this.getTurf());
      charge.exAct(1);
      this.detonated = true;
      this.charge = null;
      // a guaranteed knockout and ignition for those nearby
      for (const T of world.turfsInRange(this, 2)) for (const H of [...T.contents]) {
        if (!(H instanceof Human)) continue;
        H.unconscious(16000);
        H.adjustFireStacks(20);
        H.igniteMob();
        H.applyDamage(40, "brute", "chest");
      }
      return false;
    }
    if (forced < 2) {
      if (this.emagged) return false;
      this.usePowerOnce(50);
      this.playSound(this.doorOpen, 30, true);
      if (this.closeOther && !this.closeOther.density) void this.closeOther.close();
    } else this.playSound("sound/machines/airlockforced.ogg", 30, true);
    if (this.autoclose) this.autocloseIn(this.normalspeed ? 15000 : 1500);
    if (!this.density) return true;
    this.operating = true;
    this.setAirlockState(AirlockState.Opening, true);
    await this.sleep(100);
    this.opacity = false;
    this.updateFreelookSight();
    await this.sleep(400);
    this.density = false;
    airUpdate(this);
    await this.sleep(100);
    this.layer = OPEN_DOOR_LAYER;
    this.setAirlockState(AirlockState.Open, true);
    this.operating = false;
    if (this.delayedCloseRequested) {
      this.delayedCloseRequested = false;
      this.addTimer(() => void this.close(), 100);
    }
    return true;
  }

  /** close(forced) */
  override async close(forced = 0): Promise<boolean> {
    if (this.operating || this.welded || this.locked) return false;
    if (this.density) return true;
    if (!forced && (!this.hasPower() || this.wires?.isCut(WIRE_BOLTS))) return false;
    if (this.safe) {
      for (const M of this.getTurf()?.contents ?? []) {
        // something is blocking the door
        if (M.density && M !== this) {
          this.autocloseIn(6000);
          return false;
        }
      }
    }
    if (forced < 2) {
      if (this.emagged) return false;
      this.usePowerOnce(50);
      this.playSound(this.doorClose, 30, true);
    } else this.playSound("sound/machines/airlockforced.ogg", 30, true);
    // smashing windows
    const killthis = this.getTurf()?.contents.find((c) => c.isType("/obj/structure/window"));
    killthis?.exAct(2);
    this.operating = true;
    this.setAirlockState(AirlockState.Closing, true);
    this.layer = CLOSED_DOOR_LAYER;
    if (this.airTight) {
      this.density = true;
      airUpdate(this);
    }
    await this.sleep(100);
    if (!this.airTight) {
      this.density = true;
      airUpdate(this);
    }
    await this.sleep(400);
    if (!this.safe) this.crush();
    if (this.visible && !this.glass) this.opacity = true;
    this.updateFreelookSight();
    await this.sleep(100);
    this.setAirlockState(AirlockState.Closed, true);
    this.operating = false;
    this.delayedCloseRequested = false;
    if (this.safe) void this.checkForMobs();
    return true;
  }

  /** prison_open(): the grey tide opens it and leaves it bolted */
  prisonOpen() {
    if (this.emagged) return;
    this.locked = false;
    void this.open();
    this.locked = true;
  }

  /** change_paintjob(): the painter asks for a paintjob */
  changePaintjob(W: Item, user: Mob) {
    const painter = W as Item & { canUse(u: Mob): boolean; usePaint(u: Mob): boolean };
    if (!painter.canUse(user)) return;
    const options = (this.airlockMaterial === "glass" ? GLASS_PAINTJOBS : Object.keys(PAINTJOBS)).map((k) => ({ id: k, name: k }));
    user.client?.openWindow({ id: `picker:paintjob${this.id}`, kind: "picker", title: "Please select a paintjob for this airlock.", width: 300, height: 420, data: { ui: "paintjob", action: "pick", arg: "choice", extra: { door: this.id, painter: W.id }, options } });
  }

  /** The paintjob, once picked */
  applyPaintjob(paintjob: string, W: Item, user: Mob) {
    const painter = W as Item & { usePaint(u: Mob): boolean };
    if ((!inRange(this, user, 1) && this.loc !== user) || !painter.usePaint(user)) return;
    const job = PAINTJOBS[paintjob];
    if (!job) return;
    [this.icon, this.overlaysFile, this.assemblytype] = job;
    this.updateIcon();
  }

  /** CanAStarPass(): open, or the bot has access and it's unbolted and powered */
  canAStarPass(access: number[]) {
    return !this.density || (this.checkAccessList(access) && !this.locked && this.hasPower());
  }

  /** emag_act(): sparks, it opens, and the board is fried: bolted, dark and without power */
  override emagAct(_user: Mob | null): boolean {
    if (this.operating || !this.density || !this.hasPower() || this.emagged) return false;
    void (async () => {
      this.operating = true;
      this.setAirlockState(AirlockState.Emag, true);
      await this.sleep(600);
      if (this.destroyed) return;
      this.operating = false;
      if (!(await this.open())) this.setAirlockState(AirlockState.Closed, true);
      this.objFlags |= EMAGGED;
      this.lights = false;
      this.locked = true;
      this.loseMainPower();
      this.loseBackupPower();
    })();
    return true;
  }

  /** attack_alien(): electrified, it fries them; otherwise they pry it open */
  override attackAlien(user: Mob) {
    addFingerprint(this, user);
    if (this.isElectrified()) {
      // mmm, fried xeno
      this.shock(user, 100);
      return;
    }
    if (!this.density) return;
    if (this.locked || this.welded) {
      user.toChat(`<span class='warning'>${e(this.name)} refuses to budge!</span>`);
      return;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} begins prying open ${e(this.name)}.</span>`, "<span class='noticealien'>You begin digging your claws into " + e(this.name) + " with all your might!</span>", "<span class='warning'>You hear groaning metal...</span>");
    let timeToOpen = 500;
    if (this.hasPower()) {
      // powered airlocks take longer and are loud
      timeToOpen = 5000;
      this.playSound("sound/machines/airlock_alien_prying.ogg", 100, true);
    }
    void user.doAfter(timeToOpen, this).then(async (ok) => {
      // still closed, but something stopped it (bolted or welded in time)
      if (ok && this.density && !(await this.open(2))) user.toChat(`<span class='warning'>Despite your efforts, ${e(this.name)} managed to resist your attempts to open it!</span>`);
    });
  }

  /** hostile_lockdown(): powered, with the AI wire working: slammed, bolted and electrified */
  override hostileLockdown(origin: Mob | null) {
    if (!this.canAIControl(this) || this.stat) return;
    // for airlocks bolted open
    this.locked = false;
    // door crush
    this.safe = false;
    void this.close();
    this.bolt();
    this.setElectrified(MACHINE_ELECTRIFIED_PERMANENT);
    if (origin) (this.shockedby ??= []).push(`[${timeStamp()}] ${keyName(origin)}`);
  }

  /** disable_lockdown() */
  override disableLockdown() {
    if (!this.canAIControl(this) || this.stat) return;
    this.unbolt();
    this.setElectrified(MACHINE_NOT_ELECTRIFIED);
    void this.open();
    this.safe = true;
  }

  /** obj_break(): the panel pops and every wire is cut (it checks flags_1 for BROKEN, which never matches) */
  override objBreak() {
    if (this.flags1 & NODECONSTRUCT_1) return;
    this.stat |= BROKEN;
    if (!this.panelOpen) this.panelOpen = true;
    this.wires?.cutAll();
    this.updateIcon();
  }

  /** set_electrified() */
  setElectrified(seconds: number, user: Mob | null = null) {
    this.secondsElectrified = seconds;
    if (this.secondsElectrified > MACHINE_NOT_ELECTRIFIED) void this.electrifiedLoop();
    if (user) {
      const message = this.secondsElectrified === MACHINE_ELECTRIFIED_PERMANENT ? "permanently shocked" : this.secondsElectrified === MACHINE_NOT_ELECTRIFIED ? "unshocked" : `temp shocked for ${this.secondsElectrified} seconds`;
      (this.shockedby ??= []).push(`[${timeStamp()}] ${keyName(user)} - (${message.toUpperCase()})`);
      log(LogCategory.Attack, `${keyName(user)} ${message} ${this.name} at ${this.x},${this.y},${this.z}`);
      addHiddenprint(this, user);
    }
  }

  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Door["takeDamage"]>[2] = "melee", sound = true): number {
    const r = super.takeDamage(amount, damageType, flag, sound);
    if (this.objIntegrity < 0.75 * this.maxIntegrity) this.updateIcon();
    return r;
  }

  /** deconstruct(): the assembly, with its electronics (or new ones made from its access) unless emagged */
  override deconstruct(disassembled = true, user: Mob | null = null) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.events.emit("airlockDeconstruct", this, disassembled, user);
    this.qdel();
  }

  /** rcd_vals(): taken apart for 32 matter in five seconds, once the plating's gone */
  override rcdVals(user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode !== RcdMode.Deconstruct) return false;
    if (this.securityLevel !== AirlockSecurity.None) {
      user.toChat(`<span class='notice'>${e(this.name)}'s reinforcement needs to be removed first.</span>`);
      return false;
    }
    return { mode: RcdMode.Deconstruct, delay: 5000, cost: 32 };
  }

  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.Deconstruct) return false;
    user.toChat("<span class='notice'>You deconstruct the airlock.</span>");
    this.qdel();
    return true;
  }

  /** note_type() */
  noteType(): string | null {
    if (!this.note) return null;
    if (this.note.isType("/obj/item/paper")) return "note";
    if (this.note.isType("/obj/item/photo")) return "photo";
    return null;
  }

  // ---- the AI's airlock window (ai_airlock) ----
  uiCanUse(user: Mob) {
    return (user instanceof Silicon || isAdminGhost(user)) && !this.destroyed;
  }

  uiData() {
    const W = this.wires;
    const ok = (w: string) => !W?.isCut(w);
    return {
      power: { main: this.secondsMainPowerLost ? 0 : 2, main_timeleft: this.secondsMainPowerLost, backup: this.secondsBackupPowerLost ? 0 : 2, backup_timeleft: this.secondsBackupPowerLost },
      shock: this.secondsElectrified === MACHINE_NOT_ELECTRIFIED ? 2 : 0,
      shock_timeleft: this.secondsElectrified,
      id_scanner: !this.aiDisabledIdScanner,
      emergency: this.emergency,
      locked: this.locked,
      lights: this.lights,
      safe: this.safe,
      speed: this.normalspeed,
      welded: this.welded,
      opened: !this.density,
      wires: {
        main_1: ok(WIRE_POWER1), main_2: ok(WIRE_POWER2), backup_1: ok(WIRE_BACKUP1), backup_2: ok(WIRE_BACKUP2), shock: ok(WIRE_SHOCK),
        id_scanner: ok(WIRE_IDSCAN), bolts: ok(WIRE_BOLTS), lights: ok(WIRE_LIGHT), safe: ok(WIRE_SAFETY), timing: ok(WIRE_TIMING),
      },
    };
  }

  uiAct(usr: Mob, action: string) {
    if (!this.userAllowed(usr)) return false;
    addFingerprint(this, usr);
    const W = this.wires;
    switch (action) {
      case "disrupt-main":
        if (!this.secondsMainPowerLost) {
          this.loseMainPower();
          this.updateIcon();
        } else usr.toChat("Main power is already offline.");
        return true;
      case "disrupt-backup":
        if (!this.secondsBackupPowerLost) {
          this.loseBackupPower();
          this.updateIcon();
        } else usr.toChat("Backup power is already offline.");
        return true;
      case "shock-restore":
        this.shockRestore(usr);
        return true;
      case "shock-temp":
        this.shockTemp(usr);
        return true;
      case "shock-perm":
        this.shockPerm(usr);
        return true;
      case "idscan-on":
        if (W?.isCut(WIRE_IDSCAN)) usr.toChat("You can't enable IdScan - The IdScan wire has been cut.");
        else if (this.aiDisabledIdScanner) this.aiDisabledIdScanner = false;
        else usr.toChat("The IdScan feature is not disabled.");
        return true;
      case "idscan-off":
        if (W?.isCut(WIRE_IDSCAN)) usr.toChat("The IdScan wire has been cut - So, you can't disable it, but it is already disabled anyways.");
        else if (this.aiDisabledIdScanner) usr.toChat("You've already disabled the IdScan feature.");
        else this.aiDisabledIdScanner = true;
        return true;
      case "emergency-on":
        this.emergencyOn(usr);
        return true;
      case "emergency-off":
        this.emergencyOff(usr);
        return true;
      case "bolt-raise":
        this.boltRaise(usr);
        return true;
      case "bolt-drop":
        this.boltDrop(usr);
        return true;
      case "light-on":
        if (W?.isCut(WIRE_LIGHT)) usr.toChat("Control to door bolt lights has been severed.");
        else if (!this.lights) {
          this.lights = true;
          this.updateIcon();
        } else usr.toChat("Door bolt lights are already enabled!");
        return true;
      case "light-off":
        if (W?.isCut(WIRE_LIGHT)) usr.toChat("Control to door bolt lights has been severed.");
        else if (this.lights) {
          this.lights = false;
          this.updateIcon();
        } else usr.toChat("Door bolt lights are already disabled!");
        return true;
      case "safe-on":
        if (W?.isCut(WIRE_SAFETY)) usr.toChat("Control to door sensors is disabled.");
        else if (!this.safe) this.safe = true;
        else usr.toChat("Firmware reports safeties already in place.");
        return true;
      case "safe-off":
        if (W?.isCut(WIRE_SAFETY)) usr.toChat("Control to door sensors is disabled.");
        else if (this.safe) this.safe = false;
        else usr.toChat("Firmware reports safeties already overridden.");
        return true;
      case "speed-on":
        if (W?.isCut(WIRE_TIMING)) usr.toChat("Control to door timing circuitry has been severed.");
        else if (!this.normalspeed) this.normalspeed = 1;
        else usr.toChat("Door timing circuitry currently operating normally.");
        return true;
      case "speed-off":
        if (W?.isCut(WIRE_TIMING)) usr.toChat("Control to door timing circuitry has been severed.");
        else if (this.normalspeed) this.normalspeed = 0;
        else usr.toChat("Door timing circuitry already accelerated.");
        return true;
      case "open-close":
        this.userToggleOpen(usr);
        return true;
    }
    return false;
  }

  /** user_allowed(): silicons with control, and admin ghosts */
  userAllowed(user: Mob) {
    return (user instanceof Silicon && this.canAIControl(user)) || isAdminGhost(user);
  }

  /** shock_restore() */
  shockRestore(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.wires?.isCut(WIRE_SHOCK)) user.toChat("Can't un-electrify the airlock - The electrification wire is cut.");
    else if (this.isElectrified()) this.setElectrified(MACHINE_NOT_ELECTRIFIED, user);
  }

  /** shock_temp() */
  shockTemp(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.wires?.isCut(WIRE_SHOCK)) user.toChat("The electrification wire has been cut");
    else this.setElectrified(MACHINE_DEFAULT_ELECTRIFY_TIME, user);
  }

  /** shock_perm() */
  shockPerm(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.wires?.isCut(WIRE_SHOCK)) user.toChat("The electrification wire has been cut");
    else this.setElectrified(MACHINE_ELECTRIFIED_PERMANENT, user);
  }

  /** emergency_on() */
  emergencyOn(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (!this.emergency) {
      this.emergency = true;
      this.updateIcon();
    } else user.toChat("Emergency access is already enabled!");
  }

  /** emergency_off() */
  emergencyOff(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.emergency) {
      this.emergency = false;
      this.updateIcon();
    } else user.toChat("Emergency access is already disabled!");
  }

  /** bolt_raise() */
  boltRaise(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.wires?.isCut(WIRE_BOLTS)) user.toChat("The door bolt drop wire is cut - you can't raise the door bolts");
    else if (!this.locked) user.toChat("The door bolts are already up");
    else if (this.hasPower()) this.unbolt();
    else user.toChat("Cannot raise door bolts due to power failure");
  }

  /** bolt_drop() */
  boltDrop(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.wires?.isCut(WIRE_BOLTS)) user.toChat("You can't drop the door bolts - The door bolt dropping wire has been cut.");
    else this.bolt();
  }

  /** user_toggle_open() */
  userToggleOpen(user: Mob) {
    if (!this.userAllowed(user)) return;
    if (this.welded) user.toChat("<span class='warning'>The airlock has been welded shut!</span>");
    else if (this.locked) user.toChat("<span class='warning'>The door bolts are down!</span>");
    else if (!this.density) void this.close();
    else void this.open();
  }

  // ---- the AI's and cyborgs' click shortcuts (_onclick/ai.dm, cyborg.dm) ----
  /** AICtrlClick(): bolts */
  override aiCtrlClick(user: Mob) {
    if (this.emagged) return;
    if (this.locked) this.boltRaise(user);
    else this.boltDrop(user);
    addHiddenprint(this, user);
  }
  /** AIAltClick(): electrify, or restore */
  override aiAltClick(user: Mob) {
    if (this.emagged) return;
    if (!this.secondsElectrified) this.shockPerm(user);
    else this.shockRestore(user);
  }
  /** AIShiftClick(): open and close */
  override aiShiftClick(user: Mob) {
    if (this.emagged) return;
    this.userToggleOpen(user);
    addHiddenprint(this, user);
  }
  /** AICtrlShiftClick(): emergency access */
  override aiCtrlShiftClick(user: Mob) {
    if (this.emagged) return;
    if (!this.emergency) this.emergencyOn(user);
    else this.emergencyOff(user);
    addHiddenprint(this, user);
  }
  override borgCtrlShiftClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiCtrlShiftClick(user);
    else super.borgCtrlShiftClick(user);
  }
  override borgShiftClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiShiftClick(user);
    else super.borgShiftClick(user);
  }
  override borgCtrlClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiCtrlClick(user);
    else super.borgCtrlClick(user);
  }
  override borgAltClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiAltClick(user);
    else super.borgAltClick(user);
  }

  // ---- radio control (airlock_control.dm) ----
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    if (newFrequency) {
      this.frequency = newFrequency;
      this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_AIRLOCK);
    }
  }
  /** receive_signal(): commands by id_tag; the status goes out once the command is done */
  async receiveSignal(signal: Signal) {
    const d = signal.data;
    if (this.idTag !== d.tag || !d.command) return;
    switch (d.command) {
      case "open":
        await this.open(1);
        break;
      case "close":
        await this.close(1);
        break;
      case "unlock":
        this.locked = false;
        this.updateIcon();
        break;
      case "lock":
        this.locked = true;
        this.updateIcon();
        break;
      case "secure_open":
        this.locked = false;
        this.updateIcon();
        await this.sleep(200);
        await this.open(1);
        this.locked = true;
        this.updateIcon();
        break;
      case "secure_close":
        this.locked = false;
        await this.close(1);
        this.locked = true;
        await this.sleep(200);
        this.updateIcon();
        break;
    }
    this.sendStatus();
  }
  /** send_status() */
  sendStatus() {
    if (!this.radioConnection) return;
    this.radioConnection.postSignal(this, new Signal({ tag: this.idTag, timestamp: world.time, door_status: this.density ? "closed" : "open", lock_status: this.locked ? "locked" : "unlocked" }), RADIO_AIRLOCK, 5);
  }
}

registerType("/obj/machinery/door/airlock", Airlock);

/** alarmlock.dm: a glass airlock that shuts when its area's air alarm calls a severe alert, and opens on anything less */
export class AlarmLock extends Airlock {
  override type = "/obj/machinery/door/airlock/alarmlock";
  override autoclose = false;
  airConnection: RadioFrequency | null = null;
  airFrequency = FREQ_ATMOS_ALARMS;
  override initialize() {
    super.initialize();
    SSradio.removeObject(this, this.airFrequency);
    this.airConnection = SSradio.addObject(this, this.airFrequency, RADIO_TO_AIRALARM);
    void this.open();
  }
  override destroy() {
    SSradio.removeObject(this, this.airFrequency);
    this.airConnection = null;
    super.destroy();
  }
  override async receiveSignal(signal: Signal) {
    await super.receiveSignal(signal);
    if (this.stat & (NOPOWER | BROKEN)) return;
    const alarmArea = signal.data.zone;
    const alert = signal.data.alert;
    if (alarmArea !== this.getTurf()?.area?.name) return;
    switch (alert) {
      case "severe":
        this.autoclose = true;
        void this.close();
        break;
      case "minor":
      case "clear":
        this.autoclose = false;
        void this.open();
        break;
    }
  }
}
registerType("/obj/machinery/door/airlock/alarmlock", AlarmLock);
