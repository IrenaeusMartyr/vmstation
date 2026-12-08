// Monkeys. Ported from modules/mob/living/carbon/monkey/{monkey,combat,life}.dm: they wander about, get into
// mischief (picking things up, snatching them out of people's hands), and remember who hurt them. An angry
// monkey screeches, recruits its friends, grabs the best weapon it can find, disarms or mauls its attacker,
// and runs away when it's badly hurt. Aggressive monkeys (jungle fever) go after everyone
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Subsystem, Master } from "../../controllers/master";
import { Carbon, Human, adjustEarDamageOf } from "./human";
import { BODY_ZONE_CHEST, ranZone, takeOverallDamage } from "./bodyparts";
import { Living, type AnimalAttackerLiving } from "./living";
import { CARDINALS, dirTo } from "@vmstation/shared";
import { pick, prob, rand } from "../util";

const e = escapeHtml;
const enum Mode { Idle, Hunt, Flee, Dispose }
const FLEE_HEALTH = 50, ENEMY_VISION = 9, FLEE_VISION = 4, ITEM_SNATCH_DELAY = 25, SHENANIGAN_PROB = 5;
const ATTACK_DISARM_PROB = 50, WEAPON_PROB = 20, RECRUIT_PROB = 25, SWITCH_TARGET_PROB = 25;
const RETALIATE_HARM_PROB = 95, RETALIATE_DISARM_PROB = 20, FRUSTRATION_LIMIT = 8, DISPOSE_FRUSTRATION_LIMIT = 16;

export class Monkey extends Carbon {
  override type = "/mob/living/carbon/monkey";
  /** IsAdvancedToolUser(): only in monkey mode */
  override isAdvancedToolUser() {
    return !!this.mind?.antagDatums.some((d) => d.type === "/datum/antagonist/monkey" || d.type.startsWith("/datum/antagonist/monkey/"));
  }
  /** can_use_guns(): monkeys always can */
  override canUseGuns(): boolean {
    return true;
  }
  override getBloodId(): string | null {
    return "/datum/reagent/blood";
  }

