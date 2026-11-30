// shuttle consoles (/obj/machinery/computer/shuttle). Pick a destination, fly there via hyperspace.
// Used by the syndicate infiltrator, ferry, mining shuttle, labor shuttle, whiteship...
import { Computer } from "../machinery/computer";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { escapeHtml } from "../../engine/atom";
import type { UIHost } from "../ui";
import { SSshuttle } from "./emergency";
import { docks } from "./shuttle";
import { log, LogCategory } from "../../log";

export class ShuttleConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/shuttle";
  shuttleId = "";
  possibleDestinations = "";
  moving = false;
  uiKind = "shuttleconsole";
  uiSize: [number, number] = [340, 320];

  shuttle() {
    return SSshuttle.shuttles.get(this.shuttleId) ?? [...SSshuttle.shuttles.values()].find((s) => s.id === this.shuttleId || s.currentDock?.startsWith(this.shuttleId));
  }

  uiData() {
    const sh = this.shuttle();
    const dests = this.possibleDestinations.split(";").filter((d) => docks.has(d));
    return {
      status: !sh ? "Shuttle not found" : this.moving ? "In transit" : `Docked at ${docks.get(sh.currentDock ?? "")?.name ?? sh.currentDock ?? "unknown"}`,
      destinations: dests.map((d) => ({ id: d, name: docks.get(d)?.name ?? d, current: sh?.currentDock === d })),
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "move" || this.moving) return false;
    if (!this.allowed(user)) {
      this.deny(user);
      return false;
    }
    const sh = this.shuttle();
    const dest = String(params.dest);
    if (!sh || !this.possibleDestinations.split(";").includes(dest) || !docks.has(dest) || sh.currentDock === dest) return false;
    this.moving = true;
    this.say("Shuttle departing. Please stand away from the doors.");
    log(LogCategory.Game, `${user.ckey} sent shuttle ${sh.id} to ${dest}`);
    this.addTimer(() => {
      SSshuttle.moveToTransit(sh);
      this.addTimer(() => {
        SSshuttle.moveToDock(sh, dest);
        this.moving = false;
        user.toChat(`<span class='notice'>The shuttle arrives at ${escapeHtml(docks.get(dest)?.name ?? dest)}.</span>`);
      }, sh.id === "syndicate" ? 200 : 100);
    }, 50);
    return true;
  }
}

registerType("/obj/machinery/computer/shuttle", ShuttleConsole);
