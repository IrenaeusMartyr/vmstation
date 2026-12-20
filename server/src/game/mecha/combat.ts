// Combat exosuits: combat.dm, gygax.dm, durand.dm, honker.dm (with clown_weapons.dm's dark H.O.N.K), marauder.dm,
// phazon.dm and reticence.dm.
import { escapeHtml as e, type Atom, type BulletAct } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable, ThrownThing } from "../../engine/movable";
import { Obj, type ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { INVISIBILITY_ABSTRACT } from "../../engine/atom";
import { href, type BrowseScript } from "../browse";
import { WARNING_HIGH_PRESSURE, T0C } from "../atmos/gas";
import type { Cell } from "../power/cell";
import type { Projectile } from "../combat/weapons";
import { Mecha, MECHA_INT_CONTROL_LOST, MECHA_INT_TANK_BREACH, MECHA_INT_TEMP_CONTROL } from "./mecha";
import type { MechEquipment } from "./equipment_base";
import type { MechDefenseMode } from "./mecha_actions";

/** INVISIBILITY_MAXIMUM */
const INVISIBILITY_MAXIMUM = INVISIBILITY_ABSTRACT;
/** MINIMUM_USEFUL_LIGHT_RANGE */
const MINIMUM_USEFUL_LIGHT_RANGE = 1.4;

const sleep = (ms: number) => new Promise<void>((r) => globalProc.addTimer(r, ms));

/** new path; path.attach(src) */
function attachNew(M: Mecha, path: string) {
  world.spawn<MechEquipment>(path, M).attach(M);
}

/** /obj/mecha/combat */
export class CombatMecha extends Mecha {
  override type = "/obj/mecha/combat";
  override mousePointer: string | null = "icons/mecha/mecha_mouse";

  override restoreEquipment() {
    this.mousePointer = "icons/mecha/mecha_mouse";
    super.restoreEquipment();
  }

  /** max_ammo(): max the ammo stored for Nuke Ops mechs, or anyone else that calls this */
  maxAmmo() {
    for (const I of this.equipment) {
      if (I.isType("/obj/item/mecha_parts/mecha_equipment/weapon/ballistic")) {
        const gun = I as MechEquipment & { projectilesCache: number; projectilesCacheMax: number };
        gun.projectilesCache = gun.projectilesCacheMax;
      }
    }
  }
}

/** /obj/mecha/combat/gygax */
export class Gygax extends CombatMecha {
  override type = "/obj/mecha/combat/gygax";

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.overloadAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.overloadAction.remove(user);
  }
}

/** /obj/mecha/combat/gygax/dark */
export class DarkGygax extends Gygax {
  override type = "/obj/mecha/combat/gygax/dark";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/mecha/combat/gygax/dark/loaded")) {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/carbine");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/teleporter");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay");
      this.maxAmmo();
    }
  }

  override addCell(C: Cell | null = null) {
    if (C) {
      C.forceMove(this);
      this.cell = C;
      return;
    }
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/hyper", this);
  }

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.thrustersAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.thrustersAction.remove(user);
  }
}

/** /obj/mecha/combat/phazon */
export class Phazon extends CombatMecha {
  override type = "/obj/mecha/combat/phazon";

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.switchDamtypeAction.grantTo(user, this);
    this.phasingAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.switchDamtypeAction.remove(user);
    this.phasingAction.remove(user);
  }
}

/** /obj/mecha/combat/reticence */
export class Reticence extends CombatMecha {
  override type = "/obj/mecha/combat/reticence";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/mecha/combat/reticence/loaded")) {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/silenced");
      // HAHA IT MAKES WALLS GET IT
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/rcd");
    }
  }
}

/** /obj/mecha/combat/marauder */
export class Marauder extends CombatMecha {
  override type = "/obj/mecha/combat/marauder";

