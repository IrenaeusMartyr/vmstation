// The supermatter monitoring console. Ported from modular_computers/file_system/programs/sm_monitor.dm, where it was a
// program: with the modular computers gone (docs/featurefix-ledger.md) the engineering consoles run nothing else.
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { airOf } from "../atmos/air";
import { GASES } from "../atmos/gas";
import { isMiningLevel, isStationLevel } from "../levels";
import { Computer } from "../machinery/computer";
import { BROKEN, NOPOWER } from "../machinery/machinery";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Supermatter, SUPERMATTER_INACTIVE } from "./supermatter";

/** /obj/machinery/computer/supermatter_monitor */
export class SupermatterMonitor extends Computer implements UIHost {
  override type = "/obj/machinery/computer/supermatter_monitor";
  uiKind = "supermatter_monitor";
  uiSize: [number, number] = [600, 400];
  /** The worst state of the crystals it knows of, shown on its screen */
  lastStatus = SUPERMATTER_INACTIVE;
  supermatters: Supermatter[] = [];
  /** The crystal on screen */
  active: Supermatter | null = null;

  override process() {
    if (this.stat & (NOPOWER | BROKEN)) return undefined;
    this.refresh();
    const status = this.supermatters.reduce((worst, S) => Math.max(worst, S.getStatus()), SUPERMATTER_INACTIVE);
    if (status !== this.lastStatus) {
      this.lastStatus = status;
      this.iconScreen = `smmon_${status}`;
      this.updateIcon();
    }
    updateUIs(this);
    return undefined;
  }

  /** The console is drawn with its keyboard, and has its own pictures for being off and broken */
  override buildOverlays(): Overlay[] {
    if (this.clockwork) return super.buildOverlays();
    if (this.stat & NOPOWER) return [];
    return this.screenOverlays();
  }
  protected override screenOverlays(): Overlay[] {
    if (this.clockwork || !(this.stat & BROKEN)) return super.screenOverlays();
    return [{ icon: this.icon, state: "bsod", layer: 0.2 }, { icon: this.icon, state: "broken", layer: 0.2 }];
  }
  override updateIconState() {
    if (!this.clockwork) this.iconState = this.stat & NOPOWER ? "console-off" : "console";
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    this.refresh();
    openUI(user, this);
    return true;
  }

  /** refresh(): the crystals on a tile, on the station, mining or our own level */
  refresh() {
    const T = this.getTurf();
    this.supermatters = T ? [...world.instancesOf(Supermatter)].filter((S) => S.loc?.isTurf() && (isStationLevel(S.z) || isMiningLevel(S.z) || S.z === T.z)) : [];
    if (this.active && !this.supermatters.includes(this.active)) this.active = null;
  }

  uiData() {
    const S = this.active;
    const air = S ? airOf(S.getTurf()) : null;
    if (S && air) {
      const total = air.totalMoles();
      return {
        active: true,
        integrity: S.getIntegrity(),
        power: S.power,
        temperature: air.temperature,
        pressure: air.pressure(),
        gases: Object.entries(air.gases).map(([id, moles]) => ({ name: GASES[id]?.name ?? id, amount: total ? Math.round(((100 * moles) / total) * 100) / 100 : 0 })),
      };
    }
    this.active = null;
    return { active: false, supermatters: this.supermatters.map((M) => ({ area: M.getTurf()?.area?.name ?? "", integrity: M.getIntegrity(), uid: M.uid })) };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "clear":
        this.active = null;
        return true;
      case "refresh":
        this.refresh();
        return true;
      case "set":
        this.active = this.supermatters.find((S) => S.uid === Number(params.target)) ?? null;
        return true;
    }
    return false;
  }
}

registerType("/obj/machinery/computer/supermatter_monitor", SupermatterMonitor);
