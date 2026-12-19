// The flight suit. Ported from modules/clothing/spacesuits/flightsuit.dm.
//
// A hardsuit that locks onto its wearer and deploys a flight pack onto their back and flight shoes onto their feet.
// With the engines on you fly: every step adds momentum that way, and the momentum carries you along afterwards,
// bleeding away to drag (gravity, air, the stabilisers, the airbrake). Hit something hard enough and you crash; doors
// you're allowed through, you roll past. The pack has a self-charging boost capacitor, five power settings set by its
// parts, and a nasty dislike of EMPs. The helmet has a built-in medical and security HUD
import { FlightIonTrail } from "../effects/trail_follow";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { MovementType, type Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, initial } from "../../engine/typetree";
import { ALL_DIRS, CARDINALS, dirTo } from "@vmstation/shared";
import { Subsystem, Master } from "../../controllers/master";
import { Shoes } from "./items";
import { Hardsuit, HardsuitHelmet } from "./hardsuits";
import { Human } from "../mobs/human";
import { HudType } from "../huds";
import { hasGravity } from "../power/gravity";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";
import { prompts } from "../input";
import { VIEW_HALF_W } from "../../net/player";

const e = escapeHtml;
const NODROP = 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** A stock part's tier */
const partRating = (i: Item) => Number((resolvedVars(i.type) as { rating?: number }).rating ?? 1);
const DIR_D: Record<number, [number, number]> = { 1: [0, 1], 2: [0, -1], 4: [1, 0], 8: [-1, 0] };

