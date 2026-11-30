// simple animals. ian, runtime, poly, carp, mice, spiders, bears... ported from modules/mob/living/simple_animal.
// most of them are all data (the typetree has their stats), this is the shared brain
import type { HudPacket } from "@vmstation/shared";
import { ALL_DIRS, CARDINALS, dirTo } from "@vmstation/shared";
import { Living } from "./living";
import { type Mob, Stat, Intent } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Subsystem, Master } from "../../controllers/master";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

export class SimpleAnimal extends Living {
  override type = "/mob/living/simple_animal";
  iconLiving = "";
  iconDead = "";
  speak: string[] = [];
  speakEmote: string[] = [];
  emoteHear: string[] = [];
  emoteSee: string[] = [];
  speakChance = 0;
  turnsPerMove = 1;
  turnsSinceMove = 0;
  wander = 1;
  stopAutomatedMovementWhenPulled = 1;
  responseHelp = "pokes";
  responseDisarm = "shoves";
  responseHarm = "hits";
  harmIntentDamage = 3;
  meleeDamageLower = 0;
  meleeDamageUpper = 0;
  attacktext = "attacks";
  attackSound: string | null = null;
  friendlyVerb = "nuzzles";
  faction: string[] = ["neutral"];
  butcherResults: Record<string, number> | null = null;
  /** don't need air/temperature (carp live in space) */
  atmosRequirements: Record<string, number> | null = null;
  minbodytemp = 250;
  maxbodytemp = 350;
  unsuitableAtmosDamage = 2;
  deathsound: string | null = null;
  override dextrous = false;

  override initialize() {
    super.initialize();
    if (this.iconLiving) this.iconState = this.iconLiving;
    this.languages = ["*nope"];
  }

  override hasHands() {
    return this.dextrous;
  }

  override updateHealth() {
    // simple animals just have one health bar, the og did health = max - brute - fire (roughly)
    this.health = this.maxHealth - this.bruteLoss - this.fireLoss - this.toxLoss - this.oxyLoss;
    if (this.health <= 0 && this.stat !== Stat.Dead) this.death();
    this.updateHud();
  }
  override updateStat() {
    if (this.health <= 0) this.death();
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    super.death(gibbed);
    if (this.iconDead) this.iconState = this.iconDead;
    this.density = false;
    this.layer = 3.8;
    if (this.deathsound) this.playSound(this.deathsound, 50, true);
  }

  override revive(fullHeal = false) {
    const ok = super.revive(fullHeal);
    if (ok && this.iconLiving) this.iconState = this.iconLiving;
    this.density = true;
    return ok;
  }

