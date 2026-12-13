// machinery/teleporter.dm and computer/teleporter.dm: the bluespace teleporter. The console locks a target (a beacon,
// a tracking implant, or in Gate mode another linked station's hub), the power station beside it engages, and whatever
// walks into the hub goes. Skip calibration and a human may come out a fly person. The three are linked once, when
// they initialise, and again by wirecutting the station's open panel
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { CARDINALS } from "@vmstation/shared";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Computer } from "./computer";
import { Human } from "../mobs/human";
import { Living, EffectType } from "../mobs/living";
import { componentParts, partRating } from "./construction";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { keyName, areaCoord } from "../investigate";
import { log, LogCategory } from "../../log";
import { avoidAssocDuplicateKeys, prob, rand } from "../util";
import { teleportBeacons } from "../items/beacon";
import { trackedImplants } from "../items/implants";
import { isAwayLevel, isCentcomLevel } from "../levels";

/** locate(type, get_step(src, direction)) over the cardinals: the first found */
function locateAdjacent<T>(A: Atom, cls: abstract new (...a: never[]) => T): T | null {
  const t = A.getTurf();
  if (!t) return null;
  for (const d of CARDINALS) {
    const x = t.getStep(d)?.contents.find((c) => c instanceof cls);
    if (x) return x as T;
  }
  return null;
}

/** in_range(user, src) || isobserver(user) */
const closeEnough = (user: Mob, A: Atom) => user.isType("/mob/dead/observer") || user.adjacent(A) || user.getTurf() === A.getTurf();

/** /obj/machinery/teleport/hub */
export class TeleportHub extends Machinery {
  override type = "/obj/machinery/teleport/hub";
  accuracy = 0;
  powerStation: TeleportStation | null = null;
  /** Calibration prevents mutation */
  calibrated = false;

  override initialize() {
    super.initialize();
    this.refreshParts();
    this.linkPowerStation();
  }
  override destroy() {
    if (this.powerStation) {
      this.powerStation.teleporterHub = null;
      this.powerStation = null;
    }
    super.destroy();
  }
  /** RefreshParts() */
  refreshParts() {
    this.accuracy = partRating(this, "/obj/item/stock_parts/matter_bin");
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (closeEnough(user, this)) out.push(`<span class='notice'>The status display reads: Probability of malfunction decreased by <b>${this.accuracy * 25 - 25}%</b>.</span>`);
    return out;
  }
  /** link_power_station() */
  linkPowerStation() {
    if (this.powerStation) return null;
    this.powerStation = locateAdjacent(this, TeleportStation);
    return this.powerStation;
  }
  override bumpedBy(AM: Atom) {
    if (isCentcomLevel(this.z)) {
      (AM as Mob).toChat?.("<span class='warning'>You can't use this here!</span>");
      return;
    }
    if (this.isReady()) this.teleport(AM);
  }
  override screwdriverAct(user: Mob, W: Item) {
    if (this.defaultDeconstructionScrewdriver(user, "tele-o", "tele0", W)) {
      // hub with panel open is off, so the station must be informed.
      if (this.powerStation?.engaged) {
        this.powerStation.engaged = false;
        this.updateIcon();
      }
      return true;
    }
    return false;
  }
  override crowbarAct(user: Mob, W: Item) {
    return this.defaultDeconstructionCrowbar(user, W);
  }
  /** teleport() */
  teleport(M: Atom) {
    const com = this.powerStation!.teleporterConsole;
    if (!com || com.destroyed) return;
    if (!com.target || com.target.destroyed) {
      com.target = null;
      this.visibleMessage("<span class='alert'>Cannot authenticate locked on coordinates. Please reinstate coordinate matrix.</span>");
      return;
    }
    if (!(M instanceof Movable)) return;
    if (!doTeleport(M, com.target, { channel: TELEPORT_CHANNEL_BLUESPACE })) return;
    this.usePowerOnce(5000);
    // oh dear a problem
    if (!this.calibrated && prob(30 - this.accuracy * 10)) {
      log(LogCategory.Game, `${M.name} (${keyName(M as Mob)}) was turned into a fly person`);
      // don't remove people from the round randomly you jerks
      if (M instanceof Human) {
        if (M.speciesId === "human") {
          M.toChat("<span class='italics'>You hear a buzzing in your ears.</span>");
          M.setSpecies("fly");
        }
        M.applyEffect(rand(120 - this.accuracy * 40, 180 - this.accuracy * 60), EffectType.Irradiate, 0);
      }
    }
    this.calibrated = false;
  }
  override updateIconState() {
    if (this.panelOpen) this.iconState = "tele-o";
    else if (this.isReady()) this.iconState = "tele1";
    else this.iconState = "tele0";
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** is_ready() */
  isReady() {
    const S = this.powerStation;
    return !this.panelOpen && !(this.stat & (BROKEN | NOPOWER)) && !!S && S.engaged && !(S.stat & (BROKEN | NOPOWER));
  }
}

/** /obj/machinery/teleport/hub/syndicate: an extra super matter bin */
class SyndicateTeleportHub extends TeleportHub {
  override type = "/obj/machinery/teleport/hub/syndicate";
  override initialize() {
    super.initialize();
    componentParts(this).push(world.spawn<Item>("/obj/item/stock_parts/matter_bin/super", null));
    this.refreshParts();
  }
}

/** /obj/machinery/teleport/station */
export class TeleportStation extends Machinery {
  override type = "/obj/machinery/teleport/station";
  engaged = false;
  teleporterConsole: TeleporterConsole | null = null;
  teleporterHub: TeleportHub | null = null;
  linkedStations: TeleportStation[] = [];
  efficiency = 0;

