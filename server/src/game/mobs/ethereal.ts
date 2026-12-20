// Ethereals, from species_types/ethereal.dm and the ethereal stomach in surgery/organs/stomach.dm. Living light:
// they glow in their own colour, dimming and fading towards a dull pink as they're hurt, and go dark when dead or
// hit by an EMP. They don't eat; a crystal battery in place of the stomach drains slowly and is topped up from
// recharge stations, light fixtures, liquid electricity and electric shocks. Low on charge they take more brute
// damage, and empty they start taking toxin damage.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { TimerFlag } from "../../engine/datum";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Human } from "./human";
import { Species, registerSpecies } from "./species";
import { Stomach } from "../medical/internal_organs/stomach";
import { etherealName, randomUniqueEtherealName } from "./names";
import { pick } from "../util";
import { ETHEREAL_CHARGE_NONE, ETHEREAL_CHARGE_LOWPOWER, ETHEREAL_CHARGE_NORMAL, ETHEREAL_CHARGE_FULL, etherealStomach, etherealCharge } from "./ethereal_charge";
export * from "./ethereal_charge";

/** ETHEREAL_CHARGE_FACTOR: the factor at which an ethereal's charge decreases */
const ETHEREAL_CHARGE_FACTOR = 0.12;

/** ETHEREAL_COLORS: the disco an emag sets off */
const ETHEREAL_COLORS = ["#00ffff", "#ffc0cb", "#9400D3", "#4B0082", "#0000FF", "#00FF00", "#FFFF00", "#FF7F00", "#FF0000"];
/** r2/g2/b2: the colour a badly hurt ethereal fades to */
const R2 = 237;
const G2 = 164;
const B2 = 149;
/** /obj/screen/alert/etherealcharge */
const ETHEREAL_CHARGE_ALERT = "/obj/screen/alert/etherealcharge";

// ---- the biological battery ----
export class EtherealStomach extends Stomach {
  override type = "/obj/item/organ/stomach/ethereal";
  crystalCharge = ETHEREAL_CHARGE_FULL;
  override onLife() {
    super.onLife();
    this.adjustCharge(-ETHEREAL_CHARGE_FACTOR);
  }
  adjustCharge(amount: number) {
    this.crystalCharge = Math.min(Math.max(this.crystalCharge + amount, ETHEREAL_CHARGE_NONE), ETHEREAL_CHARGE_FULL);
  }
}
registerType("/obj/item/organ/stomach/ethereal", EtherealStomach);

/** EMP_LIGHT: the lighter of the two EMP severities */
const EMP_LIGHT = 2;

/** rgb() */
const rgb = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(Math.min(Math.max(v, 0), 255)).toString(16).padStart(2, "0")).join("");
/** GetRedPart(), GetGreenPart(), GetBluePart() */
const colorParts = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) || 0);

