// Tanks, from game/objects/items/tanks (tanks.dm, tank_types.dm, jetpack.dm) and the single tank bomb from
// modules/assembly/bomb.dm: the gas each kind is filled with, the release pressure window, internals, leaking,
// rupturing and fragmenting under pressure, the jetpacks, and a tank turned into a bomb by an igniter assembly
import { IonTrail } from "../effects/trail_follow";
import { Item, SuicideDamage } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { ALL_DIRS } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml as e } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { GasMixture, GAS_PATHS, ONE_ATMOSPHERE, R_IDEAL_GAS_EQUATION, T20C, T0C, O2STANDARD, N2STANDARD } from "../atmos/gas";
import { airUpdateTurf, assumeAir, hotspotExpose } from "../atmos/air";
import { SSobj } from "../../controllers/subsystems";
import { explosion } from "../explosion";
import { ItemAction, type ActionItem } from "../action";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick, prob, pTheir, pTheyre, pThem, pThey } from "../util";
import type { Assembly, PulseTarget } from "./assembly";
import { adjustMask } from "./clothing_toggles";

/** TANK_LEAK_PRESSURE: the tank starts leaking */
const TANK_LEAK_PRESSURE = 30 * ONE_ATMOSPHERE;
/** TANK_RUPTURE_PRESSURE: the tank spills everything */
const TANK_RUPTURE_PRESSURE = 35 * ONE_ATMOSPHERE;
/** TANK_FRAGMENT_PRESSURE: a 3x3 explosion to start with */
export const TANK_FRAGMENT_PRESSURE = 40 * ONE_ATMOSPHERE;
/** TANK_FRAGMENT_SCALE: a tile more for each of these past the fragment pressure */
export const TANK_FRAGMENT_SCALE = 6 * ONE_ATMOSPHERE;
/** TANK_MELT_TEMPERATURE */
const TANK_MELT_TEMPERATURE = 1_000_000;
export const TANK_MAX_RELEASE_PRESSURE = ONE_ATMOSPHERE * 3;
export const TANK_MIN_RELEASE_PRESSURE = 0;
export const TANK_DEFAULT_RELEASE_PRESSURE = 16;
/** MASKINTERNALS */
const MASKINTERNALS = 8;

/** The moles of a gas at this pressure filling the volume at room temperature */
const molesAt = (pressure: number, volume: number) => (pressure * volume) / (R_IDEAL_GAS_EQUATION * T20C);

/** The items an item action belongs to, with the action that was clicked */
type ActionTarget = ActionItem & Item;

/** /datum/action/item_action/set_internals */
class SetInternalsAction extends ItemAction {
  override name = "Set Internals";
}
/** /datum/action/item_action/toggle_jetpack */
class ToggleJetpackAction extends ItemAction {
  override name = "Toggle Jetpack";
}
/** /datum/action/item_action/jetpack_stabilization */
class JetpackStabilizationAction extends ItemAction {
  override name = "Toggle Jetpack Stabilization";
}