  override initialize() {
    super.initialize();
    this.refreshParts();
    this.linkConsoleAndHub();
  }
  /** RefreshParts() */
  refreshParts() {
    this.efficiency = partRating(this, "/obj/item/stock_parts/capacitor") - 1;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!this.panelOpen) out.push("<span class='notice'>The panel is <i>screwed</i> in, obstructing the linking device and wiring panel.</span>");
    else out.push("<span class='notice'>The <i>linking</i> device is now able to be <i>scanned</i> with a multitool.<br>The <i>wiring</i> can be <i>connected<i> to a nearby console and hub with a pair of wirecutters.</span>");
    if (closeEnough(user, this)) out.push(`<span class='notice'>The status display reads: This station can be linked to <b>${this.efficiency}</b> other station(s).</span>`);
    return out;
  }
  /** link_console_and_hub() */
  linkConsoleAndHub() {
    this.teleporterHub = locateAdjacent(this, TeleportHub);
    this.teleporterHub?.linkPowerStation();
    this.teleporterConsole = locateAdjacent(this, TeleporterConsole);
    this.teleporterConsole?.linkPowerStation();
    return !!this.teleporterHub && !!this.teleporterConsole;
  }
  override destroy() {
    if (this.teleporterHub) {
      this.teleporterHub.powerStation = null;
      this.teleporterHub.updateIcon();
      this.teleporterHub = null;
    }
    if (this.teleporterConsole) {
      this.teleporterConsole.powerStation = null;
      this.teleporterConsole = null;
    }
    super.destroy();
  }
  override multitoolAct(user: Mob, W: Item) {
    // multitool_check_buffer()
    if (!W.isType("/obj/item/multitool")) {
      user.toChat(`<span class='warning'>${e(W.name)} has no data buffer!</span>`);
      return true;
    }
    const M = W as Item & { buffer?: Atom | null };
    if (this.panelOpen) {
      M.buffer = this;
      user.toChat(`<span class='caution'>You download the data to the ${e(W.name)}'s buffer.</span>`);
    } else if (M.buffer instanceof TeleportStation && M.buffer !== this) {
      if (this.linkedStations.length < this.efficiency) {
        this.linkedStations.push(M.buffer);
        M.buffer = null;
        user.toChat(`<span class='caution'>You upload the data from the ${e(W.name)}'s buffer.</span>`);
      } else user.toChat("<span class='alert'>This station can't hold more information, try to use better parts.</span>");
    }
    return true;
  }
  override screwdriverAct(user: Mob, W: Item) {
    if (this.defaultDeconstructionScrewdriver(user, "controller-o", "controller", W)) {
      this.updateIcon();
      return true;
    }
    return false;
  }
  override crowbarAct(user: Mob, W: Item) {
    return this.defaultDeconstructionCrowbar(user, W);
  }
  override wirecutterAct(user: Mob, _W: Item) {
    if (this.panelOpen) {
      this.linkConsoleAndHub();
      user.toChat("<span class='caution'>You reconnect the station to nearby machinery.</span>");
    }
    return true;
  }
  override attackHand(user: Mob) {
    this.toggle(user);
    return true;
  }
  /** toggle() */
  toggle(user: Mob) {
    const hub = this.teleporterHub;
    const con = this.teleporterConsole;
    if (this.stat & (BROKEN | NOPOWER) || !hub || !con) return;
    if (con.target) {
      if (hub.panelOpen || hub.stat & (BROKEN | NOPOWER)) user.toChat("<span class='alert'>The teleporter hub isn't responding.</span>");
      else {
        this.engaged = !this.engaged;
        this.usePowerOnce(5000);
        user.toChat(`<span class='notice'>Teleporter ${this.engaged ? "" : "dis"}engaged!</span>`);
      }
    } else {
      user.toChat("<span class='alert'>No target detected.</span>");
      this.engaged = false;
    }
    hub.updateIcon();
    world.events.emit("touched", this, user, null);
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
    this.teleporterHub?.updateIcon();
  }
  override updateIconState() {
    if (this.panelOpen) this.iconState = "controller-o";
    else if (this.stat & (BROKEN | NOPOWER)) this.iconState = "controller-p";
    else if (this.teleporterConsole?.calibrating) this.iconState = "controller-c";
    else this.iconState = "controller";
  }
}

