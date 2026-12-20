// The liquid pump, from modules/plumbing/plumbers/pumps.dm: wrenched down over a geyser that has been plunged, and
// wired, it pumps the geyser's reagents up into its buffer for the ducts.
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import { SUCCESSFUL_UNFASTEN } from "../../../engine/obj";
import { registerType } from "../../../engine/registry";
import { initial } from "../../../engine/typetree";
import { PowerMachine } from "../../power/power";
import { Reagents } from "../../reagents/holder";
import type { Geyser } from "../../objects/structure_odds";
import { SimpleSupplyPlumbing, plumbingOf } from "../plumbing";

export class LiquidPump extends PowerMachine {
  override type = "/obj/machinery/power/liquid_pump";
  /** Are we powered? (the original's `powered` var, which shadows the machinery proc) */
  pumpPowered = false;
  /** Units we pump per process */
  pumpPower = 2;
  /** Set to true if the loop couldnt find a geyser in process, so it remembers and stops checking every loop until moved */
  geyserless = false;
  geyser: Geyser | null = null;
  /** Volume of our internal buffer */
  volume = 200;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.volume, this);
    new SimpleSupplyPlumbing(this, true);
  }

  override destroy() {
    plumbingOf(this)?.remove();
    super.destroy();
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!this.pumpPowered) {
      const base = String(initial(this.type, "iconState") ?? "pump");
      if (!this.anchored && this.defaultDeconstructionScrewdriver(user, `${base}_open`, base, W)) return true;
      if (this.defaultDeconstructionCrowbar(user, W)) return true;
    }
    return super.attackBy(W, user, params);
  }

  override wrenchAct(user: Mob, I: Item): boolean {
    super.wrenchAct(user, I);
    void this.defaultUnfastenWrench(user, I);
    return true;
  }

  /** Please note that the component has a hook in the parent call, which handles activating and deactivating */
  override async defaultUnfastenWrench(user: Mob, I: Item, time = 2000): Promise<number> {
    const r = await super.defaultUnfastenWrench(user, I, time);
    if (r === SUCCESSFUL_UNFASTEN) {
      this.geyser = null;
      this.updateIcon();
      this.pumpPowered = false;
      // we switched state, so lets just set this back as well
      this.geyserless = false;
    }
    return r;
  }

  override process(seconds: number) {
    super.process(seconds);
    if (!this.anchored || this.panelOpen) return undefined;
    if (!this.geyser && !this.geyserless) {
      for (const G of this.loc?.contents ?? []) if (G.isType("/obj/structure/geyser")) this.geyser = G as Geyser;
      // we didnt find one, abort
      if (!this.geyser) {
        this.anchored = false;
        this.geyserless = true;
        this.visibleMessage(`<span class='warning'>The ${e(this.name)} makes a sad beep!</span>`);
        this.playSound("sound/machines/buzz-sigh.ogg", 50);
        return undefined;
      }
    }
    if (this.avail()) {
      // we werent powered before this tick so update our sprite
      if (!this.pumpPowered) {
        this.pumpPowered = true;
        this.updateIcon();
      }
      this.addLoad(this.activePowerUsage);
      this.pump();
    } else if (this.pumpPowered) {
      // we were powered, but now we arent
      this.pumpPowered = false;
      this.updateIcon();
    }
    return undefined;
  }

  /** Pump up that sweet geyser nectar */
  pump() {
    if (!this.geyser?.reagents) return;
    this.geyser.reagents.transferTo(this.reagents, this.pumpPower);
  }

  override updateIconState() {
    const base = String(initial(this.type, "iconState") ?? "pump");
    if (this.pumpPowered) this.iconState = `${base}-on`;
    else if (this.panelOpen) this.iconState = `${base}-open`;
    else this.iconState = base;
  }
}

registerType("/obj/machinery/power/liquid_pump", LiquidPump);