/** /obj/item/tank */
export class Tank extends Item implements ActionItem, UIHost {
  override type = "/obj/item/tank";
  /** air_contents */
  air!: GasMixture;
  distributePressure = ONE_ATMOSPHERE;
  integrity = 3;
  volume = 70;
  /** master: the single tank bomb it's part of */
  master: OneTankBomb | null = null;
  readonly actions: ItemAction[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [420, 200];

  override initialize() {
    super.initialize();
    this.air = new GasMixture(this.volume);
    this.air.temperature = T20C;
    this.populateGas();
    SSobj.processing.add(this);
    for (const A of this.makeActions()) this.actions.push(A);
  }

  /** actions_types */
  protected makeActions(): ItemAction[] {
    return [new SetInternalsAction(this as ActionTarget)];
  }

  /** populate_gas() */
  protected populateGas(): void {}

  override destroy() {
    SSobj.processing.delete(this);
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }

  /** item/equipped(): the buttons, unless it went into a bag or round the ankles */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "in_backpack" || slot === "legcuffed") return;
    for (const A of this.actions) A.grant(user);
  }
  override dropped(user: Mob) {
    for (const A of this.actions) A.remove(user);
    super.dropped(user);
  }

  uiActionClick(user: Mob, _action: ItemAction) {
    this.toggleInternals(user);
  }

  /** toggle_internals(): the valve to a mask that takes internals, or the breathing tube */
  toggleInternals(user: Mob) {
    if (!(user instanceof Human)) return;
    const H = user;
    if (H.internal === this) {
      H.toChat(`<span class='notice'>You close ${e(this.name)} valve.</span>`);
      H.internal = null;
      H.updateHud();
    } else {
      if (!H.contents.some((o) => o.isType("/obj/item/organ/cyberimp/mouth/breathing_tube"))) {
        const mask = H.slots.wear_mask as (Item & { maskAdjusted?: boolean; clothingFlags?: number }) | null;
        if (!mask) {
          H.toChat("<span class='warning'>You need a mask!</span>");
          return;
        }
        if (mask.maskAdjusted) adjustMask(mask as never, H);
        if (!((mask.clothingFlags ?? 0) & MASKINTERNALS)) {
          H.toChat(`<span class='warning'>${e(mask.name)} can't use ${e(this.name)}!</span>`);
          return;
        }
      }
      if (H.internal) H.toChat(`<span class='notice'>You switch your internals to ${e(this.name)}.</span>`);
      else H.toChat(`<span class='notice'>You open ${e(this.name)} valve.</span>`);
      H.internal = this;
      H.updateHud();
    }
    for (const A of this.actions) A.updateButtonIcon();
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    // In an assembly, the assembly is what's looked at
    const shown: Atom = this.loc?.isType("/obj/item/assembly") ? this.loc : this;
    if (!(user.adjacent(this) || user.holds(this)) && !user.isType("/mob/dead/observer")) {
      if (shown === this) out.push("<span class='notice'>If you want any more information you'll need to get closer.</span>");
      return out;
    }
    out.push(`<span class='notice'>The pressure gauge reads ${Math.round(this.air.pressure() * 100) / 100} kPa.</span>`);
    const celsius = this.air.temperature - T0C;
    const descriptive = celsius < 20 ? "cold" : celsius < 40 ? "room temperature" : celsius < 80 ? "lukewarm" : celsius < 100 ? "warm" : celsius < 300 ? "hot" : "furiously hot";
    out.push(`<span class='notice'>It feels ${descriptive}.</span>`);
    return out;
  }

  override blobAct(B: Atom | null): unknown {
    if (B && B.loc === this.loc) {
      const location = this.getTurf();
      if (location) assumeAir(location, this.air);
      this.qdel();
    }
    return undefined;
  }

  /** deconstruct(): broken, it lets its air out */
  override deconstruct(disassembled = true) {
    if (!disassembled) {
      const T = this.getTurf();
      if (T) {
        assumeAir(T, this.air);
        airUpdateTurf(T);
      }
      this.playSound("sound/effects/spray.ogg", 10, true, -3);
    }
    this.qdel();
  }

  /**
   * suicide_act(): the valve to the lips. Over a thousand kilopascals the body bursts, its things scattered, after
   * the animation has played a moment
   */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is putting ${e(this.name)}'s valve to ${pTheir(user)} lips! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound("sound/effects/spray.ogg", 10, true, -3);
    const H = user;
    if (H instanceof Human && !H.destroyed && this.air.pressure() >= 1000) {
      const T = H.getTurf();
      for (const W of [...H.contents]) {
        if (!(W instanceof Item) || W.isType("/obj/item/organ") || W.isType("/obj/item/bodypart")) continue;
        H.unequip(W);
        W.forceMove(T);
        if (prob(50)) W.step(pick(ALL_DIRS));
      }
      H.traits.add(Trait.Disfigured, "generic");
      H.bleedRate = 5;
      H.gibAnimation();
      await new Promise<void>((r) => H.addTimer(r, 3));
      // To make the body super-bloody
      H.adjustBruteLoss(1000);
      H.spawnGibs();
      H.spillOrgans();
      H.spreadBodyparts();
    }
    return SuicideDamage.Brute;
  }

  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/assembly_holder")) {
      this.bombAssemble(W as AssemblyHolderLike, user);
      return true;
    }
    return super.attackBy(W, user);
  }

  // ---- the tank window (ui_data/ui_act), on hands_state ----
  uiCanUse(user: Mob) {
    return !user.incapacitated() && user.holds(this);
  }
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    const tankPressure = Math.round(this.air.pressure() || 0);
    const releasePressure = Math.round(this.distributePressure || 0);
    let C: Atom | null = user;
    if (!(C instanceof Carbon)) C = this.loc?.loc ?? null;
    const connected = C instanceof Carbon && C.internal === this;
    const link = (label: string, p: string, extra = "") => `<a href='#' data-act='pressure' data-p='${JSON.stringify({ pressure: p })}'${extra}>${label}</a>`;
    let html = `<div class='statusDisplay'><b>Tank Pressure:</b> ${tankPressure} kPa<br>`;
    html += `<b>Release Pressure:</b> ${link("Min", "min")} ${link(`${releasePressure} kPa`, "input", ` data-prompt='New release pressure (${TANK_MIN_RELEASE_PRESSURE}-${Math.round(TANK_MAX_RELEASE_PRESSURE)} kPa):'`)} ${link("Max", "max")} ${link("Reset", "reset")}<br>`;
    html += `<b>Default:</b> ${Math.round(TANK_DEFAULT_RELEASE_PRESSURE)} kPa, <b>range</b> ${Math.round(TANK_MIN_RELEASE_PRESSURE)}-${Math.round(TANK_MAX_RELEASE_PRESSURE)} kPa`;
    if (connected) html += "<br><i>Connected to your internals.</i>";
    return { html: `${html}</div>` };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "pressure") return false;
    let pressure: unknown = params.pressure;
    let changed = false;
    if (pressure === "reset") {
      pressure = initial(this.type, "distributePressure");
      changed = true;
    } else if (pressure === "min") {
      pressure = TANK_MIN_RELEASE_PRESSURE;
      changed = true;
    } else if (pressure === "max") {
      pressure = TANK_MAX_RELEASE_PRESSURE;
      changed = true;
    } else if (pressure === "input") {
      const n = Number(params.value);
      if (params.value !== undefined && params.value !== "" && !Number.isNaN(n)) {
        pressure = n;
        changed = true;
      }
    } else if (!Number.isNaN(Number(pressure))) {
      pressure = Number(pressure);
      changed = true;
    }
    if (changed) this.distributePressure = Math.max(TANK_MIN_RELEASE_PRESSURE, Math.min(TANK_MAX_RELEASE_PRESSURE, Math.round(Number(pressure))));
    updateUIs(this);
    return changed;
  }

  // ---- the air ----
  removeAir(amount: number): GasMixture {
    return this.air.remove(amount);
  }
  returnAir(): GasMixture {
    return this.air;
  }
  returnAnalyzableAir(): GasMixture {
    return this.air;
  }
  assumeAir(giver: GasMixture): boolean {
    this.air.merge(giver);
    this.checkStatus();
    return true;
  }
  /** remove_air_volume(): a volume of the tank's air at the release pressure (or the tank's own, if lower) */
  removeAirVolume(volumeToReturn: number): GasMixture | null {
    if (!this.air) return null;
    const tankPressure = this.air.pressure();
    const actualDistributePressure = Math.max(0, Math.min(tankPressure, this.distributePressure));
    const molesNeeded = (actualDistributePressure * volumeToReturn) / (R_IDEAL_GAS_EQUATION * this.air.temperature);
    return this.removeAir(molesNeeded);
  }

  /** process(): reactions, then the pressure checks */
  process() {
    this.air.react();
    this.checkStatus();
  }

  /** check_status(): exploding, rupturing, leaking, or mending */
  checkStatus(): boolean {
    if (!this.air) return false;
    let pressure = this.air.pressure();
    const temperature = this.air.temperature;
    if (pressure > TANK_FRAGMENT_PRESSURE) {
      const inValve = !!this.loc?.isType("/obj/item/transfer_valve");
      if (!inValve) log(LogCategory.Attack, `${this.name} ruptured explosively at ${this.x},${this.y},${this.z}`);
      // A chance to build up more pressure through reacting
      this.air.react(this);
      pressure = this.air.pressure();
      const range = (pressure - TANK_FRAGMENT_PRESSURE) / TANK_FRAGMENT_SCALE;
      const epicenter = this.loc?.getTurf() ?? null;
      explosion(epicenter, Math.round(range * 0.25), Math.round(range * 0.5), Math.round(range), Math.round(range * 1.5));
      if (inValve) this.loc!.qdel();
      else this.qdel();
    } else if (pressure > TANK_RUPTURE_PRESSURE || temperature > TANK_MELT_TEMPERATURE) {
      if (this.integrity <= 0) {
        const T = this.getTurf();
        if (!T) return false;
        assumeAir(T, this.air);
        this.playSound("sound/effects/spray.ogg", 10, true, -3);
        this.qdel();
      } else this.integrity--;
    } else if (pressure > TANK_LEAK_PRESSURE) {
      if (this.integrity <= 0) {
        const T = this.getTurf();
        if (!T) return false;
        assumeAir(T, this.air.removeRatio(0.25));
      } else this.integrity--;
    } else if (this.integrity < 3) this.integrity++;
    return false;
  }

  // ---- single tank bombs (bomb.dm) ----
  /** bomb_assemble(): an assembly with one igniter makes the tank a bomb */
  bombAssemble(assembly: AssemblyHolderLike, user: Mob) {
    // One side an igniter, but not both
    if (!!assembly.left?.isType("/obj/item/assembly/igniter") === !!assembly.right?.isType("/obj/item/assembly/igniter")) return;
    const bomb = world.spawn<OneTankBomb>("/obj/item/onetankbomb", null);
    if (user.holds(this)) user.transferItemTo(this, bomb);
    user.transferItemTo(assembly, bomb);
    bomb.bombassembly = assembly;
    bomb.bombtank = this;
    this.master = bomb;
    this.forceMove(bomb);
    bomb.updateIcon();
    user.putInHands(bomb);
    user.toChat(`<span class='notice'>You attach ${e(assembly.name)} to ${e(this.name)}.</span>`);
  }

  /** ignite(): the bomb goes off, by how much fuel there is and how hot it is */
  ignite() {
    const fuelMoles = this.air.get("plasma") + this.air.get("o2") / 6;
    this.air.garbageCollect();
    const bombMixture = this.air.copy();
    const groundZero = this.loc?.getTurf() ?? null;
    this.master?.qdel();
    this.qdel();
    if (!groundZero) return;
    const fizzle = () => {
      assumeAir(groundZero, bombMixture);
      hotspotExpose(groundZero, 1000, 125);
    };
    const temp = bombMixture.temperature;
    if (temp > T0C + 400) {
      const strength = fuelMoles / 15;
      if (strength >= 1) explosion(groundZero, Math.round(strength), Math.round(strength * 2), Math.round(strength * 3), Math.round(strength * 4));
      else if (strength >= 0.5) explosion(groundZero, 0, 1, 2, 4);
      else if (strength >= 0.2) explosion(groundZero, -1, 0, 1, 2);
      else fizzle();
    } else if (temp > T0C + 250) {
      const strength = fuelMoles / 20;
      if (strength >= 1) explosion(groundZero, 0, Math.round(strength), Math.round(strength * 2), Math.round(strength * 3));
      else if (strength >= 0.5) explosion(groundZero, -1, 0, 1, 2);
      else fizzle();
    } else if (temp > T0C + 100) {
      const strength = fuelMoles / 25;
      if (strength >= 1) explosion(groundZero, -1, 0, Math.round(strength), Math.round(strength * 3));
      else fizzle();
    } else fizzle();
    airUpdateTurf(groundZero);
  }

  /** release(): not welded, the contents are spat out */
  release() {
    const removed = this.air.remove(this.air.totalMoles());
    const T = this.getTurf();
    if (!T) return;
    assumeAir(T, removed);
    airUpdateTurf(T);
  }
}

