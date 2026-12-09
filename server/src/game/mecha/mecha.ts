// Exosuits (game/mecha/mecha.dm, mecha_defense.dm, mecha_actions.dm, mecha_topic.dm). Climb in by dragging yourself
// onto one (operation keycodes and a DNA lock permitting), walk it around, click to use the selected equipment, or
// punch with it when nothing's selected. The pilot gets the original's action buttons (eject, internals, cycle
// equipment, lights, stats, strafe, and per-model ones: thrusters, defence mode, leg overload, smoke, zoom,
// microtool arrays, phasing). Mechs carry a sealed cabin fed from an internal air tank, take damage harder from
// behind and less from the front, sometimes deflect a hit outright, and suffer internal damage when they're battered
// (fires, broken temperature control, tank breaches, short circuits, lost coordination). Robotics maintains them:
// an ID with mech access opens the maintenance console, then wrench, crowbar and screwdriver get at the power cell
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, type Mob, type MobAction } from "../../engine/mob";
import { Obj, type ArmorType } from "../../engine/obj";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists, initial } from "../../engine/typetree";
import { dirTo, type Overlay } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Trait } from "../../engine/traits";
import { Human, Carbon } from "../mobs/human";
import { Cell, Projectile } from "../combat/weapons";
import { Wall } from "../turfs/turfs";
import { GasMixture, R_IDEAL_GAS_EQUATION, ONE_ATMOSPHERE, T20C, T0C, WARNING_HIGH_PRESSURE } from "../atmos/gas";
import { airOf, airUpdate } from "../atmos/air";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { Lathe } from "../research/research";
import { MechEquipment } from "./equipment_base";
import { pick, prob, rand } from "../util";
import { noGravity, movableSpacemove, getMovableSpacemoveBackup, pushOff } from "../mobs/spacemove";

const e = escapeHtml;
export const MECHA_INT_FIRE = 1 << 0;
export const MECHA_INT_TEMP_CONTROL = 1 << 1;
export const MECHA_INT_SHORT_CIRCUIT = 1 << 2;
export const MECHA_INT_TANK_BREACH = 1 << 3;
export const MECHA_INT_CONTROL_LOST = 1 << 4;
const ACCESS_MECH_SCIENCE = 72;
const ACCESS_MECH_ENGINE = 73;
const O2STANDARD = 0.21;
const N2STANDARD = 0.79;
const DIR_ANGLE: Record<number, number> = { 1: 0, 5: 45, 4: 90, 6: 135, 2: 180, 10: 225, 8: 270, 9: 315 };
const pathVar = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | undefined)?.$type) ?? null;
const numList = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isFinite(n)) : []);

type MechActionId = "eject" | "internals" | "cycle" | "lights" | "stats" | "strafe" | "thrusters" | "defense" | "overload" | "smoke" | "zoom" | "damtype" | "phasing";

