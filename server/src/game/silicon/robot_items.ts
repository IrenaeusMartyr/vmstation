// Cyborg spec items (items/robot/robot_items.dm): the electrically-charged arm, the hugging module and its four
// strengths, the power connector drawing from machines and cells or charging them, the peacekeeper's harm alarm,
// the treat fabricator with its lollipops, gumballs and ice cream, the vision modules' HUDs, and the projectiles
// the fabricator fires. The dampening projector is in items/projectile_dampener.ts
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { EMAGGED } from "../../engine/obj";
import { Living, EffectType } from "../mobs/living";
import type { Cyborg } from "../mobs/silicon";
import { Cell } from "../power/cell";
import { BROKEN, NOPOWER, type Machinery } from "../machinery/machinery";
import { EnergyGun, type Projectile } from "../combat/weapons";
import { ReusableProjectile } from "../mining/dwarf_industry";
import { log, LogCategory, logCombat } from "../../log";
import { keyName, areaCoord } from "../investigate";
import { pTheir, pThem, randomRgb } from "../util";
import type { Lollipop } from "../kitchen/candy";

const e = escapeHtml;
const isCyborg = (m: Mob | null): m is Cyborg => !!m?.isType("/mob/living/silicon/robot");

/** /obj/item/borg/stun: a prod that paralyzes, paid for from the cyborg's cell */
export class BorgStun extends Item {
  override type = "/obj/item/borg/stun";
  chargeCost = 30;
  override attack(M: Mob, user: Mob) {
    if (M.isType("/mob/living/carbon/human") && (M as Living).checkShields(this, 0, `${M.name}'s ${this.name}`, "melee")) {
      M.playSound("sound/weapons/genhit.ogg", 50, true);
      return false;
    }
    if (isCyborg(user) && !user.cell?.use(this.chargeCost)) return undefined;
    user.doAttackAnimation(M);
    if (!(M instanceof Living)) return undefined;
    M.paralyze(10000);
    M.applyEffect(5, EffectType.Stutter);
    M.visibleMessage(`<span class='danger'>${e(user.name)} has prodded ${e(M.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} has prodded you with ${e(this.name)}!</span>`);
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    logCombat(user, M, "stunned", this.name, `(INTENT: ${user.intent.toUpperCase()})`);
    return undefined;
  }
}

/** The hugging module's strengths */
export enum HugMode {
  Hugs = 0,
  Hug = 1,
  Shock = 2,
  Crush = 3,
}

/** /obj/item/borg/cyborghug: hugs, firmer hugs, and when emagged (peacekeepers only) shocks and crushing */
export class CyborgHug extends Item {
  override type = "/obj/item/borg/cyborghug";
  mode = HugMode.Hugs;
  ccooldown = 0;
  scooldown = 0;
  /** Can it be a stunarm when emagged. Only PK borgs get this by default. */
  shockallowed = false;
  boop = false;

  override attackSelf(user: Mob) {
    if (isCyborg(user)) {
      if (user.emagged && this.shockallowed) {
        if (this.mode < HugMode.Crush) this.mode++;
        else this.mode = HugMode.Hugs;
      } else if (this.mode < HugMode.Hug) this.mode++;
      else this.mode = HugMode.Hugs;
    }
    switch (this.mode) {
      case HugMode.Hugs:
        user.toChat("Power reset. Hugs!");
        break;
      case HugMode.Hug:
        user.toChat("Power increased!");
        break;
      case HugMode.Shock:
        user.toChat("BZZT. Electrifying arms...");
        break;
      case HugMode.Crush:
        user.toChat("ERROR: ARM ACTUATORS OVERLOADED.");
        break;
    }
  }