// ---- species_types/ethereal.dm ----
/** /datum/species/ethereal */
export class EtherealSpecies extends Species {
  currentColor = "";
  EMPeffect = false;
  emageffect = false;
  r1 = 0;
  g1 = 0;
  b1 = 0;

  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.defaultColor = `#${C.features.ethcolor}`;
    [this.r1, this.g1, this.b1] = colorParts(this.defaultColor);
    this.specUpdatehealth(C);
  }

  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.lightRange = 0;
  }

  override randomName(_gender: string, unique = false, _lastname: string | null = null): string {
    if (unique) return randomUniqueEtherealName();
    return etherealName();
  }

  override specUpdatehealth(H: Human) {
    super.specUpdatehealth(H);
    if (H.stat !== Stat.Dead && !this.EMPeffect) {
      const healthpercent = Math.max(H.health, 0) / 100;
      if (!this.emageffect) this.currentColor = rgb(R2 + (this.r1 - R2) * healthpercent, G2 + (this.g1 - G2) * healthpercent, B2 + (this.b1 - B2) * healthpercent);
      H.lightRange = 1 + 2 * healthpercent;
      H.lightPower = 1 + 1 * healthpercent;
      H.lightColor = this.currentColor;
      this.fixedMutColor = this.currentColor.slice(1);
    } else {
      H.lightRange = 0;
      this.fixedMutColor = rgb(128, 128, 128);
    }
    H.updateIcon();
  }

  /** on_emp_act() */
  override onEmp(H: Human, severity: number) {
    this.EMPeffect = true;
    this.specUpdatehealth(H);
    H.toChat("<span class='notice'>You feel the light of your body leave you.</span>");
    // We're out for 10 seconds, 20 for a heavy pulse
    H.addTimer(() => this.stopEmp(H), severity === EMP_LIGHT ? 10000 : 20000, TimerFlag.Unique | TimerFlag.Override, "ethereal_stop_emp");
  }

  /** on_emag_act() */
  override onEmag(H: Human, user: Mob | null): boolean {
    if (this.emageffect) return false;
    this.emageffect = true;
    if (user) user.toChat(`<span class='notice'>You tap ${e(H.name)} on the back with your card.</span>`);
    H.visibleMessage(`<span class='danger'>${e(H.name)} starts flickering in an array of colors!</span>`);
    this.handleEmag(H);
    // Disco mode for 30 seconds! This doesn't affect the ethereal at all besides either annoying some players, or making someone look badass.
    H.addTimer(() => this.stopEmag(H), 30000);
    return true;
  }

  override specLife(H: Human) {
    super.specLife(H);
    this.handleCharge(H);
  }

  private stopEmp(H: Human) {
    this.EMPeffect = false;
    this.specUpdatehealth(H);
    H.toChat("<span class='notice'>You feel more energized as your shine comes back.</span>");
  }

  private handleEmag(H: Human) {
    if (!this.emageffect) return;
    this.currentColor = pick(ETHEREAL_COLORS);
    this.specUpdatehealth(H);
    // Call ourselves every 0.5 seconds to change color
    H.addTimer(() => this.handleEmag(H), 500);
  }

  private stopEmag(H: Human) {
    this.emageffect = false;
    this.specUpdatehealth(H);
    H.visibleMessage(`<span class='danger'>${e(H.name)} stops flickering and goes back to their normal state!</span>`);
  }

  private handleCharge(H: Human) {
    this.brutemod = 1.25;
    const charge = etherealCharge(H);
    if (charge === ETHEREAL_CHARGE_NONE) H.throwAlert("ethereal_charge", ETHEREAL_CHARGE_ALERT, 3);
    else if (charge <= ETHEREAL_CHARGE_LOWPOWER) {
      H.throwAlert("ethereal_charge", ETHEREAL_CHARGE_ALERT, 2);
      if (H.health > 10.5) this.applyDamage(0.65, "tox", null, 0, H);
      this.brutemod = 1.75;
    } else if (charge <= ETHEREAL_CHARGE_NORMAL) {
      H.throwAlert("ethereal_charge", ETHEREAL_CHARGE_ALERT, 1);
      this.brutemod = 1.5;
    } else H.clearAlert("ethereal_charge");
  }
}
registerSpecies("/datum/species/ethereal", EtherealSpecies);

// ---- charging ----
/** COMSIG_PROCESS_BORGCHARGER_OCCUPANT */
world.events.on("borgChargerOccupant", (m: Mob, amount: number) => {
  etherealStomach(m)?.adjustCharge(amount / 70);
});
/** COMSIG_LIVING_ELECTROCUTE_ACT: they soak some of it up */
world.events.on("electrocuteAct", (m: Mob, shockDamage: number, siemensCoeff: number, illusion: boolean) => {
  if (illusion) return;
  const s = etherealStomach(m);
  if (!s) return;
  s.adjustCharge(shockDamage * siemensCoeff * 2);
  m.toChat("<span class='notice'>You absorb some of the shock into your body!</span>");
});