  /** UnarmedAttack(): a monkey's paw */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackPaw(this);
  }

  /** attack_animal(): a bite to the chest, a hand or a leg, with no armour check */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    const damage = rand(M.meleeDamageLower, M.meleeDamageUpper);
    const damZone = pick([BODY_ZONE_CHEST, "l_hand", "r_hand", "l_leg", "r_leg"]);
    const affecting = this.getBodypart(ranZone(damZone)) ?? this.getBodypart(BODY_ZONE_CHEST);
    this.applyDamage(damage, M.meleeDamageType, affecting?.bodyZone ?? BODY_ZONE_CHEST);
    return true;
  }
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-m" });
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-m" });
  }
  /** monkey/ex_act(): devastation gibs it; a heavy blast burns and batters it, a light one batters it; both hurt its ears and may knock it out */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    super.exAct(severity, target);
    switch (severity) {
      case 1:
        this.gib();
        return;
      case 2:
        takeOverallDamage(this, 60, 60);
        this.damageClothes(200, "brute", "bomb");
        adjustEarDamageOf(this, 30, 120);
        if (prob(70)) this.unconscious(200);
        break;
      case 3:
        takeOverallDamage(this, 30, 0);
        this.damageClothes(50, "brute", "bomb");
        adjustEarDamageOf(this, 15, 60);
        if (prob(50)) this.unconscious(160);
        break;
    }
  }
  mode = Mode.Idle;
  target: Living | null = null;
  grudges = new Map<Living, number>();
  pickupTarget: Item | null = null;
  pickupTimer = 0;
  blacklist = new WeakMap<Item, number>();
  frustration = 0;
  lastDist = 0;
  pickpocketing = false;
  aggressive = false;
  /** MONKEY_DISPOSE: the bin a downed enemy is going into */
  bodyDisposal: Atom | null = null;
  disposingBody = false;
  override initialize() {
    super.initialize();
    this.realName = this.name;
    // create_internal_organs() (medical/organs.ts)
    world.events.emit("monkeyCreated", this);
  }
  dist(a: Atom) {
    return a.z === this.z ? Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) : Infinity;
  }
  stepToward(a: Atom) {
    if (this.adjacent(a)) return;
    this.glideMs = 150;
    const d = dirTo(this.x, this.y, a.x, a.y);
    if (!this.step(d)) this.step(pick(CARDINALS));
  }
  shouldTarget(l: Living) {
    if (l === this || l.stat === Stat.Dead) return false;
    if (this.aggressive && !(l instanceof Monkey)) return true;
    return this.grudges.has(l);
  }
  battleScreech() {
    if (prob(30)) this.emote(pick(["roar", "screech"]), false);
  }
  /** Get angry at someone, and let the troop know */
  retaliate(l: Living) {
    this.mode = Mode.Hunt;
    this.target = l;
    this.grudges.set(l, (this.grudges.get(l) ?? 0) + 1);
    for (const m of world.mobsInView(this, ENEMY_VISION)) if (m instanceof Monkey && m !== this && m.mode === Mode.Idle && prob(RECRUIT_PROB)) {
      m.battleScreech();
      m.target = l;
      m.mode = Mode.Hunt;
    }
  }
  backToIdle() {
    if (this.pulling) this.stopPulling();
    this.mode = Mode.Idle;
    this.target = null;
    this.frustration = 0;
    this.bodyDisposal = null;
  }
  equipItem(i: Item) {
    if (i.anchored || i.destroyed) return;
    this.putInActiveHand(i);
  }
  async pickpocket(m: Mob) {
    const item = this.pickupTarget;
    if (!item) return;
    if ((await this.doAfter(ITEM_SNATCH_DELAY, m)) && item.loc === m && this.pickupTarget === item) {
      m.unequip(item, true);
      item.forceMove(this.getTurf());
      this.equipItem(item);
      m.visibleMessage(`<span class='danger'>${e(this.name)} snatches ${e(item.name)} from ${e(m.name)}.</span>`, `<span class='userdanger'>${e(this.name)} snatched ${e(item.name)}!</span>`);
    }
    this.pickpocketing = false;
    this.pickupTarget = null;
    this.pickupTimer = 0;
  }
  /** monkey_attack(): swing whatever we're holding, or bite */
  monkeyAttack(t: Living) {
    const weapon = this.getActiveHeld();
    this.faceAtom(t);
    if (this.intent === Intent.Disarm && t instanceof Human) {
      const theirs = [t.getActiveHeld(), t.getInactiveHeld()].find((x): x is Item => !!x);
      if (theirs && prob(50)) {
        t.unequip(theirs, true);
        theirs.forceMove(t.getTurf());
        t.visibleMessage(`<span class='danger'>${e(this.name)} has disarmed ${e(t.name)}!</span>`);
        this.pickupTarget = theirs;
        return;
      }
    }
    if (weapon && weapon.force > 0) void weapon.attack(t, this);
    else {
      t.attackedUnarmed(this, rand(1, 3), "bites", "sound/weapons/bite.ogg");
      world.events.emit("monkeyBite", this, t);
    }
  }
  handleCombat() {
    if (this.pickupTarget) {
      const p = this.pickupTarget;
      if (this.stat !== Stat.Conscious || this.restrained() || (this.blacklist.get(p) ?? 0) > 0 || p.destroyed) this.pickupTarget = null;
      else if (++this.pickupTimer >= 4) {
        this.blacklist.set(p, (this.blacklist.get(p) ?? 0) + 1);
        this.pickupTarget = null;
        this.pickupTimer = 0;
      } else {
        this.stepToward(p.loc?.isTurf() ? p : (p.loc as Atom) ?? p);
        if (this.adjacent(p) || (p.loc && this.adjacent(p.loc))) {
          for (const h of [...this.held]) if (h) this.dropItem(h);
          if (p.loc?.isTurf()) {
            this.equipItem(p);
            this.pickupTarget = null;
            this.pickupTimer = 0;
          } else if (p.loc && (p.loc as Atom & { isMob?(): boolean }).isMob?.() && !this.pickpocketing) {
            const m = p.loc as Mob;
            this.pickpocketing = true;
            m.visibleMessage(`${e(this.name)} starts trying to take ${e(p.name)} from ${e(m.name)}`, `${e(this.name)} tries to take ${e(p.name)}!`);
            void this.pickpocket(m);
          }
        }
        return true;
      }
    }
    switch (this.mode) {
      case Mode.Idle: {
        const around = world.mobsInView(this, ENEMY_VISION);
        for (const l of around) {
          if (!(l instanceof Living) || l === this) continue;
          // should_target(): enemies, conscious or not
          if (!this.grudges.has(l) && !(this.aggressive && !(l instanceof Monkey))) continue;
          if (l.stat === Stat.Conscious) {
            this.battleScreech();
            this.retaliate(l);
            return true;
          }
          // an enemy who's down: into the disposals with them
          const bin = [...world.inRange(this, ENEMY_VISION)].find((a) => a.isType("/obj/machinery/disposal") && world.inView(this, a, ENEMY_VISION));
          if (bin) {
            this.target = l;
            this.bodyDisposal = bin;
            this.mode = Mode.Dispose;
            return true;
          }
        }
        if (!this.pickupTarget && prob(SHENANIGAN_PROB)) {
          const near = [...world.inRange(this, 2)].find((a): a is Item => a instanceof Item && a.loc?.isTurf() === true && !a.anchored && !(this.blacklist.get(a) ?? 0) && world.inView(this, a, 2));
          if (near) this.pickupTarget = near;
          else {
            const h = world.mobsInView(this, 2).find((m): m is Human => m instanceof Human && m !== (this as Mob));
            const it = h ? [h.getActiveHeld(), h.getInactiveHeld()].find((x): x is Item => !!x) : null;
            if (it) this.pickupTarget = it;
          }
        }
        return false;
      }
      case Mode.Hunt: {
        if (this.health < FLEE_HEALTH) {
          this.mode = Mode.Flee;
          return true;
        }
        const t = this.target;
        if (!t || t.destroyed || t.stat !== Stat.Conscious) return this.backToIdle(), true;
        // Grab a better weapon now and then
        if (!this.pickupTarget && prob(WEAPON_PROB)) {
          const best = this.getActiveHeld()?.force ?? 0;
          const w = [...world.inRange(this, 2)].find((a): a is Item => a instanceof Item && a.loc?.isTurf() === true && a.force > best && !(this.blacklist.get(a) ?? 0));
          if (w) this.pickupTarget = w;
        }
        for (const m of world.mobsInView(this, ENEMY_VISION)) {
          if (m instanceof Monkey && m !== this && m.mode === Mode.Idle && prob(RECRUIT_PROB)) {
            m.battleScreech();
            m.target = t;
            m.mode = Mode.Hunt;
          } else if (m instanceof Living && m !== t && this.shouldTarget(m) && m.stat === Stat.Conscious && prob(SWITCH_TARGET_PROB)) {
            this.target = m;
            return true;
          }
        }
        if (this.frustration >= FRUSTRATION_LIMIT) return this.backToIdle(), true;
        if (this.adjacent(t) && t.loc?.isTurf()) {
          const armed = t instanceof Human && !!(t.getActiveHeld() || t.getInactiveHeld());
          this.intent = armed && prob(ATTACK_DISARM_PROB) ? Intent.Disarm : Intent.Harm;
          this.monkeyAttack(t);
          return true;
        }
        const d = this.dist(t);
        this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
        this.lastDist = d;
        this.stepToward(t);
        return true;
      }
      case Mode.Dispose: {
        const t = this.target;
        const bin = this.bodyDisposal;
        if (!t || t.destroyed || !bin || bin.destroyed || this.frustration >= DISPOSE_FRUSTRATION_LIMIT) return this.backToIdle(), true;
        if (t.pulledBy !== this && !(t.pulledBy instanceof Monkey)) {
          // go get the body
          if (this.adjacent(t) && t.loc?.isTurf()) {
            this.intent = Intent.Grab;
            this.startPulling(t);
          } else {
            const d = this.dist(t);
            this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
            this.lastDist = d;
            this.stepToward(t);
          }
        } else if (!this.disposingBody) {
          // drag it to the bin and stuff it in
          if (this.adjacent(bin)) {
            this.disposingBody = true;
            this.addTimer(() => {
              if (this.target && this.bodyDisposal && this.adjacent(this.bodyDisposal)) void (this.bodyDisposal as Atom & { mouseDrop(d: Atom, u: Mob): Promise<boolean> }).mouseDrop(this.target, this);
              this.disposingBody = false;
              this.backToIdle();
            }, 5);
          } else {
            const d = this.dist(bin);
            this.frustration = d >= this.lastDist ? this.frustration + 1 : 0;
            this.lastDist = d;
            this.stepToward(bin);
          }
        }
        return true;
      }
      case Mode.Flee: {
        const threats = world.mobsInView(this, FLEE_VISION).filter((m): m is Living => m instanceof Living && this.grudges.has(m));
        if (!threats.length) return this.backToIdle(), true;
        const t = threats[0];
        this.glideMs = 150;
        this.step(dirTo(t.x, t.y, this.x, this.y)) || this.step(pick(CARDINALS));
        return true;
      }
    }
    return false;
  }
  aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated() || this.destroyed) return;
    // Pulled around? Occasionally take offence
    if (this.pulledBy instanceof Living && prob(5)) this.retaliate(this.pulledBy);
    if (this.handleCombat()) return;
    // Wander like any other animal
    if (prob(25) && !this.pulledBy && !this.buckledTo) {
      this.glideMs = 200;
      this.step(pick(CARDINALS));
    }
  }
  /** Hit it and it'll probably hit back */
  override attackHand(user: Mob) {
    const r = super.attackHand(user);
    if (user instanceof Living && user !== this && this.stat === Stat.Conscious) {
      if (user.intent === Intent.Harm && prob(RETALIATE_HARM_PROB)) this.retaliate(user);
      else if (user.intent === Intent.Disarm && prob(RETALIATE_DISARM_PROB)) this.retaliate(user);
    }
    return r;
  }
  override attackedBy(item: Item, user: Mob) {
    super.attackedBy(item, user);
    if (user instanceof Living && user !== this && this.stat === Stat.Conscious && item.force > 0) this.retaliate(user);
  }
}

class MonkeySubsystem extends Subsystem {
  override name = "monkeys";
  override wait = 5;
  override priority = 33;
  override fire() {
    for (const m of world.mobs) if (m instanceof Monkey) m.aiTick();
  }
}
Master.add(new MonkeySubsystem());

registerType("/mob/living/carbon/monkey", Monkey);