// ---- the pack ----
export class FlightPack extends Item {
  override type = "/obj/item/flightpack";
  suit: FlightSuit | null = null;
  wearer: Human | null = null;
  slowdownGround = 1;
  slowdownAir = 0;
  flight = false;
  powersetting = 1;
  powersettingHigh = 3;
  overrideSafe = false;
  boost = false;
  boostSpeed = 2;
  boostMaxcharge = 30;
  boostCharge = 30;
  boostPower = 50;
  boostChargerate = 0.3;
  boostDrain = 6;
  momentumX = 0;
  momentumY = 0;
  momentumMax = 500;
  momentumImpactCoeff = 0.5;
  momentumCrashCoeff = 0.8;
  momentumDriftCoeff = 0.04;
  momentumSpeed = 0;
  momentumSpeedX = 0;
  momentumSpeedY = 0;
  momentumPassiveLoss = 4;
  momentumGain = 20;
  driftTolerance = 2;
  stabilizer = true;
  stabilizerDecayAmount = 11;
  gravity = true;
  gravityDecayAmount = 3;
  pressure = true;
  pressureDecayAmount = 3;
  pressureThreshold = 30;
  brake = false;
  airbrakeDecayAmount = 30;
  disabled = false;
  empDisableMessage = false;
  empDamage = 0;
  empStrongDamage = 4;
  empWeakDamage = 2.5;
  empHealAmount = 0.06;
  empDisableThreshold = 3;
  empDisabled = false;
  requiresSuit = true;
  assembled = false;
  partManip: Item | null = null;
  partScan: Item | null = null;
  partCap: Item | null = null;
  partLaser: Item | null = null;
  partBin: Item | null = null;
  crashing = false;
  ionTrail: FlightIonTrail | null = null;
  drifting = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/flightpack/full")) {
      this.partManip = world.spawn("/obj/item/stock_parts/manipulator/pico", this);
      this.partScan = world.spawn("/obj/item/stock_parts/scanning_module/phasic", this);
      this.partCap = world.spawn("/obj/item/stock_parts/capacitor/super", this);
      this.partLaser = world.spawn("/obj/item/stock_parts/micro_laser/ultra", this);
      this.partBin = world.spawn("/obj/item/stock_parts/matter_bin/super", this);
    }
    this.updateParts();
    this.updateIcon();
    this.ionTrail = new FlightIonTrail();
    this.ionTrail.setUp(this);
    SSflightpacks.packs.add(this);
  }
  initialOf(key: string, fallback: number) {
    return Number((resolvedVars(this.type) as Record<string, unknown>)[key] ?? fallback);
  }
  usermessage(message: string, span = "boldnotice", to: Mob | null = null) {
    const targ = to ?? (this.loc instanceof Human ? this.loc : this.wearer);
    targ?.toChat(`<span class='${span}'>|${e(message)}</span>`);
  }
  /** update_parts(): the five stock parts set its limits */
  updateParts() {
    this.boostChargerate = this.initialOf("boostChargerate", 0.3);
    this.boostDrain = this.initialOf("boostDrain", 6);
    this.powersettingHigh = this.initialOf("powersettingHigh", 3);
    this.empDisableThreshold = this.initialOf("empDisableThreshold", 3);
    this.stabilizerDecayAmount = this.initialOf("stabilizerDecayAmount", 11);
    this.airbrakeDecayAmount = this.initialOf("airbrakeDecayAmount", 30);
    this.assembled = false;
    if (!(this.partManip && this.partScan && this.partCap && this.partLaser && this.partBin)) return;
    this.assembled = true;
    const r = (i: Item) => partRating(i);
    this.boostChargerate *= r(this.partCap);
    this.boostDrain -= r(this.partManip);
    this.powersettingHigh = clamp(r(this.partLaser), 0, 3);
    this.empDisableThreshold = r(this.partBin) * 1.25;
    this.stabilizerDecayAmount = r(this.partScan) * 3.5;
    this.airbrakeDecayAmount = r(this.partManip) * 8;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    const damage = severity === 1 ? this.empStrongDamage : this.empWeakDamage;
    if (this.empDamage <= this.empDisableThreshold * 1.5) {
      this.empDamage += damage;
      this.usermessage(`WARNING: Class ${severity} EMP detected! Circuit damage at ${Math.round((this.empDamage / this.empDisableThreshold) * 100)}%!`, "boldwarning");
    }
  }
  adjustMomentum(ax: number, ay: number, reduce = 0) {
    if (reduce) {
      if (this.momentumX > 0) this.momentumX = clamp(this.momentumX - reduce, 0, this.momentumMax);
      else if (this.momentumX < 0) this.momentumX = clamp(this.momentumX + reduce, -this.momentumMax, 0);
      if (this.momentumY > 0) this.momentumY = clamp(this.momentumY - reduce, 0, this.momentumMax);
      else if (this.momentumY < 0) this.momentumY = clamp(this.momentumY + reduce, -this.momentumMax, 0);
    }
    this.momentumX = clamp(this.momentumX + ax, -this.momentumMax, this.momentumMax);
    this.momentumY = clamp(this.momentumY + ay, -this.momentumMax, this.momentumMax);
    this.calculateMomentumSpeed();
  }
  calculateMomentumSpeed() {
    const tier = (m: number) => (Math.abs(m) >= this.momentumCrashCoeff * this.momentumMax ? 3 : Math.abs(m) >= this.momentumImpactCoeff * this.momentumMax ? 2 : Math.abs(m) >= this.momentumDriftCoeff * this.momentumMax ? 1 : 0);
    this.momentumSpeedX = tier(this.momentumX);
    this.momentumSpeedY = tier(this.momentumY);
    this.momentumSpeed = Math.max(this.momentumSpeedX, this.momentumSpeedY);
  }
  /** momentum_drift(): carry the wearer along, a step per tile of speed */
  momentumDrift() {
    const w = this.wearer;
    if (!this.flight || !w || !this.momentumSpeed || this.drifting) return;
    if (w.incapacitated()) return this.loseControl();
    const dx = this.momentumX > 0 ? 4 : this.momentumX < 0 ? 8 : 0;
    const dy = this.momentumY > 0 ? 1 : this.momentumY < 0 ? 2 : 0;
    this.momentumDecay();
    this.drifting = true;
    const steps = this.momentumSpeed;
    for (let i = 1; i <= steps; i++) {
      this.addTimer(() => {
        if (!this.wearer || !this.flight) return;
        if (dx && this.momentumSpeedX >= i) this.flyStep(dx);
        if (dy && this.momentumSpeedY >= i) this.flyStep(dy);
        if (i === steps) this.drifting = false;
      }, i - 1);
    }
    if (steps <= 0) this.drifting = false;
    if (prob(this.empDamage * 15)) this.flyStep(pick(ALL_DIRS));
  }
  /** A step under momentum: whatever stops us, we hit */
  flyStep(dir: number) {
    const w = this.wearer;
    if (!w) return;
    const here = w.getTurf();
    const next = here?.getStep(dir);
    if (!next) return;
    const blocker = next.density ? next : next.contents.find((c) => c !== w && c.density && !c.canPass(w, next, here)) ?? null;
    if (blocker) return this.flightImpact(blocker, dir);
    w.step(dir);
    if (this.flight) this.ionTrail?.generateEffect();
  }
  /** changeWearer(): the pack hears about every step its wearer chooses to take */
  changeWearer(changeto: Human | null) {
    if (this.wearer) this.wearer.userMovementHooks = this.wearer.userMovementHooks.filter((h) => h !== this);
    this.wearer = changeto;
    if (changeto) changeto.userMovementHooks.push(this);
  }
  /** intercept_user_move(): every step you take adds momentum that way */
  interceptUserMove(dir: number) {
    if (!this.flight) return;
    let inc = this.boost ? this.boostPower : this.momentumGain;
    if (this.brake) inc = 0;
    if (!this.gravity && !this.pressure) inc -= 10;
    const d = DIR_D[dir];
    if (d) this.adjustMomentum(d[0] * inc, d[1] * inc);
  }
  momentumDecay() {
    let amt = this.momentumPassiveLoss;
    if (this.brake) amt += this.airbrakeDecayAmount;
    if (this.gravity) amt += this.gravityDecayAmount;
    if (this.stabilizer) amt += this.stabilizerDecayAmount;
    if (this.pressure) amt += this.pressureDecayAmount;
    this.adjustMomentum(0, 0, amt);
  }
  checkConditions() {
    if (this.flight && (!this.assembled || !this.wearer || (!this.suit && this.requiresSuit))) this.disableFlight(true);
    const t = this.getTurf();
    if (t) {
      this.gravity = hasGravity(t);
      const air = (t as Turf & { air?: { pressure(): number } | null }).air;
      this.pressure = (air?.pressure() ?? 0) >= this.pressureThreshold;
    }
    if (!this.pressure && this.brake) {
      this.brake = false;
      this.usermessage("Airbrakes deactivated due to lack of pressure!", "boldwarning");
    }
    if (this.suit && !this.suit.deployedshoes && (this.brake || this.stabilizer)) {
      this.brake = false;
      this.stabilizer = false;
      this.usermessage("Warning: Sensor data is not being received from flight shoes. Stabilizers and airbrake modules deactivated!", "boldwarning");
    }
  }
  process() {
    this.checkConditions();
    this.calculateMomentumSpeed();
    this.momentumDrift();
    this.handleBoost();
    this.handleDamage();
  }
  updateSlowdown() {
    this.slowdown = this.flight ? this.slowdownAir : this.slowdownGround;
  }
  handleDamage() {
    if (this.empDamage) {
      this.empDamage = clamp(this.empDamage - this.empHealAmount, 0, this.empDisableThreshold * 10);
      if (this.empDamage >= this.empDisableThreshold) this.empDisabled = true;
      if (this.empDisabled && this.empDamage <= 0.5) {
        this.empDisabled = false;
        this.empDisableMessage = false;
        this.usermessage("Electromagnetic deflection system re-activated. Flight systems re-enabled.");
      }
    }
    this.disabled = this.empDisabled;
    if (!this.disabled) return;
    if (!this.empDisableMessage) {
      this.usermessage("Electromagnetic deflectors overloaded. Short circuit detected in internal systems!", "boldwarning");
      this.usermessage("Deactivating to prevent fatal power overload!", "boldwarning");
      this.empDisableMessage = true;
    }
    if (this.flight) this.disableFlight(true);
  }
  override updateIconState() {
    this.iconState = `flightpack${!this.flight ? "_off" : this.boost ? "_boost" : "_on"}`;
  }
  handleBoost() {
    if (this.boost) {
      this.boostCharge = clamp(this.boostCharge - this.boostDrain, 0, this.boostMaxcharge);
      if (this.boostCharge < 1) this.deactivateBooster();
    }
    if (this.boostCharge < this.boostMaxcharge) this.boostCharge = clamp(this.boostCharge + this.boostChargerate, 0, this.boostMaxcharge);
  }
  cyclePower() {
    this.powersetting = this.powersetting < this.powersettingHigh ? this.powersetting + 1 : 1;
    this.momentumGain = this.powersetting * 10;
    this.usermessage(`Engine output set to ${this.momentumGain}.`);
    this.momentumDriftCoeff = (this.momentumGain * (this.driftTolerance * 1.1)) / this.momentumMax;
  }
  rating(i: Item | null) {
    return i ? partRating(i) : 1;
  }
  crashDamage(anchored: boolean, speed: number, victim: string) {
    const w = this.wearer!;
    const dmg = 10 - (this.stabilizer ? 3 : 0) - this.rating(this.partBin) - this.rating(this.partScan) * this.rating(this.partManip) + (anchored ? 2 : 0) + (this.boost ? 2 : 0) + speed * 2;
    if (dmg > 0) {
      w.visibleMessage(`<span class='userdanger'>${e(w.name)} violently crashes into ${e(victim)}, that really must have hurt!</span>`);
      w.adjustBruteLoss(dmg);
    } else w.visibleMessage(`<span class='userdanger'>${e(w.name)} violently crashes into ${e(victim)}, but luckily ${e(w.name)}'s impact was absorbed by their suit's stabilizers!</span>`);
  }
  userKnockback(density: boolean, anchored: boolean, speed: number, dir: number) {
    const w = this.wearer!;
    const back = ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[dir] ?? dir;
    w.visibleMessage(`${e(w.name)} is knocked flying by the impact!`);
    const range = speed * 2 + (density ? 2 : 0) + (anchored ? 2 : 0);
    const [dx, dy] = DIR_D[back] ?? [0, 0];
    const t = world.turfAt(w.x + dx * range, w.y + dy * range, w.z);
    if (t) w.throwAt(t, range, 2, w);
  }
  /** flight_impact(): what happens when we fly into something */
  flightImpact(hit: Atom, dir: number) {
    const w = this.wearer;
    if (!this.flight || !w || hit === (w as Atom) || this.crashing) return;
    this.crashing = true;
    let power = dir === 1 || dir === 2 ? this.momentumSpeedY : this.momentumSpeedX;
    if (this.boost) power = 3;
    if (!power) return void (this.crashing = false);
    let density = false;
    let anchored = true;
    let damage = false;
    if (hit.isType("/obj/structure/grille") && power > 1) this.crashGrille(hit as Movable);
    else if (hit.isType("/obj/machinery/door") && !hit.isType("/obj/machinery/door/poddoor")) {
      if (!this.airlockPass(hit) && this.momentumSpeed >= 3) damage = true;
    } else if (hit.isType("/obj/structure/mineral_door")) this.doorPass(hit);
    else if (hit.isType("/turf/closed") && power >= 3) {
      damage = true;
      density = true;
    } else if ((hit as Movable).forceMove && !(hit as Movable).throwing && power >= 3) {
      const m = hit as Movable;
      density = m.density;
      anchored = !!m.anchored;
      damage = anchored;
      this.atomImpact(m, power, dir);
    }
    if (damage) {
      this.crashDamage(anchored, this.momentumSpeed, hit.name);
      this.userKnockback(density, anchored, this.momentumSpeed, dir);
      this.loseControl(false, false);
    }
    this.crashing = false;
  }
  doorPass(door: Atom) {
    (door as Atom & { open?(): void }).open?.();
    const w = this.wearer!;
    w.forceMove(door.getTurf());
    w.visibleMessage(`<span class='boldnotice'>${e(w.name)} rolls to their sides and slips past ${e(door.name)}!</span>`);
  }
  crashGrille(g: Movable) {
    const w = this.wearer!;
    (g as Movable & { takeDamage?(n: number, t: string, f: string): void }).takeDamage?.(60, "brute", "melee");
    if (w.step(dirTo(w.x, w.y, g.x, g.y))) w.visibleMessage(`<span class='warning'>${e(w.name)} smashes straight past ${e(g.name)}!</span>`);
  }
  /** Doors you're allowed through you roll past at speed */
  airlockPass(a: Atom) {
    const d = a as Atom & { density: boolean; locked?: boolean; welded?: boolean; stat?: number; emagged?: boolean; emergency?: boolean; allowed?(m: Mob): boolean; open?(): void; requiresId?(): boolean };
    const w = this.wearer!;
    if (!d.density) return true;
    let nopass = !!(d.locked || d.stat || d.emagged || d.welded);
    if (d.allowed && !d.allowed(w) && !d.emergency) nopass = true;
    if (!nopass) {
      d.open?.();
      w.visibleMessage(`<span class='warning'>${e(w.name)} rolls sideways and slips past ${e(d.name)}</span>`);
      w.forceMove(d.getTurf());
    }
    return !nopass;
  }
  atomImpact(victim: Movable, power: number, dir: number) {
    if (!victim.anchored) {
      const knockback = (power + (this.rating(this.partManip) + this.rating(this.partBin)) / 2 - (victim.density ? 2 : 0)) * 2;
      victim.visibleMessage(`<span class='warning'>${e(victim.name)} is sent flying by the impact!</span>`);
      const [dx, dy] = DIR_D[dir] ?? [0, 0];
      let tx = victim.x + dx * knockback;
      let ty = victim.y + dy * knockback;
      for (let i = 0; i < Math.floor(knockback / 3); i++) {
        tx += pick([-1, 0, 1]);
        ty += pick([-1, 0, 1]);
      }
      const t = world.turfAt(Math.round(tx), Math.round(ty), victim.z);
      if (t) victim.throwAt(t, knockback, this.rating(this.partManip), this.wearer);
    }
    (victim as Movable & { takeDamage?(n: number): void }).takeDamage?.(power * 14);
  }
  /** losecontrol(): tumble to a stop and crash */
  loseControl(knockdown = false, move = true) {
    const w = this.wearer;
    this.usermessage("Warning: Control system not responding. Deactivating!", "boldwarning");
    if (w) {
      w.visibleMessage(`<span class='warning'>${e(w.name)}'s flight suit abruptly shuts off and they lose control!</span>`);
      if (move) for (let i = 0; i < 6 && (this.momentumX || this.momentumY); i++) {
        w.step(pick(CARDINALS));
        this.momentumDecay();
        this.adjustMomentum(0, 0, 10);
      }
      w.visibleMessage(`<span class='warning'>${e(w.name)}'s flight suit crashes into the ground!</span>`);
      if (knockdown) w.knockdown(80);
    }
    this.momentumX = this.momentumY = 0;
    this.calculateMomentumSpeed();
    if (this.flight) this.disableFlight(false);
  }
  enableFlight(forced = false) {
    const w = this.wearer;
    if (!w) return false;
    if (!forced) {
      if (this.disabled) return this.usermessage("Internal systems recalibrating. Unable to safely proceed.", "boldwarning"), false;
      if (this.suit) this.suit.shoes?.toggle(true);
      else if (!this.requiresSuit) return this.usermessage("Warning: Flightpack not linked to compatible flight-suit mount!", "boldwarning"), false;
    }
    w.traits.add(Trait.NegatesGravity);
    w.movementType |= MovementType.Flying;
    this.usermessage("ENGAGING FLIGHT ENGINES.");
    w.visibleMessage(`<font color='blue' size='2'>${e(w.name)}'s flight engines activate as they lift into the air!</font>`);
    this.flight = true;
    this.updateSlowdown();
    this.updateIcon();
    this.ionTrail?.start();
    log(LogCategory.Game, `${w.userkey} took off with a flight pack`);
    return true;
  }
  disableFlight(forced = false): boolean {
    if (forced) {
      this.loseControl(true);
      if (this.flight) this.land();
      return true;
    }
    this.calculateMomentumSpeed();
    if (this.momentumSpeed === 0) {
      this.land();
      return true;
    }
    if (this.overrideSafe) return this.disableFlight(true);
    this.usermessage("Warning: Velocity too high to safely disengage. Retry to confirm emergency shutoff.", "boldwarning");
    this.overrideSafe = true;
    this.addTimer(() => (this.overrideSafe = false), 50);
    return false;
  }
  land() {
    const w = this.wearer;
    this.momentumX = this.momentumY = 0;
    this.calculateMomentumSpeed();
    this.flight = false;
    this.boost = false;
    this.ionTrail?.stop();
    this.usermessage("DISENGAGING FLIGHT ENGINES.");
    if (w) {
      w.visibleMessage(`<font color='blue' size='2'>${e(w.name)} drops to the ground as their flight engines cut out!</font>`);
      w.traits.delete(Trait.NegatesGravity);
      w.movementType &= ~MovementType.Flying;
      // Whatever we were hovering over gets its say now (lava, chasms...)
      const t = w.getTurf();
      t?.entered(w, t);
    }
    this.updateSlowdown();
    this.updateIcon();
    this.suit?.shoes?.toggle(false);
  }
  toggleFlight() {
    if (this.flight) this.disableFlight(false);
    else this.enableFlight();
  }
  enableStabilizers() {
    if (this.requiresSuit && this.suit && !this.suit.deployedshoes) return this.usermessage("Stabilizers requires flight shoes to be attached and deployed!", "boldwarning"), false;
    this.usermessage("Activating automatic stabilization controller and enabling maneuvering assistance.");
    this.stabilizer = true;
    return true;
  }
  disableStabilizers() {
    if (this.wearer) {
      if (this.brake) this.disableAirbrake();
      this.usermessage("Deactivating stabilization controllers!", "boldwarning");
    }
    this.stabilizer = false;
  }
  activateBooster() {
    if (!this.flight) return this.usermessage("Error: Engines offline!", "boldwarning"), false;
    if (this.boostCharge < 5) return this.usermessage("Insufficient charge in boost capacitors to engage.", "boldwarning"), false;
    this.usermessage("Boosters engaged!");
    this.boost = true;
    this.updateSlowdown();
    this.updateIcon();
    return true;
  }
  deactivateBooster() {
    this.usermessage("Boosters disengaged!");
    this.boost = false;
    this.updateSlowdown();
    this.updateIcon();
  }
  enableAirbrake() {
    if (this.wearer) {
      if (!this.stabilizer && !this.enableStabilizers()) return this.usermessage("Airbrake deployment: Stabilizer Errored.", "boldwarning"), false;
      this.usermessage("Airbrakes extended!");
    }
    this.brake = true;
    this.updateSlowdown();
    return true;
  }
  disableAirbrake() {
    if (this.wearer) this.usermessage("Airbrakes retracted!", "boldwarning");
    this.brake = false;
    this.updateSlowdown();
  }
  /** allow_thrust(): flying counts as having a jetpack in space (spacemove.ts) */
  get on() {
    return this.flight;
  }
  thrust() {
    return this.flight;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.changeWearer(user instanceof Human && slot === "back" ? user : null);
    if (slot !== "back") return;
    const act = (id: string, name: string, state: string, use: () => void) => user.addAction({ id: `flightpack_${id}_${this.id}`, name, icon: "icons/mob/actions/actions_flightsuit", state, use });
    act("flight", "Toggle Flight", "flightpack_fly", () => this.toggleFlight());
    act("boost", "Toggle Boosters", "flightpack_boost", () => (this.boost ? this.deactivateBooster() : this.activateBooster()));
    act("stabilizers", "Toggle Stabilizers", "flightpack_stabilizer", () => (this.stabilizer ? this.disableStabilizers() : this.enableStabilizers()));
    act("power", "Cycle Power", "flightpack_power", () => this.cyclePower());
    act("airbrake", "Toggle Airbrake", "flightpack_airbrake", () => (this.brake ? this.disableAirbrake() : this.enableAirbrake()));
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const id of ["flight", "boost", "stabilizers", "power", "airbrake"]) user.removeAction(`flightpack_${id}_${this.id}`);
    if (this.flight) this.disableFlight(true);
    this.changeWearer(null);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    // The status readout (the original showed this on the stat panel)
    out.push(`<span class='notice'>Engines: <b>${this.flight ? "ONLINE" : "OFFLINE"}</b>. Output: <b>${this.momentumGain}</b>. Boost capacitor: <b>${Math.round((this.boostCharge / this.boostMaxcharge) * 100)}%</b>. Stabilizers: <b>${this.stabilizer ? "ON" : "OFF"}</b>. Airbrake: <b>${this.brake ? "ON" : "OFF"}</b>.</span>`);
    if (!this.assembled) out.push("<span class='warning'>It is missing parts.</span>");
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    const slots: [string, keyof FlightPack][] = [["/obj/item/stock_parts/manipulator", "partManip"], ["/obj/item/stock_parts/scanning_module", "partScan"], ["/obj/item/stock_parts/micro_laser", "partLaser"], ["/obj/item/stock_parts/matter_bin", "partBin"], ["/obj/item/stock_parts/capacitor", "partCap"]];
    const slot = slots.find(([p]) => item.isType(p));
    if (!slot) return super.attackBy(item, user);
    if (!user.transferItemTo(item, this)) return true;
    const old = this[slot[1]] as Item | null;
    old?.forceMove(this.getTurf());
    (this as unknown as Record<string, unknown>)[slot[1]] = item;
    this.usermessage(`${item.name} has been successfully installed into systems.`, "boldnotice", user);
    this.updateParts();
    return true;
  }
  override qdel() {
    SSflightpacks.packs.delete(this);
    if (this.flight) this.land();
    super.qdel();
  }
}

