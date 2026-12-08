// Securitrons (mob/living/simple_animal/bot/secbot.dm) and General Beepsky (SuperBeepsky.dm). A securitron judges
// everyone in view by the criteria it is set to check (identification, weapons, warrants), hunts down anyone rated
// level 4 or higher, stuns them with its baton and zipties them, announcing the arrest on its radio channel. It
// retaliates against anyone who hits, shoots or throws things at it. Under Anarcho-Capitalist mode it bills the
// arrested, and beats those who can't pay.
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import { Intent, Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable, ThrownThing } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { Bot, BotMode, SEC_BOT } from "./bot";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { assessThreat, checkForWeapons, JUDGE_EMAGGED, JUDGE_IDCHECK, JUDGE_RECORDCHECK, JUDGE_WEAPONCHECK } from "../../combat/threat";
import { economyFlags, getAccount, departmentBudgets } from "../../economy";
import { doSparks } from "../../effects/effects";
import { hasGravity } from "../../power/gravity";
import { log, LogCategory } from "../../../log";
import { pick, prob } from "../../util";

/** C.handcuffed = new /obj/item/restraints/handcuffs/cable/zipties/used(C), then update_handcuffed() */
export function applyZipties(C: Carbon) {
  const ties = world.spawn<Item>("/obj/item/restraints/handcuffs/cable/zipties/used", C);
  if (C instanceof Human) C.equipToSlot(ties, "handcuffed", true);
  else C.handcuffed = ties;
  C.dropAllHeld();
  C.stopPulling();
  C.updateHud();
}

/** canBeHandcuffed(): two arms to cuff */
export function canBeHandcuffed(C: Carbon) {
  return C.getNumArms(false) >= 2;
}

export class Secbot extends Bot {
  override type = "/mob/living/simple_animal/bot/secbot";
  override radioKey = "/obj/item/encryptionkey/secbot";
  override radioChannel = "Security";
  override botType = SEC_BOT;
  override model = "Securitron";
  override botCoreType = "/obj/machinery/bot_core/secbot";
  override windowId = "autosec";
  override windowName = "Automatic Security Unit v1.6";
  override allowPai = false;
  override pathImageColor = "#FF0000";
  override damageCoeff: Record<string, number> = { brute: 0.5, fire: 0.7, tox: 0, clone: 0, stamina: 0, oxy: 0 };

  batonType = "/obj/item/melee/baton";
  weapon: Item | null = null;
  target: Carbon | null = null;
  oldtargetName: string | null = null;
  threatlevel = 0;
  /** Where the target was when stunned */
  targetLastloc: Atom | null = null;
  lastFound = 0;
  /** Announce arrests on the security channel */
  declareArrests = true;
  /** Arrest people with no ID */
  idcheck = false;
  /** Arrest people carrying weapons without weapons access */
  weaponscheck = false;
  /** Check security records */
  checkRecords = true;
  /** Detain (stun only) rather than arrest */
  arrestType = false;
  /** Charged to the violator on arrest; one who can't pay gets beaten instead */
  fairMarketPriceArrest = 25;
  /** Charged each time the violator is stunned on detain */
  fairMarketPriceDetain = 5;
  /** Only used for NAP violation beatdowns on non-grievous securitrons */
  weaponForce = 20;
  marketVerb = "Suspect";
  paymentDepartment = "SEC";

  /** initial(base_speed) */
  initialBaseSpeed = 0;

  override initialize() {
    super.initialize();
    this.initialBaseSpeed = this.baseSpeed;
    this.intent = Intent.Harm;
    this.weapon = world.spawn<Item>(this.batonType, null);
    this.updateIcon();
    this.addJobAccess("Detective");
  }
  override destroy() {
    this.weapon?.qdel();
    this.weapon = null;
    super.destroy();
  }

  override updateIconState() {
    if (this.mode === BotMode.Hunt) {
      this.iconState = `${this.baseIconState()}-c`;
      return;
    }
    super.updateIconState();
  }
  override turnOff() {
    super.turnOff();
    this.mode = BotMode.Idle;
  }
  override botReset() {
    super.botReset();
    this.target = null;
    this.oldtargetName = null;
    this.anchored = false;
    this.walkTo(null);
    this.lastFound = world.time;
  }

