// Light fixtures, their construction frames, and the light switch. Ported from modules/power/lighting.dm and
// game/machinery/lightswitch.dm. The tube and bulb items are in items/light_bulbs.ts.
//
// A fixture is on while its area has lighting power and the light switch is on. Each light adds a static load of
// 20 W per unit of brightness to its area's lighting channel. Switching a light on wears the tube, which may burn
// out. A fixture with a small emergency cell glows red when the power goes, until the cell runs flat.
import { TimerFlag } from "../../engine/datum";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Area } from "../../engine/area";
import { POWER_LIGHT, POWER_STATIC_LIGHT } from "../../engine/area";
import { escapeHtml, type Atom } from "../../engine/atom";
import { TESLA_MACHINE_EXPLOSIVE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { Machinery, BROKEN, NOPOWER, IDLE_POWER_USE, ACTIVE_POWER_USE } from "./machinery";
import { NODECONSTRUCT_1 } from "./construction";
import { PROCESS_KILL } from "../../controllers/master";
import { SSmachines } from "../../controllers/subsystems";
import { Structure } from "../objects/structures";
import { isEthereal, etherealStomach } from "../mobs/ethereal_charge";
import { Human } from "../mobs/human";
import { doSparks } from "../effects/effects";
import { explosion } from "../explosion";
import { electrocuteMob } from "../power/power";
import { Cell } from "../power/cell";
import { prob, rand } from "../util";

/** How much power an emergency light uses per tick */
const LIGHT_EMERGENCY_POWER_USE = 0.2;

// Status values shared between fixtures and light items
export const LIGHT_OK = 0;
export const LIGHT_EMPTY = 1;
export const LIGHT_BROKEN = 2;
export const LIGHT_BURNED = 3;

const BROKEN_SPARKS_MIN = 300;
const BROKEN_SPARKS_MAX = 900;
const CONDUCT_1 = 1 << 5;
const ABOVE_LIGHTING_PLANE = 16;

const e = escapeHtml;

/** /obj/structure/light_construct: a fixture frame on a wall, built up in stages */
export class LightConstruct extends Structure {
  override type = "/obj/structure/light_construct";
  override anchored = true;
  override maxIntegrity = 200;
  stage = 1;
  fixtureType = "tube";
  sheetsRefunded = 2;
  cell: Cell | null = null;
  cellConnectors = true;
  /** Initialize(mapload, ndir, building) */
  building = false;

  override initialize() {
    super.initialize();
    if (!this.armor) this.armor = { melee: 50, bullet: 10, laser: 10, energy: 0, bomb: 0, bio: 0, rad: 0, fire: 80, acid: 50 };
  }

  override destroy() {
    this.cell?.qdel();
    this.cell = null;
    super.destroy();
  }

  override getCell() {
    return this.cell;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stage === 1) l.push("It's an empty frame.");
    else if (this.stage === 2) l.push("It's wired.");
    else if (this.stage === 3) l.push("The casing is closed.");
    if (this.cellConnectors) l.push(this.cell ? `You see ${e(this.cell.name)} inside the casing.` : "The casing has no power cell for backup power.");
    else l.push("<span class='danger'>This casing doesn't support power cells for backup power.</span>");
    return l;
  }

  override attackHand(user: Mob) {
    if (!this.cell) return false;
    user.visibleMessage(`${e(user.name)} removes ${e(this.cell.name)} from ${e(this.name)}!`, `<span class='notice'>You remove ${e(this.cell.name)}.</span>`);
    const C = this.cell;
    this.cell = null;
    C.forceMove(this.getTurf());
    user.putInHands(C);
    C.updateIcon();
    return true;
  }

  override attackTk(user: Mob) {
    const C = this.cell;
    if (!C) return;
    user.toChat(`<span class='notice'>You telekinetically remove ${e(C.name)}.</span>`);
    this.cell = null;
    C.forceMove(this.getTurf());
    C.attackTk(user);
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (W instanceof Cell) {
      if (!this.cellConnectors) {
        user.toChat(`<span class='warning'>This ${e(this.name)} can't support a power cell!</span>`);
        return true;
      }
      if (W.itemFlags & (1 << 1)) {
        user.toChat(`<span class='warning'>${e(W.name)} is stuck to your hand!</span>`);
        return true;
      }
      if (this.cell) user.toChat("<span class='warning'>There is a power cell already installed!</span>");
      else if (user.unequip(W) !== null || !user.holds(W)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} hooks up ${e(W.name)} to ${e(this.name)}.</span>`, `<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
        this.playSound("sound/machines/click.ogg", 50, true);
        W.forceMove(this);
        this.cell = W;
      }
      return true;
    }
    if (this.stage === 1) {
      if (W.isTool("wrench")) {
        if (this.cell) {
          user.toChat("<span class='warning'>You have to remove the cell first!</span>");
          return true;
        }
        user.toChat(`<span class='notice'>You begin deconstructing ${e(this.name)}...</span>`);
        if (await W.useTool(this, user, 30, 50)) {
          const metal = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/sheet/metal", this.getTurf());
          metal.amount = this.sheetsRefunded;
          metal.updateIcon();
          user.visibleMessage(`${e(user.name)} deconstructs ${e(this.name)}.`, `<span class='notice'>You deconstruct ${e(this.name)}.</span>`, "<span class='italics'>You hear a ratchet.</span>");
          this.playSound("sound/items/deconstruct.ogg", 75, true);
          this.qdel();
        }
        return true;
      }
      if (W.isType("/obj/item/stack/cable_coil")) {
        if ((W as Item & { use(n: number): boolean }).use(1)) {
          this.iconState = `${this.fixtureType}-construct-stage2`;
          this.stage = 2;
          user.visibleMessage(`${e(user.name)} adds wires to ${e(this.name)}.`, `<span class='notice'>You add wires to ${e(this.name)}.</span>`);
        } else user.toChat(`<span class='warning'>You need one length of cable to wire ${e(this.name)}!</span>`);
        return true;
      }
    } else if (this.stage === 2) {
      if (W.isTool("wrench")) {
        user.toChat("<span class='warning'>You have to remove the wires first!</span>");
        return true;
      }
      if (W.isTool("wirecutter")) {
        this.stage = 1;
        this.iconState = `${this.fixtureType}-construct-stage1`;
        const coil = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/cable_coil", this.getTurf());
        coil.amount = 1;
        coil.updateIcon();
        user.visibleMessage(`${e(user.name)} removes the wiring from ${e(this.name)}.`, `<span class='notice'>You remove the wiring from ${e(this.name)}.</span>`, "<span class='italics'>You hear clicking.</span>");
        W.playToolSound(this, 100);
        return true;
      }
      if (W.isTool("screwdriver")) {
        user.visibleMessage(`${e(user.name)} closes ${e(this.name)}'s casing.`, `<span class='notice'>You close ${e(this.name)}'s casing.</span>`, "<span class='italics'>You hear screwing.</span>");
        W.playToolSound(this, 75);
        const newlight = world.spawn<Light>(this.fixtureType === "bulb" ? "/obj/machinery/light/small/built" : "/obj/machinery/light/built", this.getTurf(), { dir: this.dir });
        newlight.dir = this.dir;
        if (this.cell) {
          newlight.cell = this.cell;
          this.cell.forceMove(newlight);
          this.cell = null;
        }
        this.qdel();
        return true;
      }
    }
    return super.attackBy(W, user, params);
  }

  override blobAct(B: { loc: unknown } | null) {
    if (B && B.loc === this.loc) this.qdel();
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const metal = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/sheet/metal", this.getTurf());
      metal.amount = this.sheetsRefunded;
      metal.updateIcon();
    }
    this.qdel();
  }
}