class FlightpackSubsystem extends Subsystem {
  name = "Flightpacks";
  /** SS_TICKER: two ticks of half a decisecond */
  override wait = 1;
  packs = new Set<FlightPack>();
  fire() {
    for (const p of this.packs) if (!p.destroyed && p.wearer) p.process();
  }
}
export const SSflightpacks = Master.add(new FlightpackSubsystem());

// ---- the shoes ----
export class FlightShoes extends Shoes {
  override type = "/obj/item/clothing/shoes/flightshoes";
  suit: FlightSuit | null = null;
  active = false;
  toggle(on: boolean) {
    if (!this.suit) return;
    this.active = on;
    this.noslip = on;
  }
}

// ---- the suit ----
export class FlightSuit extends Hardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/flightsuit";
  lockedStripDelay = 80;
  pack: FlightPack | null = null;
  shoes: FlightShoes | null = null;
  user: Human | null = null;
  deployedpack = false;
  deployedshoes = false;
  locked = false;
  maintPanel = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/clothing/suit/space/hardsuit/flightsuit/full")) {
      this.pack = world.spawn<FlightPack>("/obj/item/flightpack/full", this);
      this.pack.suit = this;
      this.shoes = world.spawn<FlightShoes>("/obj/item/clothing/shoes/flightshoes", this);
      this.shoes.suit = this;
    }
  }
  usermessage(message: string, span = "boldnotice") {
    const t = this.loc instanceof Human ? this.loc : this.user;
    t?.toChat(`<span class='${span}'>|${e(message)}</span>`);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='boldnotice'>SUIT: ${this.locked ? "LOCKED" : "UNLOCKED"}</span>`);
    out.push(`<span class='boldnotice'>FLIGHTPACK: ${this.deployedpack ? "ENGAGED" : "DISENGAGED"} FLIGHTSHOES : ${this.deployedshoes ? "ENGAGED" : "DISENGAGED"} HELMET : ${this.suittoggled ? "ENGAGED" : "DISENGAGED"}</span>`);
    out.push(`<span class='boldnotice'>Its maintainence panel is ${this.maintPanel ? "OPEN" : "CLOSED"}</span>`);
    return out;
  }
  override equipped(user: Mob, slot: string) {
    if (user instanceof Human) this.user = user;
    if (slot !== "wear_suit") {
      if (this.deployedpack) this.retractFlightpack(true);
      if (this.deployedshoes) this.retractFlightshoes(true);
      if (this.locked) this.unlockSuit(true);
    }
    super.equipped(user, slot);
    if (slot !== "wear_suit") return;
    const act = (id: string, name: string, use: () => void) => user.addAction({ id: `flightsuit_${id}_${this.id}`, name, icon: "icons/mob/actions/actions_flightsuit", state: `flightsuit_${id}`, use });
    act("lock", "Lock/Unlock Suit", () => (this.locked ? this.unlockSuit() : this.lockSuit()));
    act("pack", "Toggle Flightpack", () => (this.deployedpack ? this.retractFlightpack() : this.extendFlightpack()));
    act("shoes", "Toggle Boots", () => (this.deployedshoes ? this.retractFlightshoes() : this.extendFlightshoes()));
  }
  override dropped(user: Mob) {
    for (const id of ["lock", "pack", "shoes"]) user.removeAction(`flightsuit_${id}_${this.id}`);
    if (this.deployedpack) this.retractFlightpack(true);
    if (this.deployedshoes) this.retractFlightshoes(true);
    if (this.locked) this.unlockSuit(true);
    this.user = null;
    super.dropped(user);
  }
  /** The helmet only goes on a locked suit */
  override toggleHelmet() {
    if (!this.suittoggled && !this.locked) return this.usermessage("You must lock your suit before engaging the helmet!", "boldwarning");
    super.toggleHelmet();
  }
  lockSuit() {
    const w = this.loc;
    if (!(w instanceof Human) || w.slots.wear_suit !== this) return false;
    this.user = w;
    w.visibleMessage(`<span class='notice'>${e(w.name)}'s flight suit locks around them, powered buckles and straps automatically adjusting to their body!</span>`);
    this.playSound("sound/items/rped.ogg", 65, true);
    this.stripDelay = this.lockedStripDelay;
    this.locked = true;
    return true;
  }
  unlockSuit(forced = false) {
    if (this.user && !forced) {
      if (this.suittoggled) return this.usermessage("You must retract the helmet before unlocking your suit!", "boldwarning"), false;
      if (this.pack?.flight) return this.usermessage("You must shut off the flight-pack before unlocking your suit!", "boldwarning"), false;
      if (this.deployedpack) return this.usermessage("Your flightpack must be fully retracted first!", "boldwarning"), false;
      if (this.deployedshoes) return this.usermessage("Your flight shoes must be fully retracted first!", "boldwarning"), false;
      this.user.visibleMessage(`<span class='notice'>${e(this.user.name)}'s flight suit detaches from their body, becoming nothing more then a bulky metal skeleton.</span>`);
    }
    this.playSound("sound/items/rped.ogg", 65, true);
    this.stripDelay = Number(initial(this.type, "stripDelay") ?? 40);
    this.locked = false;
    return true;
  }
  extendFlightpack() {
    if (!this.pack) return this.usermessage("There is no attached flightpack!", "boldwarning"), false;
    if (!this.locked) return this.usermessage("You must lock your flight suit first before deploying anything!", "boldwarning"), false;
    const u = this.user;
    if (!u) return false;
    if (u.slots.back) return this.usermessage("You're already wearing something on your back!", "boldwarning"), false;
    u.equipToSlot(this.pack, "back", true);
    this.pack.itemFlags |= NODROP;
    u.visibleMessage(`<span class='notice'>A ${e(this.pack.name)} extends from ${e(u.name)}'s ${e(this.name)} and clamps to their back!</span>`);
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.deployedpack = true;
    return true;
  }
  retractFlightpack(forced = false) {
    const p = this.pack;
    if (!p) return false;
    if (p.flight && !forced) return this.usermessage("You must disable the engines before retracting the flightpack!", "boldwarning"), false;
    if (p.flight) p.disableFlight(true);
    p.itemFlags &= ~NODROP;
    const holder = p.loc;
    if (holder instanceof Human) {
      holder.unequip(p, true);
      holder.visibleMessage(`<span class='notice'>${e(holder.name)}'s ${e(p.name)} detaches from their back and retracts into their ${e(this.name)}!</span>`);
    }
    p.forceMove(this);
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.deployedpack = false;
    return true;
  }
  extendFlightshoes() {
    if (!this.shoes) return this.usermessage("Flight shoes are not installed", "boldwarning"), false;
    if (!this.locked) return this.usermessage("You must lock your flight suit first before deploying anything!", "boldwarning"), false;
    const u = this.user;
    if (!u) return false;
    if (u.slots.shoes) return this.usermessage("You're already wearing something on your feet!", "boldwarning"), false;
    u.equipToSlot(this.shoes, "shoes", true);
    this.shoes.itemFlags |= NODROP;
    u.visibleMessage(`<span class='notice'>${e(u.name)}'s ${e(this.name)} extends a pair of ${e(this.shoes.name)} over their feet!</span>`);
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    this.deployedshoes = true;
    return true;
  }
  retractFlightshoes(_forced = false) {
    const s = this.shoes;
    if (!s) return false;
    s.itemFlags &= ~NODROP;
    this.playSound("sound/mecha/mechmove03.ogg", 50, true);
    const holder = s.loc;
    if (holder instanceof Human) {
      holder.unequip(s, true);
      holder.visibleMessage(`<span class='notice'>${e(holder.name)}'s ${e(s.name)} retracts back into their ${e(this.name)}!</span>`);
    }
    s.forceMove(this);
    this.deployedshoes = false;
    return true;
  }
  /** allow_attack_hand_drop(): a locked suit stays on */
  override allowAttackHandDrop(user: Mob) {
    if (user instanceof Human && user.slots.wear_suit === this && this.locked) {
      this.usermessage("You can not take a locked hardsuit off! Unlock it first!", "boldwarning");
      return false;
    }
    return super.allowAttackHandDrop(user);
  }
  /** Prying out a part */
  private async removePart(user: Mob) {
    const t = (msg: string, span = "boldwarning") => user.toChat(`<span class='${span}'>|${e(msg)}</span>`);
    if (!this.pack && !this.shoes) return t("There is nothing inside the flightsuit to remove!");
    const part = await prompts.choose(user, "What to remove?", ["Pack", "Shoes"]);
    if (!part || this.destroyed || !user.adjacent(this)) return;
    if (part === "Pack" && this.pack) {
      if (this.pack.flight) return t("You can not pry off an active flightpack!");
      if (this.deployedpack) return t("Disengage the flightpack first!");
      this.pack.suit = null;
      this.pack.forceMove(this.getTurf());
      this.pack = null;
      t("You detach the flightpack.", "boldnotice");
    } else if (part === "Shoes" && this.shoes) {
      if (this.deployedshoes) return t("Disengage the shoes first!");
      this.shoes.suit = null;
      this.shoes.forceMove(this.getTurf());
      this.shoes = null;
      t("You detach the flight shoes.", "boldnotice");
    }
  }
  /** Servicing: off the body, unlocked, panel open */
  override attackBy(item: Item, user: Mob) {
    const t = (msg: string, span = "boldwarning") => (user.toChat(`<span class='${span}'>|${e(msg)}</span>`), true);
    if (user instanceof Human && user.slots.wear_suit === this) return t("You can not perform any service without taking the suit off!");
    if (this.locked) return t("You can not perform any service while the suit is locked!");
    if (item.isTool("screwdriver")) {
      this.maintPanel = !this.maintPanel;
      return t(`You ${this.maintPanel ? "open" : "close"} the maintenance panel.`, "boldnotice");
    }
    if (!this.maintPanel) return item.isTool("crowbar") || item instanceof FlightPack || item instanceof FlightShoes ? t("The maintenance panel is closed!") : super.attackBy(item, user);
    if (item.isTool("crowbar")) {
      void this.removePart(user);
      return true;
    }
    if (item instanceof FlightPack) {
      if (this.pack) return t(`${this.name} already has a flightpack installed!`);
      if (!item.assembled) {
        const missing = [["manipulator", item.partManip], ["capacitor", item.partCap], ["scanning module", item.partScan], ["micro-laser", item.partLaser], ["matter bin", item.partBin]].filter(([, p]) => !p).map(([n]) => n);
        return t(`The flightpack you are trying to install is not fully assembled and operational! It is missing a ${missing.join(", ")}.`);
      }
      if (!user.transferItemTo(item, this)) return true;
      this.pack = item;
      item.suit = this;
      return t("You attach and fasten the flightpack.", "boldnotice");
    }
    if (item instanceof FlightShoes) {
      if (this.shoes) return t("There are already shoes installed!");
      if (!user.transferItemTo(item, this)) return true;
      this.shoes = item;
      item.suit = this;
      return t("You attach and fasten a pair of flight shoes.", "boldnotice");
    }
    return super.attackBy(item, user);
  }
  override qdel() {
    this.pack?.qdel();
    this.shoes?.qdel();
    super.qdel();
  }
}

