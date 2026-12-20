// The exosuit's action buttons (mecha_actions.dm). GrantActions(), RemoveActions() and toggle_strafe() are on the
// mech; the per-model buttons are granted by the models' own overrides.
import { InnateAction, ActionCheck } from "../action";
import type { Mob } from "../../engine/mob";
import { initial } from "../../engine/typetree";
import { sendByjax } from "../browse";
import type { Mecha } from "./mecha";
import type { MechEquipment } from "./equipment_base";

/** CONFIG_GET(string/default_view) */
const DEFAULT_VIEW = 7;

/** /datum/action/innate/mecha */
export abstract class MechaAction extends InnateAction {
  override checkFlags = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;
  override iconIcon = "icons/mob/actions/actions_mecha";
  chassis: Mecha | null = null;

  /** Grant(L, M) */
  grantTo(L: Mob, M: Mecha | null) {
    if (M) this.chassis = M;
    this.grant(L);
  }

  /** the pilot pressing it is the chassis' occupant */
  protected piloting(): this is { chassis: Mecha; owner: Mob } {
    return !!this.owner && !!this.chassis && this.chassis.occupant === this.owner;
  }

  override destroy() {
    this.chassis = null;
    super.destroy();
  }
}

/** /datum/action/innate/mecha/mech_eject */
export class MechEject extends MechaAction {
  override name = "Eject From Mech";
  override buttonIconState = "mech_eject";

  override activate() {
    if (!this.owner) return;
    if (!this.chassis || this.chassis.occupant !== this.owner) return;
    void this.chassis.containerResist(this.chassis.occupant);
  }
}

/** /datum/action/innate/mecha/mech_toggle_internals */
export class MechToggleInternals extends MechaAction {
  override name = "Toggle Internal Airtank Usage";
  override buttonIconState = "mech_internals_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    c.useInternalTank = c.useInternalTank ? 0 : 1;
    this.buttonIconState = `mech_internals_${c.useInternalTank ? "on" : "off"}`;
    c.occupantMessage(`Now taking air from ${c.useInternalTank ? "internal airtank" : "environment"}.`);
    c.logMessage(`Now taking air from ${c.useInternalTank ? "internal airtank" : "environment"}.`);
    this.updateButtonIcon();
  }
}

/** /datum/action/innate/mecha/mech_cycle_equip */
export class MechCycleEquip extends MechaAction {
  override name = "Cycle Equipment";
  override buttonIconState = "mech_cycle_equip_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    const availableEquipment: MechEquipment[] = c.equipment.filter((M) => M.selectable);
    if (availableEquipment.length === 0) {
      c.occupantMessage("No equipment available.");
      return;
    }
    if (!c.selected) {
      c.selected = availableEquipment[0];
      c.occupantMessage(`You select ${c.selected.name}`);
      sendByjax(c.occupant, "exosuit.browser", "eq_list", c.getEquipmentList());
      this.buttonIconState = "mech_cycle_equip_on";
      this.updateButtonIcon();
      return;
    }
    let number = 0;
    for (const A of availableEquipment) {
      number++;
      if (A === c.selected) {
        if (availableEquipment.length === number) {
          c.selected = null;
          c.occupantMessage("You switch to no equipment");
          this.buttonIconState = "mech_cycle_equip_off";
        } else {
          c.selected = availableEquipment[number];
          c.occupantMessage(`You switch to ${c.selected.name}`);
          this.buttonIconState = "mech_cycle_equip_on";
        }
        sendByjax(c.occupant, "exosuit.browser", "eq_list", c.getEquipmentList());
        this.updateButtonIcon();
        return;
      }
    }
  }
}

/** /datum/action/innate/mecha/mech_toggle_lights */
export class MechToggleLights extends MechaAction {
  override name = "Toggle Lights";
  override buttonIconState = "mech_lights_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    c.lights = !c.lights;
    if (c.lights) {
      c.lightRange = c.lightsPower;
      this.buttonIconState = "mech_lights_on";
    } else {
      // set_light(-lights_power): a negative range, which lights nothing
      c.lightRange = -c.lightsPower;
      this.buttonIconState = "mech_lights_off";
    }
    c.occupantMessage(`Toggled lights ${c.lights ? "on" : "off"}.`);
    c.logMessage(`Toggled lights ${c.lights ? "on" : "off"}.`);
    this.updateButtonIcon();
  }
}

/** /datum/action/innate/mecha/mech_view_stats */
export class MechViewStats extends MechaAction {
  override name = "View Stats";
  override buttonIconState = "mech_view_stats";

  override activate() {
    if (!this.piloting()) return;
    this.chassis.showStats(this.chassis.occupant!);
  }
}

/** /datum/action/innate/mecha/strafe */
export class MechStrafe extends MechaAction {
  override name = "Toggle Strafing. Disabled when Alt is held.";
  override buttonIconState = "strafe";

  override activate() {
    if (!this.piloting()) return;
    this.chassis.toggleStrafe();
  }
}

// ---- specific ability actions: granted by the mech type, not default abilities ----