  /** electrocute_act(): shocks only make it angry, and faster for six seconds */
  override electrocuteAct(): number | false {
    if (this.baseSpeed < this.initialBaseSpeed + 3) {
      this.baseSpeed += 3;
      this.addTimer(() => (this.baseSpeed -= 3), 60);
      this.playSound("sound/machines/defib_zap.ogg", 50);
      this.visibleMessage(`<span class='warning'>${e(this.name)} shakes and speeds up!</span>`);
    }
    return false;
  }

  override setCustomTexts() {
    this.textHack = `You overload ${this.name}'s target identification system.`;
    this.textDehack = `You reboot ${this.name} and restore the target identification.`;
    this.textDehackFail = `${this.name} refuses to accept your authority!`;
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += `<TT><B>Securitron v1.6 controls</B></TT><BR><BR>Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>Maintenance panel panel is ${this.open ? "opened" : "closed"}`;
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      dat += `<BR>Arrest Unidentifiable Persons: ${this.link({ operation: "idcheck" }, this.idcheck ? "Yes" : "No")}<BR>`;
      dat += `Arrest for Unauthorized Weapons: ${this.link({ operation: "weaponscheck" }, this.weaponscheck ? "Yes" : "No")}<BR>`;
      dat += `Arrest for Warrant: ${this.link({ operation: "ignorerec" }, this.checkRecords ? "Yes" : "No")}<BR>`;
      dat += `Operating Mode: ${this.link({ operation: "switchmode" }, this.arrestType ? "Detain" : "Arrest")}<BR>`;
      dat += `Report Arrests${this.link({ operation: "declarearrests" }, this.declareArrests ? "Yes" : "No")}<BR>`;
      dat += `Auto Patrol: ${this.link({ operation: "patrol" }, this.autoPatrol ? "On" : "Off")}`;
    }
    return dat;
  }
  override topic(user: Mob, params: Record<string, unknown>): boolean {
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

  /** judgement_criteria() */
  judgementCriteria(): number {
    let final = 0;
    if (this.idcheck) final |= JUDGE_IDCHECK;
    if (this.checkRecords) final |= JUDGE_RECORDCHECK;
    if (this.weaponscheck) final |= JUDGE_WEAPONCHECK;
    if (this.emagged === 2) final |= JUDGE_EMAGGED;
    return final;
  }
  assess(C: Mob): number {
    return assessThreat(C, this.judgementCriteria(), "", checkForWeapons);
  }

  /** retaliate(): whoever attacks it is six levels more of a threat */
  retaliate(H: Mob) {
    this.threatlevel = this.assess(H) + 6;
    if (this.threatlevel >= 4 && H instanceof Carbon) {
      this.target = H;
      this.mode = BotMode.Hunt;
    }
  }
  /** special_retaliate_after_attack(): General Beepsky's parry */
  specialRetaliateAfterAttack(_user: Mob): boolean {
    return false;
  }

  override attackHand(H: Mob) {
    if (H.intent === Intent.Harm || H.intent === Intent.Disarm) {
      this.retaliate(H);
      if (this.specialRetaliateAfterAttack(H)) return true;
    }
    return super.attackHand(H);
  }
  override attackBy(W: Item, user: Mob) {
    const r = super.attackBy(W, user);
    // Any intent but harm heals with a welder, so that shouldn't anger it
    if (W.isTool("welder") && user.intent !== Intent.Harm) return r;
    if (!W.isTool("screwdriver") && W.force && !this.target && W.damtype !== "stamina") {
      this.retaliate(user);
      if (this.specialRetaliateAfterAttack(user)) return true;
    }
    return r;
  }
  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) {
      if (user) {
        user.toChat(`<span class='danger'>You short out ${e(this.name)}'s target assessment circuits.</span>`);
        this.oldtargetName = user.name;
      }
      this.audibleMessage(`<span class='danger'>${e(this.name)} buzzes oddly!</span>`);
      this.declareArrests = false;
      this.updateIcon();
    }
    return r;
  }
  override bulletAct(P: Atom & { damageType?: string; damage?: number; nodamage?: boolean; firer?: Mob | null }) {
    if (P.isType("/obj/item/projectile/beam") || P.isType("/obj/item/projectile/bullet")) {
      if (P.damageType === "fire" || P.damageType === "brute") {
        if (!P.nodamage && (P.damage ?? 0) < this.health && P.firer instanceof Human) this.retaliate(P.firer);
      }
    }
    return super.bulletAct(P);
  }
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item && AM.throwforce < this.health && AM.thrownBy instanceof Human) this.retaliate(AM.thrownBy);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** UnarmedAttack(): a player-controlled securitron stuns, or cuffs the stunned */
  override unarmedAttackSpecial(A: Atom): boolean {
    if (!this.on) return true;
    if (A instanceof Carbon) {
      if (amountParalyzed(A) <= 0 || this.arrestType) {
        if (!this.checkNapViolations()) this.stunAttack(A, true);
        else this.stunAttack(A);
      } else if (canBeHandcuffed(A) && !A.handcuffed) this.cuff(A);
      return true;
    }
    return super.unarmedAttackSpecial(A);
  }

  cuff(C: Carbon) {
    this.mode = BotMode.Arrest;
    this.playSound("sound/weapons/cablecuff.ogg", 30, true, -2);
    C.visibleMessage(`<span class='danger'>${e(this.name)} is trying to put zipties on ${e(C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} is trying to put zipties on you!</span>`);
    this.addTimer(() => this.attemptHandcuff(C), 60);
  }
  /** attempt_handcuff(): cancelled if it moved off or they got into a closet */
  attemptHandcuff(C: Carbon) {
    if (!this.on || !this.adjacent(C) || !C.loc?.isTurf()) return;
    if (!C.handcuffed) {
      applyZipties(C);
      this.playSound("law", 50, false);
      this.backToIdle();
    }
  }

  stunAttack(C: Carbon, harm = false) {
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    this.iconState = "secbot-c";
    this.addTimer(() => this.updateIcon(), 2);
    if (harm) void this.weapon?.attack(C, this);
    C.stuttering = 5;
    C.paralyze(100);
    const threat = this.assess(C);
    log(LogCategory.Attack, `${this.name} stunned ${C.ckey ?? "npc"}/${C.name}`);
    if (this.declareArrests) {
      const location = this.getTurf()?.area.name ?? "";
      this.botSpeak(`${this.arrestType ? "Detaining" : "Arresting"} level ${threat} scumbag <b>${e(C.name)}</b> in ${e(location)}.`, this.radioChannel);
    }
    C.visibleMessage(`<span class='danger'>${e(this.name)} has stunned ${e(C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} has stunned you!</span>`);
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    const target = this.target;
    switch (this.mode) {
      case BotMode.Idle:
        this.walkTo(null);
        this.lookForPerp();
        // Still idle, and set to patrol
        if (!this.mode && this.autoPatrol) this.mode = BotMode.StartPatrol;
        break;
      case BotMode.Hunt:
        // It can't reach the perp for long enough: give up
        if (this.frustration >= 8) {
          this.walkTo(null);
          this.backToIdle();
          return true;
        }
        if (target) {
          if (this.adjacent(target) && target.loc?.isTurf()) {
            if (!this.checkNapViolations()) this.stunAttack(target, true);
            else this.stunAttack(target);
            this.mode = BotMode.PrepArrest;
            this.anchored = true;
            this.targetLastloc = target.loc;
            return true;
          }
          const olddist = this.dist(target);
          this.walkTo(target, 1, 4);
          if (this.dist(target) >= olddist) this.frustration++;
          else this.frustration = 0;
        } else this.backToIdle();
        break;
      case BotMode.PrepArrest:
        // They got away, got into a closet or are about to get up: hunt again
        if (!target || !this.adjacent(target) || !target.loc?.isTurf() || amountParalyzed(target) < 40) {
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
          if (!this.checkNapViolations()) {
            this.stunAttack(target, true);
            return true;
          }
          this.backToIdle();
          return true;
        }
        // They moved and are about to get up, or are out of reach: prepare the arrest again
        if (!this.adjacent(target) || !target.loc?.isTurf() || (target.loc !== this.targetLastloc && amountParalyzed(target) < 40)) {
          this.backToHunt();
          return true;
        }
        // Try the arrest again if the target escapes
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
    queueMicrotask(() => this.handleAutomatedAction());
  }
  backToHunt() {
    this.anchored = false;
    this.frustration = 0;
    this.mode = BotMode.Hunt;
    queueMicrotask(() => this.handleAutomatedAction());
  }

  /** look_for_perp(): a criminal in view */
  lookForPerp() {
    this.anchored = false;
    for (const C of world.mobsInView(this, 7)) {
      if (!(C instanceof Carbon) || C.stat || C.handcuffed) continue;
      if (C.name === this.oldtargetName && world.time < this.lastFound + 100) continue;
      this.threatlevel = this.assess(C);
      if (!this.threatlevel || this.threatlevel < 4) continue;
      this.target = C;
      this.oldtargetName = C.name;
      this.foundPerp(C);
      this.mode = BotMode.Hunt;
      queueMicrotask(() => this.handleAutomatedAction());
      break;
    }
  }
  /** What it says and does on spotting a perp */
  foundPerp(C: Carbon) {
    this.botSpeak(`Level ${this.threatlevel} infraction alert!`);
    this.playSound(pick(["sound/voice/beepsky/criminal.ogg", "sound/voice/beepsky/justice.ogg", "sound/voice/beepsky/freeze.ogg"]), 50, false);
    this.visibleMessage(`<b>${e(this.name)}</b> points at ${e(C.name)}!`);
  }

  override explode() {
    this.walkTo(null);
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    const Sa = world.spawn<Item & { buildStep: number; createdName: string }>("/obj/item/bot_assembly/secbot", Tsec);
    Sa.buildStep = 1;
    Sa.addOverlay({ icon: "icons/obj/aibots", state: "hs_hole" });
    Sa.createdName = this.name;
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    this.dropPart(this.batonType, Tsec);
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    doSparks(3, this);
    world.spawn("/obj/effect/decal/cleanable/oil", this.loc);
    super.explode();
  }

  override afterAttackAlien(user: Mob) {
    if (!this.target?.isType("/mob/living/carbon/alien") && user instanceof Carbon) {
      this.target = user;
      this.mode = BotMode.Hunt;
    }
  }

  /** Crossed(): anyone walking into it while it chases someone else trips over it */
  override crossed(AM: Movable, oldLoc: Atom | null) {
    const T = this.getTurf();
    if (T && hasGravity(T as Turf) && AM instanceof Living && this.target) {
      if (!(AM instanceof Carbon) || this.dist(this.target) <= 1) return;
      this.knockOver(AM);
      return;
    }
    super.crossed(AM, oldLoc);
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

/** AmountParalyzed(), in deciseconds */
function amountParalyzed(L: Living) {
  return Math.max(0, (L.paralyzedUntil - Date.now()) / 100);
}

export class Beepsky extends Secbot {
  override type = "/mob/living/simple_animal/bot/secbot/beepsky";
  override autoPatrol = true;
  override explode() {
    const Tsec = this.getTurf();
    world.spawn("/obj/item/stock_parts/cell/potato", Tsec);
    const S = world.spawn<Item>("/obj/item/reagent_containers/food/drinks/drinkingglass/shotglass", Tsec);
    (S as Item & { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/consumable/ethanol/whiskey", 15);
    (S as Item & { onReagentChange?(): void }).onReagentChange?.();
    super.explode();
  }
}
export class BeepskyJr extends Beepsky {
  override type = "/mob/living/simple_animal/bot/secbot/beepsky/jr";
  override initialize() {
    super.initialize();
    this.resize = 0.8;
  }
}
export class Pingsky extends Secbot {
  override type = "/mob/living/simple_animal/bot/secbot/pingsky";
  override radioChannel = "AI Private";
}

/** General Beepsky: four energy swords, and no intention of taking anyone alive */
export class Grievous extends Secbot {
  override type = "/mob/living/simple_animal/bot/secbot/grievous";
  override batonType = "/obj/item/melee/transforming/energy/sword/saber";
  override baseSpeed = 4;
  blockChance = 50;
  override weaponForce = 30;

  override initialize() {
    super.initialize();
    this.weapon?.attackSelf(this);
  }
  /** bullet_act(): every shot is deflected (BULLET_ACT_BLOCK), see the mobProjectileHit listener below */
  deflect(P: Atom) {
    this.visibleMessage(`${e(this.name)} deflects ${e(P.name)} with its energy swords!`);
    this.playSound("sound/weapons/blade1.ogg", 50, true);
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (AM === this.target) {
      this.visibleMessage(`${e(this.name)} flails his swords and cuts ${e(AM.name)}!`);
      this.playSound("sound/effects/beepskyspinsabre.ogg", 100, true, -1);
      this.stunAttack(this.target);
    }
  }
  override specialRetaliateAfterAttack(user: Mob): boolean {
    if (this.mode !== BotMode.Hunt) return false;
    if (prob(this.blockChance)) {
      this.visibleMessage(`${e(this.name)} deflects ${e(user.name)}'s attack with his energy swords!`);
      this.playSound("sound/weapons/blade1.ogg", 50, true, -1);
      return true;
    }
    return false;
  }
  /** stun_attack(): criminals don't deserve to live */
  override stunAttack(C: Carbon) {
    void this.weapon?.attack(C, this);
    this.playSound("sound/weapons/blade1.ogg", 50, true, -1);
    if (C.stat === Stat.Dead) {
      this.addTimer(() => this.updateIcon(), 2);
      this.backToIdle();
    }
  }
  override handleAutomatedAction(): boolean {
    // The base bot's calls and summons are skipped, as in the original
    if (!this.on) return false;
    const target = this.target;
    switch (this.mode) {
      case BotMode.Idle:
        this.updateIcon();
        this.walkTo(null);
        this.lookForPerp();
        if (!this.mode && this.autoPatrol) this.mode = BotMode.StartPatrol;
        break;
      case BotMode.Hunt:
        this.updateIcon();
        this.playSound("sound/effects/beepskyspinsabre.ogg", 100, true, -1);
        // General Beepsky doesn't give up so easily
        if (this.frustration >= 20) {
          this.walkTo(null);
          this.backToIdle();
          return true;
        }
        if (target) {
          if (this.adjacent(target) && target.loc?.isTurf()) {
            // stun_attack() can clear the target if they're dead, so this is set first
            this.targetLastloc = target.loc;
            this.stunAttack(target);
            this.anchored = true;
            return true;
          }
          const olddist = this.dist(target);
          this.walkTo(target, 1, 4);
          if (this.dist(target) >= olddist) this.frustration++;
          else this.frustration = 0;
        } else this.backToIdle();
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
  override foundPerp(C: Carbon) {
    this.botSpeak(`Level ${this.threatlevel} infraction alert!`);
    this.playSound(pick(["sound/voice/beepsky/criminal.ogg", "sound/voice/beepsky/justice.ogg", "sound/voice/beepsky/freeze.ogg"]), 50, false);
    this.playSound("sound/weapons/saberon.ogg", 50, true, -1);
    this.visibleMessage(`${e(this.name)} ignites his energy swords!`);
    this.iconState = "grievous-c";
    this.visibleMessage(`<b>${e(this.name)}</b> points at ${e(C.name)}!`);
  }
  override explode() {
    this.walkTo(null);
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} lets out a huge cough as it blows apart!</span>`);
    const Tsec = this.getTurf();
    const Sa = world.spawn<Item & { buildStep: number; createdName: string }>("/obj/item/bot_assembly/secbot", Tsec);
    Sa.buildStep = 1;
    Sa.addOverlay({ icon: "icons/obj/aibots", state: "hs_hole" });
    Sa.createdName = this.name;
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    doSparks(3, this);
    for (let i = 0; i <= 4; i++) this.dropPart(this.batonType, Tsec);
    world.spawn("/obj/effect/decal/cleanable/oil", Tsec);
    this.qdel();
  }
}
export class GrievousToy extends Grievous {
  override type = "/mob/living/simple_animal/bot/secbot/grievous/toy";
  override batonType = "/obj/item/toy/sword";
  override weaponForce = 0;
}

// General Beepsky's bullet_act() returns BULLET_ACT_BLOCK: the shot does nothing
world.events.on("mobProjectileHit", (target: Living, P: Atom, out: { blocked: boolean }) => {
  if (!(target instanceof Grievous)) return;
  target.deflect(P);
  out.blocked = true;
});

registerType("/mob/living/simple_animal/bot/secbot", Secbot);
registerType("/mob/living/simple_animal/bot/secbot/beepsky", Beepsky);
registerType("/mob/living/simple_animal/bot/secbot/beepsky/jr", BeepskyJr);
registerType("/mob/living/simple_animal/bot/secbot/pingsky", Pingsky);
registerType("/mob/living/simple_animal/bot/secbot/grievous", Grievous);
registerType("/mob/living/simple_animal/bot/secbot/grievous/toy", GrievousToy);
