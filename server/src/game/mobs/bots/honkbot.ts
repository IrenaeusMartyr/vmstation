// Honkbots (mob/living/simple_animal/bot/honkbot.dm). A honkbot patrols, honks at passers-by, and chases anyone it
// rates level 4 or higher (by their security records), honking at them; hit it and it airhorns you to the floor once
// before losing interest. Emagged, it never lets go, and blasts its evil horn sounds. People trip over it.
import { BulletAct } from "../../../engine/atom";
import type { Projectile } from "../../combat/weapons";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Intent, Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable, ThrownThing } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { Bot, BotMode, HONK_BOT } from "./bot";
import { Carbon, Human } from "../human";
import { Living } from "../living";
import { assessThreat, JUDGE_EMAGGED, JUDGE_RECORDCHECK } from "../../combat/threat";
import { adjustEarDamage } from "../../medical/internal_organs/ears";
import { doSparks } from "../../effects/effects";
import { log, LogCategory } from "../../../log";
import { pick, prob } from "../../util";

export class Honkbot extends Bot {
  override type = "/mob/living/simple_animal/bot/honkbot";
  override damageCoeff: Record<string, number> = { brute: 1, fire: 1, tox: 0, clone: 0, stamina: 0, oxy: 0 };
  // It has no security key, and doesn't use the radio anyway
  override radioKey = "/obj/item/encryptionkey/headset_service";
  override radioChannel = "Service";
  override botType = HONK_BOT;
  override model = "Honkbot";
  override botCoreType = "/obj/machinery/bot_core/honkbot";
  override windowId = "autohonk";
  override windowName = "Honkomatic Bike Horn Unit v1.0.7";
  override pathImageColor = "#FF69B4";

  honksound = "sound/items/bikehorn.ogg";
  spamFlag = false;
  cooldowntime = 3000;
  cooldowntimehorn = 1000;
  /** The original sets this to the target's name after a honk, leaving it chasing a name it can never reach */
  target: Carbon | string | null = null;
  oldtargetName: string | null = null;
  targetLastloc: Atom | null = null;
  lastFound = 0;
  threatlevel = 0;
  /** It speaks only to honk */
  declareArrests = false;
  idcheck = true;
  fcheck = true;
  checkRecords = true;
  arrestType = false;
  weaponscheck = true;
  bikehorn = "/obj/item/bikehorn";
  private blinkToken = 0;

  override initialize() {
    super.initialize();
    this.updateIcon();
    this.autoPatrol = true;
    this.addJobAccess("Clown");
  }

  spamFlagFalse() {
    this.spamFlag = false;
  }
  /** sensor_blink(): the sensor light, for half a second */
  sensorBlink() {
    this.iconState = "honkbot-c";
    const token = ++this.blinkToken;
    this.addTimer(() => token === this.blinkToken && this.updateIcon(), 500);
  }
  /** react_ping(): the first sound on creation */
  reactPing() {
    this.playSound("sound/machines/ping.ogg", 50, true, -1);
    this.spamFlag = true;
    this.sensorBlink();
    // Calibrates before starting to honk
    this.addTimer(() => this.spamFlagFalse(), 1800);
  }
  reactBuzz() {
    this.playSound("sound/machines/buzz-sigh.ogg", 50, true, -1);
    this.sensorBlink();
  }

  override botReset() {
    super.botReset();
    this.target = null;
    this.oldtargetName = null;
    this.anchored = false;
    this.walkTo(null);
    this.lastFound = world.time;
    this.spamFlag = false;
  }
  override setCustomTexts() {
    this.textHack = `You overload ${this.name}'s sound control system`;
    this.textDehack = `You reboot ${this.name} and restore the sound control system.`;
    this.textDehackFail = `${this.name} refuses to accept your authority!`;
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += `<TT><B>Honkomatic Bike Horn Unit v1.0.7 controls</B></TT><BR><BR>Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>Maintenance panel panel is ${this.open ? "opened" : "closed"}`;
    if (!this.locked || this.isSiliconOrAdmin(user)) dat += `<BR> Auto Patrol: ${this.link({ operation: "patrol" }, this.autoPatrol ? "On" : "Off")}`;
    return dat;
  }

  judgementCriteria(): number {
    let final = 0;
    if (this.checkRecords) final |= JUDGE_RECORDCHECK;
    if (this.emagged === 2) final |= JUDGE_EMAGGED;
    return final;
  }
  retaliate(H: Mob) {
    this.threatlevel = assessThreat(H, this.judgementCriteria()) + 6;
    if (this.threatlevel >= 4 && H instanceof Carbon) {
      this.target = H;
      this.mode = BotMode.Hunt;
    }
  }