/** /obj/item/tank/internals/oxygen */
export class OxygenTank extends Tank {
  override type = "/obj/item/tank/internals/oxygen";
  protected override populateGas() {
    if (this.isType("/obj/item/tank/internals/oxygen/empty")) return;
    this.air.set("o2", molesAt(6 * ONE_ATMOSPHERE, this.volume));
  }
}
/** /obj/item/tank/internals/anesthetic */
export class AnestheticTank extends Tank {
  override type = "/obj/item/tank/internals/anesthetic";
  protected override populateGas() {
    this.air.set("o2", molesAt(3 * ONE_ATMOSPHERE, this.volume) * O2STANDARD);
    this.air.set("n2o", molesAt(3 * ONE_ATMOSPHERE, this.volume) * N2STANDARD);
  }
}
/** /obj/item/tank/internals/air */
export class AirTank extends Tank {
  override type = "/obj/item/tank/internals/air";
  protected override populateGas() {
    this.air.set("o2", molesAt(6 * ONE_ATMOSPHERE, this.volume) * O2STANDARD);
    this.air.set("n2", molesAt(6 * ONE_ATMOSPHERE, this.volume) * N2STANDARD);
  }
}
/** /obj/item/tank/internals/plasma: three atmospheres, ten for the full one; it fuels a flamethrower */
export class PlasmaTank extends Tank {
  override type = "/obj/item/tank/internals/plasma";
  protected override populateGas() {
    if (this.isType("/obj/item/tank/internals/plasma/empty")) return;
    const atmospheres = this.isType("/obj/item/tank/internals/plasma/full") ? 10 : 3;
    this.air.set("plasma", molesAt(atmospheres * ONE_ATMOSPHERE, this.volume));
  }
  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/flamethrower")) {
      const F = W as Item & { status?: boolean; ptank?: Item | null };
      if (!F.status || F.ptank) return true;
      if (!user.transferItemTo(this, F)) return true;
      F.ptank = this;
      F.updateIcon();
      return true;
    }
    return super.attackBy(W, user);
  }
}
/** /obj/item/tank/internals/plasmaman: three atmospheres, ten for the full ones */
export class PlasmamanTank extends Tank {
  override type = "/obj/item/tank/internals/plasmaman";
  protected override populateGas() {
    if (this.isType("/obj/item/tank/internals/plasmaman/belt/empty")) return;
    const full = this.isType("/obj/item/tank/internals/plasmaman/full") || this.isType("/obj/item/tank/internals/plasmaman/belt/full");
    this.air.set("plasma", molesAt((full ? 10 : 3) * ONE_ATMOSPHERE, this.volume));
  }
}
/** /obj/item/tank/internals/emergency_oxygen: ten atmospheres in a very small tank */
export class EmergencyOxygenTank extends Tank {
  override type = "/obj/item/tank/internals/emergency_oxygen";
  protected override populateGas() {
    if (/\/empty$/.test(this.type)) return;
    this.air.set("o2", molesAt(10 * ONE_ATMOSPHERE, this.volume));
  }
}