  override attack(M: Mob, user: Mob) {
    if (M === user || !(M instanceof Living)) return undefined;
    const them = M.isType("/mob/living/carbon/human") ? pThem(M) : "it";
    const human = M.isType("/mob/living/carbon/human");
    switch (this.mode) {
      case HugMode.Hugs:
        if (M.health < 0) break;
        if (user.zoneSelected === "head") {
          user.visibleMessage(`<span class='notice'>${e(user.name)} playfully boops ${e(M.name)} on the head!</span>`, `<span class='notice'>You playfully boop ${e(M.name)} on the head!</span>`);
          user.doAttackAnimation(M, null, "boop");
          this.playSound("sound/weapons/tap.ogg", 50, true, -1);
        } else if (human) {
          if ((user as Living).lying) user.visibleMessage(`<span class='notice'>${e(user.name)} shakes ${e(M.name)} trying to get ${them} up!</span>`, `<span class='notice'>You shake ${e(M.name)} trying to get ${them} up!</span>`);
          else user.visibleMessage(`<span class='notice'>${e(user.name)} hugs ${e(M.name)} to make ${them} feel better!</span>`, `<span class='notice'>You hug ${e(M.name)} to make ${them} feel better!</span>`);
          if (M.resting) M.setResting(false, true);
        } else user.visibleMessage(`<span class='notice'>${e(user.name)} pets ${e(M.name)}!</span>`, `<span class='notice'>You pet ${e(M.name)}!</span>`);
        this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        break;
      case HugMode.Hug:
        if (M.health < 0) break;
        if (human) {
          if (M.lying) user.visibleMessage(`<span class='notice'>${e(user.name)} shakes ${e(M.name)} trying to get ${them} up!</span>`, `<span class='notice'>You shake ${e(M.name)} trying to get ${them} up!</span>`);
          else if (user.zoneSelected === "head") {
            user.visibleMessage(`<span class='warning'>${e(user.name)} bops ${e(M.name)} on the head!</span>`, `<span class='warning'>You bop ${e(M.name)} on the head!</span>`);
            user.doAttackAnimation(M, null, "punch");
          } else user.visibleMessage(`<span class='warning'>${e(user.name)} hugs ${e(M.name)} in a firm bear-hug! ${e(M.name)} looks uncomfortable...</span>`, `<span class='warning'>You hug ${e(M.name)} firmly to make ${them} feel better! ${e(M.name)} looks uncomfortable...</span>`);
          if (M.resting) M.setResting(false, true);
        } else user.visibleMessage(`<span class='warning'>${e(user.name)} bops ${e(M.name)} on the head!</span>`, `<span class='warning'>You bop ${e(M.name)} on the head!</span>`);
        this.playSound("sound/weapons/tap.ogg", 50, true, -1);
        break;
      case HugMode.Shock:
        if (this.scooldown >= world.time || M.health < 0) break;
        if (human || M.isType("/mob/living/carbon/monkey")) {
          M.electrocuteAct(5, user.name, 1, true);
          user.visibleMessage(`<span class='userdanger'>${e(user.name)} electrocutes ${e(M.name)} with ${pTheir(user)} touch!</span>`, `<span class='danger'>You electrocute ${e(M.name)} with your touch!</span>`);
          M.updateMobility();
        } else if (!isCyborg(M)) {
          M.adjustFireLoss(10);
          user.visibleMessage(`<span class='userdanger'>${e(user.name)} shocks ${e(M.name)}!</span>`, `<span class='danger'>You shock ${e(M.name)}!</span>`);
        } else user.visibleMessage(`<span class='userdanger'>${e(user.name)} shocks ${e(M.name)}. It does not seem to have an effect</span>`, `<span class='danger'>You shock ${e(M.name)} to no effect.</span>`);
        this.playSound("sound/effects/sparks2.ogg", 50, true, -1);
        if (isCyborg(user) && user.cell) user.cell.charge -= 500;
        this.scooldown = world.time + 2000;
        break;
      case HugMode.Crush:
        if (this.ccooldown >= world.time || M.health < 0) break;
        if (human) user.visibleMessage(`<span class='userdanger'>${e(user.name)} crushes ${e(M.name)} in ${pTheir(user)} grip!</span>`, `<span class='danger'>You crush ${e(M.name)} in your grip!</span>`);
        else user.visibleMessage(`<span class='userdanger'>${e(user.name)} crushes ${e(M.name)}!</span>`, `<span class='danger'>You crush ${e(M.name)}!</span>`);
        this.playSound("sound/weapons/smash.ogg", 50, true, -1);
        M.adjustBruteLoss(15);
        if (isCyborg(user) && user.cell) user.cell.charge -= 300;
        this.ccooldown = world.time + 1000;
        break;
    }
    return undefined;
  }
}