  override attackHand(H: Mob) {
    if (H.intent === Intent.Harm) {
      this.retaliate(H);
      this.addTimer(() => this.reactBuzz(), 500);
    }
    return super.attackHand(H);
  }
  override attackBy(W: Item, user: Mob) {
    if (!W.isTool("screwdriver") && W.force && !this.target && W.damtype !== "stamina") {
      this.retaliate(user);
      this.addTimer(() => this.reactBuzz(), 500);
    }
    return super.attackBy(W, user);
  }
  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) {
      if (user) {
        user.toChat(`<span class='danger'>You short out ${e(this.name)}'s sound control system. It gives out an evil laugh!!</span>`);
        this.oldtargetName = user.name;
      }
      this.audibleMessage(`<span class='danger'>${e(this.name)} gives out an evil laugh!</span>`);
      this.playSound("sound/machines/honkbot_evil_laugh.ogg", 75, true, -1);
      this.updateIcon();
    }
    return r;
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    // The original's operator precedence: any beam, a burn bullet, or a brute shot from a human that it could survive
    const beam = P.isType("/obj/item/projectile/beam");
    const burnBullet = P.isType("/obj/item/projectile/bullet") && P.damageType === "fire";
    const bruteShot = P.damageType === "brute" && !P.nodamage && P.damage < this.health && P.firer instanceof Human;
    if ((beam || burnBullet || bruteShot) && P.firer instanceof Mob) this.retaliate(P.firer as Mob);
    return super.bulletAct(P, defZone);
  }

  /** UnarmedAttack(): honk at people (airhorn them, emagged), or at the floor */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (!this.on) return;
    if (A instanceof Carbon) {
      if (this.emagged <= 1) this.honkAttack(A);
      else if (!A.isParalyzed() || this.arrestType) this.stunAttack(A);
      return super.unarmedAttack(A, proximity);
    }
    if (!this.spamFlag) this.bikeHorn();
    return;
  }

  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (AM instanceof Item) {
      this.playSound(this.honksound, 50, true, -1);
      if (AM.throwforce < this.health && AM.thrownBy instanceof Human) this.retaliate(AM.thrownBy);
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }

  /** bike_horn() */
  bikeHorn() {
    if (this.emagged <= 1) {
      if (!this.spamFlag) {
        this.playSound(this.honksound, 50, true, -1);
        this.spamFlag = true;
        this.sensorBlink();
        this.addTimer(() => this.spamFlagFalse(), this.cooldowntimehorn);
      }
    } else if (this.emagged === 2) {
      // Emagged honkbots spam short and memorable sounds
      if (!this.spamFlag) {
        this.playSound("honkbot_e", 50, false);
        this.spamFlag = true;
        this.iconState = "honkbot-e";
        const token = ++this.blinkToken;
        this.addTimer(() => token === this.blinkToken && this.updateIcon(), 3000);
      }
      this.addTimer(() => this.spamFlagFalse(), this.cooldowntimehorn);
    }
  }
  /** honk_attack(): the horn */
  honkAttack(_C: Carbon) {
    if (this.spamFlag) return;
    this.playSound(this.honksound, 50, true, -1);
    this.spamFlag = true;
    this.sensorBlink();
    this.addTimer(() => this.spamFlagFalse(), this.cooldowntimehorn);
  }
  /** stun_attack(): the airhorn */
  stunAttack(C: Carbon) {
    if (!this.spamFlag) {
      this.playSound("sound/items/AirHorn.ogg", 100, true, -1);
      this.sensorBlink();
    }
    if (this.spamFlag) return;
    if (C instanceof Human) {
      C.stuttering = 20;
      // Far less damage than the H.O.N.K.
      adjustEarDamage(C, 0, 5);
      C.jitteriness = Math.max(C.jitteriness, 50, 0);
      C.paralyze(6000);
      // Players can't spam it
      if (this.client) this.spamFlag = true;
      if (this.emagged <= 1) {
        // Honk once, then leave
        this.threatlevel = assessThreat(C, this.judgementCriteria()) - 6;
        this.target = this.oldtargetName;
      } else this.threatlevel = 6; // An emagged honkbot never lets you go
      this.addTimer(() => this.spamFlagFalse(), this.cooldowntime);
      log(LogCategory.Attack, `${this.name} honked ${C.userkey ?? "npc"}/${C.name}`);
      C.visibleMessage(`<span class='danger'>${e(this.name)} has honked ${e(C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} has honked you!</span>`);
    } else {
      C.stuttering = 20;
      C.paralyze(8000);
      this.addTimer(() => this.spamFlagFalse(), this.cooldowntime);
    }
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    switch (this.mode) {
      case BotMode.Idle:
        this.walkTo(null);
        this.lookForPerp();
        if (!this.mode && this.autoPatrol) this.mode = BotMode.StartPatrol;
        break;
      case BotMode.Hunt: {
        // It gives up more easily than a securitron
        if (this.frustration >= 5) {
          this.walkTo(null);
          this.backToIdle();
          return true;
        }
        const target = this.target;
        if (!target) {
          this.backToIdle();
          break;
        }
        // A name left over from a honk: never adjacent, and never any closer
        if (typeof target === "string") {
          this.frustration++;
          break;
        }
        if (this.adjacent(target) && target.loc?.isTurf()) {
          if (this.threatlevel <= 4) this.honkAttack(target);
          else if (this.threatlevel >= 6) {
            this.stunAttack(target);
            this.anchored = false;
            this.targetLastloc = target.loc;
          }
          return true;
        }
        const olddist = this.dist(target);
        this.walkTo(target, 1, 200);
        if (this.dist(target) >= olddist) this.frustration++;
        else this.frustration = 0;
        break;
      }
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

  /** look_for_perp(): honk at the innocent nearby, chase the guilty */
  lookForPerp() {
    this.anchored = false;
    for (const C of world.mobsInView(this, 7)) {
      if (!(C instanceof Carbon) || C.stat || C.handcuffed) continue;
      if (C.name === this.oldtargetName && world.time < this.lastFound + 10000) continue;
      this.threatlevel = assessThreat(C, this.judgementCriteria());
      if (this.threatlevel <= 3) {
        // Keep the range short for patrolling
        if (this.dist(C) <= 4 && world.inView(this, C, 4) && !this.spamFlag) this.bikeHorn();
      } else if (this.threatlevel >= 10) this.bikeHorn();
      else if (this.threatlevel >= 4) {
        if (this.spamFlag) continue;
        this.target = C;
        this.oldtargetName = C.name;
        this.bikeHorn();
        this.botSpeak("Honk!");
        this.visibleMessage(`<b>${e(this.name)}</b> starts chasing ${e(C.name)}!`);
        this.mode = BotMode.Hunt;
        queueMicrotask(() => this.handleAutomatedAction());
        break;
      }
    }
  }

  override explode() {
    this.walkTo(null);
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    // No cardboard or assembly: it's a very frail material
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    world.spawn(this.bikehorn, Tsec);
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    doSparks(3, true, this);
    world.spawn("/obj/effect/decal/cleanable/oil", this.loc);
    super.explode();
  }

  override afterAttackAlien(user: Mob) {
    const t = this.target;
    if (!(t instanceof Living && t.isType("/mob/living/carbon/alien")) && user instanceof Carbon) {
      this.target = user;
      this.mode = BotMode.Hunt;
    }
  }

  /** Crossed(): you're far more likely to trip over a honkbot */
  override crossed(AM: Movable, oldLoc: Atom | null) {
    if (AM instanceof Living && this.on) {
      if (prob(30)) {
        const C = AM;
        const t = this.target;
        if (!(C instanceof Carbon) || (t && typeof t !== "string" && this.dist(t) <= 1)) return;
        C.visibleMessage(`<span class='warning'>${pick([`${e(C.name)} dives out of ${e(this.name)}'s way!`, `${e(C.name)} stumbles over ${e(this.name)}!`, `${e(C.name)} jumps out of ${e(this.name)}'s path!`, `${e(C.name)} trips over ${e(this.name)} and falls!`, `${e(C.name)} topples over ${e(this.name)}!`, `${e(C.name)} leaps out of ${e(this.name)}'s way!`])}</span>`);
        C.paralyze(1000);
        this.playSound("sound/misc/sadtrombone.ogg", 50, true, -1);
        if (!this.client) this.botSpeak("Honk!");
        this.sensorBlink();
        return;
      }
    }
    super.crossed(AM, oldLoc);
  }
}

registerType("/mob/living/simple_animal/bot/honkbot", Honkbot);