/** /obj/machinery/light: the standard tube fixture */
export class Light extends Machinery {
  override type = "/obj/machinery/light";
  overlayicon = "icons/obj/lighting_overlay.dmi";
  /** Base description and icon_state */
  baseState = "tube";
  override maxIntegrity = 100;
  override usePower = ACTIVE_POWER_USE;
  override idlePowerUsage = 2;
  override activePowerUsage = 20;
  /** LIGHT: lights are counted through their area */
  override powerChannel = 2;
  on = false;
  onGs = false;
  staticPowerUsed = 0;
  /** Luminosity when on, also used in the power calculation */
  brightness = 8;
  /** The alpha of the light source */
  bulbPower = 1;
  bulbColour = "#FFFFFF";
  status = LIGHT_OK;
  flickering = false;
  /** The kind of light item it takes */
  lightType = "/obj/item/light/tube";
  fitting = "tube";
  /** How often it has been switched on; the chance of burning out grows with it */
  switchcount = 0;
  /** Set when rigged to explode */
  rigged = false;
  cell: Cell | null = null;
  /** The fixture comes with a very weak cell at roundstart */
  startWithCell = true;
  nightshiftEnabled = false;
  nightshiftAllowed = true;
  nightshiftBrightness = 8;
  nightshiftLightPower = 0.45;
  nightshiftLightColor = "#FFDDCC";
  /** The light is running on its emergency cell */
  emergencyMode = false;
  /** This light can never go into emergency mode */
  noEmergency = false;
  /** no_emergency as the light was created, which the APC's emergency lighting toggle leaves alone */
  initialNoEmergency = false;
  bulbEmergencyBrightnessMul = 0.25;
  bulbEmergencyColour = "#FF3232";
  bulbEmergencyPowMul = 0.75;
  bulbEmergencyPowMin = 0.5;

