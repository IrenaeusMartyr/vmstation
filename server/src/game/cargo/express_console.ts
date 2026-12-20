// The express supply console and its beacons (modules/cargo/expressconsole.dm, supplypod_beacon.dm). The console
// buys a crate straight out of the cargo budget and drops it in a supply pod onto the cargo bay or a linked beacon;
// emagged, it sends eight pods of the order to random spots in one random station area, at a bulk discount
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { theStationAreas } from "../../engine/area";
import { registerType } from "../../engine/registry";
import { boardStateOf } from "../machinery/construction";
import { Living } from "../mobs/living";
import { Human, isBlockedTurf } from "../mobs/human";
import { departmentBudgets, adjustDepartment } from "../economy";
import { prompts } from "../input";
import type { UIHost } from "../ui";
import { pick, strippedInput } from "../util";
import { CargoConsole, cargo } from "./cargo";
import { supplyPackMap, supplyPacks, type SupplyPack } from "./packs";
import { SupplyOrder } from "./order";
import { launchPod } from "./supplypod";

/** The beacon's update_status() states */
enum BeaconStatus {
  Linked = 1,
  Ready,
  Launch,
  Unlink,
  Unready,
}

const MAX_EMAG_ROCKETS = 8;
const BEACON_COST = 500;
/** The bulk discount on eight emagged pods */
const EMAG_COST_MULTIPLIER = 0.72 * MAX_EMAG_ROCKETS;
/** MAX_MESSAGE_LEN: stripped_input()'s default cap */
const MAX_MESSAGE_LEN = 1024;
const BLOCKADE_WARNING = "Bluespace instability detected. Delivery impossible.";
/** The default landing zone, the cargo bay */
const CARGO_BAY = "/area/quartermaster/storage";

const isSilicon = (m: Mob) => m.isType("/mob/living/silicon");
/** canUseTopic() */
const canUseTopic = (user: Mob, A: Atom, beClose: boolean) => (user as Mob & { canUseTopic?(A: Atom, beClose?: boolean): boolean }).canUseTopic?.(A, beClose) ?? false;

/** The open floor of an area that nothing blocks */
function emptyFloors(A: Area): Turf[] {
  return A.turfs.filter((T) => T.isType("/turf/open/floor") && !isBlockedTurf(T));
}

export class SupplyPodBeacon extends Item {
  override type = "/obj/item/supplypod_beacon";
  expressConsole: ExpressConsole | null = null;
  linked = false;
  ready = false;
  launched = false;