/** The assembly holder's two sides, as the single tank bomb sees them */
type AssemblyHolderLike = Item & { left: Assembly | null; right: Assembly | null; attackSelf(user: Mob): unknown; onFound?(finder: Mob): boolean };

/** /obj/item/onetankbomb: a tank with an igniter assembly; welded, it goes off when the assembly does */
export class OneTankBomb extends Item implements PulseTarget {
  override type = "/obj/item/onetankbomb";
  /** status: bored with a welder, so it ignites rather than venting */
  status = false;
  bombassembly: AssemblyHolderLike | null = null;
  bombtank: Tank | null = null;

  override examine(user: Mob) {
    return this.bombtank ? this.bombtank.examine(user) : super.examine(user);
  }
  override updateIcon() {
    if (this.bombtank) {
      this.icon = this.bombtank.icon;
      this.iconState = this.bombtank.iconState;
    }
    super.updateIcon();
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    const A = this.bombassembly;
    if (A) {
      o.push({ icon: A.icon, state: A.iconState });
      o.push(...A.buildOverlays());
      o.push({ icon: this.icon, state: "bomb_assembly" });
    }
    return o;
  }
  override async attackBy(W: Item, user: Mob) {
    if (W.isTool("wrench")) {
      user.toChat(`<span class='notice'>You disassemble ${e(this.name)}!</span>`);
      const T = this.getTurf();
      if (this.bombassembly) {
        this.bombassembly.forceMove(T);
        this.bombassembly = null;
      }
      if (this.bombtank) {
        this.bombtank.forceMove(T);
        this.bombtank.master = null;
        this.bombtank = null;
      }
      this.qdel();
      return true;
    }
    if (W.isTool("welder")) {
      if (this.status) {
        user.toChat(`<span class='notice'>${e(this.bombtank?.name ?? "")} already has a pressure hole!</span>`);
        return true;
      }
      if (!W.toolStartCheck(user, 0)) return true;
      if (await W.useTool(this, user, 0, 40)) {
        this.status = true;
        log(LogCategory.Attack, `${user.userkey} welded a single tank bomb at ${this.x},${this.y},${this.z} | Temp: ${(this.bombtank?.air.temperature ?? T0C) - T0C}`);
        user.toChat(`<span class='notice'>A pressure hole has been bored to ${e(this.bombtank?.name ?? "")} valve. ${e(this.bombtank?.name ?? "")} can now be ignited.</span>`);
      }
      return true;
    }
    return super.attackBy(W, user);
  }
  /** attack_self(): the assembly's own controls */
  override attackSelf(user: Mob) {
    this.bombassembly?.attackSelf(user);
  }
  /** receive_signal(): three beeps, a second, then ignition (or just the gas, if it was never welded) */
  assemblyPulsed(_device: Item, _from: Assembly) {
    this.audibleMessage("*beep* *beep* *beep*");
    this.playSound("sound/machines/triple_beep.ogg", 5, true);
    this.addTimer(() => {
      if (this.status) this.bombtank?.ignite();
      else this.bombtank?.release();
    }, 10);
  }
  /** Crossed(): for mousetraps */
  override crossed(AM: import("../../engine/movable").Movable, old: Atom | null) {
    super.crossed(AM, old);
    this.bombassembly?.crossed(AM, old);
  }
  /** on_found(): for mousetraps */
  onFound(finder: Mob): boolean {
    return !!this.bombassembly?.onFound?.(finder);
  }
}