/** The flight helmet: brighter lamp and a built-in security and medical HUD */
export class FlightHelmet extends HardsuitHelmet {
  override type = "/obj/item/clothing/head/helmet/space/hardsuit/flightsuit";
  datahuds = [HudType.Security, HudType.Medical, HudType.DiagnosticBasic];
  /** How far the smart zoom sees */
  zoomRange = 12;
  zoom = false;
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.addAction({ id: `flightsuit_zoom_${this.id}`, name: "Helmet Smart Zoom", icon: "icons/mob/actions/actions_flightsuit", state: "flightsuit_zoom", use: () => this.toggleZoom(user) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`flightsuit_zoom_${this.id}`);
    if (this.zoom) this.toggleZoom(user, true);
  }
  toggleZoom(user: Mob, forceOff = false) {
    this.zoom = !this.zoom && !forceOff;
    user.client?.setViewRange(this.zoom ? this.zoomRange : VIEW_HALF_W);
    user.toChat(`<span class='boldnotice'>${this.zoom ? "Enabling smart zooming image enhancement!" : "Disabling smart zooming image enhancement..."}</span>`);
  }
}

registerType("/obj/item/flightpack", FlightPack);
registerType("/obj/item/clothing/shoes/flightshoes", FlightShoes);
registerType("/obj/item/clothing/suit/space/hardsuit/flightsuit", FlightSuit);
registerType("/obj/item/clothing/head/helmet/space/hardsuit/flightsuit", FlightHelmet);

// human/Bump(): get_flightpack() is the carbon's back slot
world.events.on("humanBump", (h: Human, A: Atom, crashdir: number) => {
  const FP = h.slots.back;
  if (FP instanceof FlightPack) FP.flightImpact(A, crashdir);
});