  updateStatus(consoleStatus?: BeaconStatus): void {
    switch (consoleStatus) {
      case BeaconStatus.Linked:
        this.linked = true;
        this.playSound("sound/machines/twobeep.ogg", 50, false);
        break;
      case BeaconStatus.Ready:
        this.ready = true;
        break;
      case BeaconStatus.Launch:
        this.launched = true;
        this.playSound("sound/machines/triple_beep.ogg", 50, false);
        this.playSound("sound/machines/warning-buzzer.ogg", 50, false);
        // The time it takes a supply pod to land
        this.addTimer(() => this.endLaunch(), 3300);
        break;
      case BeaconStatus.Unlink:
        this.linked = false;
        this.playSound("sound/machines/synth_no.ogg", 50, false);
        break;
      case BeaconStatus.Unready:
        this.ready = false;
        break;
    }
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.launched) o.push({ icon: this.icon, state: "sp_green", layer: 0.1 });
    else if (this.ready) o.push({ icon: this.icon, state: "sp_yellow", layer: 0.1 });
    else if (this.linked) o.push({ icon: this.icon, state: "sp_orange", layer: 0.1 });
    return o;
  }

  private endLaunch(): void {
    this.launched = false;
    this.updateStatus();
  }

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (!this.expressConsole) l.push(`<span class='notice'>${e(this.name)} is not currently linked to an Express Supply console.</span>`);
    else l.push("<span class='notice'>Alt-click to unlink it from the Express Supply console.</span>");
    return l;
  }

  override destroy() {
    if (this.expressConsole) this.expressConsole.beacon = null;
    super.destroy();
  }

  unlinkConsole(): void {
    if (this.expressConsole) {
      this.expressConsole.beacon = null;
      this.expressConsole = null;
    }
    this.updateStatus(BeaconStatus.Unlink);
    this.updateStatus(BeaconStatus.Unready);
  }

  linkConsole(C: ExpressConsole, user: Mob): void {
    // The new console's old beacon is unlinked from it
    C.beacon?.unlinkConsole();
    if (this.expressConsole) this.expressConsole.beacon = null;
    this.expressConsole = C;
    C.beacon = this;
    this.updateStatus(BeaconStatus.Linked);
    if (C.usingBeacon) this.updateStatus(BeaconStatus.Ready);
    user.toChat(`<span class='notice'>${e(this.name)} linked to ${e(C.name)}.</span>`);
  }

  override altClick(user: Mob) {
    if (!canUseTopic(user, this, !isSilicon(user))) return true;
    if (this.expressConsole) this.unlinkConsole();
    else user.toChat("<span class='notice'>There is no linked console!</span>");
    return true;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!W.isType("/obj/item/pen")) return super.attackBy(W, user, params);
    void this.tag(user);
    return true;
  }

  /** A tag visible from the linked express console: the datum's tag, which is never set, so it's always " ()" */
  private async tag(user: Mob): Promise<void> {
    const newBeaconName = strippedInput(await prompts.text(user, "", "What would you like the tag to be?", MAX_MESSAGE_LEN));
    if (!canUseTopic(user, this, true)) return;
    if (newBeaconName) this.name += " ()";
  }
}
registerType("/obj/item/supplypod_beacon", SupplyPodBeacon);

/** packin_up()'s groups: every group, with the packs this console sells */
interface PackGroup {
  name: string;
  packs: SupplyPack[];
}

export class ExpressConsole extends CargoConsole implements UIHost {
  override type = "/obj/machinery/computer/cargo/express";
  message = "";
  /** How many beacons it has printed, for their names */
  printedBeacons = 0;
  memePackData: Map<string, PackGroup> | null = null;
  beacon: SupplyPodBeacon | null = null;
  /** Where the pods land */
  landingzone: Area | null = null;
  podType = "/obj/structure/closet/supplypod";
  /** Printing beacons, counted down by the window */
  cooldown = 0;
  /** Swipe an ID to unlock */
  locked = true;
  /** Delivering to the beacon rather than the cargo bay */
  usingBeacon = false;
  override uiKind = "browse";
  override uiSize: [number, number] = [1000, 800];

  override initialize() {
    super.initialize();
    this.packinUp();
  }

