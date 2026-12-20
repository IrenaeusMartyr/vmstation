// Firebots (mob/living/simple_animal/bot/firebot.dm). A firebot carries a bottomless, precise extinguisher. It
// looks for burning people first, then burning tiles, and sprays them from up to two tiles away; it drops
// firefighting foam when its own surroundings get dangerously hot or cold. An emagged firebot loads its extinguisher
// with chlorine trifluoride and "extinguishes" everyone it sees.
import { TurfWet } from "../../turfs/wet_floor";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Mob, Stat } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Bot, BotMode, DEFAULT_SCAN_RANGE, FIRE_BOT } from "./bot";
import { Living } from "../living";
import { Human } from "../human";
import { Extinguisher } from "../../items/gear";
import { OpenTurf } from "../../turfs/turfs";
import { doSparks } from "../../effects/effects";
import { pick, prob } from "../../util";

/** Time between idle speeches */
const SPEECH_INTERVAL = 30000;
/** Time between "fire detected" callouts */
const DETECTED_VOICE_INTERVAL = 30000;
/** Time between deployments of firefighting foam */
const FOAM_INTERVAL = 5000;
const T0C = 273.15;
const BODYTEMP_COLD_DAMAGE_LIMIT = 310.15 - 50;

export class Firebot extends Bot {
  override type = "/mob/living/simple_animal/bot/firebot";
  override spacewalk = true;
  override radioKey = "/obj/item/encryptionkey/headset_eng";
  override radioChannel = "Engineering";
  override botType = FIRE_BOT;
  override model = "Firebot";
  override botCoreType = "/obj/machinery/bot_core/firebot";
  override windowId = "autoextinguisher";
  override windowName = "Mobile Fire Extinguisher v1.0";
  override pathImageColor = "#FFA500";

  targetFire: Atom | null = null;
  oldTargetFire: Atom | null = null;
  internalExt: Extinguisher | null = null;
  lastFound = 0;
  speechCooldown = 0;
  detectedCooldown = 0;
  foamCooldown = 0;
  extinguishPeople = true;
  extinguishFires = true;
  stationaryMode = false;

  override initialize() {
    super.initialize();
    this.updateIcon();
    this.addJobAccess("Station Engineer");
    this.createExtinguisher();
  }

  /** create_extinguisher(): no safety, precise, and never runs dry */
  createExtinguisher() {
    this.internalExt = world.spawn<Extinguisher>("/obj/item/extinguisher", this);
    this.internalExt.safety = false;
    this.internalExt.precision = true;
    this.internalExt.maxWater = Infinity;
    this.internalExt.refill();
  }