/** Who has a switched-on jetpack: COMSIG_MOVABLE_MOVED's move_react() */
export const jetpackUsers = new Map<Mob, Jetpack>();

/** /obj/item/tank/jetpack */
export class Jetpack extends Tank {
  override type = "/obj/item/tank/jetpack";
  ionTrail: IonTrail | null = null;
  override initialize() {
    super.initialize();
    this.ionTrail = new IonTrail();
    this.ionTrail.setUp(this);
  }
  /** suicide_act(): breathing straight from the jetpack, whatever's in it */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    // Anything else gets the tank's, but not its result
    if (!(user instanceof Human)) return super.suicideAct(user).then(() => SuicideDamage.None);
    void user.forcesay(["WHAT THE FUCK IS CARBON DIOXIDE?"]);
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is suffocating ${pThem(user)}self with ${e(this.name)}! It looks like ${pThey(user)} didn't read what that jetpack says!</span>`);
    return SuicideDamage.Oxy;
  }
  gasType: unknown = "/datum/gas/oxygen";
  on = false;
  stabilizers = false;
  /** full_speed: a speed boost in space or without gravity */
  fullSpeed = true;

  protected override makeActions(): ItemAction[] {
    return [new SetInternalsAction(this as ActionTarget), new ToggleJetpackAction(this as ActionTarget), new JetpackStabilizationAction(this as ActionTarget)];
  }
  protected override populateGas() {
    const path = typeof this.gasType === "string" ? this.gasType : (this.gasType as { $type?: string } | null)?.$type;
    const id = path ? GAS_PATHS[path] : null;
    if (id) this.air.set(id, molesAt(6 * ONE_ATMOSPHERE, this.volume));
  }
  override uiActionClick(user: Mob, action: ItemAction) {
    if (action instanceof ToggleJetpackAction) this.cycle(user);
    else if (action instanceof JetpackStabilizationAction) {
      if (this.on) {
        this.stabilizers = !this.stabilizers;
        user.toChat(`<span class='notice'>You turn the jetpack stabilization ${this.stabilizers ? "on" : "off"}.</span>`);
      }
    } else this.toggleInternals(user);
  }
  /** cycle() */
  cycle(user: Mob) {
    if (user.incapacitated()) return;
    if (!this.on) {
      this.turnOn(user);
      user.toChat("<span class='notice'>You turn the jetpack on.</span>");
    } else {
      this.turnOff(user);
      user.toChat("<span class='notice'>You turn the jetpack off.</span>");
    }
    for (const A of this.actions) A.updateButtonIcon();
  }
  /** turn_on(): the ion trail, a little gas for every move, and floating is faster */
  turnOn(user: Mob) {
    this.on = true;
    this.iconState = `${String(initial(this.type, "iconState"))}-on`;
    this.ionTrail?.start();
    jetpackUsers.set(user, this);
    if (this.fullSpeed && user instanceof Living) user.addMovespeedModifier("jetpack", -0.25);
  }
  /** turn_off() */
  turnOff(user: Mob | null) {
    this.on = false;
    this.stabilizers = false;
    this.iconState = String(initial(this.type, "iconState"));
    this.ionTrail?.stop();
    if (user) {
      if (jetpackUsers.get(user) === this) jetpackUsers.delete(user);
      if (user instanceof Living) user.removeMovespeedModifier("jetpack");
    }
  }
  /** move_react() */
  moveReact(user: Mob) {
    this.allowThrust(0.01, user);
  }
  /** allow_thrust(): the gas goes out into the room; an empty jetpack switches off */
  allowThrust(num: number, user: Mob | null): boolean {
    if (!this.on) return false;
    if (num < 0.005 || this.air.totalMoles() < num) {
      this.turnOff(user);
      return false;
    }
    const removed = this.air.remove(num);
    if (removed.totalMoles() < 0.005) {
      this.turnOff(user);
      return false;
    }
    const T = user?.getTurf();
    if (T) assumeAir(T, removed);
    return true;
  }
}
/** /obj/item/tank/jetpack/improvised: starts empty, and cuts out now and then */
export class ImprovisedJetpack extends Jetpack {
  override type = "/obj/item/tank/jetpack/improvised";
  override allowThrust(num: number, user: Mob | null): boolean {
    if (!this.on) return false;
    if (num < 0.005 || this.air.totalMoles() < num) {
      this.turnOff(user);
      return false;
    }
    // rand(0, 250) == 0
    if (prob(100 / 251)) {
      user?.toChat("<span class='notice'>You feel your jetpack's engines cut out.</span>");
      this.turnOff(user);
      return false;
    }
    const removed = this.air.remove(num);
    if (removed.totalMoles() < 0.005) {
      this.turnOff(user);
      return false;
    }
    const T = user?.getTurf();
    if (T) assumeAir(T, removed);
    return true;
  }
}
/** /obj/item/tank/jetpack/suit: the hardsuit upgrade, running on the tank in suit storage */
export class SuitJetpack extends Jetpack {
  override type = "/obj/item/tank/jetpack/suit";
  /** temp_air_contents: its own air, put back when the suit storage tank is let go */
  private tempAir: GasMixture | null = null;
  tank: Tank | null = null;
  curUser: Human | null = null;
  protected override makeActions(): ItemAction[] {
    return [new ToggleJetpackAction(this as ActionTarget), new JetpackStabilizationAction(this as ActionTarget)];
  }
  override initialize() {
    super.initialize();
    SSobj.processing.delete(this);
    this.tempAir = this.air;
  }
  override attackSelf() {}
  override cycle(user: Mob) {
    if (!this.loc?.isType("/obj/item/clothing/suit/space/hardsuit")) {
      user.toChat(`<span class='warning'>${e(this.name)} must be connected to a hardsuit!</span>`);
      return;
    }
    if (!(user instanceof Human) || !user.slots.s_store?.isType("/obj/item/tank/internals")) {
      user.toChat("<span class='warning'>You need a tank in your suit storage!</span>");
      return;
    }
    super.cycle(user);
  }
  override turnOn(user: Mob) {
    const H = this.loc?.loc;
    if (!this.loc?.isType("/obj/item/clothing/suit/space/hardsuit") || !(H instanceof Human) || H !== user) return;
    this.tank = H.slots.s_store as Tank;
    this.air = this.tank.air;
    SSobj.processing.add(this);
    this.curUser = H;
    super.turnOn(user);
  }
  override turnOff(user: Mob | null) {
    this.tank = null;
    if (this.tempAir) this.air = this.tempAir;
    SSobj.processing.delete(this);
    this.curUser = null;
    super.turnOff(user);
  }
  override process() {
    const H = this.loc?.loc;
    if (!this.loc?.isType("/obj/item/clothing/suit/space/hardsuit") || !(H instanceof Human)) {
      this.turnOff(this.curUser);
      return;
    }
    if (!this.tank || this.tank !== H.slots.s_store) {
      this.turnOff(this.curUser);
      return;
    }
    super.process();
  }
  /** The hardsuit's toggle */
  toggle(user: Mob) {
    this.cycle(user);
  }
}