  override initialize() {
    super.initialize();
    if (this.type === "/obj/mecha/combat/marauder/loaded") {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/energy/pulse");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster");
      this.maxAmmo();
    } else if (this.isType("/obj/mecha/combat/marauder/seraph")) {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/energy/pulse");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/teleporter");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster");
      this.maxAmmo();
    } else if (this.isType("/obj/mecha/combat/marauder/mauler/loaded")) {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/lmg");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/scattershot");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay");
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster");
      this.maxAmmo();
    }
  }

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.smokeAction.grantTo(user, this);
    this.thrustersAction.grantTo(user, this);
    this.zoomAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.smokeAction.remove(user);
    this.thrustersAction.remove(user);
    this.zoomAction.remove(user);
  }
}

// ---- the H.O.N.K ----

/** The sound board's links, as listed, and what each plays */
const HONK_SOUNDS: Record<string, [file: string, volume: number]> = {
  sadtrombone: ["sound/misc/sadtrombone.ogg", 50],
  bikehorn: ["sound/items/bikehorn.ogg", 50],
  // soundfile has higher than average volume
  airhorn2: ["sound/items/airhorn2.ogg", 40],
  // soundfile has lower than average volume
  carhorn: ["sound/items/carhorn.ogg", 80],
  party_horn: ["sound/items/party_horn.ogg", 50],
  reee: ["sound/effects/reee.ogg", 50],
  weeoo1: ["sound/items/weeoo1.ogg", 50],
  hiss1: ["sound/voice/hiss1.ogg", 50],
  armbomb: ["sound/weapons/armbomb.ogg", 50],
  saberon: ["sound/weapons/saberon.ogg", 50],
  airlock_alien_prying: ["sound/machines/airlock_alien_prying.ogg", 50],
  lightningbolt: ["sound/magic/lightningbolt.ogg", 50],
  explosionfar: ["sound/effects/explosionfar.ogg", 50],
};

/** /obj/mecha/combat/honker */
export class Honker extends CombatMecha {
  override type = "/obj/mecha/combat/honker";
  squeak = 0;

  /** get_stats_part(): the internal tank's air is read whether there is a tank or not */
  override getStatsPart(): string {
    const integrity = (this.objIntegrity / this.maxIntegrity) * 100;
    const cellCharge = this.getCharge();
    const intTankAir = this.internalTank!.returnAir();
    const tankPressure = this.internalTank ? Math.round(intTankAir.pressure() * 100) / 100 : "None";
    const tankTemperature = this.internalTank ? intTankAir.temperature : "Unknown";
    const cabinPressure = Math.round((this.returnPressure() ?? 0) * 100) / 100;
    const temp = this.returnTemperature() ?? 0;
    return `${this.reportInternalDamage()}
						${integrity < 30 ? "<font color='red'><b>DAMAGE LEVEL CRITICAL</b></font><br>" : ""}
						${this.internalDamage & MECHA_INT_TEMP_CONTROL ? "<font color='red'><b>CLOWN SUPPORT SYSTEM MALFUNCTION</b></font><br>" : ""}
						${this.internalDamage & MECHA_INT_TANK_BREACH ? "<font color='red'><b>GAS TANK HONK</b></font><br>" : ""}
						${this.internalDamage & MECHA_INT_CONTROL_LOST ? `<font color='red'><b>HONK-A-DOODLE</b></font> - <a ${href(this, { repair_int_control_lost: 1 })}>Recalibrate</a><br>` : ""}
						<b>IntegriHONK: </b> ${integrity}%<br>
						<b>PowerHONK charge: </b>${cellCharge === null ? "No powercell installed" : `${this.cell!.percent()}%`}<br>
						<b>Air source: </b>${this.useInternalTank ? "Internal Airtank" : "Environment"}<br>
						<b>AirHONK pressure: </b>${tankPressure}kPa<br>
						<b>AirHONK temperature: </b>${tankTemperature}&deg;K|${Number(tankTemperature) - T0C}&deg;C<br>
						<b>HONK pressure: </b>${cabinPressure > WARNING_HIGH_PRESSURE ? `<font color='red'>${cabinPressure}</font>` : cabinPressure}kPa<br>
						<b>HONK temperature: </b> ${temp}&deg;K|${temp - T0C}&deg;C<br>
						<b>Lights: </b>${this.lights ? "on" : "off"}<br>
						${this.dnaLock ? `<b>DNA-locked:</b><br> <span style='font-size:10px;letter-spacing:-1px;'>${e(this.dnaLock)}</span> [<a ${href(this, { reset_dna: 1 })}>Reset</a>]<br>` : ""}
					`;
  }

