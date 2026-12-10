// The bluespace teleporter: console (pick a beacon or a linked station) + power station (engage) + hub (walk in).
// Ported from machinery/teleporter.dm and computer/teleporter.dm. Skip calibration at your own risk: bzzzz
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Computer } from "./computer";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { partRating } from "./construction";
import { openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";
import { teleportBeacons } from "../items/beacon";
import { trackedImplants } from "../items/implants";
import { isAwayLevel, isCentcomLevel } from "../levels";
import { Stat } from "../../engine/mob";

const CARDINALS = [1, 2, 4, 8];
const near = <T>(m: Atom, cls: new (...a: never[]) => T): T | null => {
  const t = m.getTurf();
  for (const d of CARDINALS) {
    const x = t?.getStep(d)?.contents.find((c) => c instanceof cls);
    if (x) return x as T;
  }
  return null;
};
const isCentcom = (a: Atom) => a.z === 1;

export class TeleportHub extends Machinery {
  override type = "/obj/machinery/teleport/hub";
  accuracy = 0;
  calibrated = false;
  station(): TeleportStation | null {
    return near(this, TeleportStation);
  }
  refreshParts() {
    this.accuracy = partRating(this, "/obj/item/stock_parts/matter_bin");
  }
  override initialize() {
    super.initialize();
    this.refreshParts();
    if (this.isType("/obj/machinery/teleport/hub/syndicate")) this.accuracy += 3;
  }
  ready() {
    const s = this.station();
    return !this.panelOpen && !(this.stat & (BROKEN | NOPOWER)) && !!s?.engaged && !(s.stat & (BROKEN | NOPOWER));
  }
  override updateIconState() {
    this.iconState = this.panelOpen ? "tele-o" : this.ready() ? "tele1" : "tele0";
  }
  override screwdriverAct(user: Mob, tool: Item) {
    const r = super.screwdriverAct(user, tool);
    const s = this.station();
    if (this.panelOpen && s?.engaged) s.engaged = false; // hub with panel open is off, so the station must be informed
    this.updateIcon();
    return r;
  }
  override bumpedBy(thing: Atom) {
    if (isCentcom(this)) return void (thing as Mob).toChat?.("<span class='warning'>You can't use this here!</span>");
    if (this.ready() && thing instanceof Movable) this.teleport(thing);
  }
  teleport(M: Movable) {
    const com = this.station()?.console();
    if (!com || com.destroyed) return;
    if (!com.target || com.target.destroyed) {
      com.target = null;
      this.visibleMessage("<span class='alert'>Cannot authenticate locked on coordinates. Please reinstate coordinate matrix.</span>");
      return;
    }
    if (!doTeleport(M, com.target, { channel: TELEPORT_CHANNEL_BLUESPACE })) return;
    this.usePowerOnce(5000);
    if (!this.calibrated && prob(30 - this.accuracy * 10)) {
      // Oh dear a problem
      log(LogCategory.Game, `${M.name} was turned into a fly person by an uncalibrated teleporter`);
      // Don't remove people from the round randomly
      if (M instanceof Human) {
        if (M.speciesId === "human") {
          M.toChat("<span class='italics'>You hear a buzzing in your ears.</span>");
          M.setSpecies("fly");
        }
        M.radiation += rand(120 - this.accuracy * 40, 180 - this.accuracy * 60);
      }
    }
    this.calibrated = false;
  }
}

export class TeleportStation extends Machinery {
  override type = "/obj/machinery/teleport/station";
  engaged = false;
  linked: TeleportStation[] = [];
  efficiency = 0;
  hub(): TeleportHub | null {
    return near(this, TeleportHub);
  }
  console(): TeleporterConsole | null {
    return near(this, TeleporterConsole);
  }
  refreshParts() {
    this.efficiency = partRating(this, "/obj/item/stock_parts/capacitor") - 1;
  }
  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  override updateIconState() {
    this.iconState = this.panelOpen ? "controller-o" : this.stat & (BROKEN | NOPOWER) ? "controller-p" : this.console()?.calibrating ? "controller-c" : "controller";
  }
  override powerChange() {
    super.powerChange();
    this.hub()?.updateIcon();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("multitool")) {
      const mt = item as Item & { buffer?: Atom | null };
      if (this.panelOpen) {
        mt.buffer = this;
        user.toChat(`<span class='caution'>You download the data to the ${escapeHtml(item.name)}'s buffer.</span>`);
      } else if (mt.buffer instanceof TeleportStation && mt.buffer !== this) {
        if (this.linked.length >= this.efficiency) return user.toChat("<span class='alert'>This station can't hold more information, try to use better parts.</span>"), true;
        this.linked.push(mt.buffer);
        mt.buffer = null;
        user.toChat(`<span class='caution'>You upload the data from the ${escapeHtml(item.name)}'s buffer.</span>`);
      }
      return true;
    }
    if (item.isTool("wirecutter") && this.panelOpen) {
      user.toChat("<span class='caution'>You reconnect the station to nearby machinery.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.toggle(user);
    return true;
  }
  toggle(user: Mob) {
    const hub = this.hub(), com = this.console();
    if (this.stat & (BROKEN | NOPOWER) || !hub || !com) return;
    if (com.target) {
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
  }
}

export class TeleporterConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/teleporter";
  regime: "Teleporter" | "Gate" = "Teleporter";
  calibrating = false;
  target: Atom | null = null;
  uiKind = "teleporter";
  uiSize: [number, number] = [380, 300];
  station(): TeleportStation | null {
    return near(this, TeleportStation);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  /** Original set_target choices */
  options(): { id: number; name: string }[] {
    if (this.regime === "Gate") {
      return (this.station()?.linked ?? []).filter((s) => !s.destroyed && s.hub() && !isCentcom(s)).map((s) => ({ id: s.id, name: s.getTurf()?.area?.name ?? "station" }));
    }
    const out: { id: number; name: string }[] = [];
    // avoid_assoc_duplicate_keys(): "name (2)" for the second of a name
    const areaindex = new Map<string, number>();
    const key = (k: string) => {
      const n = areaindex.get(k);
      if (n) {
        areaindex.set(k, n + 1);
        return `${k} (${n + 1})`;
      }
      areaindex.set(k, 1);
      return k;
    };
    for (const R of teleportBeacons) {
      if (!this.isEligible(R)) continue;
      const A = R.getTurf()!.area;
      out.push({ id: R.id, name: key(R.renamed ? `${R.name} (${A.name})` : A.name) });
    }
    for (const I of trackedImplants) {
      if (!I.impIn || !(I.loc instanceof Living) || !I.allowTeleport) continue;
      const M = I.loc;
      if (M.stat === Stat.Dead && M.timeOfDeath + I.lifespanPostmortem < world.time) continue;
      if (this.isEligible(I)) out.push({ id: I.id, name: key(`${M.realName} (${M.getTurf()?.area.name})`) });
    }
    return out;
  }
  /** is_eligible(): not at CentCom or away, nor where teleporting is forbidden */
  isEligible(AM: Atom) {
    const T = AM.getTurf();
    if (!T) return false;
    if (isCentcomLevel(T.z) || isAwayLevel(T.z)) return false;
    return !!T.area && !T.area.noteleport;
  }
  uiData() {
    const s = this.station();
    const hub = s?.hub();
    return {
      station: !!s, hub: !!hub, regime: this.regime, options: this.options(),
      target: this.target ? (this.target.getTurf()?.area?.name ?? "?") : null,
      calibration: this.calibrating ? "In Progress" : hub && (hub.calibrated || hub.accuracy >= 3) ? "Optimal" : "Sub-Optimal",
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const s = this.station();
    const hub = s?.hub();
    if (!s || !hub) return this.say("Error: Unable to detect hub."), false;
    if (this.calibrating) return this.say("Error: Calibration in progress. Stand by."), false;
    switch (action) {
      case "regime":
        s.engaged = false;
        hub.calibrated = false;
        hub.updateIcon();
        this.target = null;
        this.regime = this.regime === "Teleporter" ? "Gate" : "Teleporter";
        return true;
      case "target": {
        const pickId = Number(params.id);
        if (!this.options().some((o) => o.id === pickId)) return false;
        s.engaged = false;
        hub.calibrated = false;
        hub.updateIcon();
        const t = world.get(pickId);
        if (!t) return false;
        if (t instanceof TeleportStation) {
          // Gate mode: aim at their hub, and they get linked back to us for free
          this.target = t.hub();
          if (!t.linked.includes(s)) t.linked.push(s);
          t.engaged = true;
          t.hub()?.updateIcon();
        } else this.target = t;
        log(LogCategory.Game, `${user.ckey} set the teleporter target to ${t.name} at ${t.x},${t.y},${t.z}`);
        return true;
      }
      case "calibrate":
        if (!this.target) return this.say("Error: No target set to calibrate to."), false;
        if (hub.calibrated || hub.accuracy >= 3) return this.say("Hub is already calibrated!"), false;
        this.say("Processing hub calibration to target...");
        this.calibrating = true;
        s.updateIcon();
        this.addTimer(() => {
          this.calibrating = false;
          if (this.station()?.hub() === hub) {
            hub.calibrated = true;
            this.say("Calibration complete.");
          } else this.say("Error: Unable to detect hub.");
          s.updateIcon();
          updateUIs(this);
        }, 50 * Math.max(1, 3 - hub.accuracy)); // Better parts mean faster calibration
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/teleport/hub", TeleportHub);
registerType("/obj/machinery/teleport/station", TeleportStation);
registerType("/obj/machinery/computer/teleporter", TeleporterConsole);
