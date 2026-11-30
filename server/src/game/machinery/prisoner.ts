// the prisoner management console. ported from machinery/computer/prisoner.dm: see every chem implant (and
// remotely dose them), every tracking implant (and roughly where it is), and set point goals on prisoner IDs
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { openUI, type UIHost } from "../ui";
import { ChemImplant, TrackingImplant } from "../items/implants";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { Stat } from "../../engine/mob";

export class PrisonerConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/prisoner";
  prisonerId: (Item & { points?: number; goal?: number; registeredName?: string | null }) | null = null;
  authenticated = false;
  uiKind = "prisoner";
  uiSize: [number, number] = [420, 500];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/card/id/prisoner") && !this.prisonerId) {
      if (!user.transferItemTo(item, this)) return true;
      this.prisonerId = item;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData() {
    const chem = [...world.atoms.values()].filter((a): a is ChemImplant => a instanceof ChemImplant && !!a.imp && !a.imp.destroyed);
    const track = [...world.atoms.values()].filter((a): a is TrackingImplant => a instanceof TrackingImplant && !!a.imp && !a.imp.destroyed);
    return {
      authenticated: this.authenticated,
      chem: chem.map((c) => ({ id: c.id, host: c.imp!.realName, units: Math.round(c.chems.total) })),
      track: track.map((t) => {
        const h = t.imp!;
        const turf = h.getTurf();
        return { id: t.id, host: h.realName, loc: turf ? turf.area?.name ?? "Unknown" : "Unknown", health: h.stat === Stat.Dead ? "Deceased" : Math.round(h.health) };
      }),
      id: this.prisonerId ? { name: this.prisonerId.name, points: this.prisonerId.points ?? 0, goal: this.prisonerId.goal ?? 0 } : null,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "login") {
      if (user.getAccess().includes(ACCESS.armory) || user.getAccess().includes(ACCESS.brig) || user.isType("/mob/living/silicon")) this.authenticated = true;
      else user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    if (action === "logout") return (this.authenticated = false), true;
    if (!this.authenticated) return false;
    switch (action) {
      case "inject": {
        const c = world.get(Number(params.id));
        const n = Math.max(1, Math.min(10, Number(params.amount) || 1));
        if (!(c instanceof ChemImplant) || !c.imp) return false;
        log(LogCategory.Attack, `${user.ckey} remotely injected ${c.imp.ckey ?? c.imp.name} with ${n}u from a chem implant`);
        c.inject(n);
        return true;
      }
      case "warn": {
        const t = world.get(Number(params.id));
        const msg = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 200);
        if (!(t instanceof TrackingImplant) || !t.imp || !msg) return false;
        t.imp.toChat(`<span class='boldnotice'>You hear a voice in your head saying: '${escapeHtml(msg)}'</span>`);
        log(LogCategory.Say, `${user.ckey} sent an implant message to ${t.imp.ckey ?? t.imp.name}: ${msg}`);
        return true;
      }
      case "goal":
        if (this.prisonerId) this.prisonerId.goal = Math.max(0, Math.min(1000, Math.round(Number(params.value) || 0)));
        return true;
      case "eject":
        if (this.prisonerId) {
          this.prisonerId.forceMove(this.getTurf());
          user.putInHands(this.prisonerId);
          this.prisonerId = null;
        }
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/computer/prisoner", PrisonerConsole);