/** get_jetpack(): the one on the back, or a human's hardsuit's */
export function getJetpack(M: Mob): Jetpack | null {
  if (!(M instanceof Carbon)) return null;
  const back = (M as Human).slots?.back;
  if (back instanceof Jetpack) return back;
  if (!(M instanceof Human)) return null;
  const suit = M.slots.wear_suit as (Item & { suitJetpack?: Jetpack | null }) | null;
  return suit?.isType("/obj/item/clothing/suit/space/hardsuit") ? suit.suitJetpack ?? null : null;
}

registerType("/obj/item/tank", Tank);
registerType("/obj/item/tank/internals/oxygen", OxygenTank);
registerType("/obj/item/tank/internals/anesthetic", AnestheticTank);
registerType("/obj/item/tank/internals/air", AirTank);
registerType("/obj/item/tank/internals/plasma", PlasmaTank);
registerType("/obj/item/tank/internals/plasmaman", PlasmamanTank);
registerType("/obj/item/tank/internals/emergency_oxygen", EmergencyOxygenTank);
registerType("/obj/item/onetankbomb", OneTankBomb);
registerType("/obj/item/tank/jetpack", Jetpack);
registerType("/obj/item/tank/jetpack/improvised", ImprovisedJetpack);
registerType("/obj/item/tank/jetpack/suit", SuitJetpack);