  override getStatsHtml(): string {
    return `<html>
						<head><title>${e(this.name)} data</title>
						<style>
						body {color: #00ff00; background: #32CD32; font-family:"Courier",monospace; font-size: 12px;}
						hr {border: 1px solid #0f0; color: #fff; background-color: #000;}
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

  /** SSticker(): update_content every second, and the page's colours picked at random each time */
  override statsScript(): BrowseScript {
    return { ...super.statsScript(), randColours: true };
  }

  override getCommands(): string {
    const link = (key: string, label: string) => `<a ${href(this, { play_sound: key })}>${label}</a>`;
    let output = `<div class='wr'>
						<div class='header'>Sounds of HONK:</div>
						<div class='links'>
						${link("sadtrombone", "Sad Trombone")}
						${link("bikehorn", "Bike Horn")}
						${link("airhorn2", "Air Horn")}
						${link("carhorn", "Car Horn")}
						${link("party_horn", "Party Horn")}
						${link("reee", "Reee")}
						${link("weeoo1", "Siren")}
						${link("hiss1", "Hissing Creature")}
						${link("armbomb", "Armed Grenade")}
						${link("saberon", "Energy Sword")}
						${link("airlock_alien_prying", "Airlock Prying")}
						${link("lightningbolt", "Lightning Bolt")}
						${link("explosionfar", "Distant Explosion")}
						</div>
						</div>
						`;
    output += super.getCommands();
    return output;
  }

  override getEquipmentList(): string | null {
    if (!this.equipment.length) return null;
    let output = "<b>Honk-ON-Systems:</b><div style=\"margin-left: 15px;\">";
    for (const MT of this.equipment) output += `<div id='${MT.id}'>${MT.getEquipInfo() ?? ""}</div>`;
    output += "</div>";
    return output;
  }

  /** mechstep(): every other step squeaks, and no strafing */
  override mechstep(direction: number) {
    const result = this.step(direction, true);
    if (result) {
      if (!this.squeak) {
        this.playSound("clownstep", 70, true);
        this.squeak = 1;
      } else this.squeak = 0;
    }
    return result;
  }

  override async topic(usr: Mob, hrefList: Record<string, string>) {
    await super.topic(usr, hrefList);
    const snd = hrefList.play_sound ? HONK_SOUNDS[hrefList.play_sound] : undefined;
    if (snd) this.playSound(snd[0], snd[1]);
  }
}

/** /obj/mecha/combat/honker/dark */
export class DarkHonker extends Honker {
  override type = "/obj/mecha/combat/honker/dark";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/mecha/combat/honker/dark/loaded")) {
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/honker");
      // Needed more offensive weapons.
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar/bombanana");
      // The mousetrap mortar was not up-to-snuff.
      attachNew(this, "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang/tearstache");
    }
  }

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.thrustersAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.thrustersAction.remove(user);
  }

  override addCell(C: Cell | null = null) {
    if (C) {
      C.forceMove(this);
      this.cell = C;
      return;
    }
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/hyper", this);
  }
}

// ---- the Durand ----

/** /obj/mecha/combat/durand */
export class Durand extends CombatMecha {
  override type = "/obj/mecha/combat/durand";
  shield: DurandShield | null = null;

  override initialize() {
    this.shield = world.spawn<DurandShield>("/obj/durand_shield", null);
    this.shield.chassis = this;
    this.shield.layer = this.layer;
    super.initialize();
  }

  override destroy() {
    if (this.shield) this.shield.qdel();
    super.destroy();
  }

  override grantActions(user: Mob, humanOccupant = false) {
    super.grantActions(user, humanOccupant);
    this.defenseAction.grantTo(user, this);
  }

  override removeActions(user: Mob, humanOccupant = false) {
    super.removeActions(user, humanOccupant);
    this.defenseAction.remove(user);
  }

  override process(): unknown {
    const r = super.process();
    if (this.defenseMode && !this.usePower(100)) this.defenseAction.activate(true);
    return r;
  }

  override domove(direction: number): number {
    const r = super.domove(direction);
    if (this.shield) {
      this.shield.forceMove(this.loc);
      this.shield.dir = this.dir;
    }
    return r;
  }

  override forceMove(T: Atom | null): boolean {
    const r = super.forceMove(T);
    this.shield?.forceMove(T);
    return r;
  }

  override goOut(forced = false, newloc: Atom | null = this.loc) {
    if (this.defenseMode) this.defenseAction.activate(true);
    super.goOut(forced, newloc);
  }

  /** relay(): the button's signal goes to the shield, a new one made if the old one is MIA */
  override mechaActionActivate(button: MechDefenseMode, forcedState: boolean) {
    // if the shield somehow got deleted
    if (!this.shield) {
      this.shield = world.spawn<DurandShield>("/obj/durand_shield", null);
      this.shield.chassis = this;
      this.shield.layer = this.layer;
      this.shield.forceMove(this.loc);
    }
    this.shield.dir = this.dir;
    void this.shield.activate(button, forcedState);
  }

  /**
   * prehit(): redirects projectiles to the shield if defense_check decides they should be blocked. The signal's
   * source is the Durand itself, not the projectile, so the check is made from its own tile and passes whenever the
   * shield is up
   */
  projectilePrehit(): Atom | null {
    if (this.defenseCheck(this.loc) && this.shield) return this.shield;
    return null;
  }

  /** defense_check(): defense mode is on, and the attacker is standing in an area covered by the shield */
  defenseCheck(aloc: Atom | null): boolean {
    if (!this.defenseMode || !this.shield || this.shield.switching) return false;
    let r = false;
    switch (this.dir) {
      case 1:
        if (Math.abs(this.x - aloc!.x) <= (this.y - aloc!.y) * -2) r = true;
        break;
      case 2:
        if (Math.abs(this.x - aloc!.x) <= (this.y - aloc!.y) * 2) r = true;
        break;
      case 4:
        if (Math.abs(this.y - aloc!.y) <= (this.x - aloc!.x) * -2) r = true;
        break;
      case 8:
        if (Math.abs(this.y - aloc!.y) <= (this.x - aloc!.x) * 2) r = true;
        break;
    }
    return r;
  }

  override attackGeneric(user: Mob, damageAmount = 0, damageType = "brute", damageFlag: ArmorType | null = null, soundEffect = true): number {
    if (this.defenseCheck(user.loc)) {
      this.logMessage(`Attack absorbed by defense field. Attacker - ${user.name}.`);
      this.shield!.attackGeneric(user, damageAmount, damageType, damageFlag, soundEffect);
      return 0;
    }
    return super.attackGeneric(user, damageAmount, damageType, damageFlag, soundEffect);
  }

  override blobAct(B: Atom | null): unknown {
    if (this.defenseCheck(B?.loc ?? null)) {
      this.logMessage(`Attack by blob. Attacker - ${B?.name}.`);
      this.logMessage("Attack absorbed by defense field.");
      this.shield!.blobAct(B);
      return undefined;
    }
    return super.blobAct(B);
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (this.defenseCheck(user.loc)) {
      this.logMessage(`Attack absorbed by defense field. Attacker - ${user.name}, with ${W.name}`);
      return this.shield!.attackBy(W, user, params);
    }
    return super.attackBy(W, user, params);
  }

  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (this.defenseCheck(AM.loc)) {
      this.logMessage(`Impact with ${AM.name} absorbed by defense field.`);
      return this.shield!.hitby(AM, skipcatch, hitpush, blocked, TT);
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
}

/** /obj/durand_shield: takes the hits for the Durand in defense mode. It takes the damage, uses it to work out the charge
 *  cost, and sets its own integrity back to max. Dropped when the power runs out or the pilot gets out */
export class DurandShield extends Obj {
  override type = "/obj/durand_shield";
  /** Our link back to the durand */
  chassis: Durand | null = null;
  /** To keep track of things during the animation */
  switching = false;

  override destroy() {
    if (this.chassis) this.chassis.shield = null;
    super.destroy();
  }

  /** activate(): forced skips the message to the pilot, for when the shield is dropped by something other than the button */
  async activate(_button: MechDefenseMode, forced: boolean) {
    const c = this.chassis;
    if (!c || !c.occupant) return;
    if (this.switching && !forced) return;
    // If it's off, and we have less than 100 units of power
    if (!c.defenseMode && (!c.cell || c.cell.charge < 100)) {
      c.occupantMessage("<span class='warn'>Insufficient power; cannot activate defense mode.</span>");
      return;
    }
    this.switching = true;
    c.defenseMode = !c.defenseMode;
    c.defenseAction.buttonIconState = `mech_defense_mode_${c.defenseMode ? "on" : "off"}`;
    if (!forced) {
      c.occupantMessage(`<span class='notice'>Defense mode ${c.defenseMode ? "enabled" : "disabled"}.</span>`);
      c.logMessage(`User has toggled defense mode -- now ${c.defenseMode ? "enabled" : "disabled"}.`);
    } else c.logMessage(`defense mode state changed -- now ${c.defenseMode ? "enabled" : "disabled"}.`);
    c.defenseAction.updateButtonIcon();
    if (c.defenseMode) {
      this.invisibility = 0;
      this.flick("shield_raise");
      this.playSound("sound/mecha/mech_shield_raise.ogg", 50, false);
      this.lightRange = MINIMUM_USEFUL_LIGHT_RANGE;
      this.lightPower = 5;
      this.lightColor = "#00FFFF";
      await sleep(300);
      this.iconState = "shield";
    } else {
      this.flick("shield_drop");
      this.playSound("sound/mecha/mech_shield_drop.ogg", 50, false);
      await sleep(500);
      this.lightRange = 0;
      this.iconState = "shield_null";
      // no showing on right-click
      this.invisibility = INVISIBILITY_MAXIMUM;
    }
    this.switching = false;
  }

  override takeDamage(damageAmount: number, damageType: "brute" | "burn" = "brute", damageFlag: ArmorType | null = null, soundEffect = true, attackDir = 0, armourPenetration = 0): number {
    const c = this.chassis;
    if (!c) {
      this.qdel();
      return 0;
    }
    // if defense mode is disabled, we're taking damage that we shouldn't be taking
    if (!c.defenseMode) return 0;
    const r = super.takeDamage(damageAmount, damageType, damageFlag, soundEffect, attackDir, armourPenetration);
    this.flick("shield_impact");
    if (!c.usePower((this.maxIntegrity - this.objIntegrity) * 100)) {
      if (c.cell) c.cell.charge = 0;
      c.defenseAction.activate(true);
    }
    this.objIntegrity = 10000;
    return r;
  }

  override playAttackSound(_amount: number, _damageType: "brute" | "burn") {
    this.playSound("sound/mecha/mech_shield_deflect.ogg", 100, true);
  }

  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    this.playAttackSound(0, "brute");
    return super.bulletAct(P, defZone);
  }
}

registerType("/obj/mecha/combat", CombatMecha);
registerType("/obj/mecha/combat/gygax", Gygax);
registerType("/obj/mecha/combat/gygax/dark", DarkGygax);
registerType("/obj/mecha/combat/phazon", Phazon);
registerType("/obj/mecha/combat/reticence", Reticence);
registerType("/obj/mecha/combat/marauder", Marauder);
registerType("/obj/mecha/combat/honker", Honker);
registerType("/obj/mecha/combat/honker/dark", DarkHonker);
registerType("/obj/mecha/combat/durand", Durand);
registerType("/obj/durand_shield", DurandShield);
