// The ED-209 (mob/living/simple_animal/bot/ed209bot.dm): a heavier security robot with the securitron's judgement and
// a gun. It shoots anyone it rates level 4 or higher from range (nets, or lasers once emagged), stuns and zipties
// those next to it, and ignores monkeys. The lasertag editions ("b" and "r") hunt the opposing team, never arrest
// anyone, and shut down for ten seconds when tagged.
import { BulletAct } from "../../../engine/atom";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Intent, Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { Bot, BotMode, SEC_BOT } from "./bot";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { applyZipties, canBeHandcuffed } from "./secbot";
import { assessThreat, checkForWeapons, JUDGE_EMAGGED, JUDGE_IDCHECK, JUDGE_IGNOREMONKEYS, JUDGE_RECORDCHECK, JUDGE_WEAPONCHECK } from "../../combat/threat";
import { fireProjectile, type Projectile } from "../../combat/weapons";
import { economyFlags, getAccount, departmentBudgets } from "../../economy";
import { doSparks } from "../../effects/effects";
import { ACCESS } from "../../access";
import { log, LogCategory } from "../../../log";
import { pick, prob } from "../../util";

/** AmountParalyzed() and IsStun(), in milliseconds */
const amountParalyzed = (L: Living) => Math.max(0, (L.paralyzedUntil - world.time));
const isStun = (L: Living) => L.stunnedUntil > world.time;

let pendingName = "";
let pendingLasercolor = "";
/** new /mob/living/simple_animal/bot/ed209(loc, created_name, created_lasercolor) */
export function spawnED209(loc: Atom | null, createdName: string, createdLasercolor: string): ED209 {
  pendingName = createdName;
  pendingLasercolor = createdLasercolor;
  try {
    return world.spawn<ED209>("/mob/living/simple_animal/bot/ed209", loc);
  } finally {
    pendingName = pendingLasercolor = "";
  }
}

export class ED209 extends Bot {
  override type = "/mob/living/simple_animal/bot/ed209";
  override damageCoeff: Record<string, number> = { brute: 0.5, fire: 0.7, tox: 0, clone: 0, stamina: 0, oxy: 0 };
  override objDamage = 60;
  // Walls can't stop THE LAW
  override environmentSmash = 2;
  override radioKey = "/obj/item/encryptionkey/headset_sec";
  override radioChannel = "Security";
  override botType = SEC_BOT;
  override model = "ED-209";
  override botCoreType = "/obj/machinery/bot_core/secbot";
  override windowId = "autoed209";
  override windowName = "Automatic Security Unit v2.6";
  override allowPai = false;
  override pathImageColor = "#FF0000";

  lastfired = 0;
  shotDelay = 1500;
  /** "" for the real thing, "b" or "r" for the lasertag editions */
  lasercolor = "";
  /** It won't search for, shoot at or chase targets (a tagged lasertag bot) */
  disabled = false;
  target: Carbon | null = null;
  oldtargetName: string | null = null;
  threatlevel = 0;
  targetLastloc: Atom | null = null;
  lastFound = 0;
  declareArrests = true;
  idcheck = true;
  weaponscheck = true;
  checkRecords = true;
  arrestType = false;
  projectile: string | null = "/obj/item/projectile/energy/electrode";
  shootSound = "sound/weapons/taser.ogg";
  cellType = "/obj/item/stock_parts/cell";
  vestType = "/obj/item/clothing/suit/armor/vest";
  /** For shooting the worst scumbags of all: the poor */
  fairMarketProjectile = "/obj/item/projectile/bullet/c38";
  fairMarketPriceArrest = 25;
  fairMarketPriceDetain = 5;
  marketVerb = "Suspect";
  paymentDepartment = "SEC";

