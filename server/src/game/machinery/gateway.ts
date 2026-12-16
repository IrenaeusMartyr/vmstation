// The gateway, from modules/awaymissions/gateway.dm (and the away mission spawn landmarks from zlevel.dm).
// A gateway is a center piece with its eight frame pieces around it; the center only works with all eight
// present. The station gateway takes a while to triangulate after the server starts (GATEWAY_DELAY), needs power
// and draws 5000 W a tick while open, and sends whoever walks into it out of the south side of the away gateway,
// or to a random away mission spawn if that gate hasn't been calibrated with a multitool. The away gateway sends
// people back, refusing anyone carrying (or carried by, or carrying someone with) an exile implant.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, NO_POWER_USE, IDLE_POWER_USE } from "./machinery";
import { Living } from "../mobs/living";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
/** world.time at boot: the triangulation delay counts from here */
const bootedAt = Date.now();
/** GLOB.awaydestinations: the away mission spawn landmarks */
const awaydestinations: Atom[] = [];
/** GLOB.the_gateway */
export let theGateway: StationGateway | null = null;

export class Gateway extends Machinery {
  override type = "/obj/machinery/gateway";
  /** Turning it would mix up the sprites of its parts */
  override shuttleRotate() {}
  active = 0;
  checkparts = true;
  calibrated = true;
  linked: Gateway[] = [];
  /** Is this the centerpiece? */
  canLink = false;
  get randomspawns() {
    return awaydestinations.filter((a) => !a.destroyed && a.loc);
  }
  override initialize() {
    super.initialize();
    this.updateIcon();
    // the bottom row of frame pieces can be walked over
    if (!(this instanceof GatewayCenter) && [2, 6, 10].includes(this.dir)) this.density = false;
  }
  override powerChange() {}
  toggleoff() {
    for (const G of this.linked) {
      G.active = 0;
      G.updateIcon();
    }
    this.active = 0;
    this.updateIcon();
  }
  /** detect(): all eight frame pieces around the centre */
  detect(): boolean {
    if (!this.canLink) return false;
    this.linked = [];
    for (const d of ALLDIRS) {
      const G = this.getTurf()?.getStep(d)?.contents.find((c): c is Gateway => c instanceof Gateway);
      if (G) {
        this.linked.push(G);
        continue;
      }
      this.toggleoff();
      break;
    }
    return this.linked.length === 8 || !this.checkparts;
  }
  override updateIconState() {
    this.iconState = this.active ? "on" : "off";
  }
  override attackHand(user: Mob) {
    if (!this.detect()) return false;
    if (!this.active) this.toggleon(user);
    else this.toggleoff();
    return true;
  }
  toggleon(_user: Mob) {}
  /** safe_throw_at(): gateways don't get thrown around */
  override throwAt() {
    return false;
  }
}

abstract class GatewayCenter extends Gateway {
  override canLink = true;
  override density = true;
  override updateIconState() {
    this.iconState = this.active ? "oncenter" : "offcenter";
  }
  turnOnLinked() {
    for (const G of this.linked) {
      G.active = 1;
      G.updateIcon();
    }
    this.active = 1;
    this.updateIcon();
  }
  /** client.move_delay: a short pause after stepping through */
  delayStep(AM: Movable) {
    if (AM instanceof Mob) AM.nextStep = Math.max(AM.nextStep, Date.now() + 500);
  }
}