/** The power connector's modes */
export enum ChargerMode {
  Draw = "draw",
  Charge = "charge",
}
const CHARGE_MACHINES = ["/obj/machinery/cell_charger", "/obj/machinery/recharger", "/obj/machinery/recharge_station", "/obj/machinery/mech_bay_recharge_port"];
const CHARGE_ITEMS = ["/obj/item/stock_parts/cell", "/obj/item/gun/energy"];

/** /obj/item/borg/charger: draws power from chargers, cells and guns into the cyborg, or charges cells and guns */
export class BorgCharger extends Item {
  override type = "/obj/item/borg/charger";
  mode = ChargerMode.Draw;

  override updateIconState() {
    this.iconState = `charger_${this.mode}`;
  }

  override attackSelf(user: Mob) {
    this.mode = this.mode === ChargerMode.Draw ? ChargerMode.Charge : ChargerMode.Draw;
    user.toChat(`<span class='notice'>You toggle ${e(this.name)} to "${this.mode}" mode.</span>`);
    this.updateIcon();
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity || !isCyborg(user)) return;
    void this.connect(target, user);
  }

  /** The cell a target charges through: itself, or one inside it */
  private cellOf(target: Atom, user: Mob): Cell | null {
    const cell = target instanceof Cell ? target : ((target.contents.find((c) => c instanceof Cell) as Cell | undefined) ?? null);
    if (!cell) {
      user.toChat(`<span class='warning'>${e(target.name)} has no power cell!</span>`);
      return null;
    }
    if (target instanceof EnergyGun && !target.canCharge) {
      user.toChat(`<span class='warning'>${e(target.name)} has no power port!</span>`);
      return null;
    }
    return cell;
  }

  private async connect(target: Atom, user: Cyborg) {
    const isCharge = (list: string[]) => list.some((p) => target.isType(p));
    if (this.mode === ChargerMode.Draw) {
      if (isCharge(CHARGE_MACHINES)) {
        const M = target as Machinery;
        if (M.stat & (NOPOWER | BROKEN) || !M.anchored) {
          user.toChat(`<span class='warning'>${e(M.name)} is unpowered!</span>`);
          return;
        }
        user.toChat(`<span class='notice'>You connect to ${e(M.name)}'s power line...</span>`);
        while (await user.doAfter(1500, M)) {
          if (user.destroyed || !user.cell || this.mode !== ChargerMode.Draw) return;
          if (M.stat & (NOPOWER | BROKEN) || !M.anchored) break;
          if (!user.cell.give(150)) break;
          M.usePowerOnce(200);
        }
        user.toChat("<span class='notice'>You stop charging yourself.</span>");
      } else if (isCharge(CHARGE_ITEMS)) {
        const cell = this.cellOf(target, user);
        if (!cell) return;
        if (!cell.charge) user.toChat(`<span class='warning'>${e(target.name)} has no power!</span>`);
        user.toChat(`<span class='notice'>You connect to ${e(target.name)}'s power port...</span>`);
        while (await user.doAfter(1500, target)) {
          if (user.destroyed || !user.cell || this.mode !== ChargerMode.Draw) return;
          if (cell.destroyed || target.destroyed) return;
          if (cell !== target && cell.loc !== target) return;
          const draw = Math.min(cell.charge, cell.chargerate * 0.5, user.cell.maxcharge - user.cell.charge);
          if (!cell.use(draw)) break;
          if (!user.cell.give(draw)) break;
          target.updateIcon();
        }
        user.toChat("<span class='notice'>You stop charging yourself.</span>");
      }
    } else if (isCharge(CHARGE_ITEMS)) {
      const cell = this.cellOf(target, user);
      if (!cell) return;
      if (cell.charge >= cell.maxcharge) user.toChat(`<span class='warning'>${e(target.name)} is already charged!</span>`);
      user.toChat(`<span class='notice'>You connect to ${e(target.name)}'s power port...</span>`);
      while (await user.doAfter(1500, target)) {
        if (user.destroyed || !user.cell || this.mode !== ChargerMode.Charge) return;
        if (cell.destroyed || target.destroyed) return;
        if (cell !== target && cell.loc !== target) return;
        const draw = Math.min(user.cell.charge, cell.chargerate * 0.5, cell.maxcharge - cell.charge);
        if (!user.cell.use(draw)) break;
        if (!cell.give(draw)) break;
        target.updateIcon();
      }
      user.toChat(`<span class='notice'>You stop charging ${e(target.name)}.</span>`);
    }
  }
}