  /** Initialize(mapload, created_name, created_lasercolor): construction sets the name and team before this runs */
  override initialize() {
    super.initialize();
    if (pendingName) this.name = pendingName;
    if (pendingLasercolor) this.lasercolor = pendingLasercolor;
    pendingName = pendingLasercolor = "";
    this.iconState = `${this.lasercolor}ed209${this.on ? 1 : 0}`;
    this.setWeapon();
    // The detective's access and the lasertag setup come 300 ms later
    this.addTimer(() => {
      this.addJobAccess("Detective");
      if (this.lasercolor) {
        // Longer shot delay because JESUS CHRIST
        this.shotDelay = 600;
        // Don't actively target people set to arrest, and don't even try to cuff
        this.checkRecords = false;
        this.arrestType = true;
        this.coreReqAccess = [ACCESS.maint_tunnels, ACCESS.theatre];
        // A name, unless it already has a custom one
        if (this.lasercolor === "b" && this.name === "ED-209 Security Robot") this.name = pick(["BLUE BALLER", "SANIC", "BLUE KILLDEATH MURDERBOT"]);
        if (this.lasercolor === "r" && this.name === "ED-209 Security Robot") this.name = pick(["RED RAMPAGE", "RED ROVER", "RED KILLDEATH MURDERBOT"]);
      }
    }, 300);
  }

  override baseIconState() {
    return `${this.lasercolor}ed209`;
  }
  override turnOn() {
    const r = super.turnOn();
    this.iconState = `${this.lasercolor}ed209${this.on ? 1 : 0}`;
    this.mode = BotMode.Idle;
    return r;
  }
  override turnOff() {
    super.turnOff();
    this.iconState = `${this.lasercolor}ed209${this.on ? 1 : 0}`;
  }
  override botReset() {
    super.botReset();
    this.target = null;
    this.oldtargetName = null;
    this.anchored = false;
    this.walkTo(null);
    this.lastFound = world.time;
    this.setWeapon();
  }
  override setCustomTexts() {
    this.textHack = `You disable ${this.name}'s combat inhibitor.`;
    this.textDehack = `You restore ${this.name}'s combat inhibitor.`;
    this.textDehackFail = `${this.name} ignores your attempts to restrict him!`;
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += `<TT><B>Security Unit v2.6 controls</B></TT><BR><BR>Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>Maintenance panel panel is ${this.open ? "opened" : "closed"}<BR>`;
    if ((!this.locked || this.isSiliconOrAdmin(user)) && !this.lasercolor) {
      dat += `<BR>Arrest Unidentifiable Persons: ${this.link({ operation: "idcheck" }, this.idcheck ? "Yes" : "No")}<BR>`;
      dat += `Arrest for Unauthorized Weapons: ${this.link({ operation: "weaponscheck" }, this.weaponscheck ? "Yes" : "No")}<BR>`;
      dat += `Arrest for Warrant: ${this.link({ operation: "ignorerec" }, this.checkRecords ? "Yes" : "No")}<BR><BR>`;
      dat += `Operating Mode: ${this.link({ operation: "switchmode" }, this.arrestType ? "Detain" : "Arrest")}<BR>`;
      dat += `Report Arrests${this.link({ operation: "declarearrests" }, this.declareArrests ? "Yes" : "No")}<BR>`;
      dat += `Auto Patrol${this.link({ operation: "patrol" }, this.autoPatrol ? "On" : "Off")}`;
    }
    return dat;
  }
  override topic(user: Mob, params: Record<string, unknown>): boolean {
    // The opposing team cannot operate it
    if (this.lasercolor && user instanceof Human) {
      if (this.lasercolor === "b" && user.slots.wear_suit?.isType("/obj/item/clothing/suit/redtag")) return true;
      if (this.lasercolor === "r" && user.slots.wear_suit?.isType("/obj/item/clothing/suit/bluetag")) return true;
    }
    if (super.topic(user, params)) return true;
    switch (params.operation) {
      case "idcheck":
        this.idcheck = !this.idcheck;
        break;
      case "weaponscheck":
        this.weaponscheck = !this.weaponscheck;
        break;
      case "ignorerec":
        this.checkRecords = !this.checkRecords;
        break;
      case "switchmode":
        this.arrestType = !this.arrestType;
        break;
      case "declarearrests":
        this.declareArrests = !this.declareArrests;
        break;
    }
    return false;
  }