  override initialize() {
    super.initialize();
    this.initialNoEmergency = this.noEmergency;
    // Sync up night shift lighting for player-made lights
    if (!world.mapload) {
      const apc = this.getTurf()?.area.apc as { nightshiftLights?: boolean } | null | undefined;
      this.nightshiftEnabled = !!apc?.nightshiftLights;
    }
    if (this.startWithCell && !this.noEmergency) {
      this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/emergency_light", null);
      this.cell.loc = this;
    }
    // /built fixtures start empty
    if (this.type.endsWith("/built")) {
      this.status = LIGHT_EMPTY;
      void this.update(false);
    }
    this.addTimer(() => {
      if (this.fitting === "tube") {
        this.brightness = 8;
        if (prob(2)) this.breakLightTube(true);
      } else if (this.fitting === "bulb") {
        this.brightness = 4;
        if (prob(5)) this.breakLightTube(true);
      }
      this.addTimer(() => void this.update(false), 1);
    }, 2);
  }

  override destroy() {
    this.on = false;
    this.cell?.qdel();
    this.cell = null;
    super.destroy();
  }

  override updateIconState() {
    switch (this.status) {
      case LIGHT_OK: {
        const A = this.getTurf()?.area;
        this.iconState = this.emergencyMode || A?.fireAlarm ? `${this.baseState}_emergency` : this.baseState;
        break;
      }
      case LIGHT_EMPTY:
        this.iconState = `${this.baseState}-empty`;
        break;
      case LIGHT_BURNED:
        this.iconState = `${this.baseState}-burned`;
        break;
      case LIGHT_BROKEN:
        this.iconState = `${this.baseState}-broken`;
        break;
    }
  }

  override buildOverlays() {
    const A = this.getTurf()?.area;
    if (this.status !== LIGHT_OK || this.emergencyMode || A?.fireAlarm || !this.on) return [];
    return [{ icon: this.overlayicon, state: this.baseState, layer: 0.1, plane: ABOVE_LIGHTING_PLANE, alpha: Math.max(30, Math.min(200, this.lightPower * 250)) }];
  }

  /** set_light() */
  setLight(range: number, power?: number, color?: string) {
    this.lightRange = range;
    if (power !== undefined) this.lightPower = power;
    if (color !== undefined) this.lightColor = color;
  }