export class Mecha extends Obj {
  /** attack_hulk(): the obj smash, logged */
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    const r = super.attackHulk(user, doesAttackAnimation);
    if (r) log(LogCategory.Attack, `${this.name}: attack by hulk. Attacker - ${user.ckey ?? "?"}/${user.name}.`);
    return r;
  }
  override type = "/obj/mecha";
  /** blob_act() */
  override blobAct(B: Atom | null): unknown {
    log(LogCategory.Attack, `${this.name} was attacked by a blob`);
    this.takeDamage(30, "brute", "melee");
    void B;
    return undefined;
  }
  override density = true;
  override anchored = true;
  occupant: Living | null = null;
  cell: Cell | null = null;
  equipment: MechEquipment[] = [];
  selected: MechEquipment | null = null;
  maxEquip = 3;
  /** Crates the ripley is hauling (work_tools.dm hydraulic clamp) */
  cargo: Obj[] = [];
  stepIn = 10;
  dirIn = 2;
  normalStepEnergyDrain = 10;
  stepEnergyDrain = 10;
  meleeEnergyDrain = 15;
  overloadStepEnergyDrainMin = 100;
  deflectChance = 10;
  facingModifiers = { front: 1.5, side: 1, back: 0.5 };
  equipmentDisabled = false;
  /** Maintenance protocol: 0 off, 1 bolts exposed, 2 bolts undone, 3 hatch open, 4 cell out */
  state = 0;
  addReqAccess = true;
  maintAccess = false;
  dnaLock: string | null = null;
  lights = false;
  lightsPower = 6;
  bumpsmash = false;
  useInternalTank = false;
  internalTankValve = ONE_ATMOSPHERE;
  internalTank: GasMixture | null = null;
  cabinAir: GasMixture | null = null;
  maxTemperature = 25000;
  internalDamageThreshold = 50;
  internalDamage = 0;
  operationReqAccess: number[] = [];
  internalsReqAccess = [ACCESS_MECH_ENGINE, ACCESS_MECH_SCIENCE];
  stepsound: string | null = "sound/mecha/mechstep.ogg";
  turnsound: string | null = "sound/mecha/mechturn.ogg";
  meleeCooldown = 10;
  meleeCanHit = true;
  enterDelay = 40;
  exitDelay = 20;
  destructionSleepDuration = 20;
  enclosed = true;
  isCurrentlyEjecting = false;
  thrustersActive = false;
  defenseMode = false;
  legOverloadMode = false;
  legOverloadCoeff = 100;
  zoomMode = false;
  smoke = 5;
  smokeReady = true;
  smokeCooldown = 100;
  phasing = false;
  phasingEnergyDrain = 200;
  phaseState = "";
  strafe = false;
  nextsmash = 0;
  smashcooldown = 3;
  /** The per-model actions this mech grants on top of the standard ones */
  extraActions: MechActionId[] = [];
  canMoveAt = 0;
  lastMessage = 0;
  baseState = "";
  force = 5;
  /** brute | fire | tox, the microtool arrays */
  meleeDamtype: "brute" | "fire" | "tox" = "brute";

  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    for (const k of ["stepIn", "dirIn", "normalStepEnergyDrain", "stepEnergyDrain", "meleeEnergyDrain", "overloadStepEnergyDrainMin", "deflectChance", "maxTemperature", "internalDamageThreshold", "maxEquip", "meleeCooldown", "enterDelay", "exitDelay", "smoke", "smokeCooldown", "phasingEnergyDrain", "lightsPower", "legOverloadCoeff"] as const) if (v[k] !== undefined && v[k] !== null) this[k] = Number(v[k]);
    this.enclosed = v.enclosed !== 0 && v.enclosed !== false;
    this.phaseState = String(v.phaseState ?? "");
    this.operationReqAccess = numList(v.operationReqAccess);
    if (Array.isArray(v.internalsReqAccess)) this.internalsReqAccess = numList(v.internalsReqAccess);
    this.stepsound = (v.stepsound as string | null) ?? this.stepsound;
    this.turnsound = (v.turnsound as string | null) ?? this.turnsound;
    this.meleeDamtype = String(v.damtype ?? "brute") === "fire" ? "fire" : String(v.damtype) === "tox" ? "tox" : "brute";
    const fm = v.facingModifiers as Record<string, number> | undefined;
    if (fm && typeof fm === "object" && !("$raw" in fm)) this.facingModifiers = { front: Number(fm["1"] ?? 1.5), side: Number(fm["2"] ?? 1), back: Number(fm["3"] ?? 0.5) };
    this.baseState = String(v.iconState ?? this.iconState).replace(/-open$/, "");
    this.addCabin();
    if (this.enclosed) this.addAirtank();
    if (!this.cell) this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/high/plus", this);
    SSobj.processing.add(this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.occupant ? this.baseState : `${this.baseState}-open`;
  }
  /** Equipment that shows on the mech (the repair droid), and per-model extras */
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    world.events.emit("mechOverlays", this, o);
    return o;
  }

  // ---- helpers ----
  addCabin() {
    const g = new GasMixture(200);
    g.temperature = T20C;
    g.gases = { o2: (O2STANDARD * ONE_ATMOSPHERE * 200) / (R_IDEAL_GAS_EQUATION * T20C), n2: (N2STANDARD * ONE_ATMOSPHERE * 200) / (R_IDEAL_GAS_EQUATION * T20C) };
    this.cabinAir = g;
  }
  /** add_airtank(): an air canister's worth */
  addAirtank() {
    const g = new GasMixture(1000);
    g.temperature = T20C;
    const moles = (ONE_ATMOSPHERE * 45 * 1000) / (R_IDEAL_GAS_EQUATION * T20C);
    g.gases = { o2: moles * O2STANDARD, n2: moles * N2STANDARD };
    this.internalTank = g;
  }
  /** return_air(): the pilot breathes the cabin while the tank is in use */
  returnAir() {
    return this.useInternalTank ? this.cabinAir : airOf(this.getTurf());
  }
  canUse(user: Mob) {
    return user === this.occupant && !user.incapacitated();
  }
  occupantMessage(msg: string) {
    this.occupant?.toChat(msg);
  }
  /** Facing roughly towards it (the original refuses to act on things behind the mech) */
  facing(target: Atom) {
    const d = dirTo(this.x, this.y, target.x, target.y);
    return !d || !!(d & this.dir);
  }

  // ---- power ----
  getCharge(): number {
    for (const r of this.equipment) {
      const c = (r as MechEquipment & { relayCharge?(): number }).relayCharge?.();
      if (c) return c;
    }
    return this.cell ? Math.max(0, this.cell.charge) : 0;
  }
  hasCharge(amount: number) {
    return this.getCharge() >= amount;
  }
  usePower(amount: number) {
    return !!this.cell && this.getCharge() > 0 && this.cell.use(amount);
  }
  givePower(amount: number) {
    if (!this.cell) return false;
    this.cell.give(amount);
    return true;
  }

  // ---- process: internal damage, the cabin, alerts, lights ----
  process() {
    let regulation = true;
    if (this.internalDamage) {
      if (this.internalDamage & MECHA_INT_FIRE) {
        if (!(this.internalDamage & MECHA_INT_TEMP_CONTROL) && prob(5)) this.clearInternalDamage(MECHA_INT_FIRE);
        if (this.internalTank) {
          if (this.internalTank.pressure() > 4500 && !(this.internalDamage & MECHA_INT_TANK_BREACH)) this.setInternalDamage(MECHA_INT_TANK_BREACH);
          this.internalTank.temperature = Math.min(6000 + T0C, this.internalTank.temperature + rand(10, 15));
        }
        if (this.cabinAir) {
          this.cabinAir.temperature = Math.min(6000 + T0C, this.cabinAir.temperature + rand(10, 15));
          if (this.cabinAir.temperature > this.maxTemperature / 2) this.takeDamage(4 / Math.max(0.1, Math.round((this.maxTemperature / this.cabinAir.temperature) * 10) / 10), "burn", "fire", false);
        }
      }
      if (this.internalDamage & MECHA_INT_TEMP_CONTROL) regulation = false;
      if (this.internalDamage & MECHA_INT_TANK_BREACH && this.internalTank) {
        const leaked = this.internalTank.removeRatio(0.1);
        const air = airOf(this.getTurf());
        if (air) {
          air.merge(leaked);
          airUpdate(this);
        }
      }
      if (this.internalDamage & MECHA_INT_SHORT_CIRCUIT && this.cell && this.getCharge()) {
        world.events.emit("sparks", this);
        this.cell.charge -= Math.min(20, this.cell.charge);
        this.cell.maxcharge -= Math.min(20, this.cell.maxcharge);
      }
    }
    if (regulation && this.cabinAir) {
      const delta = this.cabinAir.temperature - T20C;
      this.cabinAir.temperature -= Math.max(-10, Math.min(10, Math.round((delta / 4) * 10) / 10));
    }
    // The cabin pressure regulator
    if (this.internalTank && this.cabinAir) {
      const cabinP = this.cabinAir.pressure();
      let delta = Math.min(this.internalTankValve - cabinP, (this.internalTank.pressure() - cabinP) / 2);
      if (delta > 0) {
        if (this.internalTank.temperature > 0) this.cabinAir.merge(this.internalTank.remove((delta * this.cabinAir.volume) / (this.cabinAir.temperature * R_IDEAL_GAS_EQUATION)));
      } else if (delta < 0) {
        const outside = airOf(this.getTurf());
        delta = cabinP - this.internalTankValve;
        if (outside) delta = Math.min(cabinP - outside.pressure(), delta);
        if (delta > 0) {
          const removed = this.cabinAir.remove((delta * this.cabinAir.volume) / (this.cabinAir.temperature * R_IDEAL_GAS_EQUATION));
          if (outside) outside.merge(removed);
        }
      }
    }
    const o = this.occupant;
    if (o) {
      if (o.loc !== this) this.goOut(true);
      else this.updateAlerts();
    }
    if (this.lights) this.usePower(2);
    if (!this.enclosed && o?.incapacitated()) {
      this.visibleMessage(`<span class='warning'>${e(o.name)} tumbles out of the cockpit!</span>`);
      this.goOut();
    }
    return undefined;
  }
  /** The charge and integrity alerts */
  updateAlerts() {
    const o = this.occupant as (Living & { mechAlerts?: { id: string; icon: string; state: string; name: string; desc: string }[] }) | null;
    if (!o) return;
    const out: { id: string; icon: string; state: string; name: string; desc: string }[] = [];
    if (this.cell) {
      const f = this.cell.charge / Math.max(1, this.cell.maxcharge);
      if (f < 0.75) out.push(f <= 0 ? { id: "charge", icon: "icons/mob/screen_alert", state: "emptycell", name: "Out of Power", desc: "Unit's power cell has no charge remaining. No modules available until power cell is recharged." } : { id: "charge", icon: "icons/mob/screen_alert", state: `lowcell${f >= 0.5 ? 1 : f >= 0.25 ? 2 : 3}`, name: "Low Charge", desc: "Unit's power cell is running low." });
    }
    const integrity = (this.objIntegrity / this.maxIntegrity) * 100;
    if (integrity < 45) out.push({ id: "mech damage", icon: "icons/mob/screen_alert", state: `low_mech_integrity${integrity >= 30 ? 1 : integrity >= 15 ? 2 : 3}`, name: "Mech Damaged", desc: "Mech integrity is low." });
    const key = JSON.stringify(out);
    if (key !== JSON.stringify(o.mechAlerts ?? [])) {
      o.mechAlerts = out;
      o.updateHud();
    }
  }

  // ---- getting in and out ----
  /** operation_allowed() */
  operationAllowed(m: Mob) {
    if (!this.operationReqAccess.length || m.hasUnlimitedAccess()) return true;
    const acc = m.getAccess();
    return this.operationReqAccess.every((a) => acc.includes(a));
  }
  /** internals_access_allowed(): one of the internals keycodes */
  internalsAccessAllowed(m: Mob) {
    if (m.hasUnlimitedAccess()) return true;
    const acc = m.getAccess();
    return this.internalsReqAccess.some((a) => acc.includes(a));
  }
  dnaOf(m: Mob) {
    return (m as Mob & { dnaUniqueEnzymes?(): string }).dnaUniqueEnzymes?.() ?? (m as Mob & { realName?: string }).realName ?? m.name;
  }
  /** MouseDrop_T(): climbing in */
  async mouseDrop(dropped: Atom, user: Mob) {
    if (dropped !== user || user.incapacitated() || !user.adjacent(this)) return false;
    if (!(user instanceof Human)) return true;
    if (this.occupant) return user.toChat(`<span class='warning'>The ${e(this.name)} is already occupied!</span>`), true;
    if (this.dnaLock && this.dnaOf(user) !== this.dnaLock) return user.toChat(`<span class='warning'>Access denied. ${e(this.name)} is secured with a DNA lock.</span>`), true;
    if (!this.operationAllowed(user)) return user.toChat("<span class='warning'>Access denied. Insufficient operation keycodes.</span>"), true;
    if (user.buckledTo) return user.toChat("<span class='warning'>You are currently buckled and cannot move.</span>"), true;
    if (user.buckledMobs.length) return user.toChat("<span class='warning'>You can't enter the exosuit with other creatures attached to you!</span>"), true;
    this.visibleMessage(`${e(user.name)} starts to climb into ${e(this.name)}.`);
    if (!(await user.doAfter(this.enterDelay, this))) {
      user.toChat("<span class='warning'>You stop entering the exosuit!</span>");
      return true;
    }
    if (this.objIntegrity <= 0) user.toChat(`<span class='warning'>You cannot get in the ${e(this.name)}, it has been destroyed!</span>`);
    else if (this.occupant) user.toChat(`<span class='danger'>${e((this.occupant as Living).name)} was faster! Try better next time, loser.</span>`);
    else if (user.buckledTo || user.buckledMobs.length) user.toChat("<span class='warning'>You can't enter the exosuit right now.</span>");
    else this.movedInside(user);
    return true;
  }
  /** moved_inside() */
  movedInside(h: Living) {
    if (!h.client || !h.adjacent(this)) return false;
    h.stopPulling();
    this.occupant = h;
    h.forceMove(this);
    h.eye = this;
    this.grantActions(h, true);
    this.dir = this.dirIn;
    this.updateIcon();
    this.playSound("sound/machines/windowdoor.ogg", 50, true);
    if (!this.internalDamage) h.client?.sendSound({ file: "sound/mecha/nominal", volume: 50 });
    log(LogCategory.Game, `${h.ckey} moved into ${this.name} as pilot`);
    return true;
  }
  /** container_resist() / the eject button: a moment to climb out */
  async containerResist(user: Mob) {
    if (user !== this.occupant) return;
    this.isCurrentlyEjecting = true;
    user.toChat("<span class='notice'>You begin the ejection procedure. Equipment is disabled during this process. Hold still to finish ejecting.</span>");
    const gravity = !!(await import("../power/gravity")).hasGravity(this.getTurf());
    if (await user.doAfter(gravity ? this.exitDelay : 0, this)) {
      user.toChat("<span class='notice'>You exit the mech.</span>");
      this.goOut();
    } else user.toChat("<span class='notice'>You stop exiting the mech. Weapons are enabled again.</span>");
    this.isCurrentlyEjecting = false;
  }
  /** go_out() */
  goOut(_forced = false, to?: Atom | null) {
    const o = this.occupant;
    if (!o) return;
    (o as Living & { mechAlerts?: unknown[] }).mechAlerts = [];
    this.removeActions(o);
    this.occupant = null;
    if (o.eye === this) o.eye = null;
    if (o.loc === this) o.forceMove(to ?? this.getTurf());
    if (this.zoomMode) {
      o.client?.setViewRange(7);
      this.zoomMode = false;
    }
    this.dir = this.dirIn;
    this.updateIcon();
    o.updateHud();
    log(LogCategory.Game, `${o.ckey} moved out of ${this.name}`);
  }
  /** Old name kept for the things that call it (the mech bay, admin tools) */
  eject() {
    this.goOut();
  }
  get pilot() {
    return this.occupant;
  }
  /** attack_ai(): handled in mecha/ai_pilot.ts */
  override attackAI(user: Mob): boolean {
    if (user.isType("/mob/living/silicon/ai")) world.events.emit("aiClickMech", user, this);
    return true;
  }
  /** silicon_pilot: an AI is flying it (mecha/ai_pilot.ts) */
  get siliconPilot() {
    return !!this.occupant?.isType("/mob/living/silicon/ai");
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.occupant) this.goOut(true, newLoc);
  }

  // ---- the action buttons (mecha_actions.dm) ----
  actionIds(human: boolean): MechActionId[] {
    const out: MechActionId[] = [];
    if (human) out.push("eject");
    if (this.enclosed) out.push("internals");
    out.push("cycle", "lights", "stats", "strafe", ...this.extraActions);
    return out;
  }
  actionFor(id: MechActionId): MobAction {
    const names: Record<MechActionId, string> = { eject: "Eject From Mech", internals: "Toggle Internal Airtank Usage", cycle: "Cycle Equipment", lights: "Toggle Lights", stats: "View Stats", strafe: "Toggle Strafing", thrusters: "Toggle Thrusters", defense: "Toggle an energy shield that blocks all attacks from the faced direction at a heavy power cost.", overload: "Toggle leg actuators overload", smoke: "Smoke", zoom: "Zoom", damtype: "Reconfigure arm microtool arrays", phasing: "Toggle Phasing" };
    const states: Record<MechActionId, () => string> = {
      eject: () => "mech_eject", internals: () => `mech_internals_${this.useInternalTank ? "on" : "off"}`, cycle: () => `mech_cycle_equip_${this.selected ? "on" : "off"}`,
      lights: () => `mech_lights_${this.lights ? "on" : "off"}`, stats: () => "mech_view_stats", strafe: () => "strafe", thrusters: () => `mech_thrusters_${this.thrustersActive ? "on" : "off"}`,
      defense: () => `mech_defense_mode_${this.defenseMode ? "on" : "off"}`, overload: () => `mech_overload_${this.legOverloadMode ? "on" : "off"}`, smoke: () => "mech_smoke", zoom: () => `mech_zoom_${this.zoomMode ? "on" : "off"}`,
      damtype: () => `mech_damtype_${this.meleeDamtype}`, phasing: () => `mech_phasing_${this.phasing ? "on" : "off"}`,
    };
    return { id: `mech_${id}`, name: names[id], icon: "icons/mob/actions/actions_mecha", state: states[id](), use: (m) => this.useAction(m, id) };
  }
  grantActions(m: Mob, human = false) {
    for (const id of this.actionIds(human)) m.addAction(this.actionFor(id));
  }
  removeActions(m: Mob) {
    for (const id of this.actionIds(true)) m.removeAction(`mech_${id}`);
  }
  refreshActions() {
    const o = this.occupant;
    if (o) for (const id of this.actionIds(true)) if (o.actions.some((a) => a.id === `mech_${id}`)) o.addAction(this.actionFor(id));
  }
  useAction(m: Mob, id: MechActionId) {
    if (m !== this.occupant || m.incapacitated()) return;
    switch (id) {
      case "eject":
        void this.containerResist(m);
        break;
      case "internals":
        this.useInternalTank = !this.useInternalTank;
        this.occupantMessage(`Now taking air from ${this.useInternalTank ? "internal airtank" : "environment"}.`);
        break;
      case "cycle":
        this.cycleEquipment();
        break;
      case "lights":
        this.lights = !this.lights;
        this.lightRange = this.lights ? this.lightsPower : 0;
        this.occupantMessage(`Toggled lights ${this.lights ? "on" : "off"}.`);
        break;
      case "stats":
        this.showStats(m);
        break;
      case "strafe":
        this.toggleStrafe();
        break;
      case "thrusters":
        if (this.getCharge() > 0) {
          this.thrustersActive = !this.thrustersActive;
          this.occupantMessage(`<font color='${this.thrustersActive ? "blue" : "red"}'>Thrusters ${this.thrustersActive ? "en" : "dis"}abled.</font>`);
        }
        break;
      case "defense":
        world.events.emit("mechDefenseToggle", this);
        break;
      case "overload":
        this.setLegOverload(!this.legOverloadMode);
        break;
      case "smoke":
        if (this.smokeReady && this.smoke > 0) {
          world.spawn("/obj/effect/particle_effect/smoke", this.getTurf());
          for (const n of world.turfsInRange(this.getTurf()!, 1)) if (n !== this.getTurf() && !n.density) world.spawn("/obj/effect/particle_effect/smoke", n);
          this.smoke--;
          this.smokeReady = false;
          this.addTimer(() => (this.smokeReady = true), this.smokeCooldown);
        }
        break;
      case "zoom":
        this.zoomMode = !this.zoomMode;
        this.occupantMessage(`<font color='${this.zoomMode ? "blue" : "red"}'>Zoom mode ${this.zoomMode ? "en" : "dis"}abled.</font>`);
        m.client?.setViewRange(this.zoomMode ? 12 : 7);
        if (this.zoomMode) m.client?.sendSound({ file: "sound/mecha/imag_enh", volume: 50 });
        break;
      case "damtype": {
        const next = { tox: "brute", brute: "fire", fire: "tox" } as const;
        const msg = { brute: "Your exosuit's hands form into fists.", fire: "A torch tip extends from your exosuit's hand, glowing red.", tox: "A bone-chillingly thick plasteel needle protracts from the exosuit's palm." };
        this.meleeDamtype = next[this.meleeDamtype];
        this.occupantMessage(msg[this.meleeDamtype]);
        this.playSound("sound/mecha/mechmove01.ogg", 50, true);
        break;
      }
      case "phasing":
        this.phasing = !this.phasing;
        this.occupantMessage(`<font color="${this.phasing ? "#00f\">En" : "#f00\">Dis"}abled phasing.</font>`);
        break;
    }
    this.refreshActions();
    this.refreshStats();
  }
  /** mech_cycle_equip */
  cycleEquipment() {
    const avail = this.equipment.filter((m) => m.selectable);
    if (!avail.length) return this.occupantMessage("No equipment available.");
    if (!this.selected) {
      this.selected = avail[0];
      return this.occupantMessage(`You select ${e(this.selected.name)}`);
    }
    const i = avail.indexOf(this.selected);
    if (i === avail.length - 1) {
      this.selected = null;
      this.occupantMessage("You switch to no equipment");
    } else {
      this.selected = avail[i + 1];
      this.occupantMessage(`You switch to ${e(this.selected.name)}`);
    }
  }
  toggleStrafe() {
    this.strafe = !this.strafe;
    this.occupantMessage(`Toggled strafing mode ${this.strafe ? "on" : "off"}.`);
  }
  override altClick(user: Mob) {
    if (user === this.occupant && !user.incapacitated()) this.toggleStrafe();
    return true;
  }
  setLegOverload(on: boolean) {
    this.legOverloadMode = on;
    const v = resolvedVars(this.type);
    if (on) {
      this.bumpsmash = true;
      this.stepIn = Math.min(1, Math.round(this.stepIn / 2));
      this.stepEnergyDrain = Math.max(this.overloadStepEnergyDrainMin, this.stepEnergyDrain * this.legOverloadCoeff);
      this.occupantMessage("<span class='danger'>You enable leg actuators overload.</span>");
    } else {
      this.bumpsmash = false;
      this.stepIn = Number(v.stepIn ?? 10);
      this.stepEnergyDrain = this.normalStepEnergyDrain;
      this.occupantMessage("<span class='notice'>You disable leg actuators overload.</span>");
    }
  }

  /** aimob_enter_mech(): a mecha pilot mob climbs in, if it's next to the mech and nobody else is */
  aimobEnterMech(pilot: Living & { mecha: Mecha | null }) {
    if (!pilot.adjacent(this) || this.occupant) return;
    this.occupant = pilot;
    pilot.mecha = this;
    pilot.forceMove(this);
    this.updateIcon();
    // Needed for checks, and in case a badmin puts somebody in the mob
    this.grantActions(pilot);
  }
  /** aimob_exit_mech() */
  aimobExitMech(pilot: Living & { mecha: Mecha | null }) {
    if (this.occupant === pilot) this.occupant = null;
    if (pilot.mecha === this) pilot.mecha = null;
    this.updateIcon();
    pilot.forceMove(this.getTurf());
    this.removeActions(pilot);
  }

  // ---- movement ----
  /** A remote_control pilot (an uploaded AI): client/Move() relays its keys here */
  remoteMove(user: Mob, dir: number) {
    this.relaymove(user, dir);
  }
  relaymove(user: Mob, dir: number) {
    if (!dir) return;
    if (user !== this.occupant) {
      user.forceMove(this.getTurf());
      user.toChat(`<span class='notice'>You climb out from ${e(this.name)}.</span>`);
      return;
    }
    if (this.state) {
      this.occupantMessage("<span class='danger'>Maintenance protocols in effect.</span>");
      return;
    }
    return this.domove(dir);
  }
  domove(dir: number): number | undefined {
    if (this.canMoveAt >= Date.now()) return undefined;
    // Process_Spacemove(): something to push off from, or thrusters
    if (!movableSpacemove(this)) {
      if (!(this.thrustersActive && this.usePower(this.stepEnergyDrain))) {
        const backup = getMovableSpacemoveBackup(this);
        if (!backup) return undefined;
        if (pushOff(backup, dir)) this.occupantMessage(`<span class='info'>You push off ${backup.name} to propel yourself.</span>`);
      }
    }
    if (!this.hasCharge(this.stepEnergyDrain)) return undefined;
    if (this.zoomMode) {
      if (Date.now() - this.lastMessage > 2000) {
        this.occupantMessage("Unable to move while in zoom mode.");
        this.lastMessage = Date.now();
      }
      return undefined;
    }
    const old = this.loc;
    let moved: boolean;
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) moved = this.mechStep(pick([1, 2, 4, 8]));
    else if (this.dir !== dir && !this.strafe) moved = this.mechTurn(dir);
    else moved = this.mechStep(dir);
    if (moved || this.loc !== old) {
      this.usePower(this.stepEnergyDrain);
      this.canMoveAt = Date.now() + this.stepIn * 100;
      return this.stepIn * 100;
    }
    return undefined;
  }
  mechTurn(dir: number) {
    this.dir = dir;
    if (this.turnsound) this.playSound(this.turnsound, 40, true);
    return true;
  }
  mechStep(dir: number) {
    const facing = this.dir;
    this.anchored = false;
    const moved = this.step(dir);
    this.anchored = true;
    if (this.strafe) this.dir = facing;
    if (moved && this.stepsound) this.playSound(this.stepsound, 40, true);
    if (moved) world.events.emit("mechMoved", this);
    return moved;
  }
  /** Bump(): phase through, smash through, or shove */
  override bump(obstacle: Atom): boolean {
    if (this.phasing && this.getCharge() >= this.phasingEnergyDrain && !this.throwing) {
      const next = this.getTurf()?.getStep(this.dir);
      if (next) {
        this.forceMove(next);
        this.usePower(this.phasingEnergyDrain);
        this.canMoveAt = Date.now() + this.stepIn * 300;
      }
      return false;
    }
    // Thrown into it
    if (super.bump(obstacle)) return true;
    if (this.bumpsmash && this.occupant && this.nextsmash < Date.now()) {
      this.mechMeleeAttack(obstacle);
      this.nextsmash = Date.now() + this.smashcooldown * 100;
      const next = this.getTurf()?.getStep(this.dir);
      if (obstacle.destroyed || (next && obstacle.canPass(this, next, this.getTurf()))) this.step(this.dir);
    }
    if (obstacle instanceof Movable && !obstacle.isTurf() && !obstacle.anchored) obstacle.step(this.dir);
    return false;
  }

  // ---- using it ----
  /** click_action(): the pilot's click, from ClickOn() or an AI's middle click */
  async clickAction(target: Atom, user: Mob, params?: Record<string, unknown>) {
    if (!this.occupant || this.occupant !== user) return;
    if (user.incapacitated() || this.isCurrentlyEjecting) return;
    if (target === this) return this.showStats(user);
    if (!target.isTurf() && !target.loc?.isTurf()) return; // no drilling the inventory
    if (this.phasing) return this.occupantMessage("<span class='warning'>Unable to interact with objects while phasing.</span>");
    if (this.state) return this.occupantMessage("<span class='warning'>Maintenance protocols in effect.</span>");
    if (!this.getCharge()) return;
    if (!this.facing(target)) return;
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) {
      const near = [...world.turfsInRange(target.getTurf()!, 3)];
      target = pick(near.flatMap((t) => [t, ...t.contents])) ?? target;
    }
    const pacifist = user instanceof Living && user.hasTrait(Trait.Pacifism);
    const sel = this.selected;
    if (!world.adjacent(this, target)) {
      if (sel?.isRanged()) {
        if (pacifist && sel.harmful) return user.toChat("<span class='warning'>You don't want to harm other living beings!</span>");
        if (sel.actionChecks(target) && (await sel.action(target, params))) sel.startCooldown();
      }
      return;
    }
    if (sel?.isMelee()) {
      if (target instanceof Living && sel.harmful && pacifist) return user.toChat("<span class='warning'>You don't want to harm other living beings!</span>");
      if (sel.actionChecks(target) && (await sel.action(target, params))) sel.startCooldown();
      return;
    }
    if (!this.meleeCanHit) return;
    this.mechMeleeAttack(target);
    this.meleeCanHit = false;
    this.addTimer(() => (this.meleeCanHit = true), this.meleeCooldown);
  }
  /** mech_melee_attack(): punching (or burning, or injecting) things */
  mechMeleeAttack(target: Atom) {
    const user = this.occupant;
    if (!user) return;
    if (target instanceof Mecha) {
      if (!target.hasCharge(target.meleeEnergyDrain)) return;
      target.usePower(target.meleeEnergyDrain);
    }
    if (target instanceof Living) {
      if (user.intent !== Intent.Harm) {
        target.step(dirTo(this.x, this.y, target.x, target.y));
        target.visibleMessage(`<span class='warning'>${e(this.name)} pushes ${e(target.name)} out of the way.</span>`);
        return;
      }
      user.doAttackAnimation?.(target, null);
      if (this.meleeDamtype === "brute") target.step(dirTo(this.x, this.y, target.x, target.y));
      const dmg = rand(Math.floor(this.force / 2), this.force);
      if (this.meleeDamtype === "brute") {
        if (!(target instanceof Human) || this.force > 20) target.unconscious(20);
        target.applyDamage(dmg, "brute", target instanceof Human ? pick(["chest", "chest", "chest", "head"]) : null);
        this.playSound("sound/weapons/punch4.ogg", 50, true);
      } else if (this.meleeDamtype === "fire") {
        target.applyDamage(dmg, "burn", target instanceof Human ? pick(["chest", "chest", "chest", "head"]) : null);
        this.playSound("sound/items/welder.ogg", 50, true);
      } else this.mechToxinDamage(target);
      target.visibleMessage(`<span class='danger'>${e(this.name)} hits ${e(target.name)}!</span>`, `<span class='userdanger'>${e(this.name)} hits you!</span>`);
      log(LogCategory.Attack, `${user.ckey} attacked ${target.ckey ?? target.name} with ${this.name} (${this.meleeDamtype})`);
      return;
    }
    if (target instanceof Wall) {
      if (this.meleeDamtype === "brute") {
        this.playSound("sound/weapons/punch4.ogg", 50, true);
        this.visibleMessage(`<span class='danger'>${e(this.name)} hits ${e(target.name)}!</span>`);
        if (prob(target.hardness + this.force) && this.force > 20) {
          target.dismantleWall(true);
          this.playSound("sound/effects/meteorimpact.ogg", 100, true);
        }
      } else if (this.meleeDamtype === "fire") this.playSound("sound/items/welder.ogg", 100, true);
      else this.playSound("sound/effects/spray2.ogg", 100, true);
      return;
    }
    if (target instanceof Obj) {
      if (this.meleeDamtype === "tox") return void this.playSound("sound/effects/spray2.ogg", 50, true);
      this.playSound(this.meleeDamtype === "brute" ? "sound/weapons/punch4.ogg" : "sound/items/welder.ogg", 50, true);
      this.visibleMessage(`<span class='danger'>${e(this.name)} hits ${e(target.name)}!</span>`);
      if (target instanceof Mecha) target.mechTakeDamage(this.force * 3, this.meleeDamtype === "fire" ? "burn" : "brute", "melee", true, dirTo(target.x, target.y, this.x, this.y));
      else target.takeDamage(this.force * 3, this.meleeDamtype === "fire" ? "burn" : "brute", "melee", false);
    }
  }
  /** mech_toxin_damage() */
  mechToxinDamage(target: Living) {
    this.playSound("sound/effects/spray2.ogg", 50, true);
    const r = (target as Living & { reagents?: { amount(p: string): number; add(p: string, n: number): number } }).reagents;
    if (!r) return;
    if (r.amount("/datum/reagent/cryptobiolin") + this.force < this.force * 2) r.add("/datum/reagent/cryptobiolin", this.force / 2);
    if (r.amount("/datum/reagent/toxin") + this.force < this.force * 2) r.add("/datum/reagent/toxin", this.force / 2.5);
  }

  // ---- damage (mecha_defense.dm) ----
  /** get_armour_facing(): the attacker's angle from where we're facing */
  armourFacing(attackDir: number) {
    if (!attackDir) return 1;
    const rel = (((DIR_ANGLE[attackDir] ?? 0) - (DIR_ANGLE[this.dir] ?? 0)) % 360 + 360) % 360;
    if (rel === 0) return this.facingModifiers.front;
    if (rel === 180) return this.facingModifiers.back;
    if (rel === 45 || rel === 315) return this.facingModifiers.front;
    if (rel === 135 || rel === 225) return this.facingModifiers.back;
    return this.facingModifiers.side;
  }
  /** take_damage() with run_obj_armor(): boosters, facing, deflection, then internal damage */
  mechTakeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true, attackDir = 0) {
    let deflect = 1;
    let damageMod = 1;
    const booster = flag === "bullet" || flag === "laser" || flag === "energy" ? this.equipment.find((x) => x.isType("/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster")) : flag === "melee" ? this.equipment.find((x) => x.isType("/obj/item/mecha_parts/mecha_equipment/anticcw_armor_booster")) : null;
    const b = booster as (MechEquipment & { react?(): boolean; deflectCoeff?: number; damageCoeff?: number }) | undefined;
    if (b?.react?.()) {
      deflect *= b.deflectCoeff ?? 1;
      damageMod *= b.damageCoeff ?? 1;
    }
    if (attackDir) {
      const f = this.armourFacing(attackDir);
      damageMod /= f;
      deflect *= f;
    }
    const shield = { blocked: false, damage: amount };
    world.events.emit("mechHit", this, attackDir, shield);
    if (shield.blocked) return 0;
    if (prob(this.deflectChance * deflect)) {
      this.visibleMessage(`<span class='danger'>${e(this.name)}'s armour deflects the attack!</span>`);
      return 0;
    }
    const dealt = super.takeDamage(amount * damageMod, damageType, flag, sound);
    if (dealt > 0 && this.objIntegrity > 0) {
      world.events.emit("sparks", this);
      if (flag === "fire") this.checkForInternalDamage([MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL]);
      else if (flag === "melee") this.checkForInternalDamage([MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST]);
      else this.checkForInternalDamage([MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST, MECHA_INT_SHORT_CIRCUIT]);
      if (dealt >= 5 || prob(33)) this.occupantMessage("<span class='userdanger'>Taking damage!</span>");
    }
    return dealt;
  }
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true) {
    return this.mechTakeDamage(amount, damageType, flag, sound, 0);
  }
  /** check_for_internal_damage() */
  checkForInternalDamage(possible: number[], ignoreThreshold = false) {
    possible = this.filterInternalDamage(possible);
    const low = ignoreThreshold || (this.objIntegrity * 100) / this.maxIntegrity < this.internalDamageThreshold;
    if (prob(20) && low) {
      const fresh = possible.filter((f) => !(this.internalDamage & f));
      if (fresh.length) this.setInternalDamage(pick(fresh));
    }
    if (prob(5) && low && this.equipment.length) pick(this.equipment).qdel();
  }
  filterInternalDamage(possible: number[]) {
    return possible;
  }
  setInternalDamage(flag: number) {
    this.internalDamage |= flag;
    this.occupant?.client?.sendSound({ file: "sound/machines/warning-buzzer", volume: 50 });
  }
  clearInternalDamage(flag: number) {
    if (!(this.internalDamage & flag)) return;
    if (flag === MECHA_INT_TEMP_CONTROL) this.occupantMessage("<span class='boldnotice'>Life support system reactivated.</span>");
    else if (flag === MECHA_INT_FIRE) this.occupantMessage("<span class='boldnotice'>Internal fire extinquished.</span>");
    else if (flag === MECHA_INT_TANK_BREACH) this.occupantMessage("<span class='boldnotice'>Damaged internal tank has been sealed.</span>");
    this.internalDamage &= ~flag;
  }
  fullRepair(chargeCell: boolean) {
    this.objIntegrity = this.maxIntegrity;
    if (this.cell && chargeCell) this.cell.charge = this.cell.maxcharge;
    for (const f of [MECHA_INT_FIRE, MECHA_INT_TEMP_CONTROL, MECHA_INT_SHORT_CIRCUIT, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST]) this.clearInternalDamage(f);
  }
  override bulletAct(p: Atom) {
    const proj = p as Projectile & { defZone?: string };
    // Open cockpits let you shoot the pilot
    if (!this.enclosed && this.occupant && !this.siliconPilot && (proj.defZone === "head" || proj.defZone === "chest")) return this.occupant.bulletAct(p);
    if (p instanceof Projectile && !p.nodamage) {
      const from = p.firer?.getTurf() ?? null;
      this.mechTakeDamage(p.damage, p.damageType === "fire" || p.damageType === "burn" ? "burn" : "brute", (p.flag as ArmorType) ?? "bullet", true, from ? dirTo(this.x, this.y, from.x, from.y) : 0);
    }
    return true;
  }
  override exAct(severity: number) {
    if (prob(this.deflectChance)) severity++;
    for (const eq of this.equipment) eq.exAct(severity + 1);
    this.occupant?.exAct(severity + 1);
    if (severity === 1) this.mechTakeDamage(this.maxIntegrity, "brute", "bomb", false);
    else if (severity === 2) this.mechTakeDamage(rand(this.maxIntegrity / 3, this.maxIntegrity / 1.5), "brute", "bomb", false);
    else if (severity === 3) this.mechTakeDamage(rand(this.maxIntegrity / 10, this.maxIntegrity / 3), "brute", "bomb", false);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.getCharge() && this.cell) {
      this.usePower(this.cell.charge / 3 / (severity * 2));
      this.mechTakeDamage(30 / severity, "burn", "energy", true);
    }
    if (!this.equipmentDisabled) this.occupant?.toChat("<span class='danger'>Error -- Connection to equipment control unit has been lost.</span>");
    this.equipmentDisabled = true;
    this.addTimer(() => {
      this.equipmentDisabled = false;
      this.occupant?.client?.sendSound({ file: "sound/items/timer", volume: 50 });
      this.occupantMessage("<span class='notice'>Equipment control unit has been rebooted successfully.</span>");
    }, 30);
  }
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > this.maxTemperature) this.mechTakeDamage(5, "burn", "fire", true);
  }
  override fireAct(temp: number, volume: number) {
    super.fireAct(temp, volume);
    const o = this.occupant;
    if (o && !this.enclosed && !this.siliconPilot) {
      if (o.fireStacks < 5) o.fireStacks += 1;
      o.igniteMob();
    }
  }
  override attackHand(user: Mob) {
    user.changeNextMove(8);
    user.doAttackAnimation?.(this, null);
    this.playSound("sound/weapons/tap.ogg", 40, true, -1);
    user.visibleMessage(`<span class='danger'>${e(user.name)} hits ${e(this.name)}. Nothing happens.</span>`);
    return true;
  }

  // ---- maintenance (mecha_defense.dm attackby) ----
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/mecha_ammo")) {
      world.events.emit("mechAmmoResupply", this, item, user);
      return true;
    }
    if ((item as Item & { getId?(): unknown }).getId?.()) {
      if (this.addReqAccess || this.maintAccess) {
        if (this.internalsAccessAllowed(user)) this.maintenanceDialog(user);
        else user.toChat("<span class='warning'>Invalid ID: Access denied.</span>");
      } else user.toChat("<span class='warning'>Maintenance protocols disabled by operator.</span>");
      return true;
    }
    if (item.isTool("wrench")) {
      if (this.state === 1) {
        this.state = 2;
        user.toChat("<span class='notice'>You undo the securing bolts.</span>");
      } else if (this.state === 2) {
        this.state = 1;
        user.toChat("<span class='notice'>You tighten the securing bolts.</span>");
      }
      return true;
    }
    if (item.isTool("crowbar")) {
      if (this.state === 2) {
        this.state = 3;
        user.toChat("<span class='notice'>You open the hatch to the power unit.</span>");
      } else if (this.state === 3) {
        this.state = 2;
        user.toChat("<span class='notice'>You close the hatch to the power unit.</span>");
      }
      return true;
    }
    if (item.isType("/obj/item/stack/cable_coil")) {
      if (this.state === 3 && this.internalDamage & MECHA_INT_SHORT_CIRCUIT) {
        if ((item as Item & { use(n: number): boolean }).use(2)) {
          this.clearInternalDamage(MECHA_INT_SHORT_CIRCUIT);
          user.toChat("<span class='notice'>You replace the fused wires.</span>");
        } else user.toChat("<span class='warning'>You need two lengths of cable to fix this mech!</span>");
      }
      return true;
    }
    if (item.isTool("screwdriver") && user.intent !== Intent.Harm) {
      if (this.internalDamage & MECHA_INT_TEMP_CONTROL) {
        this.clearInternalDamage(MECHA_INT_TEMP_CONTROL);
        user.toChat("<span class='notice'>You repair the damaged temperature controller.</span>");
      } else if (this.state === 3 && this.cell) {
        this.cell.forceMove(this.getTurf());
        this.cell = null;
        this.state = 4;
        user.toChat("<span class='notice'>You unscrew and pry out the powercell.</span>");
      } else if (this.state === 4 && this.cell) {
        this.state = 3;
        user.toChat("<span class='notice'>You screw the cell in place.</span>");
      }
      return true;
    }
    if (item instanceof Cell) {
      if (this.state === 4) {
        if (this.cell) user.toChat("<span class='notice'>There's already a powercell installed.</span>");
        else if (user.transferItemTo(item, this)) {
          this.cell = item;
          user.toChat("<span class='notice'>You install the powercell.</span>");
        }
      }
      return true;
    }
    if (item.isTool("welder") && user.intent !== Intent.Harm) {
      user.changeNextMove(8);
      if (this.objIntegrity >= this.maxIntegrity) return user.toChat(`<span class='warning'>The ${e(this.name)} is at full integrity!</span>`), true;
      if (!(item as Item & { welding?: boolean }).welding) return true;
      item.playSound("sound/items/welder.ogg", 50, true);
      if (this.internalDamage & MECHA_INT_TANK_BREACH) {
        this.clearInternalDamage(MECHA_INT_TANK_BREACH);
        user.toChat("<span class='notice'>You repair the damaged gas tank.</span>");
      } else {
        user.visibleMessage(`<span class='notice'>${e(user.name)} repairs some damage to ${e(this.name)}.</span>`, `<span class='notice'>You repair some damage to ${e(this.name)}.</span>`);
        this.repairDamage(Math.min(10, this.maxIntegrity - this.objIntegrity));
        if (this.objIntegrity >= this.maxIntegrity) user.toChat("<span class='notice'>It looks to be fully repaired now.</span>");
      }
      return true;
    }
    if (item instanceof MechEquipment) {
      item.tryAttach(user, this);
      return true;
    }
    // try_attach_part(): loose parts go inside, limbs don't, and a concealed weapon bay only fits a non-combat mech once
    if (item.isType("/obj/item/mecha_parts") && !item.isType("/obj/item/mecha_parts/part")) {
      if (item.isType("/obj/item/mecha_parts/concealed_weapon_bay")) {
        if (this.isType("/obj/mecha/combat")) return user.toChat(`<span class='warning'>${e(this.name)} can already hold weapons!</span>`), true;
        if (this.contents.some((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay"))) return user.toChat(`<span class='warning'>${e(this.name)} already has a concealed weapon bay!</span>`), true;
      }
      if (user.unequip(item) === null) return user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand, you cannot put it in ${e(this.name)}!</span>`), true;
      item.forceMove(this);
      user.visibleMessage(`${e(user.name)} attaches ${e(item.name)} to ${e(this.name)}.`, `<span class='notice'>You attach ${e(item.name)} to ${e(this.name)}.</span>`);
      return true;
    }
    if (item.force) {
      user.changeNextMove(8);
      user.doAttackAnimation?.(this, item);
      user.visibleMessage(`<span class='danger'>${e(user.name)} hits ${e(this.name)} with ${e(item.name)}!</span>`);
      this.mechTakeDamage(item.force, item.damtype === "fire" ? "burn" : "brute", "melee", true, dirTo(this.x, this.y, user.x, user.y));
      return true;
    }
    return super.attackBy(item, user);
  }

  // ---- the stats window and maintenance console (mecha_topic.dm) ----
  reportInternalDamage() {
    const lines: string[] = [];
    if (this.internalDamage & MECHA_INT_TEMP_CONTROL) lines.push("<span class='userdanger'>CLOSED LOOP CONTROL SYSTEM FAILURE</span>");
    if (this.internalDamage & MECHA_INT_SHORT_CIRCUIT) lines.push("<span class='userdanger'>SHORT CIRCUIT</span>");
    if (this.internalDamage & MECHA_INT_TANK_BREACH) lines.push("<span class='userdanger'>GAS TANK BREACH</span>");
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) lines.push("<span class='userdanger'>COORDINATION SYSTEM CALIBRATION FAILURE</span> - <a href='#' data-act='recalibrate'>Recalibrate</a>");
    if (this.internalDamage & MECHA_INT_FIRE) lines.push("<span class='userdanger'>INTERNAL FIRE</span>");
    return lines.map((l) => `${l}<br>`).join("");
  }
  statsHtml() {
    const integrity = Math.round((this.objIntegrity / this.maxIntegrity) * 100);
    const tank = this.internalTank;
    const cabinP = this.cabinAir ? Math.round(this.cabinAir.pressure() * 100) / 100 : 0;
    const a = (act: string, label: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let s = `<div style='color:#0f0;background:#000;font-family:monospace;font-size:12px;padding:4px'>`;
    s += this.reportInternalDamage();
    if (integrity < 30) s += "<span class='userdanger'>DAMAGE LEVEL CRITICAL</span><br>";
    s += `<b>Integrity: </b>${integrity}%<br>`;
    s += `<b>Powercell charge: </b>${this.cell ? `${Math.round(this.cell.percent())}%` : "No powercell installed"}<br>`;
    s += `<b>Air source: </b>${tank ? (this.useInternalTank ? "Internal Airtank" : "Environment") : "Environment"}<br>`;
    s += `<b>Airtank pressure: </b>${tank ? `${Math.round(tank.pressure() * 100) / 100}kPa` : "N/A"}<br>`;
    s += `<b>Airtank temperature: </b>${tank ? `${Math.round(tank.temperature)}&deg;K|${Math.round(tank.temperature - T0C)}&deg;C` : "N/A"}<br>`;
    s += `<b>Cabin pressure: </b>${tank ? `${cabinP > WARNING_HIGH_PRESSURE ? `<span class='danger'>${cabinP}</span>` : cabinP}kPa` : "N/A"}<br>`;
    s += `<b>Cabin temperature: </b>${tank && this.cabinAir ? `${Math.round(this.cabinAir.temperature)}&deg;K|${Math.round(this.cabinAir.temperature - T0C)}&deg;C` : "N/A"}<br>`;
    if (this.dnaLock) s += `<b>DNA-locked:</b><br><span style='font-size:10px'>${e(this.dnaLock)}</span> [${a("reset_dna", "Reset")}]<br>`;
    if (this.extraActions.includes("thrusters")) s += `<b>Thrusters: </b>${this.thrustersActive ? "Enabled" : "Disabled"}<br>`;
    if (this.extraActions.includes("defense")) s += `<b>Defense Mode: </b>${this.defenseMode ? "Enabled" : "Disabled"}<br>`;
    if (this.extraActions.includes("overload")) s += `<b>Leg Actuators Overload: </b>${this.legOverloadMode ? "Enabled" : "Disabled"}<br>`;
    if (this.extraActions.includes("smoke")) s += `<b>Smoke: </b>${this.smoke}<br>`;
    if (this.extraActions.includes("zoom")) s += `<b>Zoom: </b>${this.zoomMode ? "Enabled" : "Disabled"}<br>`;
    if (this.extraActions.includes("damtype")) s += `<b>Damtype: </b>${this.meleeDamtype}<br>`;
    if (this.extraActions.includes("phasing")) s += `<b>Phase Modulator: </b>${this.phasing ? "Enabled" : "Disabled"}<br>`;
    s += this.extraStats();
    if (this.equipment.length) s += `<b>Equipment:</b><div style='margin-left:15px'>${this.equipment.map((eq) => `<div>${eq.equipInfo()}</div>`).join("")}</div>`;
    s += "<hr><b>Electronics</b><br>";
    const radio = (this as Mecha & { radio?: { broadcasting: boolean; listening: boolean; frequency: number } }).radio;
    if (radio) s += `Microphone: ${a("rmic", radio.broadcasting ? "Engaged" : "Disengaged")}<br>Speaker: ${a("rspk", radio.listening ? "Engaged" : "Disengaged")}<br>Frequency: ${a("rfreq", "-", { d: -10 })}${a("rfreq", "-", { d: -2 })} ${(radio.frequency / 10).toFixed(1)} ${a("rfreq", "+", { d: 2 })}${a("rfreq", "+", { d: 10 })}<br>`;
    s += "<b>Permissions &amp; Logging</b><br>";
    s += `${a("toggle_id_upload", `${this.addReqAccess ? "L" : "Unl"}ock ID upload panel`)}<br>`;
    s += `${a("toggle_maint_access", `${this.maintAccess ? "Forbid" : "Permit"} maintenance protocols`)}<br>`;
    s += `${a("dna_lock", "DNA-lock")}<br>${a("change_name", "Change exosuit name")}<br>`;
    if (this.equipment.length) {
      s += "<b>Equipment</b><br>";
      for (const eq of this.equipment) s += `${e(eq.name)} ${a("detach", "Detach", { eq: eq.id })}<br>`;
      s += `<b>Available equipment slots:</b> ${this.maxEquip - this.equipment.length}`;
    }
    s += "</div>";
    return s;
  }
  /** Per-model additions to the stats window (the ripley's hold, the H.O.N.K.'s sound board) */
  extraStats() {
    return "";
  }
  showStats(user: Mob) {
    user.client?.openWindow({ id: `mechstats:${this.id}`, kind: "browse", title: `${this.name} data`, width: 420, height: 540, data: { html: this.statsHtml() } });
  }
  refreshStats() {
    const o = this.occupant;
    if (o?.client) o.client.updateWindow?.(`mechstats:${this.id}`, { html: this.statsHtml() });
  }
  maintenanceDialog(user: Mob) {
    const a = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ mech: this.id }))}' style='display:block;background:#32CD32;color:#000;margin:2px;text-align:center;text-decoration:none'>${label}</a>`;
    let s = "<div style='color:#0f0;background:#000;font-family:monospace;padding:4px'>";
    if (this.addReqAccess) s += a("req_access", "Edit operation keycodes");
    if (this.maintAccess) s += a("maint_access", `${this.state > 0 ? "Terminate" : "Initiate"} maintenance protocol`);
    if (this.state > 0) s += a("set_valve", "Set Cabin Air Pressure");
    s += "</div>";
    user.client?.openWindow({ id: `mechmaint:${this.id}`, kind: "browse", title: "Exosuit maintenance", width: 300, height: 200, data: { html: s } });
  }
  accessDialog(user: Mob) {
    const { accessName } = accessHelpers;
    let s = "<div style='color:#0f0;background:#000;font-family:monospace;font-size:12px;padding:4px'><h1 style='font-size:15px'>Following keycodes are present in this system:</h1>";
    for (const acc of this.operationReqAccess) s += `${e(accessName(acc))} - <a href='#' data-act='del_access' data-p='${e(JSON.stringify({ mech: this.id, a: acc }))}'>Delete</a><br>`;
    s += "<hr><h1 style='font-size:15px'>Following keycodes were detected on portable device:</h1>";
    for (const acc of user.getAccess()) {
      if (this.operationReqAccess.includes(acc)) continue;
      const n = accessName(acc);
      if (n) s += `${e(n)} - <a href='#' data-act='add_access' data-p='${e(JSON.stringify({ mech: this.id, a: acc }))}'>Add</a><br>`;
    }
    s += `<hr><a href='#' data-act='finish_access' data-p='${e(JSON.stringify({ mech: this.id }))}'>Finish</a> <span class='danger'>(Warning! The ID upload panel will be locked. It can be unlocked only through Exosuit Interface.)</span></div>`;
    user.client?.openWindow({ id: `mechaccess:${this.id}`, kind: "browse", title: "Exosuit keycodes", width: 420, height: 420, data: { html: s } });
  }

  // ---- destruction ----
  override objDestruction(damageFlag: ArmorType | null) {
    const o = this.occupant;
    // An AI pilot dies with the mech and waits in the wreck to be recovered by an intelliCard
    const aiPilot = o?.isType("/mob/living/silicon/ai") ? (o as Living) : null;
    if (aiPilot) this.occupant = null;
    else {
      if (o) o.unconscious(this.destructionSleepDuration);
      this.goOut();
    }
    const t = this.getTurf();
    for (const c of [...this.cargo]) c.forceMove(t);
    this.cargo = [];
    const wreck = pathVar(resolvedVars(this.type).wreckage);
    if (t && wreck && typeExists(wreck)) {
      const w = world.spawn<Obj & { crowbarSalvage?: Movable[]; takeAi?(ai: Living): void }>(wreck, t);
      if (aiPilot) w.takeAi?.(aiPilot);
      const salvage: Movable[] = [];
      for (const eq of [...this.equipment]) {
        if (eq.salvageable && prob(30)) {
          eq.detach(w);
          salvage.push(eq);
        } else {
          eq.detach(t);
          eq.qdel();
        }
      }
      if (this.cell) {
        this.cell.charge = rand(0, this.cell.charge);
        this.cell.forceMove(w);
        salvage.push(this.cell);
        this.cell = null;
      }
      w.crowbarSalvage = [...(w.crowbarSalvage ?? []), ...salvage];
    } else {
      for (const eq of [...this.equipment]) eq.qdel();
      if (aiPilot) aiPilot.death();
    }
    // The cabin's air goes back into the room
    const air = airOf(t);
    if (air && this.cabinAir) {
      air.merge(this.cabinAir);
      airUpdate(this);
    }
    this.visibleMessage(`<span class='danger'>${e(this.name)} is destroyed!</span>`);
    this.playSound("sound/effects/explosion1.ogg", 60, true);
    SSobj.processing.delete(this);
    super.objDestruction(damageFlag);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const i = (this.objIntegrity * 100) / this.maxIntegrity;
    l.push(i >= 85 ? "It's fully intact." : i >= 65 ? "It's slightly damaged." : i >= 45 ? "It's badly damaged." : i >= 25 ? "It's heavily damaged." : "It's falling apart.");
    const hidden = this.contents.some((c) => c.isType("/obj/item/mecha_parts/concealed_weapon_bay")) ? this.equipment.find((x) => x.isType("/obj/item/mecha_parts/mecha_equipment/weapon")) : null;
    const visible = this.equipment.filter((x) => x !== hidden);
    if (visible.length) l.push("It's equipped with:", ...visible.map((x) => `A ${e(x.name)}.`));
    if (!this.enclosed && this.siliconPilot) l.push(`${e(this.name)} appears to be piloting itself...`);
    else if (!this.enclosed && this.occupant && this.occupant !== user) l.push(`You can see ${e(this.occupant.name)} inside.`);
    return l;
  }
}

/** Access names for the keycode dialog, filled in by the access module */
export const accessHelpers: { accessName: (a: number) => string } = { accessName: (a) => `Access ${a}` };
void import("../access").then((m) => {
  accessHelpers.accessName = (a) => m.ACCESS_NAMES[a] ?? "";
});

// The stats window, maintenance console and keycode dialog
registerUI("mechstats", (p, action, params) => {
  const id = Number(String((params as { _id?: string })._id ?? "").split(":")[1]);
  const m = [...world.instancesOf(Mecha)].find((x) => x.occupant === p.mob) ?? (world.get(id) as Mecha | null);
  const u = p.mob;
  if (!(m instanceof Mecha) || !u || u !== m.occupant) return;
  switch (action) {
    case "select": {
      const eq = m.equipment.find((x) => x.id === Number(params.eq));
      if (eq?.selectable) {
        m.selected = eq;
        m.occupantMessage(`You switch to ${e(eq.name)}`);
        m.visibleMessage(`${e(m.name)} raises ${e(eq.name)}`);
      }
      break;
    }
    case "detach":
      m.equipment.find((x) => x.id === Number(params.eq))?.detach();
      break;
    case "rmic":
    case "rspk": {
      const r = (m as Mecha & { radio?: { broadcasting: boolean; listening: boolean } }).radio;
      if (r) action === "rmic" ? (r.broadcasting = !r.broadcasting) : (r.listening = !r.listening);
      break;
    }
    case "rfreq": {
      const r = (m as Mecha & { radio?: { frequency: number } }).radio;
      if (r) {
        let f = r.frequency + Number(params.d ?? 0);
        f = Math.max(1441, Math.min(1489, f));
        if (f % 2 === 0) f += 1;
        r.frequency = f;
      }
      break;
    }
    case "change_name":
      u.client?.openWindow({ id: `textinput:mechname${m.id}`, kind: "textinput", title: "Rename exosuit", width: 300, height: 160, data: { ui: "mechname", action: "set", arg: "text", extra: { mech: m.id }, prompt: "Choose new exosuit name", maxLength: 42 } });
      break;
    case "toggle_id_upload":
      m.addReqAccess = !m.addReqAccess;
      break;
    case "toggle_maint_access":
      if (m.state) m.occupantMessage("<span class='danger'>Maintenance protocols in effect</span>");
      else m.maintAccess = !m.maintAccess;
      break;
    case "dna_lock":
      if (!(u instanceof Carbon)) return u.toChat("<span class='warning'> You do not have any DNA!</span>");
      m.dnaLock = m.dnaOf(u);
      m.occupantMessage("You feel a prick as the needle takes your DNA sample.");
      break;
    case "reset_dna":
      m.dnaLock = null;
      break;
    case "recalibrate": {
      m.occupantMessage("Recalibrating coordination system...");
      const loc = m.loc;
      m.addTimer(() => {
        if (m.loc === loc) {
          m.clearInternalDamage(MECHA_INT_CONTROL_LOST);
          m.occupantMessage("<span class='notice'>Recalibration successful.</span>");
        } else m.occupantMessage("<span class='warning'>Recalibration failed!</span>");
      }, 100);
      break;
    }
    default:
      // Equipment links (rearm, RCD mode...)
      world.events.emit("mechStatsAction", m, action, params);
  }
  m.showStats(u);
});
registerUI("mechname", (p, _action, params) => {
  const m = world.get(Number(params.mech));
  if (!(m instanceof Mecha) || p.mob !== m.occupant) return;
  const n = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 42).trim();
  m.name = n || String(initial(m.type, "name") ?? "mecha");
  m.changed();
});
const mechMaint = (p: { mob: Mob | null }, action: string, params: Record<string, unknown>) => {
  const m = world.get(Number(params.mech));
  const u = p.mob;
  if (!(m instanceof Mecha) || !u || !u.adjacent(m) || u.incapacitated()) return;
  switch (action) {
    case "req_access":
      if (m.addReqAccess) m.accessDialog(u);
      return;
    case "maint_access":
      if (!m.maintAccess) return;
      if (m.state === 0) {
        m.state = 1;
        u.toChat("The securing bolts are now exposed.");
      } else if (m.state === 1) {
        m.state = 0;
        u.toChat("The securing bolts are now hidden.");
      }
      m.maintenanceDialog(u);
      return;
    case "set_valve":
      if (m.state >= 1) u.client?.openWindow({ id: `textinput:mechvalve${m.id}`, kind: "textinput", title: "Pressure setting", width: 300, height: 160, data: { ui: "mechvalve", action: "set", arg: "text", extra: { mech: m.id }, prompt: "Input new output pressure", maxLength: 6 } });
      return;
    case "add_access":
      if (m.addReqAccess && u.getAccess().includes(Number(params.a)) && !m.operationReqAccess.includes(Number(params.a))) m.operationReqAccess.push(Number(params.a));
      m.accessDialog(u);
      return;
    case "del_access":
      if (m.addReqAccess) m.operationReqAccess = m.operationReqAccess.filter((x) => x !== Number(params.a));
      m.accessDialog(u);
      return;
    case "finish_access":
      m.addReqAccess = false;
      u.client?.closeWindow?.(`mechaccess:${m.id}`);
  }
};
registerUI("mechmaint", mechMaint);
registerUI("mechaccess", mechMaint);
registerUI("mechvalve", (p, _action, params) => {
  const m = world.get(Number(params.mech));
  const v = Number(params.text);
  if (!(m instanceof Mecha) || !p.mob?.adjacent(m) || m.state < 1 || !v) return;
  m.internalTankValve = v;
  p.mob.toChat(`The internal pressure valve has been set to ${v}kPa.`);
});

// The pilot's charge and damage alerts
world.events.on("humanAlerts", (h: Human, out: { id: string }[]) => {
  for (const a of (h as Human & { mechAlerts?: { id: string }[] }).mechAlerts ?? []) out.push(a);
});

/** The exosuit fabricator is a lathe that prints MECHFAB designs */
export const MECHFAB = 16;
export class ExosuitFabricator extends Lathe {
  override type = "/obj/machinery/mecha_part_fabricator";
  override initialize() {
    super.initialize();
    this.buildType = MECHFAB;
  }
}

registerType("/obj/mecha", Mecha);
registerType("/obj/machinery/mecha_part_fabricator", ExosuitFabricator);