  override updateIconState() {}

  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    user.changeNextMove(8);
    if (user.intent === Intent.Help) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.responseHelp} ${escapeHtml(this.name)}.</span>`);
      if (this.stat !== Stat.Dead && prob(30)) this.emote("wag");
      return true;
    }
    if (user.intent === Intent.Harm || user.intent === Intent.Disarm) {
      user.doAttackAnimation(this);
      this.adjustBruteLoss(user.intent === Intent.Harm ? this.harmIntentDamage : 0);
      this.playSound("sound/weapons/punch1.ogg", 25, true);
      this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} ${user.intent === Intent.Harm ? this.responseHarm : this.responseDisarm} ${escapeHtml(this.name)}!</span>`);
      log(LogCategory.Attack, `${user.ckey}/${user.name} ${this.responseHarm} ${this.name}`);
      this.onAttacked(user);
      return true;
    }
    if (user.intent === Intent.Grab) user.startPulling(this);
    return true;
  }

  override attackedBy(item: Item, user: Mob) {
    super.attackedBy(item, user);
    this.onAttacked(user);
  }

  /** someone hurt us. hostiles hold a grudge */
  onAttacked(user: Mob) {}

  override handleEnvironment() {
    // space proof critters (carp) don't care
    if (this.atmosRequirements === null) return;
    super.handleEnvironment(2);
  }

  /** one ai tick: wander, chatter */
  aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    if (this.speakChance && prob(this.speakChance)) {
      if (this.speak.length && prob(50)) this.say(pick(this.speak));
      else if (this.emoteHear.length && prob(50)) this.audibleMessage(`<span class='emote'><b>${escapeHtml(this.name)}</b> ${escapeHtml(pick(this.emoteHear))}</span>`);
      else if (this.emoteSee.length) this.visibleMessage(`<span class='emote'><b>${escapeHtml(this.name)}</b> ${escapeHtml(pick(this.emoteSee))}</span>`);
    }
    if (!this.wander || (this.pulledBy && this.stopAutomatedMovementWhenPulled) || this.buckledTo) return;
    if (++this.turnsSinceMove >= this.turnsPerMove) {
      this.turnsSinceMove = 0;
      this.glideMs = 200;
      this.step(pick(CARDINALS));
    }
  }

  override say(message: string) {
    if (this.speakEmote.length) this.audibleMessage(`<span class='game say'><span class='name'>${escapeHtml(this.name)}</span> ${escapeHtml(pick(this.speakEmote))}, "${escapeHtml(message)}"</span>`);
    else super.say(message);
  }

  override hudData(): HudPacket {
    return { kind: "simple", intent: this.intent, health: this.healthHud() };
  }

  /** butchering with a sharp thing (the og needed a knife) */
  override attackBy(item: Item, user: Mob) {
    if (this.stat === Stat.Dead && item.sharpness && this.butcherResults && user.intent === Intent.Harm) {
      void (async () => {
        user.toChat(`<span class='notice'>You begin to butcher ${escapeHtml(this.name)}...</span>`);
        if (!(await user.doAfter(40, this))) return;
        const t = this.getTurf();
        for (const [p, n] of Object.entries(this.butcherResults ?? {})) for (let i = 0; i < Number(n); i++) world.spawn(p, t);
        user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} butchers ${escapeHtml(this.name)}.</span>`);
        this.gib();
      })();
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** hostile mobs: find the nearest living thing not in our faction and go bite it */
export class HostileAnimal extends SimpleAnimal {
  override type = "/mob/living/simple_animal/hostile";
  target: Living | null = null;
  objDamage = 40;
  environmentSmash = 1;
  moveToDelay = 3;
  visionRange = 9;
  lastAttack = 0;
  override faction = ["hostile"];

  findTarget(): Living | null {
    let best: Living | null = null;
    let bestD = Infinity;
    for (const m of world.mobsInView(this, this.visionRange)) {
      if (!(m instanceof Living) || m === this || m.stat === Stat.Dead) continue;
      if (m instanceof SimpleAnimal && m.faction.some((f) => this.faction.includes(f))) continue;
      if (m.isType("/mob/living/silicon/ai")) continue;
      const d = Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y));
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  override onAttacked(user: Mob) {
    if (user instanceof Living && !this.client) this.target = user;
  }

  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    if (!this.target || this.target.stat === Stat.Dead || this.target.destroyed || this.target.z !== this.z || Math.max(Math.abs(this.target.x - this.x), Math.abs(this.target.y - this.y)) > this.visionRange) {
      this.target = this.findTarget();
    }
    const t = this.target;
    if (!t) return super.aiTick();
    if (world.adjacent(this, t)) {
      this.attackTarget(t);
      return;
    }
    const d = dirTo(this.x, this.y, t.x, t.y);
    this.glideMs = 150;
    if (!this.step(d)) {
      // stuck? try a sidestep, smash stuff if we're the smashing type
      const blocked = this.getTurf()?.getStep(d);
      if (blocked && this.environmentSmash) for (const c of blocked.contents) if (c.density && (c as any).takeDamage && prob(30)) (c as any).takeDamage(this.objDamage, "brute", "melee");
      this.step(pick(ALL_DIRS));
    }
  }

  attackTarget(t: Living) {
    if (Date.now() - this.lastAttack < 1000) return;
    this.lastAttack = Date.now();
    this.faceAtom(t);
    const dmg = rand(this.meleeDamageLower, this.meleeDamageUpper);
    t.attackedUnarmed(this, dmg, this.attacktext, this.attackSound ?? "sound/weapons/bite.ogg");
  }
}

/** pets: ian, runtime, poly etc. they're simple animals that don't fight back */
export class Pet extends SimpleAnimal {
  override type = "/mob/living/simple_animal/pet";
}

class SimpleAISubsystem extends Subsystem {
  override name = "npcpool";
  override wait = 5;
  override priority = 32;
  override fire() {
    for (const m of world.mobs) {
      if (!(m instanceof SimpleAnimal) || m.client) continue;
      // only think when someone could be watching, like the og's AI_IDLE when no clients nearby
      try {
        m.aiTick();
      } catch (e) {
        console.warn(`npc ${m.type} AI threw an error`, e);
      }
    }
  }
}
Master.add(new SimpleAISubsystem());

registerType("/mob/living/simple_animal", SimpleAnimal);
registerType("/mob/living/simple_animal/hostile", HostileAnimal);
registerType("/mob/living/simple_animal/pet", Pet);