  /** update(): the light's state and luminosity follow its status and the area */
  update(trigger = true) {
    if (this.status === LIGHT_BROKEN || this.status === LIGHT_BURNED || this.status === LIGHT_EMPTY) this.on = false;
    this.emergencyMode = false;
    if (this.on) {
      let BR = this.brightness;
      let PO = this.bulbPower;
      let CO = this.bulbColour;
      if (this.color) CO = this.color;
      const A = this.getTurf()?.area;
      if (A?.fireAlarm) CO = this.bulbEmergencyColour;
      else if (this.nightshiftEnabled) {
        BR = this.nightshiftBrightness;
        PO = this.nightshiftLightPower;
        if (!this.color) CO = this.nightshiftLightColor;
      }
      const matching = this.lightRange > 0 && BR === this.lightRange && PO === this.lightPower && CO === this.lightColor;
      if (!matching) {
        this.switchcount++;
        if (this.rigged) {
          if (this.status === LIGHT_OK && trigger) this.explode();
        } else if (prob(Math.min(60, (this.switchcount ^ 2) * 0.01))) {
          if (trigger) this.burnOut();
        } else {
          this.usePower = ACTIVE_POWER_USE;
          this.setLight(BR, PO, CO);
        }
      }
    } else if (this.hasEmergencyPower(LIGHT_EMERGENCY_POWER_USE) && !this.turnedOff()) {
      this.usePower = IDLE_POWER_USE;
      this.emergencyMode = true;
      SSmachines.processing.add(this);
    } else {
      this.usePower = IDLE_POWER_USE;
      this.setLight(0);
    }
    this.updateIcon();
    this.activePowerUsage = this.brightness * 10;
    if (this.on !== this.onGs) {
      this.onGs = this.on;
      const A = this.getTurf()?.area;
      if (this.on) {
        // 20 W per unit of luminosity
        this.staticPowerUsed = this.brightness * 20;
        A?.addStaticPower(this.staticPowerUsed, POWER_STATIC_LIGHT);
      } else A?.addStaticPower(-this.staticPowerUsed, POWER_STATIC_LIGHT);
    }
    this.brokenSparks(true);
  }

  /** broken_sparks(): a broken fixture with power sparks now and then */
  brokenSparks(startOnly = false) {
    if (this.status !== LIGHT_BROKEN || !this.hasPower()) return;
    if (!startOnly) doSparks(3, true, this);
    this.addTimer(() => this.brokenSparks(), rand(BROKEN_SPARKS_MIN, BROKEN_SPARKS_MAX), TimerFlag.Unique | TimerFlag.NoHashWait, "brokenSparks");
  }

  override process() {
    if (!this.cell) return PROCESS_KILL;
    if (this.hasPower()) {
      if (this.cell.charge === this.cell.maxcharge) return PROCESS_KILL;
      // Recharge the emergency cell while it isn't in use
      this.cell.charge = Math.min(this.cell.maxcharge, this.cell.charge + LIGHT_EMERGENCY_POWER_USE);
    }
    // Out of emergency power: leave emergency mode and go back to the normal colour
    if (this.emergencyMode && !this.useEmergencyPower(LIGHT_EMERGENCY_POWER_USE)) this.update(false);
    return undefined;
  }

  /** burn_out() */
  burnOut() {
    if (this.status !== LIGHT_OK) return;
    this.status = LIGHT_BURNED;
    this.iconState = `${this.baseState}-burned`;
    this.on = false;
    this.setLight(0);
  }

  /** seton(): switch on, unless broken, burned out or empty */
  seton(s: boolean) {
    this.on = s && this.status === LIGHT_OK;
    this.update();
  }