/** /obj/item/harmalarm: a siren that confuses those who hear it; emagged, a sonic blast */
export class HarmAlarm extends Item {
  override type = "/obj/item/harmalarm";
  cooldown = 0;

  override emagAct(user: Mob | null) {
    this.objFlags ^= EMAGGED;
    if (this.objFlags & EMAGGED) user?.toChat(`<font color='red'>You short out the safeties on ${e(this.name)}!</font>`);
    else user?.toChat(`<font color='red'>You reset the safeties on ${e(this.name)}!</font>`);
    return true;
  }

  override attackSelf(user: Mob) {
    let safety = !(this.objFlags & EMAGGED);
    if (this.cooldown > world.time) {
      user.toChat("<font color='red'>The device is still recharging!</font>");
      return;
    }
    if (isCyborg(user)) {
      if (!user.cell || user.cell.charge < 1200) {
        user.toChat("<span class='warning'>You don't have enough charge to do this!</span>");
        return;
      }
      user.cell.charge -= 1000;
      if (user.emagged) safety = false;
    }
    const carbonsHearing = () => world.mobsInView(user, 9).filter((M): M is Living => M instanceof Living && M.isType("/mob/living/carbon"));
    if (safety) {
      user.visibleMessage(`<font color='red' size='2'>${e(user.name)} blares out a near-deafening siren from its speakers!</font>`, "<span class='userdanger'>The siren pierces your hearing and confuses you!</span>", "<span class='danger'>The siren pierces your hearing!</span>");
      for (const M of carbonsHearing()) if (!M.getEarProtection()) M.confused += 6;
      this.audibleMessage("<font color='red' size='7'>HUMAN HARM</font>");
      this.getTurf()?.playSound("sound/ai/harmalarm.ogg", 70, true);
      this.cooldown = world.time + 20000;
      log(LogCategory.Game, `${keyName(user)} used a Cyborg Harm Alarm in ${areaCoord(user)}`);
      if (isCyborg(user)) user.connectedAi?.toChat(`<br><span class='notice'>NOTICE - Peacekeeping 'HARM ALARM' used by: ${e(user.name)}</span><br>`);
      return;
    }
    user.audibleMessage("<font color='red' size='7'>BZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZT</font>");
    for (const C of carbonsHearing()) {
      switch (C.soundbangAct(2, 0, 0, 5)) {
        case 1:
          C.confused += 5;
          C.stuttering += 10;
          C.jitter(10);
          break;
        case 2:
          C.paralyze(4000);
          C.confused += 10;
          C.stuttering += 15;
          C.jitter(25);
          break;
      }
    }
    this.getTurf()?.playSound("sound/machines/warning-buzzer.ogg", 130, true);
    this.cooldown = world.time + 60000;
    log(LogCategory.Game, `${keyName(user)} used an emagged Cyborg Harm Alarm in ${areaCoord(user)}`);
  }
}

/** The treat fabricator's modes */
export enum TreatMode {
  DispenseLollipop = 1,
  ThrowLollipop = 2,
  ThrowGumball = 3,
  DispenseIcecream = 4,
}
/** click_cooldown_override of the lollipop and gumball casings */
const TREAT_CLICK_COOLDOWN = 200;

/** /obj/item/borg/lollipop: treats handed out or fired, recharging one at a time */
export class TreatFabricator extends Item {
  override type = "/obj/item/borg/lollipop";
  candy = 30;
  candymax = 30;
  chargeDelay = 1000;
  charging = false;
  mode = TreatMode.DispenseLollipop;
  firedelay = 0;
  hitspeed = 2;
  hitdamage = 0;
  emaggedhitdamage = 3;