/** The console's two regimes */
const enum Regime {
  Teleporter = "Teleporter",
  Gate = "Gate",
}

/** /obj/machinery/computer/teleporter */
export class TeleporterConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/teleporter";
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  regimeSet: Regime = Regime.Teleporter;
  consoleId = "";
  powerStation: TeleportStation | null = null;
  calibrating = false;
  target: Atom | null = null;

  override initialize() {
    super.initialize();
    this.consoleId = `${rand(1000, 9999)}`;
    this.linkPowerStation();
  }
  override destroy() {
    if (this.powerStation) {
      this.powerStation.teleporterConsole = null;
      this.powerStation = null;
    }
    super.destroy();
  }
  /** link_power_station() */
  linkPowerStation() {
    if (this.powerStation) return null;
    this.powerStation = locateAdjacent(this, TeleportStation);
    return this.powerStation;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  /** ui_interact() */
  uiData(_user: Mob) {
    const L = (act: string, label: string) => `<a href='#' data-act='${act}'>${label}</a>`;
    let data = "<h3>Teleporter Status</h3>";
    const S = this.powerStation;
    if (!S) data += "<div class='statusDisplay'>No power station linked.</div>";
    else if (!S.teleporterHub) data += "<div class='statusDisplay'>No hub linked.</div>";
    else {
      data += `<div class='statusDisplay'>Current regime: ${this.regimeSet}<BR>`;
      data += `Current target: ${!this.target ? "None" : `${e(this.target.getTurf()?.area?.name ?? "")} ${this.regimeSet !== Regime.Gate ? "" : "Teleporter"}`}<BR>`;
      if (this.calibrating) data += "Calibration: <font color='yellow'>In Progress</font>";
      else if (S.teleporterHub.calibrated || S.teleporterHub.accuracy >= 3) data += "Calibration: <font color='green'>Optimal</font>";
      else data += "Calibration: <font color='red'>Sub-Optimal</font>";
      data += "</div><BR>";
      data += `${L("regimeset", "Change regime")}<BR>`;
      data += `${L("settarget", "Set target")}<BR>`;
      data += `<BR>${L("calibrate", "Calibrate Hub")}`;
    }
    return { html: data };
  }
  /** Topic() */
  async uiAct(user: Mob, action: string, _params: Record<string, unknown>) {
    if (!this.checkHubConnection()) {
      this.say("Error: Unable to detect hub.");
      return false;
    }
    if (this.calibrating) {
      this.say("Error: Calibration in progress. Stand by.");
      return false;
    }
    const S = this.powerStation!;
    const hub = S.teleporterHub!;
    switch (action) {
      case "regimeset":
        S.engaged = false;
        hub.updateIcon();
        hub.calibrated = false;
        this.resetRegime();
        break;
      case "settarget":
        S.engaged = false;
        hub.updateIcon();
        hub.calibrated = false;
        await this.setTarget(user);
        break;
      case "calibrate": {
        if (!this.target) {
          this.say("Error: No target set to calibrate to.");
          return false;
        }
        if (hub.calibrated || hub.accuracy >= 3) {
          this.say("Hub is already calibrated!");
          return false;
        }
        this.say("Processing hub calibration to target...");
        this.calibrating = true;
        S.updateIcon();
        // Better parts mean faster calibration
        this.addTimer(() => {
          this.calibrating = false;
          if (this.checkHubConnection()) {
            this.powerStation!.teleporterHub!.calibrated = true;
            this.say("Calibration complete.");
          } else this.say("Error: Unable to detect hub.");
          // the original carries on with a power station gone from under it, and runtimes there
          this.powerStation?.updateIcon();
          updateUIs(this);
        }, 50 * (3 - hub.accuracy));
        break;
      }
    }
    return true;
  }
  /** check_hub_connection() */
  checkHubConnection() {
    return !!this.powerStation && !!this.powerStation.teleporterHub;
  }
  /** reset_regime() */
  resetRegime() {
    this.target = null;
    this.regimeSet = this.regimeSet === Regime.Teleporter ? Regime.Gate : Regime.Teleporter;
  }
  /** set_target() */
  async setTarget(user: Mob) {
    const L = new Map<string, Atom>();
    const areaindex = new Map<string, number>();
    if (this.regimeSet === Regime.Teleporter) {
      for (const R of teleportBeacons) {
        if (!this.isEligible(R)) continue;
        const A = R.getTurf()!.area;
        if (R.renamed) L.set(avoidAssocDuplicateKeys(`${R.name} (${A.name})`, areaindex), R);
        else L.set(avoidAssocDuplicateKeys(A.name, areaindex), R);
      }
      for (const I of trackedImplants) {
        if (!I.impIn || !(I.loc instanceof Living) || !I.allowTeleport) continue;
        const M = I.loc;
        if (M.stat === Stat.Dead && M.timeOfDeath + I.lifespanPostmortem < world.time) continue;
        if (this.isEligible(I)) L.set(avoidAssocDuplicateKeys(`${M.realName} (${M.getTurf()?.area?.name ?? ""})`, areaindex), I);
      }
      const desc = await prompts.choose(user, "Please select a location to lock in.", [...L.keys()]);
      this.target = desc === null ? null : (L.get(desc) ?? null);
      const T = this.target?.getTurf() ?? null;
      log(LogCategory.Game, `${keyName(user)} has set the teleporter target to ${this.target?.name ?? ""} at ${areaCoord(T)}`);
    } else {
      for (const R of this.powerStation!.linkedStations) {
        if (this.isEligible(R) && R.teleporterHub) L.set(avoidAssocDuplicateKeys(R.getTurf()!.area.name, areaindex), R);
      }
      if (!L.size) {
        user.toChat("<span class='alert'>No active connected stations located.</span>");
        return;
      }
      const desc = await prompts.choose(user, "Please select a station to lock in.", [...L.keys()]);
      const targetStation = desc === null ? null : (L.get(desc) as TeleportStation | undefined);
      if (!targetStation?.teleporterHub) return;
      log(LogCategory.Game, `${keyName(user)} has set the teleporter target to ${targetStation.name} at ${areaCoord(targetStation.getTurf())}`);
      this.target = targetStation.teleporterHub;
      if (!targetStation.linkedStations.includes(this.powerStation!)) targetStation.linkedStations.push(this.powerStation!);
      targetStation.stat &= ~NOPOWER;
      if (targetStation.teleporterHub) {
        targetStation.teleporterHub.stat &= ~NOPOWER;
        targetStation.teleporterHub.updateIcon();
      }
      if (targetStation.teleporterConsole) {
        targetStation.teleporterConsole.stat &= ~NOPOWER;
        targetStation.teleporterConsole.updateIcon();
      }
    }
  }
  /** is_eligible() */
  isEligible(AM: Atom) {
    const T = AM.getTurf();
    if (!T) return false;
    if (isCentcomLevel(T.z) || isAwayLevel(T.z)) return false;
    const A = T.area;
    if (!A || A.noteleport) return false;
    return true;
  }
}

registerType("/obj/machinery/teleport/hub", TeleportHub);
registerType("/obj/machinery/teleport/hub/syndicate", SyndicateTeleportHub);
registerType("/obj/machinery/teleport/station", TeleportStation);
registerType("/obj/machinery/computer/teleporter", TeleporterConsole);