  override getCell() {
    return this.cell;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    switch (this.status) {
      case LIGHT_OK:
        l.push(`It is turned ${this.on ? "on" : "off"}.`);
        break;
      case LIGHT_EMPTY:
        l.push(`The ${this.fitting} has been removed.`);
        break;
      case LIGHT_BURNED:
        l.push(`The ${this.fitting} is burnt out.`);
        break;
      case LIGHT_BROKEN:
        l.push(`The ${this.fitting} has been smashed.`);
        break;
    }
    if (this.cell) l.push(`Its backup power charge meter reads ${Math.round((this.cell.charge / this.cell.maxcharge) * 1000) / 10}%.`);
    return l;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // The light replacer
    if (W.isType("/obj/item/lightreplacer")) {
      (W as Item & { replaceLight(l: Light, u: Mob): void }).replaceLight(this, user);
      return true;
    }
    // Inserting a tube or bulb
    if (W.isType("/obj/item/light")) {
      if (this.status === LIGHT_OK) {
        user.toChat(`<span class='warning'>There is a ${this.fitting} already inserted!</span>`);
        return true;
      }
      const L = W as Item & { status: number; switchcount: number; rigged: boolean; brightness: number };
      if (!L.isType(this.lightType)) {
        user.toChat(`<span class='warning'>This type of light requires a ${this.fitting}!</span>`);
        return true;
      }
      if (user.holds(L) && user.unequip(L) === null && user.holds(L)) return true;
      if (this.status !== LIGHT_EMPTY) {
        this.dropLightTube(user);
        user.toChat(`<span class='notice'>You replace ${e(L.name)}.</span>`);
      } else user.toChat(`<span class='notice'>You insert ${e(L.name)}.</span>`);
      this.status = L.status;
      this.switchcount = L.switchcount;
      this.rigged = L.rigged;
      this.brightness = L.brightness;
      this.on = this.hasPower();
      this.update();
      L.qdel();
      if (this.on && this.rigged) this.explode();
      return true;
    }
    // Sticking something into the empty socket
    if (this.status === LIGHT_EMPTY) {
      if (W.isTool("screwdriver")) {
        W.playToolSound(this, 75);
        user.visibleMessage(`${e(user.name)} opens ${e(this.name)}'s casing.`, `<span class='notice'>You open ${e(this.name)}'s casing.</span>`, "<span class='italics'>You hear a noise.</span>");
        this.deconstruct();
        return true;
      }
      user.toChat(`<span class='userdanger'>You stick ${e(W.name)} into the light socket!</span>`);
      if (this.hasPower() && W.flags1 & CONDUCT_1) {
        doSparks(3, true, this);
        if (prob(75)) electrocuteMob(user, this.getTurf()?.area ?? null, this, 0.7 + Math.random() * 0.3, true);
      }
      return true;
    }
    const r = super.attackBy(W, user, params);
    // attacked_by(): hitting a broken or empty fixture that's live with something conductive
    if (r === true && (this.status === LIGHT_BROKEN || this.status === LIGHT_EMPTY) && this.on && W.flags1 & CONDUCT_1 && prob(12)) electrocuteMob(user, this.getTurf()?.area ?? null, this, 0.3, true);
    return r;
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const curStage = disassembled ? 2 : 1;
      const newlight = world.spawn<LightConstruct>(this.fitting === "bulb" ? "/obj/structure/light_construct/small" : "/obj/structure/light_construct", this.getTurf());
      newlight.iconState = `${this.fitting}-construct-stage${curStage}`;
      newlight.dir = this.dir;
      newlight.stage = curStage;
      if (!disassembled) {
        newlight.objIntegrity = newlight.maxIntegrity * 0.5;
        if (this.status !== LIGHT_BROKEN) this.breakLightTube();
        if (this.status !== LIGHT_EMPTY) this.dropLightTube();
        const coil = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/cable_coil", this.getTurf());
        coil.amount = 1;
        coil.updateIcon();
      }
      if (this.cell) {
        newlight.cell = this.cell;
        this.cell.forceMove(newlight);
        this.cell = null;
      }
    }
    this.qdel();
  }

  /** take_damage(): a hard enough knock breaks the tube */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true): number {
    const dealt = super.takeDamage(amount, damageType, flag, sound);
    if (dealt && !this.destroyed && prob(amount * 5)) this.breakLightTube();
    return dealt;
  }

  override playAttackSound(_amount: number, damageType: "brute" | "burn") {
    if (damageType === "brute") {
      if (this.status === LIGHT_EMPTY) this.playSound("sound/weapons/smash.ogg", 50, true);
      else if (this.status === LIGHT_BROKEN) this.playSound("sound/effects/hit_on_shattered_glass.ogg", 90, true);
      else this.playSound("sound/effects/glasshit.ogg", 90, true);
    } else this.playSound("sound/items/welder.ogg", 100, true);
  }

  /** turned_off(): powered, but switched off (or flickering); emergency power stays off */
  turnedOff() {
    const A = this.getTurf()?.area;
    return (!!A && !A.lightswitch && A.powerLight) || this.flickering;
  }

  /** has_power(): the area has lighting power and the switch is on */
  hasPower() {
    const A = this.getTurf()?.area;
    return !!A && A.lightswitch && A.powerLight;
  }

  /** has_emergency_power(): optionally, at least a given amount */
  hasEmergencyPower(pwr?: number) {
    if (this.noEmergency || !this.cell) return false;
    if (pwr ? this.cell.charge >= pwr : this.cell.charge) return this.status === LIGHT_OK;
    return false;
  }

  /** use_emergency_power(): draw from the emergency cell and glow dim red */
  useEmergencyPower(pwr = LIGHT_EMERGENCY_POWER_USE) {
    if (!this.hasEmergencyPower(pwr)) return false;
    const cell = this.cell!;
    // It's meant to handle 120 W
    if (cell.charge > 300) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} short-circuits from too powerful of a power cell!</span>`);
      this.burnOut();
      return false;
    }
    cell.use(pwr);
    this.setLight(this.brightness * this.bulbEmergencyBrightnessMul, Math.max(this.bulbEmergencyPowMin, this.bulbEmergencyPowMul * (cell.charge / cell.maxcharge)), this.bulbEmergencyColour);
    return true;
  }

  /** flicker() */
  async flicker(amount = rand(10, 20)) {
    if (this.flickering) return;
    this.flickering = true;
    if (this.on && this.status === LIGHT_OK) {
      for (let i = 0; i < amount; i++) {
        if (this.status !== LIGHT_OK) break;
        this.on = !this.on;
        this.update(false);
        await new Promise((r) => setTimeout(r, rand(5, 15) * 100));
        if (this.destroyed) return;
      }
      this.on = this.status === LIGHT_OK;
      this.update(false);
    }
    this.flickering = false;
  }

  /** attack_ai(): toggle the fixture's emergency lighting */
  override attackAI(user: Mob) {
    this.noEmergency = !this.noEmergency;
    user.toChat(`<span class='notice'>Emergency lights for this fixture have been ${this.noEmergency ? "disabled" : "enabled"}.</span>`);
    this.update(false);
    return true;
  }

  /** attack_hand(): take the tube or bulb out. A lit one burns unprotected hands */
  override attackHand(user: Mob) {
    user.changeNextMove(8);
    if (this.status === LIGHT_EMPTY) {
      user.toChat(`There is no ${this.fitting} in this light.`);
      return true;
    }
    if (this.on) {
      let prot = false;
      if (user instanceof Human) {
        if (isEthereal(user)) {
          user.toChat(`<span class='notice'>You start channeling some power through the ${this.fitting} into your body.</span>`);
          void user.doAfter(50, this).then((ok) => {
            if (!ok) return;
            const s = etherealStomach(user);
            if (s) {
              user.toChat(`<span class='notice'>You receive some charge from the ${this.fitting}.</span>`);
              s.adjustCharge(5);
            } else user.toChat(`<span class='warning'>You can't receive charge from the ${this.fitting}!</span>`);
          });
          return true;
        }
        const G = user.slots.gloves as (Item & { maxHeatProtectionTemperature?: number }) | null;
        if (G?.maxHeatProtectionTemperature) prot = G.maxHeatProtectionTemperature > 360;
      } else prot = true;
      if (prot || (user as Human).hasTrait?.(Trait.ResistHeat) || (user as Human).hasTrait?.(Trait.ResistHeatHands)) user.toChat(`<span class='notice'>You remove the light ${this.fitting}.</span>`);
      else if (user instanceof Human && hasTelekinesis(user)) user.toChat(`<span class='notice'>You telekinetically remove the light ${this.fitting}.</span>`);
      else {
        user.toChat(`<span class='warning'>You try to remove the light ${this.fitting}, but you burn your hand on it!</span>`);
        // 5 burn to the hand's arm
        (user as Human).applyDamage(5, "burn", user.activeHand % 2 === 1 ? "r_arm" : "l_arm");
        return true;
      }
    } else user.toChat(`<span class='notice'>You remove the light ${this.fitting}.</span>`);
    // Create a tube or bulb and put it in the user's hand
    this.dropLightTube(user);
    return true;
  }

  override attackTk(user: Mob) {
    if (this.status === LIGHT_EMPTY) return user.toChat(`There is no ${this.fitting} in this light.`);
    user.toChat(`<span class='notice'>You telekinetically remove the light ${this.fitting}.</span>`);
    this.dropLightTube().attackTk(user);
  }

  /** drop_light_tube(): the item comes out with the fixture's state */
  dropLightTube(user: Mob | null = null) {
    const L = world.spawn<Item & { status: number; rigged: boolean; brightness: number; switchcount: number; update(): void }>(this.lightType, this.getTurf());
    L.status = this.status;
    L.rigged = this.rigged;
    L.brightness = this.brightness;
    // The item takes the switch count, and the fixture starts again
    L.switchcount = this.switchcount;
    this.switchcount = 0;
    L.update();
    if (user) user.putInActiveHand(L);
    this.status = LIGHT_EMPTY;
    this.update();
    return L;
  }

  /** break_light_tube(): break it, with sparks if it was on */
  breakLightTube(skipSoundAndSparks = false) {
    if (this.status === LIGHT_EMPTY || this.status === LIGHT_BROKEN) return;
    if (!skipSoundAndSparks) {
      if (this.status === LIGHT_OK || this.status === LIGHT_BURNED) this.playSound("sound/effects/glasshit.ogg", 75, true);
      if (this.on) doSparks(3, true, this);
    }
    this.status = LIGHT_BROKEN;
    this.update();
  }

  /** fix() */
  fix() {
    if (this.status === LIGHT_OK) return;
    this.status = LIGHT_OK;
    this.brightness = Number(initial(this.type, "brightness") ?? 8);
    this.on = true;
    this.update();
  }

  /** tesla_act(): explosive tesla zaps blow it */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    if (teslaFlags & TESLA_MACHINE_EXPLOSIVE) {
      explosion(this, 0, 0, 0, null, false, false, 5);
      this.qdel();
    } else super.teslaAct(power, teslaFlags, shockedTargets);
  }

  /** power_change(): called when the area's power changes */
  override powerChange() {
    const A = this.getTurf()?.area;
    if (!A) return;
    this.seton(A.lightswitch && A.powerLight);
  }

  /** temperature_expose(): 0% below 400C, certain above 500C */
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (prob(Math.max(0, exposedTemperature - 673))) this.breakLightTube();
  }

  /** explode(): break first as a warning */
  async explode() {
    const T = this.getTurf();
    this.breakLightTube();
    await new Promise((r) => setTimeout(r, 200));
    explosion(T, 0, 0, 2, 2);
    await new Promise((r) => setTimeout(r, 100));
    this.qdel();
  }
}