  override equipped(user: Mob, slot: string) {
    this.checkAmount();
    void user;
    void slot;
  }
  override dropped(user: Mob) {
    this.checkAmount();
    void user;
  }

  /** check_amount(): doesn't even use processing ticks */
  checkAmount() {
    if (this.charging) return;
    if (this.candy < this.candymax) {
      this.addTimer(() => this.chargeLollipops(), this.chargeDelay);
      this.charging = true;
    }
  }

  /** charge_lollipops() */
  chargeLollipops() {
    this.candy++;
    this.charging = false;
    this.checkAmount();
  }

  /** dispense(): a lollipop or an ice cream on an open floor, into the hands of whoever was clicked if they can */
  dispense(A: Atom, user: Mob): boolean {
    if (this.candy <= 0) {
      user.toChat("<span class='warning'>No treats left in storage!</span>");
      return false;
    }
    const T = A.getTurf();
    if (!T || !T.isType("/turf/open")) return false;
    if (A.isType("/obj") && A.density) return false;
    let L: Item | null = null;
    switch (this.mode) {
      case TreatMode.DispenseLollipop:
        L = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/lollipop", T);
        break;
      case TreatMode.DispenseIcecream: {
        const I = world.spawn<Item & { addIceCream(flavour: string): void }>("/obj/item/reagent_containers/food/snacks/icecream", T);
        I.addIceCream("vanilla");
        I.desc = "Eat the ice cream.";
        L = I;
        break;
      }
    }
    let intoHands = false;
    if (A.isType("/mob") && L) intoHands = (A as Mob).putInHands(L);
    this.candy--;
    this.checkAmount();
    if (intoHands) user.visibleMessage(`<span class='notice'>${e(user.name)} dispenses a treat into the hands of ${e(A.name)}.</span>`, `<span class='notice'>You dispense a treat into the hands of ${e(A.name)}.</span>`, "<span class='italics'>You hear a click.</span>");
    else user.visibleMessage(`<span class='notice'>${e(user.name)} dispenses a treat.</span>`, "<span class='notice'>You dispense a treat.</span>", "<span class='italics'>You hear a click.</span>");
    this.playSound("sound/machines/click.ogg", 50, true);
    return true;
  }

  /** fire_casing(): the casing's projectile, slow and harmless unless the damage was raised */
  private fireTreat(path: string, target: Atom, user: Mob, color: string | null): boolean {
    const from = user.getTurf();
    if (!from) return false;
    const BB = world.spawn<Projectile>(path, from);
    BB.damage = this.hitdamage;
    if (this.hitdamage) BB.nodamage = false;
    BB.speed = 50;
    if (color) BB.color = color;
    BB.preparePixelProjectile(target, user);
    BB.firer = user;
    BB.defZone = user.zoneSelected;
    BB.firedFrom = this;
    BB.fire();
    user.changeNextMove(TREAT_CLICK_COOLDOWN);
    return true;
  }

  /** shootL() */
  shootL(target: Atom, user: Mob): boolean {
    if (this.candy <= 0) {
      user.toChat("<span class='warning'>Not enough lollipops left!</span>");
      return false;
    }
    this.candy--;
    this.playSound("sound/machines/click.ogg", 50, true);
    this.fireTreat("/obj/item/projectile/bullet/reusable/lollipop", target, user, null);
    user.visibleMessage(`<span class='warning'>${e(user.name)} blasts a flying lollipop at ${e(target.name)}!</span>`);
    this.checkAmount();
    return true;
  }

  /** shootG(): most certainly a good idea */
  shootG(target: Atom, user: Mob): boolean {
    if (this.candy <= 0) {
      user.toChat("<span class='warning'>Not enough gumballs left!</span>");
      return false;
    }
    this.candy--;
    this.playSound("sound/weapons/bulletflyby3.ogg", 50, true);
    this.fireTreat("/obj/item/projectile/bullet/reusable/gumball", target, user, randomRgb());
    user.visibleMessage(`<span class='warning'>${e(user.name)} shoots a high-velocity gumball at ${e(target.name)}!</span>`);
    this.checkAmount();
    return true;
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    this.checkAmount();
    if (isCyborg(user)) {
      if (!user.cell?.use(12)) {
        user.toChat("<span class='warning'>Not enough power.</span>");
        return;
      }
      if (user.emagged) this.hitdamage = this.emaggedhitdamage;
    }
    switch (this.mode) {
      case TreatMode.DispenseLollipop:
      case TreatMode.DispenseIcecream:
        if (!proximity) return;
        this.dispense(target, user);
        break;
      case TreatMode.ThrowLollipop:
        this.shootL(target, user);
        break;
      case TreatMode.ThrowGumball:
        this.shootG(target, user);
        break;
    }
    this.hitdamage = 0;
  }