  /** judgement_criteria(): ED-209s ignore monkeys */
  judgementCriteria(): number {
    let final = 0;
    if (this.idcheck) final |= JUDGE_IDCHECK;
    if (this.checkRecords) final |= JUDGE_RECORDCHECK;
    if (this.weaponscheck) final |= JUDGE_WEAPONCHECK;
    if (this.emagged === 2) final |= JUDGE_EMAGGED;
    return final | JUDGE_IGNOREMONKEYS;
  }
  retaliate(H: Mob) {
    this.threatlevel = assessThreat(H, this.judgementCriteria(), "", checkForWeapons) + 6;
    if (this.threatlevel >= 4 && H instanceof Carbon) {
      this.target = H;
      this.mode = BotMode.Hunt;
    }
  }

  override attackHand(H: Mob) {
    if (H.intent === Intent.Harm) this.retaliate(H);
    return super.attackHand(H);
  }
  override attackBy(W: Item, user: Mob) {
    const r = super.attackBy(W, user);
    // Any intent but harm heals with a welder, so that shouldn't anger it
    if (W.isTool("welder") && user.intent !== Intent.Harm) return r;
    if (!W.isTool("screwdriver") && !this.target && W.force && W.damtype !== "stamina") {
      this.retaliate(user);
      // To make up for the fact that lasertag bots don't hunt
      if (this.lasercolor) this.shootAt(user);
    }
    return r;
  }
  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) {
      if (user) {
        user.toChat(`<span class='warning'>You short out ${e(this.name)}'s target assessment circuits.</span>`);
        this.oldtargetName = user.name;
      }
      this.audibleMessage(`<span class='danger'>${e(this.name)} buzzes oddly!</span>`);
      this.declareArrests = false;
      this.iconState = `${this.lasercolor}ed209${this.on ? 1 : 0}`;
      this.setWeapon();
    }
    return r;
  }
  /** bullet_act(), defined twice in ed209bot.dm: the lasertag check first, then (through ..()) the retaliation */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (!this.disabled) {
      // Tagged by the opposing team: down for ten seconds
      const tagged = (this.lasercolor === "b" && P.isType("/obj/item/projectile/beam/lasertag/redtag")) || (this.lasercolor === "r" && P.isType("/obj/item/projectile/beam/lasertag/bluetag"));
      if (tagged) {
        this.iconState = `${this.lasercolor}ed2090`;
        this.disabled = true;
        this.target = null;
        this.addTimer(() => {
          this.disabled = false;
          this.iconState = `${this.lasercolor}ed2091`;
        }, 10000);
        return BulletAct.Hit;
      }
      if (P.isType("/obj/item/projectile/beam/laser") || P.isType("/obj/item/projectile/bullet")) {
        if (P.damageType === "fire" || P.damageType === "brute") {
          if (!P.nodamage && P.damage < this.health && P.firer instanceof Human) this.retaliate(P.firer);
        }
      }
      return super.bulletAct(P, defZone);
    }
    return false;
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    if (this.disabled) return false;
    const criteria = this.judgementCriteria();
    // Shoot someone in range, unless they're dead, cuffed or lying down
    const targets: Carbon[] = [];
    for (const C of world.mobsInView(this, 7)) {
      if (!(C instanceof Carbon) || C.incapacitated()) continue;
      if (assessThreat(C, criteria, this.lasercolor, checkForWeapons) < 4) continue;
      const dst = this.dist(C);
      if (dst <= 1 || dst > 7) continue;
      targets.push(C);
    }
    if (targets.length) {
      const t = pick(targets);
      if (t.stat !== Stat.Dead && !t.lying && !t.handcuffed) this.shootAt(t);
    }
    const target = this.target;
    switch (this.mode) {
      case BotMode.Idle:
        this.walkTo(null);
        // Lasertag bots don't want to arrest anyone
        if (!this.lasercolor) this.lookForPerp();
        if (!this.mode && this.autoPatrol) this.mode = BotMode.StartPatrol;
        break;
      case BotMode.Hunt:
        // The original carries on after giving up, with no target
        if (this.frustration >= 8) {
          this.walkTo(null);
          this.backToIdle();
        }
        if (this.target) {
          const T = this.target;
          if (this.adjacent(T) && T.loc?.isTurf()) {
            this.stunAttack(T);
            this.mode = BotMode.PrepArrest;
            this.anchored = true;
            this.targetLastloc = T.loc;
            return true;
          }
          const olddist = this.dist(T);
          this.walkTo(T, 1, 200);
          if (this.dist(T) >= olddist) this.frustration++;
          else this.frustration = 0;
        } else this.backToIdle();
        break;
      case BotMode.PrepArrest:
        if (!target || !this.adjacent(target) || !target.loc?.isTurf() || amountParalyzed(target) < 4000) {
          this.backToHunt();
          return true;
        }
        if (canBeHandcuffed(target)) {
          if (!this.arrestType) {
            if (!target.handcuffed) this.cuff(target);
            else {
              this.backToIdle();
              return true;
            }
          }
        } else {
          this.backToIdle();
          return true;
        }
        break;
      case BotMode.Arrest:
        if (!target) {
          this.anchored = false;
          this.mode = BotMode.Idle;
          this.lastFound = world.time;
          this.frustration = 0;
          return true;
        }
        if (target.handcuffed) {
          this.backToIdle();
          return true;
        }
        if (!this.adjacent(target) || !target.loc?.isTurf() || (target.loc !== this.targetLastloc && amountParalyzed(target) < 4000)) {
          this.backToHunt();
          return true;
        }
        this.mode = BotMode.PrepArrest;
        this.anchored = false;
        break;
      case BotMode.StartPatrol:
        this.lookForPerp();
        this.startPatrol();
        break;
      case BotMode.Patrol:
        this.lookForPerp();
        this.botPatrol();
        break;
    }
    return true;
  }
  dist(A: Atom) {
    return A.z !== this.z ? Infinity : Math.max(Math.abs(A.x - this.x), Math.abs(A.y - this.y));
  }

  backToIdle() {
    this.anchored = false;
    this.mode = BotMode.Idle;
    this.target = null;
    this.lastFound = world.time;
    this.frustration = 0;
    // So it responds straight away
    queueMicrotask(() => this.handleAutomatedAction());
  }
  backToHunt() {
    this.anchored = false;
    this.frustration = 0;
    this.mode = BotMode.Hunt;
    queueMicrotask(() => this.handleAutomatedAction());
  }

  /** look_for_perp() */
  lookForPerp() {
    if (this.disabled) return;
    this.anchored = false;
    this.threatlevel = 0;
    const criteria = this.judgementCriteria();
    for (const C of world.mobsInView(this, 7)) {
      if (!(C instanceof Carbon) || C.stat || C.handcuffed) continue;
      if (C.name === this.oldtargetName && world.time < this.lastFound + 10000) continue;
      this.threatlevel = assessThreat(C, criteria, this.lasercolor, checkForWeapons);
      if (!this.threatlevel || this.threatlevel < 4) continue;
      this.target = C;
      this.oldtargetName = C.name;
      this.botSpeak(`Level ${this.threatlevel} infraction alert!`);
      this.playSound(pick(["sound/voice/ed209_20sec.ogg", "sound/voice/edplaceholder.ogg"]), 50, false);
      this.visibleMessage(`<b>${e(this.name)}</b> points at ${e(C.name)}!`);
      this.mode = BotMode.Hunt;
      queueMicrotask(() => this.handleAutomatedAction());
      break;
    }
  }

  override explode() {
    this.walkTo(null);
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    const Sa = world.spawn<Item & { buildStep: number; createdName: string }>("/obj/item/bot_assembly/ed209", Tsec);
    Sa.buildStep = 1;
    Sa.addOverlay({ icon: "icons/obj/aibots", state: "hs_hole" });
    Sa.createdName = this.name;
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    this.dropPart(this.cellType, Tsec);
    const gun = !this.lasercolor ? "/obj/item/gun/energy/e_gun/dragnet" : this.lasercolor === "b" ? "/obj/item/gun/energy/laser/bluetag" : "/obj/item/gun/energy/laser/redtag";
    const G = world.spawn<Item & { cell?: { charge: number } | null }>(gun, Tsec);
    if (G.cell) G.cell.charge = 0;
    G.updateIcon();
    if (prob(50)) {
      world.spawn("/obj/item/bodypart/l_leg/robot", Tsec);
      if (prob(25)) world.spawn("/obj/item/bodypart/r_leg/robot", Tsec);
    }
    // A helmet or a vest
    if (prob(25)) {
      if (prob(50)) world.spawn("/obj/item/clothing/head/helmet", Tsec);
      else {
        if (!this.lasercolor) this.dropPart(this.vestType, Tsec);
        if (this.lasercolor === "b") world.spawn("/obj/item/clothing/suit/bluetag", Tsec);
        if (this.lasercolor === "r") world.spawn("/obj/item/clothing/suit/redtag", Tsec);
      }
    }
    doSparks(3, true, this);
    world.spawn("/obj/effect/decal/cleanable/oil", this.loc);
    super.explode();
  }

  /** set_weapon(): the projectile and firing sound. A sane ED-209 fires nets, with a laser sound */
  setWeapon() {
    this.shootSound = "sound/weapons/laser.ogg";
    if (this.emagged === 2) this.projectile = this.lasercolor ? "/obj/item/projectile/beam/lasertag" : "/obj/item/projectile/beam";
    else if (!this.lasercolor) this.projectile = "/obj/item/projectile/energy/net";
    else if (this.lasercolor === "b") this.projectile = "/obj/item/projectile/beam/lasertag/bluetag";
    else if (this.lasercolor === "r") this.projectile = "/obj/item/projectile/beam/lasertag/redtag";
  }
  shootAt(target: Atom) {
    if (world.time <= this.lastfired + this.shotDelay) return;
    this.lastfired = world.time;
    const T = this.loc;
    const U = target.getTurf();
    if (!U || !T?.isTurf() || !this.projectile) return;
    this.playSound(this.shootSound, 50, true);
    fireProjectile(this.projectile, T, target, this);
  }

  override afterAttackAlien(user: Mob) {
    if (!this.target?.isType("/mob/living/carbon/alien") && user instanceof Carbon) {
      this.target = user;
      this.mode = BotMode.Hunt;
    }
  }

  override empAct(severity: number) {
    if (severity === 2 && prob(70)) severity = 1;
    super.empAct(severity);
    if (severity < 2) return;
    world.spawn("/obj/effect/temp_visual/emp", this.loc);
    const targets = world.mobsInView(this, 12).filter((C): C is Carbon => C instanceof Carbon && C.stat !== Stat.Dead);
    if (!targets.length) return;
    if (prob(50)) {
      const toshoot = pick(targets);
      if (prob(50) && this.emagged < 2) {
        this.emagged = 2;
        this.setWeapon();
        this.shootAt(toshoot);
        this.emagged = 0;
        this.setWeapon();
      } else this.shootAt(toshoot);
    } else if (prob(50)) {
      this.target = pick(targets);
      this.mode = BotMode.Hunt;
    }
  }

  /** UnarmedAttack(): a player-controlled ED-209 stuns, or cuffs the stunned */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (!this.on) return;
    if (A instanceof Carbon) {
      if (!isStun(A) || amountParalyzed(A) <= 0 || this.arrestType) this.stunAttack(A);
      else if (canBeHandcuffed(A) && !A.handcuffed) this.cuff(A);
      return;
    }
    return super.unarmedAttack(A, proximity);
  }
  /** RangedAttack() */
  override rangedAttack(A: Atom) {
    if (!this.on) return;
    this.shootAt(A);
  }

  stunAttack(C: Carbon) {
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    this.iconState = `${this.lasercolor}ed209-c`;
    this.addTimer(() => (this.iconState = `${this.lasercolor}ed209${this.on ? 1 : 0}`), 200);
    let threat = 5;
    C.paralyze(10000);
    C.stuttering = 5;
    if (C instanceof Human) threat = assessThreat(C, this.judgementCriteria(), "", checkForWeapons);
    log(LogCategory.Attack, `${this.name} stunned ${C.userkey ?? "npc"}/${C.name}`);
    if (this.declareArrests) {
      const location = this.getTurf()?.area.name ?? "";
      this.botSpeak(`${this.arrestType ? "Detaining" : "Arresting"} level ${threat} scumbag <b>${e(C.name)}</b> in ${e(location)}.`, this.radioChannel);
    }
    C.visibleMessage(`<span class='danger'>${e(this.name)} has stunned ${e(C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} has stunned you!</span>`);
  }
  cuff(C: Carbon) {
    this.mode = BotMode.Arrest;
    this.playSound("sound/weapons/cablecuff.ogg", 30, true, -2);
    C.visibleMessage(`<span class='danger'>${e(this.name)} is trying to put zipties on ${e(C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} is trying to put zipties on you!</span>`);
    this.addTimer(() => {
      if (!this.on || !this.adjacent(C) || !C.loc?.isTurf()) return;
      if (!C.handcuffed) {
        applyZipties(C);
        this.backToIdle();
      }
    }, 6000);
  }

  /** check_nap_violations(): false if the target can't pay for their arrest or detention */
  checkNapViolations(): boolean {
    if (!economyFlags.fullAncap) return true;
    const target = this.target;
    if (target instanceof Human) {
      const I = target.getIdCard() as (Item & { account?: number | null }) | null;
      if (!I) {
        this.say(`${this.marketVerb} NAP Violation: No ID card found.`);
        this.napViolation(target);
        return false;
      }
      const insurance = getAccount(I.account);
      if (!insurance) {
        this.say(`${this.marketVerb} NAP Violation: No bank account found.`);
        this.napViolation(target);
        return false;
      }
      const price = this.arrestType ? this.fairMarketPriceDetain : this.fairMarketPriceArrest;
      if (insurance.balance < price) {
        this.say(`${this.marketVerb} NAP Violation: Unable to pay.`);
        this.napViolation(target);
        return false;
      }
      insurance.balance -= price;
      this.say(`Thank you for your compliance. Your account been charged ${price} credits.`);
      departmentBudgets[this.paymentDepartment] = (departmentBudgets[this.paymentDepartment] ?? 0) + price;
    }
    return true;
  }
  /** nap_violation(): does nothing */
  napViolation(_violator: Mob) {}
}

export class ED209Bluetag extends ED209 {
  override type = "/mob/living/simple_animal/bot/ed209/bluetag";
  override lasercolor = "b";
}
export class ED209Redtag extends ED209 {
  override type = "/mob/living/simple_animal/bot/ed209/redtag";
  override lasercolor = "r";
}

registerType("/mob/living/simple_animal/bot/ed209", ED209);
registerType("/mob/living/simple_animal/bot/ed209/bluetag", ED209Bluetag);
registerType("/mob/living/simple_animal/bot/ed209/redtag", ED209Redtag);
