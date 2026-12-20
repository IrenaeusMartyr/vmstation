// Exosuits: mecha.dm (the chassis, its cabin and air tank, movement, internal damage, AI and MMI pilots, power and
// ammo), mecha_defense.dm (armour facing, boosters, deflection and the maintenance tools) and mecha_topic.dm (the
// stats window, the ID panels and their Topic). The action buttons are in mecha_actions.ts.
import { hostileMachineClasses } from "../mobs/hostile_machines";
import { dirTo, turnDir, type Overlay } from "@vmstation/shared";
import { Atom, BulletAct, escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { Intent, Mob, CLICK_CD_MELEE } from "../../engine/mob";
import { Obj, type ArmorType } from "../../engine/obj";
import type { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { TimerFlag } from "../../engine/datum";
import { log, LogCategory, logCombat } from "../../log";
import { keyName, locName } from "../investigate";
import { sparkSpread, type EffectSystem } from "../effects/effects";
import { SmokeSpread } from "../effects/smoke";
import { GasMixture, R_IDEAL_GAS_EQUATION, T20C, T0C, O2STANDARD, N2STANDARD, ONE_ATMOSPHERE, WARNING_HIGH_PRESSURE } from "../atmos/gas";
import { airOf, assumeAir, airUpdate } from "../atmos/air";
import type { Canister } from "../atmos/portable";
import type { PortablesConnector } from "../atmos/unary_devices";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import type { Cell } from "../power/cell";
import type { Projectile } from "../combat/weapons";
import type { Radio } from "../radio";
import { formatFrequency, sanitizeFrequency, MIN_FREE_FREQ, MAX_FREE_FREQ } from "../communications";
import { ACCESS_NAMES } from "../access";
import { browse, chatHref, closeBrowse, href, onclose, sendByjax, type BrowseScript, type Topicable } from "../browse";
import { prompts } from "../input";
import { flickSpeechBubble, sayTest } from "../runechat";
import { getMovableSpacemoveBackup, movableSpacemove, newtonianMove } from "../mobs/spacemove";
import { pick, prob, rand, sanitize } from "../util";
import { addFingerprint } from "../forensics";
import { getDNA, hasDNA } from "../genetics/dna";
import type { MechEquipment } from "./equipment_base";
import type { MechaTracking } from "./mecha_control_console";
import type { MechAmmo as MechaAmmo } from "./weapons";
import {
  MechCycleEquip, MechDefenseMode, MechEject, MechOverloadMode, MechSmoke, MechSwitchDamtype, MechToggleInternals, MechToggleLights,
  MechTogglePhasing, MechToggleThrusters, MechViewStats, MechZoom, MechStrafe,
} from "./mecha_actions";

export const MECHA_INT_FIRE = 1 << 0;
export const MECHA_INT_TEMP_CONTROL = 1 << 1;
export const MECHA_INT_SHORT_CIRCUIT = 1 << 2;
export const MECHA_INT_TANK_BREACH = 1 << 3;
export const MECHA_INT_CONTROL_LOST = 1 << 4;

/** Equipment range flags */
export const enum MechRange {
  Melee = 1,
  Ranged = 2,
}

/** facing_modifiers' keys */
const enum ArmourFacing {
  Front = 1,
  Side = 2,
  Back = 3,
}

/** transfer_ai() interactions (ai_core.dm) */
export const AI_TRANS_TO_CARD = 1;
export const AI_TRANS_FROM_CARD = 2;
export const AI_MECH_HACK = 3;

/** EMP_HEAVY */
export const EMP_HEAVY = 1;
/** The default view (CONFIG_GET(string/default_view)) */
const DEFAULT_VIEW = 7;
const MAX_NAME_LEN = 42;
const ACCESS_MECH_SCIENCE = 303;
const ACCESS_MECH_ENGINE = 304;

/** GLOB.mechas_list */
export const mechasList = new Set<Mecha>();

/** dir2angle(): an atom passed in, rather than a direction, is no angle at all */
function dir2angle(D: unknown): number | null {
  switch (D) {
    case 1:
      return 0;
    case 2:
      return 180;
    case 4:
      return 90;
    case 8:
      return 270;
    case 5:
      return 45;
    case 6:
      return 135;
    case 9:
      return 315;
    case 10:
      return 225;
    default:
      return null;
  }
}

/** The AI's side of piloting (ai.dm) */
interface PilotAI extends Living {
  canDominateMechs: boolean;
  controlledMech: Atom | null;
  linkedCore: Atom | null;
  canShunt: boolean;
  controlDisabled: boolean;
  radioEnabled: boolean;
  deployedShell: Atom | null;
  aiRestorePower(): void;
  disconnectShell(): void;
  cancelCamera(): void;
}
/** The intelliCard (aicard.dm) */
interface AiCard extends Item {
  AI: PilotAI | null;
}
/** An MMI (mmi.dm) and the brain in it */
interface MechMMI extends Item {
  brainmob: (Living & { storedDna: { uniqueEnzymes?: string } | null; container: Atom | null }) | null;
  mecha: Atom | null;
  updateIcon(): void;
}
/** The simple mob that pilots mechs (mecha_pilot.dm) */
export interface MechaPilotMob extends Living {
  mecha: Mecha | null;
}

const isAI = (M: Atom | null | undefined): M is PilotAI => !!M?.isType("/mob/living/silicon/ai");
const isBrain = (M: Atom | null | undefined): M is Living & { container: MechMMI | null } => !!M?.isType("/mob/living/brain");

/** /obj/mecha */
export class Mecha extends Obj implements Topicable {
  override type = "/obj/mecha";
  /** if the mecha starts on a ruin, don't automatically give it a tracking beacon to prevent metagaming */
  ruinMecha = false;
  /** time of next allowed movement */
  canMove = 0;
  occupant: Living | null = null;
  /** make a step in step_in/10 sec */
  stepIn = 1000;
  /** What direction will the mech face when entered/powered on? */
  dirIn = 2;
  /** How much energy the mech will consume each time it moves. A backup for when leg actuators affect the energy drain */
  normalStepEnergyDrain = 10;
  stepEnergyDrain = 10;
  meleeEnergyDrain = 15;
  overloadStepEnergyDrainMin = 100;
  /** chance to deflect the incoming projectiles, hits, or lesser the effect of ex_act */
  deflectChance = 10;
  facingModifiers: Record<string, number> = { [ArmourFacing.Front]: 1.5, [ArmourFacing.Side]: 1, [ArmourFacing.Back]: 0.5 };
  /** disabled due to EMP */
  equipmentDisabled = 0;
  cell: Cell | null = null;
  state = 0;
  lastMessage = 0;
  addReqAccess = 1;
  maintAccess = 0;
  /** dna-locking the mech */
  dnaLock: string | null = null;
  readonly sparkSystem: EffectSystem = sparkSpread(2, false, null);
  lights = false;
  lightsPower = 6;
  /** stops the mech from doing anything */
  completelyDisabled = false;
  /** Whether or not the mech destroys walls by running into it */
  bumpsmash = 0;
  // inner atmos
  useInternalTank = 0;
  internalTankValve = ONE_ATMOSPHERE;
  internalTank: Canister | null = null;
  cabinAir: GasMixture | null = null;
  radio: Radio | null = null;
  trackers: MechaTracking[] = [];
  maxTemperature = 25000;
  /** health percentage below which internal damage is possible */
  internalDamageThreshold = 50;
  /** contains bitflags */
  internalDamage = 0;
  /** required access level for mecha operation */
  operationReqAccess: number[] = [];
  /** REQUIRED ACCESS LEVEL TO OPEN CELL COMPARTMENT */
  internalsReqAccess: number[] = [ACCESS_MECH_ENGINE, ACCESS_MECH_SCIENCE];
  wreckage: string | null = null;
  equipment: MechEquipment[] = [];
  selected: MechEquipment | null = null;
  maxEquip = 3;
  stepsound: string | null = "sound/mecha/mechstep.ogg";
  turnsound: string | null = "sound/mecha/mechturn.ogg";
  meleeCooldown = 1000;
  meleeCanHit = 1;
  /** set to true if an AI or MMI is piloting */
  siliconPilot = false;
  /** Time taken to enter the mech */
  enterDelay = 4000;
  /** Time to exit mech */
  exitDelay = 2000;
  /** Time that mech pilot is put to sleep for if mech is destroyed */
  destructionSleepDuration = 2000;
  /** Set to false for open-cockpit mechs */
  enclosed = true;
  /** if the mech has a different icon when piloted by an AI or MMI */
  siliconIconState: string | null = null;
  /** Mech cannot use equiptment when true, set to true if pilot is trying to exit mech */
  isCurrentlyEjecting = false;
  // Action datums
  readonly ejectAction = new MechEject();
  readonly internalsAction = new MechToggleInternals();
  readonly cycleAction = new MechCycleEquip();
  readonly lightsAction = new MechToggleLights();
  readonly statsAction = new MechViewStats();
  readonly thrustersAction = new MechToggleThrusters();
  readonly defenseAction = new MechDefenseMode();
  readonly overloadAction = new MechOverloadMode();
  /** not an action, but trigged by one */
  readonly smokeSystem = new SmokeSpread();
  readonly smokeAction = new MechSmoke();
  readonly zoomAction = new MechZoom();
  readonly switchDamtypeAction = new MechSwitchDamtype();
  readonly phasingAction = new MechTogglePhasing();
  readonly strafingAction = new MechStrafe();
  // Action vars
  thrustersActive = false;
  defenseMode = false;
  legOverloadMode = 0;
  legOverloadCoeff = 100;
  zoomMode = 0;
  smoke = 5;
  smokeReady = 1;
  smokeCooldown = 10000;
  phasing = false;
  phasingEnergyDrain = 200;
  /** icon_state when phasing */
  phaseState = "";
  /** If we are strafing */
  strafe = false;
  nextsmash = 0;
  /** milliseconds */
  smashcooldown = 300;
  /** sight flags to give to the occupant (e.g. mech mining scanner gives meson-like vision) */
  occupantSightFlags = 0;
  mousePointer: string | null = null;
  override density = true;
  override anchored = true;
  force = 5;
  /** the obj var: brute, fire or tox for the mech's punches */
  damtype = "brute";

  override initialize() {
    super.initialize();
    this.iconState += "-open";
    this.addRadio();
    this.addCabin();
    if (this.enclosed) this.addAirtank();
    this.sparkSystem.setUp(2, false, this);
    this.sparkSystem.attach(this);
    this.smokeSystem.setUp(3, this);
    this.smokeSystem.attach(this);
    this.addCell();
    SSobj.processing.add(this);
    this.logMessage(`${this.name} created.`);
    mechasList.add(this);
  }

  override updateIconState() {
    if (this.siliconPilot && this.siliconIconState) this.iconState = this.siliconIconState;
  }

  override getCell() {
    return this.cell;
  }

  override destroy() {
    const occ = this.occupant;
    if (occ) occ.setSleeping(this.destructionSleepDuration);
    this.goOut();
    let AI: PilotAI | null = null;
    // Let's just be ultra sure
    for (const M of [...this.contents]) {
      if (!(M instanceof Mob)) continue;
      if (isAI(M)) {
        this.occupant = null;
        // AIs are loaded into the mech computer itself. When the mech dies, so does the AI. They can be recovered with an AI card from the wreck
        AI = M;
      } else M.forceMove(this.loc);
    }
    if (this.wreckage) {
      const WR = world.spawn<Obj & { crowbarSalvage: Movable[] }>(this.wreckage, this.loc, { aiInWreck: AI });
      for (const E of [...this.equipment]) {
        if (E.salvageable && prob(30)) {
          WR.crowbarSalvage.push(E);
          // detaches from src into WR
          E.detach(WR);
          E.equipReady = 1;
        } else {
          E.detach(this.loc);
          E.qdel();
        }
      }
      if (this.cell) {
        WR.crowbarSalvage.push(this.cell);
        this.cell.forceMove(WR);
        this.cell.charge = rand(0, this.cell.charge);
      }
      if (this.internalTank) {
        WR.crowbarSalvage.push(this.internalTank);
        this.internalTank.forceMove(WR);
      }
    } else {
      for (const E of [...this.equipment]) {
        E.detach(this.loc);
        E.qdel();
      }
      this.cell?.qdel();
      this.internalTank?.qdel();
      // No wreck, no AI to recover
      AI?.gib();
    }
    SSobj.processing.delete(this);
    this.equipment.length = 0;
    this.cell = null;
    this.internalTank = null;
    const T = this.loc?.isTurf() ? (this.loc as Turf) : null;
    if (T) {
      assumeAir(T, this.cabinAir);
      airUpdate(this);
    }
    this.cabinAir = null;
    this.sparkSystem.destroy();
    mechasList.delete(this);
    super.destroy();
  }

  /** restore_equipment() */
  restoreEquipment() {
    this.equipmentDisabled = 0;
    const occ = this.occupant;
    if (occ) {
      occ.client?.sendSound({ file: "sound/items/timer.ogg", volume: 50 });
      occ.toChat("<span=notice>Equipment control unit has been rebooted successfully.</span>");
      occ.updateMousePointer();
    }
  }

  /** CheckParts(): the cell, and the scanning module and capacitor the parts left in */
  override checkParts(parts: Atom[], recipe?: unknown) {
    super.checkParts(parts, recipe);
    this.cell = (this.contents.find((c) => c.isType("/obj/item/stock_parts/cell")) as Cell | undefined) ?? null;
    const SM = this.contents.find((c) => c.isType("/obj/item/stock_parts/scanning_module")) as (Item & { rating: number }) | undefined;
    const CP = this.contents.find((c) => c.isType("/obj/item/stock_parts/capacitor")) as (Item & { rating: number }) | undefined;
    if (SM) {
      // 10 is normal, so on lowest part its worse, on second its ok and on higher its real good up to 0 on best
      this.normalStepEnergyDrain = 20 - 5 * SM.rating;
      this.stepEnergyDrain = this.normalStepEnergyDrain;
      SM.qdel();
    }
    if (CP) {
      // Each level of capacitor protects the mech against emp by 5%
      this.armor = { ...this.armor, energy: (this.armor?.energy ?? 0) + CP.rating * 5 };
      CP.qdel();
    }
  }

  // ---- helpers ----
  addAirtank() {
    this.internalTank = world.spawn<Canister>("/obj/machinery/portable_atmospherics/canister/air", this);
    return this.internalTank;
  }

  addCell(C: Cell | null = null) {
    if (C) {
      C.forceMove(this);
      this.cell = C;
      return;
    }
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/high/plus", this);
  }

  /** add_cabin(): the standard mix, worked out without the atmosphere's pressure */
  addCabin() {
    const cabin = new GasMixture();
    cabin.temperature = T20C;
    cabin.volume = 200;
    cabin.set("o2", (O2STANDARD * cabin.volume) / (R_IDEAL_GAS_EQUATION * cabin.temperature));
    cabin.set("n2", (N2STANDARD * cabin.volume) / (R_IDEAL_GAS_EQUATION * cabin.temperature));
    this.cabinAir = cabin;
    return cabin;
  }

  addRadio() {
    const radio = world.spawn<Radio>("/obj/item/radio/mech", this);
    radio.name = `${this.name} radio`;
    radio.icon = this.icon;
    radio.iconState = this.iconState;
    radio.subspaceTransmission = true;
    this.radio = radio;
  }

  canUse(user: Mob | null) {
    if (user !== this.occupant) return false;
    return !!user && !user.incapacitated();
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    const integrity = (this.objIntegrity * 100) / this.maxIntegrity;
    if (integrity >= 85 && integrity <= 100) out.push("It's fully intact.");
    else if (integrity >= 65 && integrity <= 85) out.push("It's slightly damaged.");
    else if (integrity >= 45 && integrity <= 65) out.push("It's badly damaged.");
    else if (integrity >= 25 && integrity <= 45) out.push("It's heavily damaged.");
    else out.push("It's falling apart.");
    const hideWeapon = this.contents.find((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay"));
    const hiddenWeapon = hideWeapon ? this.equipment.find((E) => E.isType("/obj/item/mecha_parts/mecha_equipment/weapon")) : null;
    const visibleEquipment = this.equipment.filter((E) => E !== hiddenWeapon);
    if (visibleEquipment.length) {
      out.push("It's equipped with:");
      for (const ME of visibleEquipment) out.push(`<span data-icon='${e(ME.icon)}' data-state='${e(ME.iconState)}'></span> ${e(ME.aName())}.`);
    }
    if (!this.enclosed) {
      if (this.siliconPilot) out.push(`${e(this.name)} appears to be piloting itself...`);
      else if (this.occupant && this.occupant !== user) {
        out.push(`You can see ${e(this.occupant.name)} inside.`);
        if (user instanceof Human && user.held.some((O) => O?.isType("/obj/item/gun"))) out.push("<span class='warning'>It looks like you can hit the pilot directly if you target the center or above.</span>");
      }
    }
    return out;
  }

  /** process(): internal damage, temperature, air regulation, alert updates, lights power use */
  process(): unknown {
    let internalTempRegulation = true;
    if (this.internalDamage) {
      if (this.internalDamage & MECHA_INT_FIRE) {
        if (!(this.internalDamage & MECHA_INT_TEMP_CONTROL) && prob(5)) this.clearInternalDamage(MECHA_INT_FIRE);
        if (this.internalTank) {
          const intTankAir = this.internalTank.returnAir();
          if (intTankAir.pressure() > this.internalTank.maximumPressure && !(this.internalDamage & MECHA_INT_TANK_BREACH)) this.setInternalDamage(MECHA_INT_TANK_BREACH);
          // heat the air_contents
          if (intTankAir && intTankAir.volume > 0) intTankAir.temperature = Math.min(6000 + T0C, intTankAir.temperature + rand(10, 15));
        }
        const cabin = this.cabinAir;
        if (cabin && cabin.volume > 0) {
          cabin.temperature = Math.min(6000 + T0C, cabin.temperature + rand(10, 15));
          if (cabin.temperature > this.maxTemperature / 2) this.takeDamage(4 / (Math.round((this.maxTemperature / cabin.temperature) * 10) / 10), "burn", null, false);
        }
      }
      if (this.internalDamage & MECHA_INT_TEMP_CONTROL) internalTempRegulation = false;
      // remove some air from internal tank
      if (this.internalDamage & MECHA_INT_TANK_BREACH && this.internalTank) {
        const leakedGas = this.internalTank.returnAir().removeRatio(0.1);
        if (this.loc?.isTurf()) {
          assumeAir(this.loc as Turf, leakedGas);
          airUpdate(this);
        }
      }
      if (this.internalDamage & MECHA_INT_SHORT_CIRCUIT && this.getCharge() && this.cell) {
        this.sparkSystem.start();
        this.cell.charge -= Math.min(20, this.cell.charge);
        this.cell.maxcharge -= Math.min(20, this.cell.maxcharge);
      }
    }
    if (internalTempRegulation && this.cabinAir && this.cabinAir.volume > 0) {
      const delta = this.cabinAir.temperature - T20C;
      this.cabinAir.temperature -= Math.max(-10, Math.min(10, Math.round((delta / 4) * 10) / 10));
    }
    if (this.internalTank && this.cabinAir) {
      const tankAir = this.internalTank.returnAir();
      const releasePressure = this.internalTankValve;
      const cabinPressure = this.cabinAir.pressure();
      let pressureDelta = Math.min(releasePressure - cabinPressure, (tankAir.pressure() - cabinPressure) / 2);
      let transferMoles = 0;
      if (pressureDelta > 0) {
        // cabin pressure lower than release pressure
        if (tankAir.temperature > 0) {
          transferMoles = (pressureDelta * this.cabinAir.volume) / (this.cabinAir.temperature * R_IDEAL_GAS_EQUATION);
          this.cabinAir.merge(tankAir.remove(transferMoles));
        }
      } else if (pressureDelta < 0) {
        // cabin pressure higher than release pressure
        const tAir = this.returnAir();
        pressureDelta = cabinPressure - releasePressure;
        if (tAir) pressureDelta = Math.min(cabinPressure - tAir.pressure(), pressureDelta);
        // if location pressure is lower than cabin pressure
        if (pressureDelta > 0) {
          transferMoles = (pressureDelta * this.cabinAir.volume) / (this.cabinAir.temperature * R_IDEAL_GAS_EQUATION);
          const removed = this.cabinAir.remove(transferMoles);
          // just delete the cabin gas, we're in space or some shit
          if (tAir) tAir.merge(removed);
        }
      }
    }
    const occ = this.occupant;
    if (occ) {
      if (this.cell) {
        const cellcharge = this.cell.charge / this.cell.maxcharge;
        if (cellcharge >= 0.75) occ.clearAlert("charge");
        else if (cellcharge >= 0.5) occ.throwAlert("charge", "/obj/screen/alert/lowcell", 1);
        else if (cellcharge >= 0.25) occ.throwAlert("charge", "/obj/screen/alert/lowcell", 2);
        else if (cellcharge >= 0.01) occ.throwAlert("charge", "/obj/screen/alert/lowcell", 3);
        else occ.throwAlert("charge", "/obj/screen/alert/emptycell");
      }
      const integrity = (this.objIntegrity / this.maxIntegrity) * 100;
      if (integrity >= 30 && integrity <= 45) occ.throwAlert("mech damage", "/obj/screen/alert/low_mech_integrity", 1);
      else if (integrity >= 15 && integrity <= 35) occ.throwAlert("mech damage", "/obj/screen/alert/low_mech_integrity", 2);
      else if (integrity <= 15) occ.throwAlert("mech damage", "/obj/screen/alert/low_mech_integrity", 3);
      else occ.clearAlert("mech damage");
      // recursive check to handle all cases regarding very nested occupants,
      // such as brainmob inside brainitem inside MMI inside mecha
      let checking: Atom | null = occ.loc;
      while (checking) {
        if (checking.isTurf()) {
          // hit a turf before hitting the mecha, seems like they have been moved out
          occ.clearAlert("charge");
          occ.clearAlert("mech damage");
          this.removeActions(occ, true);
          this.occupant = null;
          break;
        } else if (checking === this) break;
        checking = checking.loc;
      }
    }
    if (this.lights) this.usePower(2);
    // no sides mean it's easy to just sorta fall out if you're incapacitated
    if (!this.enclosed && this.occupant?.incapacitated()) {
      this.visibleMessage(`<span class='warning'>${e(this.occupant.name)} tumbles out of the cockpit!</span>`);
      // Maybe we should install seat belts?
      this.goOut();
    }
    return undefined;
  }

  /** fire_act(): an open canopy lights its pilot */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    const r = super.fireAct(exposedTemperature, exposedVolume);
    const occ = this.occupant;
    if (occ && !this.enclosed && !this.siliconPilot) {
      if (occ.fireStacks < 5) occ.fireStacks += 1;
      occ.igniteMob();
    }
    return r;
  }

  /** drop_item(): Derpfix, but may be useful in future for engineering exosuits */
  dropItem() {}

  /** Hear(): the pilot's words go to the microphone, and a speech bubble flicks over the mech */
  hearOccupant(speaker: Atom, rawMessage: string) {
    if (speaker !== this.occupant) return;
    // talk_into() is handed `text`, not the message, so nothing comes out of the microphone
    if (this.radio?.broadcasting) this.radio.talkInto(speaker, "", null);
    const speechBubbleRecipients = world.mobsInView(this, 7).filter((M) => M.client);
    flickSpeechBubble(this, `machine${sayTest(rawMessage)}`, speechBubbleRecipients);
  }

  // ---- action processing ----
  /** click_action() */
  async clickAction(target: Atom, user: Mob, params?: Record<string, unknown>) {
    if (!this.occupant || this.occupant !== user) return;
    // Prevents inventory from being drilled
    if (!target.isTurf() && !target.loc?.isTurf()) return;
    if (this.completelyDisabled) return;
    if (this.isCurrentlyEjecting) return;
    if (this.phasing) return this.occupantMessage("<span class='warning'>Unable to interact with objects while phasing.</span>");
    if (user.incapacitated()) return;
    if (this.state) return this.occupantMessage("<span class='warning'>Maintenance protocols in effect.</span>");
    if (!this.getCharge()) return;
    if (this === target) return;
    const dirToTarget = dirTo(this.x, this.y, target.x, target.y);
    // wrong direction
    if (dirToTarget && !(dirToTarget & this.dir)) return;
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) {
      const picked = viewAround(target, 3);
      if (!picked.length) return;
      target = pick(picked);
    }
    const L = user as Living;
    const sel = this.selected;
    if (!this.adjacent(target)) {
      if (sel?.isRanged()) {
        if (L.hasTrait?.(Trait.Pacifism) && sel.harmful) return user.toChat("<span class='warning'>You don't want to harm other living beings!</span>");
        if (await sel.action(target, params)) sel.startCooldown();
      }
    } else if (sel?.isMelee()) {
      if (target instanceof Living && sel.harmful && L.hasTrait?.(Trait.Pacifism)) return user.toChat("<span class='warning'>You don't want to harm other living beings!</span>");
      if (await sel.action(target, params)) sel.startCooldown();
    } else {
      if (this.internalDamage & MECHA_INT_CONTROL_LOST) {
        const near = oviewAround(this, 1);
        target = pick(near) ?? target;
      }
      if (!this.meleeCanHit || !target) return;
      target.mechMeleeAttack(this);
      this.meleeCanHit = 0;
      this.addTimer(() => (this.meleeCanHit = 1), this.meleeCooldown);
    }
  }

  /** range_action() */
  rangeAction(_target: Atom) {}

  // ---- movement ----
  /** Move(): a severed port connection (the onMove event has no listeners) */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    // Something moved us and broke connection
    if (this.internalTank?.disconnect()) {
      this.occupantMessage("<span class='warning'>Air port connection has been severed!</span>");
      this.logMessage("Lost connection to gas port.");
    }
  }

  /** Process_Spacemove() */
  processSpacemove(movementDir = 0): boolean {
    if (movableSpacemove(this)) return true;
    if (this.thrustersActive && movementDir && this.usePower(this.stepEnergyDrain)) return true;
    const backup = getMovableSpacemoveBackup(this);
    if (backup) {
      if (backup instanceof Movable && movementDir && !backup.anchored) {
        if (newtonianMove(backup, turnDir(movementDir, 180)) && this.occupant) this.occupant.toChat(`<span class='info'>You push off ${e(backup.name)} to propel yourself.</span>`);
      }
      return true;
    }
    return false;
  }

  /** remote_control: an AI or MMI pilot's keys come through client/Move() */
  remoteMove(user: Mob, dir: number) {
    this.relaymove(user, dir);
  }

  /** relaymove() */
  relaymove(user: Mob, direction: number): number | undefined {
    if (this.completelyDisabled) return undefined;
    if (!direction) return undefined;
    // While not "realistic", this piece is player friendly
    if (user !== this.occupant) {
      user.forceMove(this.getTurf());
      user.toChat(`<span class='notice'>You climb out from ${e(this.name)}.</span>`);
      return 0;
    }
    if (this.internalTank?.connectedPort) {
      if (world.time - this.lastMessage > 2000) {
        this.occupantMessage("<span class='warning'>Unable to move while connected to the air system port!</span>");
        this.lastMessage = world.time;
      }
      return 0;
    }
    if (this.state) {
      this.occupantMessage("<span class='danger'>Maintenance protocols in effect.</span>");
      return undefined;
    }
    return this.domove(direction);
  }

  domove(direction: number): number {
    if (this.canMove >= world.time) return 0;
    if (!this.processSpacemove(direction)) return 0;
    if (!this.hasCharge(this.stepEnergyDrain)) return 0;
    if (this.zoomMode) {
      if (world.time - this.lastMessage > 2000) {
        this.occupantMessage("Unable to move while in zoom mode.");
        this.lastMessage = world.time;
      }
      return 0;
    }
    let moveResult: boolean;
    const oldloc = this.loc;
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) moveResult = this.mechsteprand();
    else if (this.dir !== direction && (!this.strafe || this.occupant?.client?.keysHeld?.has("Alt"))) moveResult = this.mechturn(direction);
    else moveResult = this.mechstep(direction);
    // halfway done diagonal move still returns false
    if (moveResult || this.loc !== oldloc) {
      this.usePower(this.stepEnergyDrain);
      this.canMove = world.time + this.stepIn;
      return 1;
    }
    return 0;
  }

  mechturn(direction: number) {
    this.dir = direction;
    if (this.turnsound) this.playSound(this.turnsound, 40, true);
    return true;
  }

  mechstep(direction: number) {
    const currentDir = this.dir;
    const result = this.step(direction, true);
    if (this.strafe) this.dir = currentDir;
    if (result && this.stepsound) this.playSound(this.stepsound, 40, true);
    return result;
  }

  mechsteprand() {
    const result = this.step(pick([1, 2, 4, 8, 5, 6, 9, 10]), true);
    if (result && this.stepsound) this.playSound(this.stepsound, 40, true);
    return result;
  }

  /** Bump(): phase through, or (thrown) hit it, smash it with the leg actuators overloaded, and shove what's loose */
  override bump(obstacle: Atom): boolean {
    if (this.phasing && (this.getCharge() ?? 0) >= this.phasingEnergyDrain && !this.throwing) {
      if (!this.canMove) return false;
      this.canMove = 0;
      if (this.phaseState) world.fx({ kind: "flick", target: this.id, state: this.phaseState }, this);
      this.forceMove(this.getTurf()?.getStep(this.dir) ?? null);
      this.usePower(this.phasingEnergyDrain);
      // VARSET_CALLBACK(src, can_move, TRUE)
      this.addTimer(() => (this.canMove = 100), this.stepIn * 3);
      return false;
    }
    // mech was thrown
    if (super.bump(obstacle)) return true;
    // Need a pilot to push the PUNCH button
    if (this.bumpsmash && this.occupant && this.nextsmash < world.time) {
      obstacle.mechMeleeAttack(this);
      this.nextsmash = world.time + this.smashcooldown;
      const ahead = this.getTurf()?.getStep(this.dir) ?? null;
      if (!obstacle || obstacle.destroyed || (ahead && obstacle.canPass(this, ahead, this.getTurf()))) this.step(this.dir, true);
    }
    if (obstacle instanceof Movable && !obstacle.anchored && (obstacle.isType("/obj") || obstacle instanceof Mob)) obstacle.step(this.dir);
    return false;
  }

  // ---- internal damage ----
  /** check_for_internal_damage() */
  checkForInternalDamage(possibleIntDamage: number[], ignoreThreshold = false) {
    if (!possibleIntDamage.length) return;
    const possible = [...possibleIntDamage];
    if (prob(20) && (ignoreThreshold || (this.objIntegrity * 100) / this.maxIntegrity < this.internalDamageThreshold)) {
      for (const T of [...possible]) if (this.internalDamage & T) possible.splice(possible.indexOf(T), 1);
      const intDamFlag = possible.length ? pick(possible) : null;
      if (intDamFlag) this.setInternalDamage(intDamFlag);
    }
    if (prob(5) && (ignoreThreshold || (this.objIntegrity * 100) / this.maxIntegrity < this.internalDamageThreshold)) {
      const ME = this.equipment.length ? pick(this.equipment) : null;
      ME?.qdel();
    }
  }

  setInternalDamage(intDamFlag: number) {
    this.internalDamage |= intDamFlag;
    this.logMessage(`Internal damage of type ${intDamFlag}.`);
    this.occupant?.client?.sendSound({ file: "sound/machines/warning-buzzer.ogg", volume: 100 });
  }

  clearInternalDamage(intDamFlag: number) {
    if (this.internalDamage & intDamFlag) {
      if (intDamFlag === MECHA_INT_TEMP_CONTROL) this.occupantMessage("<span class='boldnotice'>Life support system reactivated.</span>");
      else if (intDamFlag === MECHA_INT_FIRE) this.occupantMessage("<span class='boldnotice'>Internal fire extinquished.</span>");
      else if (intDamFlag === MECHA_INT_TANK_BREACH) this.occupantMessage("<span class='boldnotice'>Damaged internal tank has been sealed.</span>");
    }
    this.internalDamage &= ~intDamFlag;
  }

  // ---- AI piloting ----
  /** attack_ai() */
  override attackAI(user: Mob): boolean {
    if (!isAI(user)) return false;
    // Allows the Malf to scan a mech's status and loadout, helping it to decide if it is a worthy chariot
    if (user.canDominateMechs) {
      // Get diagnostic information!
      for (const l of this.examine(user)) user.toChat(l);
      const B = this.trackers[0];
      if (B) {
        user.toChat("<span class='danger'>Warning: Tracking Beacon detected. Enter at your own risk. Beacon Data:</span>");
        user.toChat(`${B.getMechaInfo()}`);
      }
      // Nothing like a big, red link to make the player feel powerful!
      user.toChat(`<a ${chatHref(user, user, { ai_take_control: this.id })}><span class='userdanger'>ASSUME DIRECT CONTROL?</span></a><br>`);
    } else {
      for (const l of this.examine(user)) user.toChat(l);
      if (this.occupant) {
        user.toChat("<span class='warning'>This exosuit has a pilot and cannot be controlled.</span>");
        return true;
      }
      const A = this.trackers.find((t) => t.isType("/obj/item/mecha_parts/mecha_tracking/ai_control"));
      if (!A) {
        user.toChat("<span class='warning'>You cannot control exosuits without AI control beacons installed.</span>");
        return true;
      }
      user.toChat(`<span class='notice'><span data-icon='${e(this.icon)}' data-state='${e(this.iconState)}'></span> Status of ${e(this.name)}:</span>\n${A.getMechaInfo()}`);
      user.toChat(`<a ${chatHref(user, user, { ai_take_control: this.id })}><span class='boldnotice'>Take control of exosuit?</span></a><br>`);
    }
    return true;
  }

  /** transfer_ai(): from core or card to mech, called by the mech */
  transferAi(interaction: number, user: Mob, AI: PilotAI | null, card: AiCard | null) {
    if (card && (card as AiCard & { flush?: boolean }).flush) {
      user.toChat("<span class='boldannounce'>ERROR</span>: AI flush is in progress, cannot execute transfer protocol.");
      return;
    }
    switch (interaction) {
      // Upload AI from mech to AI card
      case AI_TRANS_TO_CARD: {
        // Mech must be in maint mode to allow carding
        if (!this.state) return user.toChat(`<span class='warning'>${e(this.name)} must have maintenance protocols active in order to allow a transfer.</span>`);
        const occ = this.occupant;
        // Mech does not have an AI for a pilot
        if (!occ || !isAI(occ)) return user.toChat(`<span class='warning'>No AI detected in the ${e(this.name)} onboard computer.</span>`);
        AI = occ;
        // So the AI initially has power
        AI.aiRestorePower();
        AI.controlDisabled = true;
        AI.radioEnabled = false;
        AI.disconnectShell();
        this.removeActions(AI, true);
        this.occupant = null;
        this.siliconPilot = false;
        AI.forceMove(card);
        card!.AI = AI;
        AI.controlledMech = null;
        AI.remoteControl = null;
        this.iconState = `${initial<string>(this.type, "iconState")}-open`;
        AI.toChat("You have been downloaded to a mobile storage device. Wireless connection offline.");
        user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(AI.name)} (${rand(1000, 9999)}.exe) removed from ${e(this.name)} and stored within local memory.`);
        break;
      }
      // Called by AIs on the mech
      case AI_MECH_HACK: {
        if (!AI) return;
        AI.linkedCore = world.spawn("/obj/structure/AIcore/deactivated", AI.loc);
        if (AI.canDominateMechs && this.occupant) {
          // Oh, I am sorry, were you using that?
          AI.toChat("<span class='warning'>Pilot detected! Forced ejection initiated!</span>");
          this.occupant.toChat("<span class='danger'>You have been forcibly ejected!</span>");
          // IT IS MINE, NOW. SUCK IT, RD!
          this.goOut(true);
        }
        this.aiEnterMech(AI, interaction);
        break;
      }
      // Using an AI card to upload to a mech
      case AI_TRANS_FROM_CARD: {
        AI = card?.AI ?? null;
        if (!AI) return user.toChat("<span class='warning'>There is no AI currently installed on this device.</span>");
        // Recall AI if shelled so it can be checked for a client
        if (AI.deployedShell) AI.disconnectShell();
        if (AI.stat || !AI.client) return user.toChat(`<span class='warning'>${e(AI.name)} is currently unresponsive, and cannot be uploaded.</span>`);
        // Normal AIs cannot steal mechs!
        if (this.occupant || this.dnaLock) return user.toChat(`<span class='warning'>Access denied. ${e(this.name)} is ${this.occupant ? "currently occupied" : "secured with a DNA lock"}.</span>`);
        AI.controlDisabled = false;
        AI.radioEnabled = true;
        user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(AI.name)} (${rand(1000, 9999)}.exe) installed and executed successfully. Local copy has been removed.`);
        card!.AI = null;
        this.aiEnterMech(AI, interaction);
        break;
      }
    }
  }

  /** ai_enter_mech(): Hack and From Card interactions share some code */
  aiEnterMech(AI: PilotAI, interaction: number) {
    AI.aiRestorePower();
    AI.forceMove(this);
    this.occupant = AI;
    this.siliconPilot = true;
    this.iconState = initial<string>(this.type, "iconState") ?? this.iconState;
    this.updateIcon();
    this.playSound("sound/machines/windowdoor.ogg", 50, true);
    if (!this.internalDamage) AI.client?.sendSound({ file: "sound/mecha/nominal.ogg", volume: 50 });
    AI.cancelCamera();
    AI.controlledMech = this;
    AI.remoteControl = this;
    // ONE AI ENTERS. NO AI LEAVES.
    AI.canShunt = false;
    AI.toChat(AI.canDominateMechs ? `<span class='announce'>Takeover of ${e(this.name)} complete! You are now loaded onto the onboard computer. Do not attempt to leave the station sector!</span>` : "<span class='notice'>You have been uploaded to a mech's onboard computer.</span>");
    AI.toChat("<span class='reallybig boldnotice'>Use Middle-Mouse to activate mech functions and equipment. Click normally for AI interactions.</span>");
    // No eject/return to core action for AI uploaded by card
    if (interaction === AI_TRANS_FROM_CARD) this.grantActions(AI, false);
    else this.grantActions(AI, !AI.canDominateMechs);
  }

  /** aimob_enter_mech(): an actual AI (simple_animal mecha pilot) entering the mech */
  aimobEnterMech(pilotMob: MechaPilotMob) {
    if (!pilotMob || !pilotMob.adjacent(this)) return;
    if (this.occupant) return;
    this.iconState = initial<string>(this.type, "iconState") ?? this.iconState;
    this.occupant = pilotMob;
    pilotMob.mecha = this;
    pilotMob.forceMove(this);
    // needed for checks, and incase a badmin puts somebody in the mob
    this.grantActions(pilotMob);
  }

  aimobExitMech(pilotMob: MechaPilotMob) {
    if (this.occupant === pilotMob) this.occupant = null;
    if (pilotMob.mecha === this) pilotMob.mecha = null;
    this.iconState = `${initial<string>(this.type, "iconState")}-open`;
    pilotMob.forceMove(this.getTurf());
    this.removeActions(pilotMob);
  }

  // ---- atmospheric stuff ----
  /** remove_air() */
  removeAir(amount: number): GasMixture | null {
    if (this.useInternalTank) return this.cabinAir?.remove(amount) ?? null;
    const T = this.loc?.isTurf() ? airOf(this.loc as Turf) : null;
    return T ? T.remove(amount) : null;
  }

  /** return_air() */
  returnAir(): GasMixture | null {
    if (this.useInternalTank) return this.cabinAir;
    const L = this.loc as (Atom & { returnAir?(): GasMixture | null }) | null;
    if (!L) return null;
    return L.isTurf() ? airOf(L as Turf) : (L.returnAir?.() ?? null);
  }

  returnAnalyzableAir() {
    return this.cabinAir;
  }

  returnPressure(): number | null {
    const tAir = this.returnAir();
    return tAir ? tAir.pressure() : null;
  }

  returnTemperature(): number | null {
    const tAir = this.returnAir();
    return tAir ? tAir.temperature : null;
  }

  /** MouseDrop_T(): climbing in */
  override async mouseDrop(M: Atom, user: Mob) {
    if (user !== M || user.incapacitated() || !this.adjacent(user)) return false;
    // no silicons or drones in mechas
    if (!(user instanceof Human)) return false;
    // no lavalizards either
    if (user.hasTrait(Trait.Primitive)) {
      user.toChat("<span class='warning'>The knowledge to use this device eludes you!</span>");
      return true;
    }
    this.logMessage(`${user.name} tries to move in.`);
    if (this.occupant) {
      user.toChat(`<span class='warning'>The ${e(this.name)} is already occupied!</span>`);
      this.logMessage("Permission denied (Occupied).");
      return true;
    }
    if (this.dnaLock) {
      let passed = false;
      if (hasDNA(user) && getDNA(user).uniqueEnzymes === this.dnaLock) passed = true;
      if (!passed) {
        user.toChat(`<span class='warning'>Access denied. ${e(this.name)} is secured with a DNA lock.</span>`);
        this.logMessage("Permission denied (DNA LOCK).");
        return true;
      }
    }
    if (!this.operationAllowed(user)) {
      user.toChat("<span class='warning'>Access denied. Insufficient operation keycodes.</span>");
      this.logMessage("Permission denied (No keycode).");
      return true;
    }
    if (user.buckledTo) {
      user.toChat("<span class='warning'>You are currently buckled and cannot move.</span>");
      this.logMessage("Permission denied (Buckled).");
      return true;
    }
    // mob attached to us
    if (user.buckledMobs.length) {
      user.toChat("<span class='warning'>You can't enter the exosuit with other creatures attached to you!</span>");
      this.logMessage("Permission denied (Attached mobs).");
      return true;
    }
    this.visibleMessage(`${e(user.name)} starts to climb into ${e(this.name)}.`);
    if (await user.doAfter(this.enterDelay, this)) {
      if (this.objIntegrity <= 0) user.toChat(`<span class='warning'>You cannot get in the ${e(this.name)}, it has been destroyed!</span>`);
      else if (this.occupant) user.toChat(`<span class='danger'>${e((this.occupant as Living).name)} was faster! Try better next time, loser.</span>`);
      else if (user.buckledTo) user.toChat("<span class='warning'>You can't enter the exosuit while buckled.</span>");
      else if (user.buckledMobs.length) user.toChat("<span class='warning'>You can't enter the exosuit with other creatures attached to you!</span>");
      else this.movedInside(user);
    } else user.toChat("<span class='warning'>You stop entering the exosuit!</span>");
    return true;
  }

  /** moved_inside() */
  movedInside(H: Human): boolean {
    if (!H || !H.client || Math.max(Math.abs(H.x - this.x), Math.abs(H.y - this.y)) > 1 || H.z !== this.z) return false;
    this.occupant = H;
    H.forceMove(this);
    H.updateMousePointer();
    addFingerprint(this, H);
    this.grantActions(H, true);
    this.forceMove(this.loc);
    this.logMessage(`${H.name} moved in as pilot.`);
    this.iconState = initial<string>(this.type, "iconState") ?? this.iconState;
    this.dir = this.dirIn;
    this.playSound("sound/machines/windowdoor.ogg", 50, true);
    if (!this.internalDamage) H.client?.sendSound({ file: "sound/mecha/nominal.ogg", volume: 50 });
    return true;
  }

  /** mmi_move_inside() */
  async mmiMoveInside(mmiAsOc: MechMMI, user: Mob): Promise<boolean> {
    const brainmob = mmiAsOc.brainmob;
    if (!brainmob || !brainmob.client) {
      user.toChat("<span class='warning'>Consciousness matrix not detected!</span>");
      return false;
    } else if (brainmob.stat) {
      user.toChat("<span class='warning'>Beta-rhythm below acceptable level!</span>");
      return false;
    } else if (this.occupant) {
      user.toChat("<span class='warning'>Occupant detected!</span>");
      return false;
    } else if (this.dnaLock && (!brainmob.storedDna || this.dnaLock !== brainmob.storedDna.uniqueEnzymes)) {
      user.toChat(`<span class='warning'>Access denied. ${e(this.name)} is secured with a DNA lock.</span>`);
      return false;
    }
    this.visibleMessage(`<span class='notice'>${e(user.name)} starts to insert an MMI into ${e(this.name)}.</span>`);
    if (await user.doAfter(4000, this)) {
      if (!this.occupant) return this.mmiMovedInside(mmiAsOc, user);
      user.toChat("<span class='warning'>Occupant detected!</span>");
    } else user.toChat("<span class='notice'>You stop inserting the MMI.</span>");
    return false;
  }

  /** mmi_moved_inside() */
  mmiMovedInside(mmiAsOc: MechMMI, user: Mob): boolean {
    if (!(this.adjacent(mmiAsOc) && this.adjacent(user))) return false;
    const brainmob = mmiAsOc.brainmob;
    if (!brainmob || !brainmob.client) {
      user.toChat("<span class='notice'>Consciousness matrix not detected!</span>");
      return false;
    } else if (brainmob.stat) {
      user.toChat("<span class='warning'>Beta-rhythm below acceptable level!</span>");
      return false;
    }
    if (!user.transferItemTo(mmiAsOc, this)) {
      user.toChat(`<span class='warning'>${e(mmiAsOc.name)} is stuck to your hand, you cannot put it in ${e(this.name)}!</span>`);
      return false;
    }
    mmiAsOc.mecha = this;
    this.occupant = brainmob;
    this.siliconPilot = true;
    // should allow relaymove
    brainmob.forceMove(this);
    brainmob.resetPerspective(this);
    brainmob.remoteControl = this;
    brainmob.updateMobility();
    brainmob.updateMousePointer();
    this.iconState = initial<string>(this.type, "iconState") ?? this.iconState;
    this.updateIcon();
    this.dir = this.dirIn;
    this.logMessage(`${mmiAsOc.name} moved in as pilot.`);
    if (!this.internalDamage) brainmob.client?.sendSound({ file: "sound/mecha/nominal.ogg", volume: 50 });
    this.grantActions(brainmob);
    return true;
  }

  /** container_resist() */
  async containerResist(_user: Mob) {
    const occ = this.occupant;
    this.isCurrentlyEjecting = true;
    occ?.toChat("<span class='notice'>You begin the ejection procedure. Equipment is disabled during this process. Hold still to finish ejecting.</span>");
    if (occ && (await occ.doAfter(Atom.gravityCheck(this) ? this.exitDelay : 0, this))) {
      this.occupant?.toChat("<span class='notice'>You exit the mech.</span>");
      this.goOut();
    } else this.occupant?.toChat("<span class='notice'>You stop exiting the mech. Weapons are enabled again.</span>");
    this.isCurrentlyEjecting = false;
  }

  /** Exited(): the occupant exited the mech without calling go_out() */
  override exited(M: Movable, newloc: Atom | null) {
    super.exited(M, newloc);
    if (this.occupant && this.occupant === M) this.goOut(true, newloc);
  }

  /** go_out() */
  goOut(forced = false, newloc: Atom | null = this.loc) {
    const occ = this.occupant;
    if (!occ) return;
    let mobContainer: Movable | null;
    occ.clearAlert("charge");
    occ.clearAlert("mech damage");
    if (occ instanceof Human) {
      mobContainer = occ;
      this.removeActions(occ, true);
    } else if (isBrain(occ)) {
      this.removeActions(occ);
      mobContainer = occ.container;
    } else if (isAI(occ)) {
      // This should only happen if there are multiple AIs in a round, and at least one is Malf
      if (forced) {
        this.removeActions(occ);
        // If one Malf decides to steal a mech from another AI (even other Malfs!), they are destroyed, as they have nowhere to go when replaced
        occ.gib();
        this.occupant = null;
        this.siliconPilot = false;
        return;
      }
      if (!occ.linkedCore) {
        occ.toChat("<span class='userdanger'>Inactive core destroyed. Unable to return.</span>");
        occ.linkedCore = null;
        return;
      }
      occ.toChat("<span class='notice'>Returning to core...</span>");
      occ.controlledMech = null;
      occ.remoteControl = null;
      this.removeActions(occ, true);
      mobContainer = occ;
      newloc = occ.linkedCore.getTurf();
      occ.linkedCore.qdel();
    } else return;
    const L = occ;
    // we need it null when forceMove calls Exited()
    this.occupant = null;
    this.siliconPilot = false;
    // ejecting mob container
    if (mobContainer?.forceMove(newloc)) {
      this.logMessage(`${mobContainer.name} moved out.`);
      closeBrowse(L, "exosuit");
      if (mobContainer.isType("/obj/item/mmi")) {
        const mmi = mobContainer as MechMMI;
        if (mmi.brainmob) {
          L.forceMove(mmi);
          L.resetPerspective();
        }
        mmi.mecha = null;
        mmi.updateIcon();
      }
      this.iconState = `${initial<string>(this.type, "iconState")}-open`;
      this.dir = this.dirIn;
    }
    if (L.client) {
      L.updateMousePointer();
      L.client.setViewRange(DEFAULT_VIEW);
      this.zoomMode = 0;
    }
  }

  // ---- access ----
  /** operation_allowed() */
  operationAllowed(M: Mob) {
    this.reqAccess = this.operationReqAccess;
    this.reqOneAccess = [];
    return this.allowed(M);
  }

  /** internals_access_allowed() */
  internalsAccessAllowed(M: Mob) {
    this.reqOneAccess = this.internalsReqAccess;
    this.reqAccess = [];
    return this.allowed(M);
  }

  // ---- messages and log ----
  /** diag_hud_set_mechtracking(): shows tracking beacons on the mech; only set when one is attached */
  diagHudSetMechtracking() {
    // This var exists so that the holder's icon state is set only once in the event of multiple mech beacons.
    let newIconState: string | null = null;
    for (const T of this.trackers) {
      // Beacon with AI uplink
      if (T.aiBeacon) {
        newIconState = "hudtrackingai";
        // Immediately terminate upon finding an AI beacon to ensure it is always shown over the normal one, as mechs can have several trackers.
        break;
      } else newIconState = "hudtracking";
    }
    this.diagTrackHud = newIconState;
    this.changed();
  }
  /** DIAG_TRACK_HUD's icon_state */
  diagTrackHud: string | null = null;

  occupantMessage(message: string) {
    const occ = this.occupant;
    if (message && occ?.client) occ.toChat(`<span data-icon='${e(this.icon)}' data-state='${e(this.iconState)}'></span> ${message}`);
  }

  /** log_message(message, LOG_MECHA) */
  logMessage(message: string) {
    log(LogCategory.Mecha, `${keyName(this)} ${message} ${locName(this)}`);
  }

  // ---- power ----
  hasCharge(amount: number) {
    return (this.getCharge() ?? 0) >= amount;
  }

  getCharge(): number | null {
    for (const R of this.equipment) {
      if (!R.isType("/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay")) continue;
      const relayCharge = (R as MechEquipment & { getCharge(): number }).getCharge();
      if (relayCharge) return relayCharge;
    }
    if (this.cell) return Math.max(0, this.cell.charge);
    return null;
  }

  usePower(amount: number) {
    return !!(this.getCharge() && this.cell!.use(amount));
  }

  givePower(amount: number) {
    if (this.getCharge() !== null) {
      this.cell!.give(amount);
      return true;
    }
    return false;
  }

  override updateRemoteSight(user: Mob): boolean {
    if (this.occupantSightFlags && user === this.occupant) user.sight |= this.occupantSightFlags;
    return false;
  }

  // ---- ammo ----
  /** ammo_resupply() */
  ammoResupply(A: MechaAmmo, user: Mob, failChatOverride = false): boolean {
    if (!A.rounds) {
      if (!failChatOverride) user.toChat("<span class='warning'>This box of ammo is empty!</span>");
      return false;
    }
    let foundGun = false;
    for (const gun of this.equipment) {
      if (!gun.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic")) continue;
      const G = gun as MechEquipment & { ammoType: string; projectiles: number; projectilesCache: number; projectilesCacheMax: number };
      let ammoNeeded = 0;
      if (G.ammoType !== A.ammoType) continue;
      foundGun = true;
      if (A.directLoad) ammoNeeded = (initial<number>(G.type, "projectiles") ?? 0) - G.projectiles;
      else ammoNeeded = G.projectilesCacheMax - G.projectilesCache;
      if (!ammoNeeded) continue;
      if (ammoNeeded < A.rounds) {
        if (A.directLoad) G.projectiles += ammoNeeded;
        else G.projectilesCache += ammoNeeded;
        user.getTurf()?.playSound(A.loadAudio, 50, true);
        user.toChat(`<span class='notice'>You add ${ammoNeeded} ${A.roundTerm}${ammoNeeded > 1 ? "s" : ""} to the ${e(G.name)}</span>`);
        A.rounds -= ammoNeeded;
        A.updateName();
        return true;
      }
      if (A.directLoad) G.projectiles += A.rounds;
      else G.projectilesCache += A.rounds;
      user.getTurf()?.playSound(A.loadAudio, 50, true);
      user.toChat(`<span class='notice'>You add ${A.rounds} ${A.roundTerm}${A.rounds > 1 ? "s" : ""} to the ${e(G.name)}</span>`);
      A.rounds = 0;
      A.updateName();
      return true;
    }
    if (!failChatOverride) {
      if (foundGun) user.toChat("<span class='notice'>You can't fit any more ammo of this type!</span>");
      else user.toChat("<span class='notice'>None of the equipment on this exosuit can use this ammo!</span>");
    }
    return false;
  }

  // ---- defense (mecha_defense.dm) ----
  /** get_armour_facing() */
  getArmourFacing(relativeDir: number) {
    switch (relativeDir) {
      // BACKSTAB!
      case 0:
        return this.facingModifiers[ArmourFacing.Back];
      case 45:
      case 90:
      case 270:
      case 315:
        return this.facingModifiers[ArmourFacing.Side];
      case 225:
      case 180:
      case 135:
        return this.facingModifiers[ArmourFacing.Front];
    }
    // always return non-0
    return 1;
  }

  override takeDamage(damageAmount: number, damageType: "brute" | "burn" = "brute", damageFlag: ArmorType | null = null, soundEffect = true, attackDir = 0, armourPenetration = 0): number {
    const dealt = super.takeDamage(damageAmount, damageType, damageFlag, soundEffect, attackDir, armourPenetration);
    if (dealt && this.objIntegrity > 0) {
      this.sparkSystem.start();
      if (damageFlag === "fire") this.checkForInternalDamage([MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL]);
      else if (damageFlag === "melee") this.checkForInternalDamage([MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST]);
      else this.checkForInternalDamage([MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST, MECHA_INT_SHORT_CIRCUIT]);
      if (dealt >= 5 || prob(33)) this.occupantMessage("<span class='userdanger'>Taking damage!</span>");
      this.logMessage(`Took ${damageAmount} points of damage. Damage type: ${damageType}`);
    }
    return dealt;
  }

  override runObjArmor(damageAmount: number, damageType: "brute" | "burn", damageFlag: ArmorType | null, attackDir = 0, armourPenetration = 0): number {
    let dealt = super.runObjArmor(damageAmount, damageType, damageFlag, attackDir, armourPenetration);
    if (!damageAmount) return 0;
    let boosterDeflectionModifier = 1;
    let boosterDamageModifier = 1;
    if (damageFlag === "bullet" || damageFlag === "laser" || damageFlag === "energy") {
      for (const B of this.equipment) {
        if (!B.isType("/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster")) continue;
        const booster = B as MechEquipment & { projectileReact(): boolean; deflectCoeff: number; damageCoeff: number };
        if (booster.projectileReact()) {
          boosterDeflectionModifier = booster.deflectCoeff;
          boosterDamageModifier = booster.damageCoeff;
          break;
        }
      }
    } else if (damageFlag === "melee") {
      for (const B of this.equipment) {
        if (!B.isType("/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster")) continue;
        const booster = B as MechEquipment & { attackReact(): boolean; deflectCoeff: number; damageCoeff: number };
        if (booster.attackReact()) {
          boosterDeflectionModifier *= booster.deflectCoeff;
          boosterDamageModifier *= booster.damageCoeff;
          break;
        }
      }
    }
    if (attackDir) {
      // dir2angle(src) is no angle: the facing is measured from north whichever way the mech faces
      const facingModifier = this.getArmourFacing((dir2angle(attackDir) ?? 0) - (dir2angle(this) ?? 0));
      boosterDamageModifier /= facingModifier;
      boosterDeflectionModifier *= facingModifier;
    }
    if (prob(this.deflectChance * boosterDeflectionModifier)) {
      this.visibleMessage(`<span class='danger'>${e(this.name)}'s armour deflects the attack!</span>`);
      this.logMessage("Armor saved.");
      return 0;
    }
    if (dealt) dealt *= boosterDamageModifier;
    return dealt;
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    // Ugh. Ideally we shouldn't be setting cooldowns outside of click code
    user.changeNextMove(CLICK_CD_MELEE);
    user.doAttackAnimation(this, null, "punch");
    this.loc?.playSound("sound/weapons/tap.ogg", 40, true, -1);
    user.visibleMessage(`<span class='danger'>${e(user.name)} hits ${e(this.name)}. Nothing happens.</span>`, undefined, undefined, null, 3);
    this.logMessage(`Attack by hand/paw. Attacker - ${user.name}.`);
    return false;
  }

  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }

  override attackAlien(user: Mob) {
    this.logMessage(`Attack by alien. Attacker - ${user.name}.`);
    this.loc?.playSound("sound/weapons/slash.ogg", 100, true);
    this.attackGeneric(user, 15, "brute", "melee", false);
  }

  override attackAnimal(user: Mob & { meleeDamageUpper: number; meleeDamageLower: number; objDamage: number; environmentSmash: number; friendlyVerb: string; meleeDamageType: string }): boolean {
    this.logMessage(`Attack by simple animal. Attacker - ${user.name}.`);
    if (!user.meleeDamageUpper && !user.objDamage) {
      // emote("custom", message = ...)
      user.visibleMessage(`<b>${e(user.name)}</b> ${e(user.friendlyVerb)} ${e(this.name)}.`);
      return false;
    }
    let playSoundeffect = true;
    if (user.environmentSmash) {
      playSoundeffect = false;
      this.playSound("sound/effects/bang.ogg", 50, true);
    }
    let animalDamage = rand(user.meleeDamageLower, user.meleeDamageUpper);
    if (user.objDamage) animalDamage = user.objDamage;
    animalDamage = Math.min(animalDamage, 20 * user.environmentSmash);
    logCombat(user, this, "attacked");
    this.attackGeneric(user, animalDamage, user.meleeDamageType, "melee", playSoundeffect);
    return true;
  }

  override hulkDamage() {
    return 15;
  }

  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    const r = super.attackHulk(user, doesAttackAnimation);
    if (r) {
      this.logMessage(`Attack by hulk. Attacker - ${user.name}.`);
      logCombat(user, this, "punched", "hulk powers");
    }
    return r;
  }

  override blobAct(B: Atom | null): unknown {
    this.logMessage(`Attack by blob. Attacker - ${B?.name}.`);
    this.takeDamage(30, "brute", "melee", false, B ? dirTo(this.x, this.y, B.x, B.y) : 0);
    return undefined;
  }

  override attackTk(_user: Mob) {}

  /** hitby(): a wrapper */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: import("../../engine/movable").ThrownThing | null = null): boolean {
    this.logMessage(`Hit by ${AM.name}.`);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** bullet_act(): allows bullets to hit the pilot of open-canopy mechs */
  override bulletAct(Proj: Projectile, defZone: string | null = null): BulletAct | false {
    if (!this.enclosed && this.occupant && !this.siliconPilot && !Proj.forceHit && (Proj.defZone === "head" || Proj.defZone === "chest")) {
      // If the sides are open, the occupant can be hit
      this.occupant.bulletAct(Proj);
      return BulletAct.Hit;
    }
    this.logMessage(`Hit by projectile. Type: ${Proj.name}(${Proj.flag}).`);
    return super.bulletAct(Proj, defZone);
  }

  override exAct(severity: number, target?: Atom) {
    this.logMessage(`Affected by explosion of severity: ${severity}.`);
    if (prob(this.deflectChance)) {
      severity++;
      this.logMessage(`Armor saved, changing severity to ${severity}`);
    }
    super.exAct(severity, target);
  }

  override contentsExplosion(severity: number, target?: Atom) {
    severity++;
    for (const ME of [...this.equipment]) ME.exAct(severity, target);
    for (const MT of [...this.trackers]) MT.exAct(severity, target);
    this.occupant?.exAct(severity, target);
  }

  override handleAtomDel(A: Atom) {
    if (A === this.occupant) {
      this.occupant = null;
      this.iconState = `${initial<string>(this.type, "iconState")}-open`;
      this.dir = this.dirIn;
    }
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.getCharge()) {
      this.usePower(this.cell!.charge / 3 / (severity * 2));
      this.takeDamage(30 / severity, "burn", "energy", true);
    }
    this.logMessage("EMP detected");
    if (this.isType("/obj/mecha/combat")) {
      this.mousePointer = "icons/mecha/mecha_mouse-disable";
      this.occupant?.updateMousePointer();
    }
    // prevent spamming this message with back-to-back EMPs
    if (!this.equipmentDisabled && this.occupant) this.occupant.toChat("<span=danger>Error -- Connection to equipment control unit has been lost.</span>");
    this.addTimer(() => this.restoreEquipment(), 3000, TimerFlag.Unique | TimerFlag.Override, "restore_equipment");
    this.equipmentDisabled = 1;
  }

  override temperatureExpose(_air: unknown, exposedTemperature: number, _exposedVolume: number) {
    if (exposedTemperature > this.maxTemperature) {
      this.logMessage("Exposed to dangerous temperature.");
      this.takeDamage(5, "burn", null, true);
    }
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (W.isType("/obj/item/mmi")) {
      if (await this.mmiMoveInside(W as MechMMI, user)) user.toChat(`${e(this.name)}-${e(W.name)} interface initialized successfully.`);
      else user.toChat(`${e(this.name)}-${e(W.name)} interface initialization failed.`);
      return true;
    }
    if (W.isType("/obj/item/mecha_ammo")) {
      this.ammoResupply(W as MechaAmmo, user);
      return true;
    }
    const idCard = (W as Item & { getId?(): Item | null }).getId?.() ?? null;
    if (idCard) {
      if (this.addReqAccess || this.maintAccess) {
        if (this.internalsAccessAllowed(user)) {
          this.outputMaintenanceDialog(W.isType("/obj/item/card/id") ? W : ((W as Item & { id?: Item | null }).id ?? null), user);
          return true;
        }
        user.toChat("<span class='warning'>Invalid ID: Access denied.</span>");
      } else user.toChat("<span class='warning'>Maintenance protocols disabled by operator.</span>");
    } else if (W.toolBehaviour === "wrench") {
      if (this.state === 1) {
        this.state = 2;
        user.toChat("<span class='notice'>You undo the securing bolts.</span>");
      } else if (this.state === 2) {
        this.state = 1;
        user.toChat("<span class='notice'>You tighten the securing bolts.</span>");
      }
      return true;
    } else if (W.toolBehaviour === "crowbar") {
      if (this.state === 2) {
        this.state = 3;
        user.toChat("<span class='notice'>You open the hatch to the power unit.</span>");
      } else if (this.state === 3) {
        this.state = 2;
        user.toChat("<span class='notice'>You close the hatch to the power unit.</span>");
      }
      return true;
    } else if (W.isType("/obj/item/stack/cable_coil")) {
      if (this.state === 3 && this.internalDamage & MECHA_INT_SHORT_CIRCUIT) {
        if ((W as Item & { use(n: number): boolean }).use(2)) {
          this.clearInternalDamage(MECHA_INT_SHORT_CIRCUIT);
          user.toChat("<span class='notice'>You replace the fused wires.</span>");
        } else user.toChat("<span class='warning'>You need two lengths of cable to fix this mech!</span>");
      }
      return true;
    } else if (W.toolBehaviour === "screwdriver" && user.intent !== Intent.Harm) {
      if (this.internalDamage & MECHA_INT_TEMP_CONTROL) {
        this.clearInternalDamage(MECHA_INT_TEMP_CONTROL);
        user.toChat("<span class='notice'>You repair the damaged temperature controller.</span>");
      } else if (this.state === 3 && this.cell) {
        this.cell.forceMove(this.loc);
        this.cell = null;
        this.state = 4;
        user.toChat("<span class='notice'>You unscrew and pry out the powercell.</span>");
        this.logMessage("Powercell removed");
      } else if (this.state === 4 && this.cell) {
        this.state = 3;
        user.toChat("<span class='notice'>You screw the cell in place.</span>");
      }
      return true;
    } else if (W.isType("/obj/item/stock_parts/cell")) {
      if (this.state === 4) {
        if (!this.cell) {
          if (!user.transferItemTo(W, this)) return true;
          user.toChat("<span class='notice'>You install the powercell.</span>");
          this.cell = W as Cell;
          this.logMessage("Powercell installed");
        } else user.toChat("<span class='notice'>There's already a powercell installed.</span>");
      }
      return true;
    } else if (W.toolBehaviour === "welder" && user.intent !== Intent.Harm) {
      user.changeNextMove(CLICK_CD_MELEE);
      if (this.objIntegrity < this.maxIntegrity) {
        if (await W.useTool(this, user, 0, 50, 1)) {
          if (this.internalDamage & MECHA_INT_TANK_BREACH) {
            this.clearInternalDamage(MECHA_INT_TANK_BREACH);
            user.toChat("<span class='notice'>You repair the damaged gas tank.</span>");
          } else {
            user.visibleMessage(`<span class='notice'>${e(user.name)} repairs some damage to ${e(this.name)}.</span>`, `<span class='notice'>You repair some damage to ${e(this.name)}.</span>`);
            this.objIntegrity += Math.min(10, this.maxIntegrity - this.objIntegrity);
            if (this.objIntegrity === this.maxIntegrity) user.toChat("<span class='notice'>It looks to be fully repaired now.</span>");
          }
        }
        return true;
      }
      user.toChat(`<span class='warning'>The ${e(this.name)} is at full integrity!</span>`);
      return true;
    } else if (W.isType("/obj/item/mecha_parts")) {
      (W as Item & { tryAttachPart(user: Mob, M: Mecha): boolean }).tryAttachPart(user, this);
      return true;
    } else return super.attackBy(W, user, params);
    return false;
  }

  /** attacked_by() */
  override attackedBy(I: Item, user: Mob) {
    this.logMessage(`Attacked by ${I.name}. Attacker - ${user.name}`);
    return super.attackedBy(I, user);
  }

  /** mech_toxin_damage() */
  mechToxinDamage(target: Living) {
    this.playSound("sound/effects/spray2.ogg", 50, true);
    const R = (target as Living & { reagents?: { getReagentAmount(p: string): number; addReagent(p: string, n: number): unknown } }).reagents;
    if (!R) return;
    if (R.getReagentAmount("/datum/reagent/cryptobiolin") + this.force < this.force * 2) R.addReagent("/datum/reagent/cryptobiolin", this.force / 2);
    if (R.getReagentAmount("/datum/reagent/toxin") + this.force < this.force * 2) R.addReagent("/datum/reagent/toxin", this.force / 2.5);
  }

  /** mech_melee_attack(): another mech's punch costs us charge, and only brute and burn get through */
  override mechMeleeAttack(M: Mecha): unknown {
    if (!this.hasCharge(this.meleeEnergyDrain)) return 0;
    this.usePower(this.meleeEnergyDrain);
    if (M.damtype === "brute" || M.damtype === "burn") {
      logCombat(M.occupant, this, "attacked", M, `(INTENT: ${String(M.occupant?.intent ?? "").toUpperCase()}) (DAMTYPE: ${M.damtype.toUpperCase()})`);
      return super.mechMeleeAttack(M);
    }
    return undefined;
  }

  /** full_repair() */
  fullRepair(chargeCell: boolean) {
    this.objIntegrity = this.maxIntegrity;
    if (this.cell && chargeCell) this.cell.charge = this.cell.maxcharge;
    for (const F of [MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL, MECHA_INT_SHORT_CIRCUIT, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST]) if (this.internalDamage & F) this.clearInternalDamage(F);
  }

  /** narsie_act() */
  narsieAct() {
    this.empAct(EMP_HEAVY);
  }

  /** ratvar_act(): the servant piloting it is rewarded, anyone else thrown out to the light */
  ratvarAct(awakened: boolean, isServant: (M: Mob) => boolean, ratvarActOn: (L: Living) => void) {
    if (!awakened || !this.occupant) return;
    // reward the minion that got a mech by repairing it
    if (isServant(this.occupant)) this.fullRepair(true);
    else {
      const L = this.occupant;
      this.goOut(true);
      if (L) ratvarActOn(L);
    }
  }

  /** do_attack_animation(): the selected equipment's, or the smash, burn or toxin effect for its damage type */
  doAttackAnimation(A: Atom, visualEffectIcon: string | null = null, usedItem: Item | null = null, noEffect = false) {
    if (!noEffect) {
      if (this.selected) usedItem = this.selected;
      else if (!visualEffectIcon) {
        visualEffectIcon = "smash";
        if (this.damtype === "burn") visualEffectIcon = "mech_fire";
        else if (this.damtype === "tox") visualEffectIcon = "mech_toxin";
      }
    }
    // /atom/movable/do_attack_animation(): the item or effect over what it hit, and the wiggle towards it
    if (!noEffect && (visualEffectIcon || usedItem)) world.fx({ kind: "attack", id: this.id, target: A.id, icon: visualEffectIcon ? "icons/effects/effects" : usedItem!.icon, state: visualEffectIcon ?? usedItem!.iconState }, this);
    else world.fx({ kind: "attack", id: this.id, target: A.id }, this);
  }

  // ---- action buttons (mecha_actions.dm) ----
  /** GrantActions() */
  grantActions(user: Mob, humanOccupant = false) {
    if (humanOccupant) this.ejectAction.grantTo(user, this);
    if (this.enclosed) this.internalsAction.grantTo(user, this);
    this.cycleAction.grantTo(user, this);
    this.lightsAction.grantTo(user, this);
    this.statsAction.grantTo(user, this);
    this.strafingAction.grantTo(user, this);
  }

  /** RemoveActions() */
  removeActions(user: Mob, humanOccupant = false) {
    if (humanOccupant) this.ejectAction.remove(user);
    this.internalsAction.remove(user);
    this.cycleAction.remove(user);
    this.lightsAction.remove(user);
    this.statsAction.remove(user);
    this.strafingAction.remove(user);
  }

  /** COMSIG_MECHA_ACTION_ACTIVATE: the defence mode button's signal, for whatever listens (the Durand) */
  mechaActionActivate(_action: MechDefenseMode, _forcedState: boolean) {}

  override altClick(user: Mob) {
    if (user === this.occupant && (user as Living).canUseTopic(this)) this.toggleStrafe();
    return true;
  }

  /** toggle_strafe() */
  toggleStrafe() {
    this.strafe = !this.strafe;
    this.occupantMessage(`Toggled strafing mode ${this.strafe ? "on" : "off"}.`);
    this.logMessage(`Toggled strafing mode ${this.strafe ? "on" : "off"}.`);
    this.strafingAction.updateButtonIcon();
  }

  // ---- the stats window (mecha_topic.dm) ----
  /** get_stats_html() */
  getStatsHtml(): string {
    return `<html>
						<head><title>${e(this.name)} data</title>
						<style>
						body {color: #00ff00; background: #000000; font-family:"Lucida Console",monospace; font-size: 12px;}
						hr {border: 1px solid #0f0; color: #0f0; background-color: #0f0;}
						a {padding:2px 5px;;color:#0f0;}
						.wr {margin-bottom: 5px;}
						.header {cursor:pointer;}
						.open, .closed {background: #32CD32; color:#000; padding:1px 2px;}
						.links a {margin-bottom: 2px;padding-top:3px;}
						.visible {display: block;}
						.hidden {display: none;}
						</style>
						</head>
						<body>
						<div id='content'>
						${this.getStatsPart()}
						</div>
						<div id='eq_list'>
						${this.getEquipmentList() ?? ""}
						</div>
						<hr>
						<div id='commands'>
						${this.getCommands()}
						</div>
						</body>
						</html>
					 `;
  }

  /** The page's script: dropdowns() on load, and update_content every second */
  statsScript(): BrowseScript {
    return { dropdowns: true, tick: { src: this, params: { update_content: 1 } } };
  }

  /** browse(get_stats_html(), "window=exosuit") */
  showStats(user: Mob) {
    browse(user, this.getStatsHtml(), "exosuit", { script: this.statsScript() });
  }

  /** report_internal_damage() */
  reportInternalDamage(): string {
    let out = "";
    const damReports: [number, string][] = [
      [MECHA_INT_FIRE, "<span class='userdanger'>INTERNAL FIRE</span>"],
      [MECHA_INT_TEMP_CONTROL, "<span class='userdanger'>LIFE SUPPORT SYSTEM MALFUNCTION</span>"],
      [MECHA_INT_TANK_BREACH, "<span class='userdanger'>GAS TANK BREACH</span>"],
      [MECHA_INT_CONTROL_LOST, `<span class='userdanger'>COORDINATION SYSTEM CALIBRATION FAILURE</span> - <a ${href(this, { repair_int_control_lost: 1 })}>Recalibrate</a>`],
      [MECHA_INT_SHORT_CIRCUIT, "<span class='userdanger'>SHORT CIRCUIT</span>"],
    ];
    for (const [flag, text] of damReports) {
      if (this.internalDamage & flag) {
        out += text;
        out += "<br />";
      }
    }
    if ((this.returnPressure() ?? 0) > WARNING_HIGH_PRESSURE) out += "<span class='userdanger'>DANGEROUSLY HIGH CABIN PRESSURE</span><br />";
    return out;
  }

  /** get_stats_part() */
  getStatsPart(): string {
    const integrity = (this.objIntegrity / this.maxIntegrity) * 100;
    const cellCharge = this.getCharge();
    let tankPressure: number | string = 0;
    let tankTemperature: number | string = 0;
    let cabinPressure = 0;
    if (this.internalTank) {
      const intTankAir = this.internalTank.returnAir();
      tankPressure = Math.round(intTankAir.pressure() * 100) / 100;
      tankTemperature = intTankAir.temperature;
      cabinPressure = Math.round((this.returnPressure() ?? 0) * 100) / 100;
    }
    const temp = this.returnTemperature() ?? 0;
    return `${this.reportInternalDamage()}
						${integrity < 30 ? "<span class='userdanger'>DAMAGE LEVEL CRITICAL</span><br>" : ""}
						<b>Integrity: </b> ${integrity}%<br>
						<b>Powercell charge: </b>${cellCharge === null ? "No powercell installed" : `${this.cell!.percent()}%`}<br>
						<b>Air source: </b>${this.internalTank ? (this.useInternalTank ? "Internal Airtank" : "Environment") : "Environment"}<br>
						<b>Airtank pressure: </b>${this.internalTank ? `${tankPressure}kPa` : "N/A"}<br>
						<b>Airtank temperature: </b>${this.internalTank ? `${tankTemperature}&deg;K|${Number(tankTemperature) - T0C}&deg;C` : "N/A"}<br>
						<b>Cabin pressure: </b>${this.internalTank ? `${cabinPressure > WARNING_HIGH_PRESSURE ? `<span class='danger'>${cabinPressure}</span>` : cabinPressure}kPa` : "N/A"}<br>
						<b>Cabin temperature: </b> ${this.internalTank ? `${temp}&deg;K|${temp - T0C}&deg;C` : "N/A"}<br>
						${this.dnaLock ? `<b>DNA-locked:</b><br> <span style='font-size:10px;letter-spacing:-1px;'>${e(this.dnaLock)}</span> [<a ${href(this, { reset_dna: 1 })}>Reset</a>]<br>` : ""}<br>
						${this.thrustersAction.owner ? `<b>Thrusters: </b> ${this.thrustersActive ? "Enabled" : "Disabled"}<br>` : ""}
						${this.defenseAction.owner ? `<b>Defense Mode: </b> ${this.defenseMode ? "Enabled" : "Disabled"}<br>` : ""}
						${this.overloadAction.owner ? `<b>Leg Actuators Overload: </b> ${this.legOverloadMode ? "Enabled" : "Disabled"}<br>` : ""}
						${this.smokeAction.owner ? `<b>Smoke: </b> ${this.smoke}<br>` : ""}
						${this.zoomAction.owner ? `<b>Zoom: </b> ${this.zoomMode ? "Enabled" : "Disabled"}<br>` : ""}
						${this.switchDamtypeAction.owner ? `<b>Damtype: </b> ${this.damtype}<br>` : ""}
						${this.phasingAction.owner ? `<b>Phase Modulator: </b> ${this.phasing ? "Enabled" : "Disabled"}<br>` : ""}
					`;
  }

  /** get_commands() */
  getCommands(): string {
    const radio = this.radio;
    return `<div class='wr'>
						<div class='header'>Electronics</div>
						<div class='links'>
						<b>Radio settings:</b><br>
						Microphone: ${radio ? `<a ${href(this, { rmictoggle: 1 })}><span id="rmicstate">${radio.broadcasting ? "Engaged" : "Disengaged"}</span></a>` : "Error"}<br>
						Speaker: ${radio ? `<a ${href(this, { rspktoggle: 1 })}><span id="rspkstate">${radio.listening ? "Engaged" : "Disengaged"}</span></a>` : "Error"}<br>
						Frequency:
						${radio ? `<a ${href(this, { rfreq: -10 })}>-</a>` : "-"}
						${radio ? `<a ${href(this, { rfreq: -2 })}>-</a>` : "-"}
						<span id="rfreq">${radio ? formatFrequency(radio.frequency) : "Error"}</span>
						${radio ? `<a ${href(this, { rfreq: 2 })}>+</a>` : "+"}
						${radio ? `<a ${href(this, { rfreq: 10 })}>+</a><br>` : "+"}
						</div>
						</div>
						<div class='wr'>
						<div class='header'>Permissions & Logging</div>
						<div class='links'>
						<a ${href(this, { toggle_id_upload: 1 })}><span id='t_id_upload'>${this.addReqAccess ? "L" : "Unl"}ock ID upload panel</span></a><br>
						<a ${href(this, { toggle_maint_access: 1 })}><span id='t_maint_access'>${this.maintAccess ? "Forbid" : "Permit"} maintenance protocols</span></a><br>
						${this.internalTank ? `<a ${href(this, { toggle_port_connection: 1 })}><span id='t_port_connection'>${this.internalTank.connectedPort ? "Disconnect from" : "Connect to"} gas port</span></a><br>` : ""}
						<a ${href(this, { dna_lock: 1 })}>DNA-lock</a><br>
						<a ${href(this, { change_name: 1 })}>Change exosuit name</a><br>
						</div>
						</div>
						<div id='equipment_menu'>${this.getEquipmentMenu()}</div>
						`;
  }

  /** get_equipment_menu(): outputs mecha html equipment menu */
  getEquipmentMenu(): string {
    let out = "";
    if (this.equipment.length) {
      out += `<div class='wr'>
						<div class='header'>Equipment</div>
						<div class='links'>`;
      for (const W of this.equipment) out += `${e(W.name)} <a ${href(W, { detach: 1 })}>Detach</a><br>`;
      out += `<b>Available equipment slots:</b> ${this.maxEquip - this.equipment.length}`;
      out += "</div></div>";
    }
    return out;
  }

  /** get_equipment_list(): outputs mecha equipment list in html */
  getEquipmentList(): string | null {
    if (!this.equipment.length) return null;
    let out = "<b>Equipment:</b><div style=\"margin-left: 15px;\">";
    for (const MT of this.equipment) out += `<div id='${MT.id}'>${MT.getEquipInfo() ?? ""}</div>`;
    out += "</div>";
    return out;
  }

  /** output_access_dialog() */
  outputAccessDialog(idCard: Item | null, user: Mob | null) {
    if (!idCard || !user) return;
    let out = `<html>
						<head><style>
						h1 {font-size:15px;margin-bottom:4px;}
						body {color: #00ff00; background: #000000; font-family:"Courier New", Courier, monospace; font-size: 12px;}
						a {color:#0f0;}
						</style>
						</head>
						<body>
						<h1>Following keycodes are present in this system:</h1>`;
    for (const a of this.operationReqAccess) out += `${e(ACCESS_NAMES[a] ?? "")} - <a ${href(this, { del_req_access: a, user: user.id, id_card: idCard.id })}>Delete</a><br>`;
    out += "<hr><h1>Following keycodes were detected on portable device:</h1>";
    for (const a of (idCard as Item & { access?: number[] }).access ?? []) {
      if (this.operationReqAccess.includes(a)) continue;
      const aName = ACCESS_NAMES[a];
      // there's some strange access without a name
      if (!aName) continue;
      out += `${e(aName)} - <a ${href(this, { add_req_access: a, user: user.id, id_card: idCard.id })}>Add</a><br>`;
    }
    out += `<hr><a ${href(this, { finish_req_access: 1, user: user.id })}>Finish</a> `;
    out += "<span class='danger'>(Warning! The ID upload panel will be locked. It can be unlocked only through Exosuit Interface.)</span>";
    out += "</body></html>";
    browse(user, out, "exosuit_add_access");
    onclose(user, "exosuit_add_access", this);
  }

  /** output_maintenance_dialog() */
  outputMaintenanceDialog(idCard: Item | null, user: Mob | null) {
    if (!idCard || !user) return;
    const out = `<html>
						<head>
						<style>
						body {color: #00ff00; background: #000000; font-family:"Courier New", Courier, monospace; font-size: 12px;}
						a {padding:2px 5px; background:#32CD32;color:#000;display:block;margin:2px;text-align:center;text-decoration:none;}
						</style>
						</head>
						<body>
						${this.addReqAccess ? `<a ${href(this, { req_access: 1, id_card: idCard.id, user: user.id })}>Edit operation keycodes</a>` : ""}
						${this.maintAccess ? `<a ${href(this, { maint_access: 1, id_card: idCard.id, user: user.id })}>${this.state > 0 ? "Terminate" : "Initiate"} maintenance protocol</a>` : ""}
						${this.state > 0 ? `<a ${href(this, { set_internal_tank_valve: 1, user: user.id })}>Set Cabin Air Pressure</a>` : ""}
						</body>
						</html>`;
    browse(user, out, "exosuit_maint_console");
    onclose(user, "exosuit_maint_console", this);
  }

  /** Topic() */
  async topic(usr: Mob, hrefList: Record<string, string>) {
    if (hrefList.close) return;
    if (usr.incapacitated()) return;
    if (inRange(this, usr)) {
      let idCard: Item | null = null;
      if (hrefList.id_card) {
        const found = world.get(Number(hrefList.id_card));
        if (!found?.isType("/obj/item/card/id")) return;
        idCard = found as Item;
      }
      if (hrefList.req_access && this.addReqAccess && idCard) this.outputAccessDialog(idCard, usr);
      if (hrefList.maint_access && this.maintAccess && idCard) {
        if (this.state === 0) {
          this.state = 1;
          usr.toChat("The securing bolts are now exposed.");
        } else if (this.state === 1) {
          this.state = 0;
          usr.toChat("The securing bolts are now hidden.");
        }
        this.outputMaintenanceDialog(idCard, usr);
      }
      if (hrefList.set_internal_tank_valve && this.state >= 1) {
        const newPressure = await prompts.num(usr, "Input new output pressure", "Pressure setting", this.internalTankValve);
        if (newPressure) {
          this.internalTankValve = newPressure;
          usr.toChat(`The internal pressure valve has been set to ${this.internalTankValve}kPa.`);
        }
      }
      if (hrefList.add_req_access && this.addReqAccess && idCard) {
        this.operationReqAccess.push(Number(hrefList.add_req_access));
        this.outputAccessDialog(idCard, usr);
      }
      if (hrefList.del_req_access && this.addReqAccess && idCard) {
        // href_list["add_req_access"]: there is none, so nothing is taken off
        const gone = Number(hrefList.add_req_access);
        const at = this.operationReqAccess.indexOf(gone);
        if (at >= 0) this.operationReqAccess.splice(at, 1);
        this.outputAccessDialog(idCard, usr);
      }
      if (hrefList.finish_req_access) {
        this.addReqAccess = 0;
        closeBrowse(usr, "exosuit_add_access");
      }
    }
    if (usr !== this.occupant) return;
    if (hrefList.update_content) sendByjax(usr, "exosuit.browser", "content", this.getStatsPart());
    if (hrefList.select_equip) {
      const equip = this.contents.find((c) => c.id === Number(hrefList.select_equip)) as MechEquipment | undefined;
      if (equip && this.equipment.includes(equip) && equip.selectable) {
        this.selected = equip;
        this.occupantMessage(`You switch to ${e(equip.name)}`);
        this.visibleMessage(`${e(this.name)} raises ${e(equip.name)}`);
        sendByjax(usr, "exosuit.browser", "eq_list", this.getEquipmentList());
      }
    }
    if (hrefList.rmictoggle && this.radio) {
      this.radio.broadcasting = !this.radio.broadcasting;
      sendByjax(usr, "exosuit.browser", "rmicstate", this.radio.broadcasting ? "Engaged" : "Disengaged");
    }
    if (hrefList.rspktoggle && this.radio) {
      this.radio.listening = !this.radio.listening;
      sendByjax(usr, "exosuit.browser", "rspkstate", this.radio.listening ? "Engaged" : "Disengaged");
    }
    if (hrefList.rfreq && this.radio) {
      let newFrequency = this.radio.frequency + Number(hrefList.rfreq);
      if (!this.radio.freerange || this.radio.frequency < MIN_FREE_FREQ || this.radio.frequency > MAX_FREE_FREQ) newFrequency = sanitizeFrequency(newFrequency);
      this.radio.setFrequency(newFrequency);
      sendByjax(usr, "exosuit.browser", "rfreq", formatFrequency(this.radio.frequency));
    }
    if (hrefList.change_name) {
      const userinput = await prompts.text(this.occupant, "Rename exosuit", "Choose new exosuit name", 1024, "");
      if (userinput !== null) {
        const newname = sanitize(userinput).slice(0, MAX_NAME_LEN - 1);
        this.name = newname || (initial<string>(this.type, "name") ?? "mecha");
      }
    }
    if (hrefList.toggle_id_upload) {
      this.addReqAccess = this.addReqAccess ? 0 : 1;
      sendByjax(usr, "exosuit.browser", "t_id_upload", `${this.addReqAccess ? "L" : "Unl"}ock ID upload panel`);
    }
    if (hrefList.toggle_maint_access) {
      if (this.state) {
        this.occupantMessage("<span class='danger'>Maintenance protocols in effect</span>");
        return;
      }
      this.maintAccess = this.maintAccess ? 0 : 1;
      sendByjax(usr, "exosuit.browser", "t_maint_access", `${this.maintAccess ? "Forbid" : "Permit"} maintenance protocols`);
    }
    if (hrefList.toggle_port_connection && this.internalTank) {
      if (this.internalTank.connectedPort) {
        if (this.internalTank.disconnect()) {
          this.occupantMessage("Disconnected from the air system port.");
          this.logMessage("Disconnected from gas port.");
        } else {
          this.occupantMessage("<span class='warning'>Unable to disconnect from the air system port!</span>");
          return;
        }
      } else {
        const possiblePort = (this.loc?.contents.find((c) => c.isType("/obj/machinery/atmospherics/components/unary/portables_connector")) ?? null) as PortablesConnector | null;
        if (this.internalTank.connect(possiblePort)) {
          this.occupantMessage("Connected to the air system port.");
          this.logMessage("Connected to gas port.");
        } else {
          this.occupantMessage("<span class='warning'>Unable to connect with air system port!</span>");
          return;
        }
      }
      sendByjax(this.occupant, "exosuit.browser", "t_port_connection", `${this.internalTank.connectedPort ? "Disconnect from" : "Connect to"} gas port`);
    }
    if (hrefList.dna_lock) {
      const occ = this.occupant;
      if (occ && !(occ instanceof Carbon)) {
        occ.toChat("<span class='warning'> You do not have any DNA!</span>");
        return;
      }
      this.dnaLock = getDNA(occ as Carbon).uniqueEnzymes;
      this.occupantMessage("You feel a prick as the needle takes your DNA sample.");
    }
    if (hrefList.reset_dna) this.dnaLock = null;
    if (hrefList.repair_int_control_lost) {
      this.occupantMessage("Recalibrating coordination system...");
      this.logMessage("Recalibration of coordination system started.");
      const T = this.loc;
      this.addTimer(() => {
        if (T === this.loc) {
          this.clearInternalDamage(MECHA_INT_CONTROL_LOST);
          this.occupantMessage("<span class='notice'>Recalibration successful.</span>");
          this.logMessage("Recalibration of coordination system finished with 0 errors.");
        } else {
          this.occupantMessage("<span class='warning'>Recalibration failed!</span>");
          this.logMessage("Recalibration of coordination system failed with 1 error.");
        }
      }, 10000);
    }
  }

  /** The repair droid's overlay and the like: what's added on top */
  override buildOverlays(): Overlay[] {
    return super.buildOverlays();
  }
}

/** in_range(): within a tile, or inside */
function inRange(source: Atom, user: Atom) {
  const s = source.getTurf();
  const u = user.getTurf();
  if (!s || !u || s.z !== u.z) return false;
  return Math.max(Math.abs(s.x - u.x), Math.abs(s.y - u.y)) <= 1;
}

/** view(range, target): the turfs and what's on them that can be seen from it */
function viewAround(target: Atom, range: number): Atom[] {
  const T = target.getTurf();
  if (!T) return [];
  return world.view(T, range);
}

/** oview(range, src): view() without src itself */
function oviewAround(src: Atom, range: number): Atom[] {
  return viewAround(src, range).filter((a) => a !== src);
}


// Hear(): what the occupant says
world.events.on("hear", (speaker: Atom, message: string) => {
  const M = speaker.loc;
  if (M instanceof Mecha) M.hearOccupant(speaker, message);
});

registerType("/obj/mecha", Mecha);
hostileMachineClasses.push(Mecha);