  override destroy() {
    this.beacon?.unlinkConsole();
    super.destroy();
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if ((W.isType("/obj/item/card/id") || W.isType("/obj/item/pda")) && this.allowed(user)) {
      this.locked = !this.locked;
      user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the interface.</span>`);
      return true;
    }
    if (W.isType("/obj/item/disk/cargo/bluespace_pod")) {
      // Doesn't affect the circuit board, so it can be reversed
      this.podType = "/obj/structure/closet/supplypod/bluespacepod";
      user.toChat(`<span class='notice'>You insert the disk into ${e(this.name)}, allowing for advanced supply delivery vehicles.</span>`);
      W.qdel();
      return true;
    }
    if (W instanceof SupplyPodBeacon) {
      if (W.expressConsole !== this) {
        W.linkConsole(this, user);
        return true;
      }
      user.toChat(`<span class='notice'>${e(this.name)} is already linked to ${e(W.name)}.</span>`);
    }
    return super.attackBy(W, user, params);
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    user?.visibleMessage(`<span class='warning'>${e(user.name)} swipes a suspicious card through ${e(this.name)}!</span>`, "<span class='notice'>You change the routing protocols, allowing the Supply Pod to land anywhere on the station.</span>");
    this.emagged = true;
    const board = boardStateOf(this);
    if (board) board.emagged = true;
    this.packinUp();
    return true;
  }

  /** packin_up(): every group, each with the packs that aren't hidden or special (or contraband, unless emagged) */
  packinUp(): void {
    this.memePackData = new Map();
    for (const P of supplyPacks()) {
      if (!this.memePackData.has(P.group)) this.memePackData.set(P.group, { name: P.group, packs: [] });
      if (P.hidden || P.special) continue;
      if (!this.emagged && P.contraband) continue;
      this.memePackData.get(P.group)!.packs.push(P);
    }
  }

  uiTitle() {
    return this.name;
  }

  override uiData(user: Mob) {
    const canBeacon = !!this.beacon && (!!this.beacon.loc?.isTurf() || this.beacon.loc instanceof Mob);
    const hasAccount = "CAR" in departmentBudgets;
    const points = departmentBudgets.CAR ?? 0;
    const siliconUser = user.hasUnlimitedAccess();
    const beaconzone = this.beacon ? (this.beacon.getTurf()?.area?.name ?? "") : "";
    const canBuyBeacon = this.cooldown <= 0 && points >= BEACON_COST;
    const beaconError = this.usingBeacon && !canBeacon ? "(BEACON ERROR)" : "";
    const beaconName = this.beacon ? this.beacon.name : "No Beacon Found";
    const printMsg = this.cooldown > 0 ? `Print Beacon for ${BEACON_COST} credits (${this.cooldown})` : `Print Beacon for ${BEACON_COST} credits`;
    this.message = "Sales are near-instantaneous - please choose carefully.";
    if (cargo.supplyBlocked) this.message = BLOCKADE_WARNING;
    // The beacon was destroyed
    if (this.usingBeacon && !this.beacon) this.message = "BEACON ERROR: BEACON MISSING";
    // Its holder must be on a turf
    else if (this.usingBeacon && !canBeacon) this.message = "BEACON ERROR: MUST BE EXPOSED";
    if (this.emagged) this.message = "(&!#@ERROR: ROUTING_#PROTOCOL MALF(*CT#ON. $UG%ESTE@ ACT#0N: !^/PULS3-%E)ET CIR*)ITB%ARD.";
    if (!this.memePackData) this.packinUp();
    // The cooldown for printing beacons counts down as the window updates
    if (this.cooldown > 0) this.cooldown--;

    const button = (label: string, act: string, state: "" | "selected" | "disabled", p: Record<string, unknown> = {}, tooltip = "") => {
      if (state === "disabled") return `<span class='linkOff'${tooltip ? ` title='${e(tooltip)}'` : ""}>${label}</span>`;
      return `<a href='#'${state === "selected" ? " class='linkOn'" : ""} data-act='${act}' data-p='${e(JSON.stringify(p))}'${tooltip ? ` title='${e(tooltip)}'` : ""}>${label}</a>`;
    };
    let html = "<div class='notice'>";
    if (siliconUser) html += `<b>Interface Lock:</b> ${button(this.locked ? "Engaged" : "Disengaged", "lock", "")}`;
    else html += `Swipe a QM-Level ID card to ${this.locked ? "unlock" : "lock"} this interface.`;
    html += "</div>";
    if (!this.locked) {
      html += "<div class='statusDisplay'><h3>Express Cargo Console</h3>";
      html += `<b>Landing Location:</b> ${button(" Cargo Bay", "LZCargo", this.usingBeacon ? "" : "selected")} `;
      html += `${button(` ${e(beaconzone)} (${e(beaconName)})`, "LZBeacon", this.beacon ? (this.usingBeacon ? "selected" : "") : "disabled")} `;
      html += `${button(` ${printMsg}`, "printBeacon", canBuyBeacon ? "" : "disabled")}<br>`;
      html += `<b>Credits:</b> ${hasAccount ? Math.floor(points) : ""}<br>`;
      html += `<b>Notice:</b> ${e(this.message)}</div>`;
      for (const group of this.memePackData!.values()) {
        html += `<h3>${e(group.name)}</h3><table style='width:100%'>`;
        for (const P of group.packs) html += `<tr><td>${e(P.name)}</td><td style='text-align:right'>${button(`${P.cost} Credits ${beaconError}`, "add", canBeacon || !this.usingBeacon ? "" : "disabled", { id: P.id }, P.desc || P.name)}</td></tr>`;
        html += "</table>";
      }
    }
    return { html };
  }

  /** ui_act(): with no lock check, and the "add" pack looked up from every pack there is */
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "LZCargo":
        this.usingBeacon = false;
        // The ready light on the beacon turns off
        this.beacon?.updateStatus(BeaconStatus.Unready);
        return true;
      case "LZBeacon":
        this.usingBeacon = true;
        this.beacon?.updateStatus(BeaconStatus.Ready);
        return true;
      case "printBeacon":
        if ("CAR" in departmentBudgets && adjustDepartment("CAR", -BEACON_COST)) {
          // A ten second cooldown to prevent spam
          this.cooldown = 10;
          const C = world.spawn<SupplyPodBeacon>("/obj/item/supplypod_beacon", this.loc);
          C.linkConsole(this, user);
          // The first one out is beacon #1
          this.printedBeacons++;
          this.beacon!.name = `Supply Pod Beacon #${this.printedBeacons}`;
        }
        return true;
      case "add":
        return this.addOrder(user, String(params.id));
    }
    return false;
  }

  /** "add": make the supply order, then send it */
  private addOrder(user: Mob, id: string): boolean {
    const pack = supplyPackMap().get(id);
    if (!pack) return false;
    let name: string | null = "*None Provided*";
    let rank = "*None Provided*";
    if (user instanceof Human) {
      name = user.getAuthentificationName();
      rank = user.getAssignment("No id", "No job", true);
    } else if (isSilicon(user) && user instanceof Living) {
      name = user.realName;
      rank = "Silicon";
    }
    const SO = new SupplyOrder(pack, name, rank, user.userkey, "");
    const hasAccount = "CAR" in departmentBudgets;
    const pointsToCheck = hasAccount ? departmentBudgets.CAR : 0;
    if (!this.emagged) {
      if (SO.pack.cost > pointsToCheck) return false;
      let LZ: Turf | null = null;
      // Beacons over the cargo bay
      if (this.beacon && this.usingBeacon) {
        LZ = this.beacon.getTurf();
        this.beacon.updateStatus(BeaconStatus.Launch);
      } else if (!this.usingBeacon) {
        // Without a cargo bay on the station, it lands in the console's own area
        this.landingzone = world.areas.get(CARGO_BAY) ?? this.getTurf()?.area ?? null;
        const emptyTurfs = this.landingzone ? emptyFloors(this.landingzone) : [];
        if (emptyTurfs.length) LZ = pick(emptyTurfs);
      }
      if (SO.pack.cost > pointsToCheck || !LZ) return false;
      adjustDepartment("CAR", -SO.pack.cost);
      launchPod(LZ, this.podType, SO);
      this.updateIcon();
      return true;
    }
    // Bulk discount
    if (SO.pack.cost * EMAG_COST_MULTIPLIER > pointsToCheck) return false;
    this.landingzone = world.areas.get(pick([...theStationAreas()])) ?? null;
    const emptyTurfs = this.landingzone ? emptyFloors(this.landingzone) : [];
    if (!emptyTurfs.length) return false;
    adjustDepartment("CAR", -(SO.pack.cost * EMAG_COST_MULTIPLIER));
    SO.generateRequisition(this.getTurf());
    for (let i = 0; i < MAX_EMAG_ROCKETS; i++) {
      // Fewer floors than rockets: the rest are launched at nothing, into nullspace
      const LZ = emptyTurfs.length ? emptyTurfs.splice(Math.floor(Math.random() * emptyTurfs.length), 1)[0] : null;
      launchPod(LZ, this.podType, SO);
      this.updateIcon();
    }
    return true;
  }
}
registerType("/obj/machinery/computer/cargo/express", ExpressConsole);