  /** UnarmedAttack() and RangedAttack(): spray whatever it clicks */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (!this.on) return;
    if (this.internalExt) {
      this.internalExt.afterAttack(A, this, true);
      return;
    }
    return super.unarmedAttack(A, proximity);
  }
  override rangedAttack(A: Atom) {
    if (!this.on) return;
    this.internalExt?.afterAttack(A, this, false);
  }

  override turnOn() {
    const r = super.turnOn();
    this.updateIcon();
    return r;
  }
  override turnOff() {
    super.turnOff();
    this.updateIcon();
  }
  /**
   * bot_reset(): firebot.dm defines it twice. The second definition's ..() calls the first, which only makes a new
   * extinguisher and never calls the base bot_reset(), so a firebot's path, call and summon are never cleared here
   */
  override botReset() {
    this.createExtinguisher();
    this.targetFire = null;
    this.oldTargetFire = null;
    this.ignoreList = [];
    this.anchored = false;
    this.updateIcon();
  }
  /** soft_reset() */
  softReset() {
    this.setPath(null);
    this.targetFire = null;
    this.mode = BotMode.Idle;
    this.lastFound = world.time;
    this.updateIcon();
  }
  override setCustomTexts() {
    this.textHack = `You corrupt ${this.name}'s safety protocols.`;
    this.textDehack = `You detect errors in ${this.name} and reset his programming.`;
    this.textDehackFail = `${this.name} is not responding to reset commands!`;
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += "<TT><B>Mobile Fire Extinguisher v1.0</B></TT><BR><BR>";
    dat += `Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>`;
    dat += `Maintenance panel panel is ${this.open ? "opened" : "closed"}<BR>`;
    dat += `Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>`;
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      dat += `Extinguish Fires: ${this.link({ operation: "extinguish_fires" }, this.extinguishFires ? "Yes" : "No")}<BR>`;
      dat += `Extinguish People: ${this.link({ operation: "extinguish_people" }, this.extinguishPeople ? "Yes" : "No")}<BR>`;
      dat += `Patrol Station: ${this.link({ operation: "patrol" }, this.autoPatrol ? "Yes" : "No")}<BR>`;
      dat += `Stationary Mode: ${this.link({ operation: "stationary_mode" }, this.stationaryMode ? "Yes" : "No")}<br>`;
    }
    return dat;
  }

  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) {
      user?.toChat(`<span class='danger'>${e(this.name)} buzzes and beeps.</span>`);
      this.audibleMessage(`<span class='danger'>${e(this.name)} buzzes oddly!</span>`);
      this.playSound("sparks", 75, true);
      if (user) this.oldTargetFire = user;
      this.extinguishFires = false;
      this.extinguishPeople = true;
      // Refilled with liquid fire
      const ext = world.spawn<Extinguisher>("/obj/item/extinguisher", this);
      ext.chem = "/datum/reagent/clf3";
      ext.power = 3;
      ext.safety = false;
      ext.precision = false;
      ext.maxWater = Infinity;
      ext.refill();
      this.internalExt = ext;
    }
    return r;
  }

  override topic(user: Mob, params: Record<string, unknown>): boolean {
    if (super.topic(user, params)) return true;
    switch (params.operation) {
      case "extinguish_fires":
        this.extinguishFires = !this.extinguishFires;
        break;
      case "extinguish_people":
        this.extinguishPeople = !this.extinguishPeople;
        break;
      case "stationary_mode":
        this.stationaryMode = !this.stationaryMode;
        break;
    }
    this.updateIcon();
    return false;
  }

  /** is_burning(): a mob on fire (any mob at all, emagged), or a tile with a fire on it */
  isBurning(target: Atom | null): boolean {
    if (!target) return false;
    if (target instanceof Mob) return target instanceof Living && (target.onFire || this.emagged === 2);
    if (target instanceof OpenTurf) return !!target.hotspot && !target.hotspot.destroyed;
    return false;
  }
  isStunOrParalyzed() {
    const now = world.time;
    return this.stunnedUntil > now || this.isParalyzed();
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    if (this.isStunOrParalyzed()) {
      this.oldTargetFire = this.targetFire;
      this.targetFire = null;
      this.mode = BotMode.Idle;
      return true;
    }
    if (prob(1) && !this.targetFire) {
      const messagevoice: Record<string, string> = { "No fires detected.": "sound/voice/firebot/nofires.ogg", "Only you can prevent station fires.": "sound/voice/firebot/onlyyou.ogg", "Temperature nominal.": "sound/voice/firebot/tempnominal.ogg", "Keep it cool.": "sound/voice/firebot/keepitcool.ogg" };
      const message = pick(Object.keys(messagevoice));
      this.botSpeak(message);
      this.playSound(messagevoice[message], 50);
    }
    // It couldn't reach the target: reset and try again, ignoring the old one
    if (this.frustration > 8) {
      this.oldTargetFire = this.targetFire;
      this.softReset();
    }
    // Put out or gone
    const tf = this.targetFire;
    if (!tf || tf.destroyed || !this.isBurning(tf) || (tf instanceof Mob && tf.stat === Stat.Dead)) {
      this.targetFire = null;
      const scanRange = this.stationaryMode ? 1 : DEFAULT_SCAN_RANGE;
      // Burning people first, then burning tiles
      if (this.extinguishPeople) this.targetFire = this.scan("/mob/living", this.oldTargetFire, scanRange);
      if (!this.targetFire && this.extinguishFires) this.targetFire = this.scan("/turf/open", this.oldTargetFire, scanRange);
      this.oldTargetFire = this.targetFire;
    }
    const target = this.targetFire;
    // In range: engage the water cannon (from afar, unless emagged)
    if (target && this.dist(target) <= (this.emagged === 2 ? 1 : 2)) {
      if (this.speechCooldown + SPEECH_INTERVAL < world.time) {
        if (target instanceof Human) {
          this.botSpeak("Stop, drop and roll!");
          this.playSound("sound/voice/firebot/stopdropnroll.ogg", 50, false);
        } else {
          this.botSpeak("Extinguishing!");
          this.playSound("sound/voice/firebot/extinguishing.ogg", 50, false);
        }
        this.speechCooldown = world.time;
        this.flick("firebot1_use");
        this.sprayWater(target, this);
      }
      this.softReset();
    } else if (target && this.path.length && this.dist(target, this.path[this.path.length - 1]) > 2) {
      // The target ran away
      this.setPath(null);
      this.mode = BotMode.Idle;
      this.lastFound = world.time;
    } else if (target && this.stationaryMode) {
      this.softReset();
      return true;
    }
    if (this.targetFire && this.dist(this.targetFire) > 2) {
      this.setPath(this.getPathTo(this.targetFire.getTurf(), 30, this.access, null, 1));
      this.mode = BotMode.MoveToWork;
      if (!this.path.length) this.softReset();
    }
    if (this.path.length && this.targetFire) {
      if (!this.botMove(this.path[this.path.length - 1])) {
        this.oldTargetFire = this.targetFire;
        this.softReset();
      }
      return true;
    }
    // A target, but too far away
    if (this.path.length > 8 && this.targetFire) this.frustration++;
    if (this.autoPatrol && !this.targetFire) {
      if (this.mode === BotMode.Idle || this.mode === BotMode.StartPatrol) this.startPatrol();
      if (this.mode === BotMode.Patrol) this.botPatrol();
    }
    return true;
  }
  dist(A: Atom, B: Atom = this) {
    return A.z !== B.z ? Infinity : Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y));
  }

  /** process_scan(): burning people or tiles, called out every thirty seconds at most */
  override processScan(scanTarget: Atom): Atom | null {
    if (scanTarget === this) return null;
    if (!this.isBurning(scanTarget)) return null;
    if (this.detectedCooldown + DETECTED_VOICE_INTERVAL < world.time) {
      this.botSpeak("Fire detected!");
      this.playSound("sound/voice/firebot/detected.ogg", 50, false);
      this.detectedCooldown = world.time;
    }
    return scanTarget;
  }

  /** temperature_expose(): foam when it gets dangerously hot or cold */
  override temperatureExpose(air: unknown, temperature: number, volume: number) {
    if ((temperature > T0C + 200 || temperature < BODYTEMP_COLD_DAMAGE_LIMIT) && this.foamCooldown + FOAM_INTERVAL < world.time) {
      world.spawn("/obj/effect/particle_effect/foam/firefighting", this.loc);
      this.foamCooldown = world.time;
    }
    super.temperatureExpose(air, temperature, volume);
  }

  /** spray_water() */
  sprayWater(target: Atom, user: Mob) {
    user.flick(this.stationaryMode ? "firebots_use" : "firebot1_use");
    this.internalExt?.afterAttack(target, user, false);
  }

  override updateIconState() {
    if (!this.on) this.iconState = "firebot0";
    else if (this.isStunOrParalyzed()) this.iconState = "firebots1";
    // A yellow light shows stationary mode
    else if (this.stationaryMode) this.iconState = "firebots1";
    else this.iconState = "firebot1";
  }

  override explode() {
    this.on = false;
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    world.spawn("/obj/item/clothing/head/hardhat/red", Tsec);
    if (Tsec instanceof OpenTurf) Tsec.makeSlippery(TurfWet.Water, 10000, 5000);
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    doSparks(3, true, this);
    super.explode();
  }
}

registerType("/mob/living/simple_animal/bot/firebot", Firebot);