/** /datum/action/innate/mecha/mech_toggle_thrusters */
export class MechToggleThrusters extends MechaAction {
  override name = "Toggle Thrusters";
  override buttonIconState = "mech_thrusters_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    if ((c.getCharge() ?? 0) > 0) {
      c.thrustersActive = !c.thrustersActive;
      this.buttonIconState = `mech_thrusters_${c.thrustersActive ? "on" : "off"}`;
      c.logMessage("Toggled thrusters.");
      c.occupantMessage(`<font color='${c.thrustersActive ? "blue" : "red"}'>Thrusters ${c.thrustersActive ? "en" : "dis"}abled.`);
    }
  }
}

/** /datum/action/innate/mecha/mech_defense_mode: the signal goes to the mech, to be handed to the shield (durand.ts) */
export class MechDefenseMode extends MechaAction {
  override name = "Toggle an energy shield that blocks all attacks from the faced direction at a heavy power cost.";
  override buttonIconState = "mech_defense_mode_off";

  override activate(forcedState = false) {
    this.chassis?.mechaActionActivate(this, forcedState);
  }
}

/** /datum/action/innate/mecha/mech_overload_mode */
export class MechOverloadMode extends MechaAction {
  override name = "Toggle leg actuators overload";
  override buttonIconState = "mech_overload_off";

  override activate(forcedState: number | null = null) {
    if (!this.piloting()) return;
    const c = this.chassis;
    if (forcedState !== null) c.legOverloadMode = forcedState;
    else c.legOverloadMode = c.legOverloadMode ? 0 : 1;
    this.buttonIconState = `mech_overload_${c.legOverloadMode ? "on" : "off"}`;
    c.logMessage("Toggled leg actuators overload.");
    if (c.legOverloadMode) {
      c.legOverloadMode = 1;
      c.bumpsmash = 1;
      c.stepIn = Math.min(100, Math.floor(c.stepIn / 2));
      c.stepEnergyDrain = Math.max(c.overloadStepEnergyDrainMin, c.stepEnergyDrain * c.legOverloadCoeff);
      c.occupantMessage("<span class='danger'>You enable leg actuators overload.</span>");
    } else {
      c.legOverloadMode = 0;
      c.bumpsmash = 0;
      c.stepIn = initial<number>(c.type, "stepIn") ?? 10;
      c.stepEnergyDrain = c.normalStepEnergyDrain;
      c.occupantMessage("<span class='notice'>You disable leg actuators overload.</span>");
    }
    this.updateButtonIcon();
  }
}

/** /datum/action/innate/mecha/mech_smoke */
export class MechSmoke extends MechaAction {
  override name = "Smoke";
  override buttonIconState = "mech_smoke";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    if (c.smokeReady && c.smoke > 0) {
      c.smokeSystem.start();
      c.smoke--;
      c.smokeReady = 0;
      c.addTimer(() => (c.smokeReady = 1), c.smokeCooldown);
    }
  }
}

/** /datum/action/innate/mecha/mech_zoom */
export class MechZoom extends MechaAction {
  override name = "Zoom";
  override buttonIconState = "mech_zoom_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    const client = this.owner!.client;
    if (client) {
      c.zoomMode = c.zoomMode ? 0 : 1;
      this.buttonIconState = `mech_zoom_${c.zoomMode ? "on" : "off"}`;
      c.logMessage("Toggled zoom mode.");
      c.occupantMessage(`<font color='${c.zoomMode ? "blue" : "red"}'>Zoom mode ${c.zoomMode ? "en" : "dis"}abled.</font>`);
      if (c.zoomMode) {
        client.setViewRange(12);
        client.sendSound({ file: "sound/mecha/imag_enh.ogg", volume: 50 });
      } else client.setViewRange(DEFAULT_VIEW);
      this.updateButtonIcon();
    }
  }
}

/** /datum/action/innate/mecha/mech_switch_damtype */
export class MechSwitchDamtype extends MechaAction {
  override name = "Reconfigure arm microtool arrays";
  override buttonIconState = "mech_damtype_brute";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    let newDamtype: string | null = null;
    switch (c.damtype) {
      case "tox":
        newDamtype = "brute";
        c.occupantMessage("Your exosuit's hands form into fists.");
        break;
      case "brute":
        newDamtype = "fire";
        c.occupantMessage("A torch tip extends from your exosuit's hand, glowing red.");
        break;
      case "fire":
        newDamtype = "tox";
        c.occupantMessage("A bone-chillingly thick plasteel needle protracts from the exosuit's palm.");
        break;
    }
    c.damtype = newDamtype as string;
    this.buttonIconState = `mech_damtype_${newDamtype}`;
    // playsound(src): the action is nowhere, so it's heard by no one
    this.updateButtonIcon();
  }
}

/** /datum/action/innate/mecha/mech_toggle_phasing */
export class MechTogglePhasing extends MechaAction {
  override name = "Toggle Phasing";
  override buttonIconState = "mech_phasing_off";

  override activate() {
    if (!this.piloting()) return;
    const c = this.chassis;
    c.phasing = !c.phasing;
    this.buttonIconState = `mech_phasing_${c.phasing ? "on" : "off"}`;
    c.occupantMessage(`<font color="${c.phasing ? '#00f">En' : '#f00">Dis'}abled phasing.</font>`);
    this.updateButtonIcon();
  }
}