export class StationGateway extends GatewayCenter {
  override type = "/obj/machinery/gateway/centerstation";
  /** attack_ghost(): observers step through without it being on */
  override attackGhost(user: Mob): boolean {
    if (this.awaygate && !this.awaygate.destroyed) user.forceMove(this.awaygate.loc);
    else user.toChat(`${e(this.name)} has no destination.`);
    return super.attackGhost(user);
  }
  wait = 0;
  awaygate: AwayGateway | null = null;
  override initialize() {
    super.initialize();
    this.usePower = IDLE_POWER_USE;
    if (!theGateway) theGateway = this;
    this.wait = bootedAt + (settings.game.gatewayDelayMinutes ?? 20) * 60_000;
    this.awaygate = [...world.instancesOf(AwayGateway)][0] ?? null;
  }
  override destroy() {
    if (theGateway === this) theGateway = null;
    super.destroy();
  }
  override process(seconds: number) {
    if (this.stat & NOPOWER && this.usePower) {
      if (this.active) this.toggleoff();
      return undefined;
    }
    if (this.active) this.usePowerOnce(5000);
    return undefined;
  }
  override toggleon(user: Mob) {
    if (!this.detect()) return;
    if (this.stat & NOPOWER) return;
    if (!this.awaygate) return void user.toChat("<span class='notice'>Error: No destination found.</span>");
    if (Date.now() < this.wait) return void user.toChat(`<span class='notice'>Error: Warpspace triangulation in progress. Estimated time to completion: ${displayTime(this.wait - Date.now())}.</span>`);
    this.turnOnLinked();
    log(LogCategory.Game, `${user.userkey} activated the station gateway`);
  }
  /** Bumped(): through to the away gateway, or a random away spawn if it isn't calibrated */
  override bumpedBy(AM: Atom) {
    if (!this.active || !this.detect()) return;
    const away = this.awaygate;
    if (!away || away.destroyed) return;
    const M = AM as Movable;
    if (away.calibrated) {
      const out = away.getTurf()?.getStep(2);
      if (!out) return;
      M.forceMove(out);
      M.dir = 2;
      this.delayStep(M);
      return;
    }
    if (!this.randomspawns.length) return;
    const dest = pick(this.randomspawns);
    M.forceMove(dest.getTurf());
    M.dir = 2;
    this.usePowerOnce(5000);
  }
}

export class AwayGateway extends GatewayCenter {
  override type = "/obj/machinery/gateway/centeraway";
  override attackGhost(user: Mob): boolean {
    if (this.stationgate && !this.stationgate.destroyed) user.forceMove(this.stationgate.loc);
    else user.toChat(`${e(this.name)} has no destination.`);
    return super.attackGhost(user);
  }
  stationgate: StationGateway | null = null;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
    this.stationgate = [...world.instancesOf(StationGateway)][0] ?? null;
    // a gateway loaded after the station's still becomes its destination
    if (this.stationgate && !this.stationgate.awaygate) this.stationgate.awaygate = this;
  }
  override multitoolAct(user: Mob, _tool: Item) {
    if (this.calibrated) user.toChat("The gate is already calibrated, there is no work for you to do here.");
    else {
      user.toChat("<span class='boldnotice'>Recalibration successful!</span>: This gate's systems have been fine tuned.  Travel to this gate will now be on target.");
      this.calibrated = true;
    }
    return true;
  }
  override toggleon(user: Mob) {
    if (!this.detect()) return;
    if (!this.stationgate) return void user.toChat("<span class='notice'>Error: No destination found.</span>");
    this.turnOnLinked();
  }
  checkExileImplant(L: Living) {
    if (L.implants.some((I) => I.isType("/obj/item/implant/exile"))) {
      L.toChat("The station gate has detected your exile implant and is blocking your entry.");
      return true;
    }
    return false;
  }
  override bumpedBy(AM: Atom) {
    if (!this.detect() || !this.active) return;
    const station = this.stationgate;
    if (!station || station.destroyed) return;
    if (AM instanceof Living) {
      if (this.checkExileImplant(AM)) return;
    } else {
      for (const L of AM.contents) if (L instanceof Living && this.checkExileImplant(L)) {
        this.say(`Rejecting ${AM.name}: Exile implant detected in contained lifeform.`);
        return;
      }
    }
    for (const L of (AM as Movable & { buckledMobs?: Living[] }).buckledMobs ?? []) if (this.checkExileImplant(L)) {
      this.say(`Rejecting ${AM.name}: Exile implant detected in close proximity lifeform.`);
      return;
    }
    const out = station.getTurf()?.getStep(2);
    if (!out) return;
    const M = AM as Movable;
    M.forceMove(out);
    M.dir = 2;
    this.delayStep(M);
  }
}

/** centeraway/admin: a compact gate that's always complete, and the station gate's destination if it had none */
export class AdminAwayGateway extends AwayGateway {
  override type = "/obj/machinery/gateway/centeraway/admin";
  override detect() {
    return true;
  }
}

/** /obj/effect/landmark/awaystart registers itself as an away destination */
world.events.on("atomSpawned", (a: Atom) => {
  if (a.isType("/obj/effect/landmark/awaystart")) awaydestinations.push(a);
});

function displayTime(ms: number) {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m} minute${m === 1 ? "" : "s"}${r ? ` and ${r} second${r === 1 ? "" : "s"}` : ""}`;
}

registerType("/obj/machinery/gateway", Gateway);
registerType("/obj/machinery/gateway/centerstation", StationGateway);
registerType("/obj/machinery/gateway/centeraway", AwayGateway);
registerType("/obj/machinery/gateway/centeraway/admin", AdminAwayGateway);
void e;