  override attackSelf(user: Mob) {
    switch (this.mode) {
      case TreatMode.DispenseLollipop:
        this.mode = TreatMode.ThrowLollipop;
        user.toChat("<span class='notice'>Module is now throwing lollipops.</span>");
        break;
      case TreatMode.ThrowLollipop:
        this.mode = TreatMode.ThrowGumball;
        user.toChat("<span class='notice'>Module is now blasting gumballs.</span>");
        break;
      case TreatMode.ThrowGumball:
        this.mode = TreatMode.DispenseIcecream;
        user.toChat("<span class='notice'>Module is now dispensing ice cream.</span>");
        break;
      case TreatMode.DispenseIcecream:
        this.mode = TreatMode.DispenseLollipop;
        user.toChat("<span class='notice'>Module is now dispensing lollipops.</span>");
        break;
    }
    super.attackSelf(user);
  }
}

/** A gumball in flight: it lands as a gumball of its colour */
export class GumballProjectile extends ReusableProjectile {
  override type = "/obj/item/projectile/bullet/reusable/gumball";
  override handleDrop() {
    if (this.dropped) return;
    const T = this.getTurf();
    const S = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/gumball/cyborg", T);
    S.color = this.color;
    this.dropped = true;
  }
}

/** A lollipop in flight: its head the colour of the lollipop it lands as */
export class LollipopProjectile extends ReusableProjectile {
  override type = "/obj/item/projectile/bullet/reusable/lollipop";
  color2 = "#000000";
  override initialize() {
    super.initialize();
    const S = world.spawn<Lollipop>("/obj/item/reagent_containers/food/snacks/lollipop/cyborg", this);
    this.color2 = S.headcolor;
    this.addOverlay({ icon: "icons/obj/projectiles", state: "lollipop_2", color: this.color2 });
  }
  override handleDrop() {
    if (this.dropped) return;
    const T = this.getTurf();
    const S = world.spawn<Lollipop>("/obj/item/reagent_containers/food/snacks/lollipop/cyborg", T);
    S.changeHeadColor(this.color2);
    this.dropped = true;
  }
}

/** /obj/item/borg/sight/hud: the vision module carrying a HUD of its kind */
export class BorgSightHud extends Item {
  override type = "/obj/item/borg/sight/hud";
  hud: Item | null = null;
  hudType: string | null = null;
  override initialize() {
    super.initialize();
    if (this.hudType) this.hud = world.spawn<Item>(this.hudType, this);
  }
}
export class BorgSightHudMed extends BorgSightHud {
  override type = "/obj/item/borg/sight/hud/med";
  override hudType = "/obj/item/clothing/glasses/hud/health";
}
export class BorgSightHudSec extends BorgSightHud {
  override type = "/obj/item/borg/sight/hud/sec";
  override hudType = "/obj/item/clothing/glasses/hud/security";
}

registerType("/obj/item/borg/stun", BorgStun);
registerType("/obj/item/borg/cyborghug", CyborgHug);
registerType("/obj/item/borg/charger", BorgCharger);
registerType("/obj/item/harmalarm", HarmAlarm);
registerType("/obj/item/borg/lollipop", TreatFabricator);
registerType("/obj/item/projectile/bullet/reusable/gumball", GumballProjectile);
registerType("/obj/item/projectile/bullet/reusable/lollipop", LollipopProjectile);
registerType("/obj/item/borg/sight/hud", BorgSightHud);
registerType("/obj/item/borg/sight/hud/med", BorgSightHudMed);
registerType("/obj/item/borg/sight/hud/sec", BorgSightHudSec);