function hasTelekinesis(H: Human) {
  const out = { tk: false };
  world.events.emit("hasTelekinesis", H, out);
  return out.tk;
}

/** /obj/machinery/light_switch: can be one of several per area */
export class LightSwitch extends Machinery {
  override type = "/obj/machinery/light_switch";
  /** The area it controls: its own, unless the map names another (a path) */
  area: Area | string | null = null;

  override initialize() {
    super.initialize();
    if (typeof this.area === "string") this.area = [...world.areas.values()].find((A) => A.type === this.area) ?? null;
    if (!this.area) this.area = this.getTurf()?.area ?? null;
    if (!this.name && this.area) this.name = `light switch (${(this.area as Area).name})`;
    this.updateIcon();
  }

  private get A(): Area | null {
    return typeof this.area === "string" ? null : this.area;
  }

  override updateIconState() {
    if (this.stat & NOPOWER) this.iconState = "light-p";
    else this.iconState = this.A?.lightswitch ? "light1" : "light0";
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It is ${this.A?.lightswitch ? "on" : "off"}.`);
    return l;
  }

  /** interact(): flip the area's lights */
  override attackHand(_user: Mob) {
    const A = this.A;
    if (!A) return false;
    A.lightswitch = !A.lightswitch;
    for (const T of A.turfs) for (const L of T.contents) if (L instanceof LightSwitch) L.updateIcon();
    A.powerChange();
    return true;
  }

  override attackAI(user: Mob) {
    return this.attackHand(user);
  }

  override powerChange() {
    if (this.A === this.getTurf()?.area) {
      if (this.powered(POWER_LIGHT)) this.stat &= ~NOPOWER;
      else this.stat |= NOPOWER;
      this.updateIcon();
    }
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (BROKEN | NOPOWER))) this.powerChange();
  }
}

registerType("/obj/structure/light_construct", LightConstruct);
registerType("/obj/machinery/light", Light);
registerType("/obj/machinery/light_switch", LightSwitch);

// set_fire_alarm_effect() / unset_fire_alarm_effects(): every light in the area updates
world.events.on("areaFireChanged", (area: Area) => {
  for (const T of area.turfs) for (const L of T.contents) if (L instanceof Light) L.update();
});
