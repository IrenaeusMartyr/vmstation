// the gateway + away missions. ported (simplified) from modules/awaymissions/gateway.dm. one random away
// mission gets loaded as its own z-level at boot (list in appsettings game.awayMissions). once the station
// gateway warms up (game.gatewayDelayMinutes after roundstart) anyone can switch it on and walk through
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { SSticker } from "../ticker";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";

/** the 8 frame pieces around the center. purely decorative, they light up with it */
export class GatewayFrame extends Machinery {
  override type = "/obj/machinery/gateway";
  override powerChange() {}
  setOn(on: boolean) {
    this.iconState = on ? "on" : "off";
  }
}

abstract class GatewayCenter extends GatewayFrame {
  active = false;
  override setOn(on: boolean) {
    this.active = on;
    this.iconState = on ? "oncenter" : "offcenter";
    for (const t of world.turfsInRange(this, 1)) for (const c of t.contents) if (c instanceof GatewayFrame && c !== this) c.setOn(on);
  }
  abstract other(): GatewayCenter | null;
  /** walking into an active gateway takes you through */
  override bumpedBy(thing: Atom) {
    const dest = this.other();
    if (!this.active || !dest || !dest.getTurf()) return;
    const out = dest.getTurf()!.getStep(2) ?? dest.getTurf()!; // come out the south side, like the original
    (thing as Atom & { forceMove(a: Atom): void }).forceMove(out);
    if ((thing as Mob).ckey) log(LogCategory.Game, `${(thing as Mob).ckey} went through the gateway to z${out.z}`);
  }
}

export class StationGateway extends GatewayCenter {
  override type = "/obj/machinery/gateway/centerstation";
  other() {
    return ([...world.atoms.values()].find((a) => a instanceof AwayGateway) as AwayGateway | undefined) ?? null;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (this.active) {
      this.setOn(false);
      user.toChat("<span class='notice'>You switch the gateway off.</span>");
      return true;
    }
    if (!this.other()) return user.toChat("<span class='warning'>Error: No destination found.</span>"), true;
    const readyAt = SSticker.roundStartedAt + (settings.game.gatewayDelayMinutes ?? 20) * 60_000;
    if (SSticker.phase !== "playing" || Date.now() < readyAt) {
      const mins = Math.max(1, Math.ceil((readyAt - Date.now()) / 60_000));
      return user.toChat(`<span class='warning'>Error: Warpspace triangulation in progress. Estimated time to completion: ${SSticker.phase === "playing" ? mins : "?"} minutes.</span>`), true;
    }
    this.setOn(true);
    this.other()!.setOn(true);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} switches on ${escapeHtml(this.name)}. The space inside it shimmers.</span>`);
    log(LogCategory.Game, `${user.ckey} activated the station gateway`);
    return true;
  }
}

export class AwayGateway extends GatewayCenter {
  override type = "/obj/machinery/gateway/centeraway";
  other() {
    return ([...world.atoms.values()].find((a) => a instanceof StationGateway) as StationGateway | undefined) ?? null;
  }
  override attackHand(user: Mob) {
    this.setOn(!this.active);
    return true;
  }
}

registerType("/obj/machinery/gateway", GatewayFrame);
registerType("/obj/machinery/gateway/centerstation", StationGateway);
registerType("/obj/machinery/gateway/centeraway", AwayGateway);
