// Simple animals. ian, runtime, poly, carp, mice, spiders, bears... ported from modules/mob/living/simple_animal.
// Most of them are all data (the typetree has their stats), this is the shared brain
import type { HudPacket } from "@vmstation/shared";
import { ALL_DIRS, CARDINALS, dirTo } from "@vmstation/shared";
import { Living, type DamageKind } from "./living";
import { Mob, Stat, Intent } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { resolvedVars } from "../../engine/typetree";
import { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { Subsystem, Master } from "../../controllers/master";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";
import { define } from "../../engine/typetree";

/** One entry of a loot list: a path, and the vars of a modified type (`/obj/item/claymore/weak{name = "holy sword"}`) */
interface LootEntry {
  path: string;
  vars?: Record<string, unknown>;
}

/** A var's value in a modified type: a string, a number, rgb(), or a #define */
function parseLootValue(raw: string): unknown {
  const s = raw.trim();
  if (/^".*"$/.test(s)) return s.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(s);
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return define(s);
}

/** Split at the commas outside braces and parentheses */
function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "{" || ch === "(") depth++;
    else if (ch === "}" || ch === ")") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** A loot list the typetree keeps as source because it holds modified types: `list(/obj/a{name = "b"}, /obj/c)` */
function parseRawLoot(raw: string): LootEntry[] {
  const body = /^list\((.*)\)$/s.exec(raw.trim())?.[1] ?? "";
  return splitTopLevel(body, ",").map((entry): LootEntry | null => {
    const m = /^\s*(\/[\w/]+)\s*(?:\{(.*)\})?\s*$/s.exec(entry);
    if (!m) return null;
    const vars: Record<string, unknown> = {};
    for (const assignment of splitTopLevel(m[2] ?? "", ";")) {
      const [k, ...v] = assignment.split("=");
      if (k?.trim() && v.length) vars[k.trim().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = parseLootValue(v.join("="));
    }
    return { path: m[1], vars: Object.keys(vars).length ? vars : undefined };
  }).filter((x): x is LootEntry => !!x);
}

/** The loot list as drop_loot() walks it: a list of paths or parsed entries, or an associative list (each key once,
 * as `for(var/i in loot)` walks it) */
function lootList(loot: unknown): LootEntry[] {
  const keys: unknown[] = Array.isArray(loot) ? loot : loot && typeof loot === "object" ? Object.keys(loot) : [];
  return keys.map((k): LootEntry => {
    if (k && typeof k === "object") {
      const o = k as { path?: string; $type?: string; vars?: Record<string, unknown> };
      return { path: o.path ?? o.$type ?? "", vars: o.vars };
    }
    return { path: /\/[\w/]+/.exec(String(k))?.[0] ?? "" };
  }).filter((x) => x.path);
}

export class SimpleAnimal extends Living {
  /** healable: brute packs work on it, and implants go in */
  healable: boolean | number = 1;
  override canBeImplanted(): boolean {
    return !!this.healable;
  }
  /** attack_hulk(): a fifteen brute punch */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    if ((user as Living).hasTrait?.(Trait.Pacifism)) {
      user.toChat(`<span class='warning'>You don't want to hurt ${escapeHtml(this.name)}!</span>`);
      return false;
    }
    super.attackHulk(user, true);
    this.playSound("punch", 25, true, -1);
    this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} punches ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} punches you!</span>`);
    this.adjustBruteLoss(15);
    return true;
  }
  override type = "/mob/living/simple_animal";
  /** Innate access, on an internal ID card */
  accessCard: (Item & { access: number[] }) | null = null;
  getIdCard() {
    return this.accessCard;
  }
  override getAccess(): number[] {
    return this.accessCard?.access ?? [];
  }
  iconLiving = "";
  iconDead = "";
  /** icon_gib: the bursting animation, if it has one */
  iconGib: string | null = null;
  /** simple_animal/gib(): its butchering results drop as it bursts */
  override gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    if (this.butcherResults) {
      const Tsec = this.getTurf();
      for (const [path, n] of Object.entries(this.butcherResults)) for (let i = 0; i < Number(n); i++) world.spawn(path, Tsec);
    }
    super.gib(noBrain, noOrgans, noBodyparts);
  }
  override gibAnimation() {
    if (this.iconGib) world.spawn("/obj/effect/temp_visual/gib_animation/animal", this.loc, { iconState: this.iconGib });
  }
  /** blood_volume: pets, farm animals and a few megafauna bleed */
  bloodVolume = 0;
  override getBloodId(): string | null {
    return this.bloodVolume ? "/datum/reagent/blood" : null;
  }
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
  /** melee_damage_type: what its attacks deal (swarmers shock for stamina) */
  meleeDamageType: DamageKind = "brute";
  attacktext = "attacks";
  attackSound: string | null = null;
  friendlyVerb = "nuzzles";
  faction: string[] = ["neutral"];
  butcherResults: Record<string, number> | null = null;
  /** Don't need air/temperature (carp live in space) */
  atmosRequirements: Record<string, number> | null = null;
  minbodytemp = 250;
  maxbodytemp = 350;
  unsuitableAtmosDamage = 2;
  deathsound: string | null = null;
  override dextrous = false;
  /** MALE/FEMALE/NEUTER/PLURAL from the typetree (Lisa, Ian, the cats); make_babies needs it */
  gender: "male" | "female" | "neuter" | "plural" = "neuter";

  override initialize() {
    super.initialize();
    const g = resolvedVars(this.type).gender as { $raw?: string } | string | undefined;
    const raw = typeof g === "string" ? g : g?.$raw;
    if (raw && ["MALE", "FEMALE", "NEUTER", "PLURAL"].includes(raw.toUpperCase())) this.gender = raw.toLowerCase() as SimpleAnimal["gender"];
    if (this.iconLiving) this.iconState = this.iconLiving;
    const loot = resolvedVars(this.type).loot as { $raw?: string } | undefined;
    if (loot && typeof loot === "object" && typeof loot.$raw === "string") this.loot = parseRawLoot(loot.$raw);
  }

  override hasHands() {
    return this.dextrous;
  }
  override canHoldItems() {
    return this.dextrous;
  }
  override isAdvancedToolUser() {
    return this.dextrous;
  }

  /** damage_coeff: how much of each damage type actually hurts. Stamina does nothing to simple animals by default */
  damageCoeff: Record<string, number> = { brute: 1, fire: 1, tox: 1, clone: 1, stamina: 0, oxy: 1 };

  /** adjustHealth(): every kind of damage a simple animal takes is kept as brute loss */
  adjustHealth(amount: number, update = true, forced = false): number {
    if (!forced && this.hasTrait(Trait.Godmode)) return 0;
    this.bruteLoss = Math.round(Math.max(0, Math.min(this.bruteLoss + amount, this.maxHealth)) * 10) / 10;
    if (update) this.updateHealth();
    return amount;
  }
  private coeffed(kind: string, amount: number, update: boolean, forced: boolean): number {
    if (forced) return this.adjustHealth(amount, update, forced);
    const c = this.damageCoeff[kind] ?? 1;
    return c ? this.adjustHealth(amount * c, update, forced) : 0;
  }
  override adjustBruteLoss(amount: number, update = true, forced = false) {
    return this.coeffed("brute", amount, update, forced);
  }
  override adjustFireLoss(amount: number, update = true, forced = false) {
    return this.coeffed("fire", amount, update, forced);
  }
  override adjustOxyLoss(amount: number, update = true, forced = false) {
    return this.coeffed("oxy", amount, update, forced);
  }
  override adjustToxLoss(amount: number, update = true, forced = false) {
    return this.coeffed("tox", amount, update, forced);
  }
  override adjustCloneLoss(amount: number, update = true, forced = false) {
    return this.coeffed("clone", amount, update, forced);
  }
  override adjustStaminaLoss(_amount: number, _update = true) {
    return 0;
  }

  /** blob_act() */
  override blobAct(_B: Atom | null): unknown {
    this.adjustBruteLoss(20);
    return undefined;
  }

  /** speed: movement delay, where the default of 1 moves like a running human */
  speed = 1;
  override movementDelay() {
    return Math.max(0.5, super.movementDelay() + this.speed - 1);
  }

  /** obj_damage: how hard it hits objects (0 = it only nuzzles them) */
  objDamage = 0;
  /** environment_smash: smashes walls and the like as it goes */
  environmentSmash = 0;
  /**
   * UnarmedAttack() -> attack_animal(): a player-controlled animal without hands attacks (or nuzzles) whatever it
   * clicks. Dextrous animals use their hands instead. Returns true when it handled the click
   */
  /** toggle_ai(AI_OFF): frozen in time, or otherwise switched off */
  aiOff = false;
  /** del_on_death: gone the moment it dies */
  delOnDeath = 0;
  /** deathmessage: the deathgasp's message in its place */
  deathmessage = "";
  /** flip_on_death */
  flipOnDeath = false;
  /** loot: what it leaves behind when it dies */
  loot: unknown = [];

  /** sentience_act(): called when the animal gains a mind of its own (sentience potions, the sentience event) */
  sentienceAct() {
    // To prevent any weirdness
    this.aiOff = true;
  }

  /** Called after an alien's attack_alien() on this animal (the securitron turns on its attacker) */
  afterAttackAlien(_user: Mob) {}

  /** UnarmedAttack(): attack_animal() on it, unless dextrous, when anything but a mob gets a hand */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (!this.dextrous) return super.unarmedAttack(A, proximity);
    if (A instanceof Mob) return;
    if (!A.attackHandSignal(this)) A.attackHand(this);
    this.updateInhands();
  }

  /** attack_drone(): no kicking dogs even as a rogue drone. Use a weapon */
  override attackDrone(M: Mob) {
    if (M.intent === Intent.Harm) return;
    super.attackDrone(M);
  }

  /** force_threshold: hits at or below this do nothing */
  forceThreshold = 0;

  /** attack_threshold_check(): hits that its damage_coeff brings to the force threshold or below leave it unharmed */
  attackThresholdCheck(damage: number, damagetype: DamageKind = "brute", armorcheck = "melee"): boolean {
    const coeff = this.damageCoeff[damagetype === "burn" ? "fire" : damagetype] ?? 0;
    const temp = coeff ? damage * coeff : 0;
    if (temp >= 0 && temp <= this.forceThreshold) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} looks unharmed.</span>`);
      return false;
    }
    this.applyDamage(damage, damagetype, null, this.getArmor("", armorcheck));
    return true;
  }

  /** attack_animal(): another animal's bite, past the force threshold */
  override attackAnimal(M: SimpleAnimal): boolean {
    if (!super.attackAnimal(M)) return false;
    return this.attackThresholdCheck(rand(M.meleeDamageLower, M.meleeDamageUpper), M.meleeDamageType);
  }

  /**
   * simple_animal/ex_act(): devastation gibs it unless its bomb armour holds (then it takes 500 brute); heavy and light
   * blasts do 60 and 30 brute, a third less if its armour holds
   */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    super.exAct(severity, target);
    const bombArmor = this.getArmor("", "bomb");
    switch (severity) {
      case 1:
        if (prob(bombArmor)) this.adjustBruteLoss(500);
        else this.gib();
        return;
      case 2: {
        let bloss = 60;
        if (prob(bombArmor)) bloss = bloss / 1.5;
        this.adjustBruteLoss(bloss);
        break;
      }
      case 3: {
        let bloss = 30;
        if (prob(bombArmor)) bloss = bloss / 1.5;
        this.adjustBruteLoss(bloss);
        break;
      }
    }
  }

  override updateHealth() {
    // Simple animals just have one health bar, the original did health = max - brute - fire (roughly)
    this.health = this.maxHealth - this.getBruteLoss() - this.getFireLoss() - this.toxLoss - this.oxyLoss;
    if (this.health <= 0 && this.stat !== Stat.Dead) this.death();
    this.updateHud();
  }
  override updateStat() {
    if (this.health <= 0) this.death();
  }

  /** drop_loot() */
  dropLoot(): void {
    for (const { path, vars } of lootList(this.loot)) world.spawn(path, this.loc, vars);
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.dropLoot();
    if (this.dextrous) this.dropAllHeld();
    if (!gibbed && (this.deathsound || this.deathmessage || !this.delOnDeath)) this.emote("deathgasp", false);
    if (this.delOnDeath) {
      super.death(gibbed);
      // Prevent infinite loops if the mob's destroy() is overridden in such a manner as to cause a call to death() again
      this.delOnDeath = 0;
      this.qdel();
      return;
    }
    this.health = 0;
    if (this.iconDead) this.iconState = this.iconDead;
    if (this.flipOnDeath) this.turn = (this.turn + 180) % 360;
    this.density = false;
    this.layer = 3.8;
    super.death(gibbed);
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

  /** Someone hurt us. Hostiles hold a grudge */
  onAttacked(user: Mob) {}

  override handleEnvironment() {
    // Space proof critters (carp) don't care
    if (this.atmosRequirements === null) return;
    super.handleEnvironment(2);
  }

  /** One ai tick: wander, chatter */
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

  override hudData(): HudPacket {
    return { kind: "simple", intent: this.intent, health: this.healthHud(), actions: this.actionButtons(), alerts: this.thrownAlerts() };
  }

  /** Butchering with a sharp thing (the original needed a knife) */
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

/** Set by combat/weapons.ts, so simple animals can shoot without importing the gun code */
export const combatHooks: { fireProjectile: ((type: string, from: Turf, target: Atom, firer: Mob | null) => unknown) | null } = { fireProjectile: null };

/** Hostile mobs: find the nearest living thing not in our faction and go bite it (or shoot it, from a distance) */
export class HostileAnimal extends SimpleAnimal {
  override type = "/mob/living/simple_animal/hostile";
  target: Living | null = null;
  override objDamage = 40;
  override environmentSmash = 1;
  moveToDelay = 3;
  visionRange = 9;
  /** Once something catches our eye, we look further (Aggro()) */
  aggroVisionRange = 9;
  baseVisionRange = 9;
  lastAttack = 0;
  nextMoveAt = 0;
  override faction = ["hostile"];
  /** stat_attack = DEAD: corpses are targets too (headslugs looking for a host) */
  attacksDead = false;
  // hostile.dm ranged attacks
  ranged = 0;
  rapid = 0;
  rapidFireDelay = 2;
  projectiletype: string | null = null;
  projectilesound: string | null = null;
  casingtype: string | null = null;
  rangedCooldown = 0;
  rangedCooldownTime = 30;
  rangedMessage = "fires";
  /** Back off when they get this close (hivelords, syndicate gunmen) */
  retreatDistance: number | null = null;
  /** Don't come closer than this */
  minimumDistance = 1;
  /** targets_from: where reach is measured from, when not the mob itself (a pilot's mech) */
  targetsFrom: Atom | null = null;
  iconAggro: string | null = null;

  override initialize() {
    super.initialize();
    this.baseVisionRange = this.visionRange;
  }
  /** LoseTarget() */
  loseTarget() {
    this.target = null;
    this.loseAggro();
  }
  aggro() {
    if (this.visionRange === this.aggroVisionRange) return;
    this.visionRange = this.aggroVisionRange;
    if (this.iconAggro && this.stat !== Stat.Dead) this.iconState = this.iconAggro;
  }
  loseAggro() {
    if (this.visionRange === this.baseVisionRange) return;
    this.visionRange = this.baseVisionRange;
    if (this.iconAggro && this.stat !== Stat.Dead) this.iconState = this.iconLiving;
  }
  /** OpenFire(): a volley at the target */
  openFire(t: Atom) {
    this.visibleMessage(`<span class='danger'><b>${escapeHtml(this.name)}</b> ${escapeHtml(this.rangedMessage)} at ${escapeHtml(t.name)}!</span>`);
    if (this.rapid > 1) for (let i = 0; i < this.rapid; i++) this.addTimer(() => this.shoot(t), i * this.rapidFireDelay);
    else this.shoot(t);
    this.rangedCooldown = world.time + this.rangedCooldownTime;
  }
  shoot(t: Atom) {
    const from = this.getTurf();
    if (!from || t.destroyed || t === this || !combatHooks.fireProjectile) return;
    let type = this.projectiletype;
    if (this.casingtype) {
      type = String((resolvedVars(this.casingtype) as { projectileType?: unknown }).projectileType ?? "") || null;
      world.spawn(this.casingtype, from); // the spent casing
    }
    if (!type) return;
    if (this.projectilesound) this.playSound(this.projectilesound, 100, true);
    combatHooks.fireProjectile(type, from, t, this);
  }
  findTarget(): Living | null {
    let best: Living | null = null;
    let bestD = Infinity;
    for (const m of world.mobsInView(this, this.visionRange)) {
      if (!(m instanceof Living) || m === this || (m.stat === Stat.Dead && !this.attacksDead)) continue;
      if (m instanceof SimpleAnimal && m.faction.some((f) => this.faction.includes(f))) continue;
      if (m.isType("/mob/living/silicon/ai") || !this.canAttack(m)) continue;
      const filter = { skip: false };
      world.events.emit("hostileTargetFilter", this, m, filter);
      if (filter.skip) continue;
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
  /** CanAttack(): what a kind of hostile mob refuses to go after */
  canAttack(_theTarget: Atom): boolean {
    return true;
  }

  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    if (!this.target || !this.canAttack(this.target) || (this.target.stat === Stat.Dead && !this.attacksDead) || this.target.destroyed || this.target.z !== this.z || Math.max(Math.abs(this.target.x - this.x), Math.abs(this.target.y - this.y)) > this.visionRange) {
      this.target = this.findTarget();
    }
    const t = this.target;
    if (!t) {
      this.loseAggro();
      return super.aiTick();
    }
    this.aggro();
    const adjacent = world.adjacent(this.targetsFrom ?? this, t);
    const dist = Math.max(Math.abs(t.x - this.x), Math.abs(t.y - this.y));
    // MoveToTarget(): shoot when not in melee range, keep our distance, then hit them if they're next to us
    if (this.ranged && !adjacent && world.time >= this.rangedCooldown) this.openFire(t);
    if (adjacent) this.attackTarget(t);
    if (world.time < this.nextMoveAt) return;
    this.nextMoveAt = world.time + this.moveToDelay;
    if (this.retreatDistance !== null && dist <= this.retreatDistance) {
      this.glideMs = 150;
      this.step(dirTo(t.x, t.y, this.x, this.y)) || this.step(pick(ALL_DIRS));
      return;
    }
    if (adjacent || dist <= this.minimumDistance) return;
    const d = dirTo(this.x, this.y, t.x, t.y);
    this.glideMs = 150;
    if (!this.step(d)) {
      // Stuck? try a sidestep, smash stuff if we're the smashing type
      const blocked = this.getTurf()?.getStep(d);
      if (blocked && this.environmentSmash) for (const c of blocked.contents) if (c.density && (c as any).takeDamage && prob(30)) (c as any).takeDamage(this.objDamage, "brute", "melee");
      this.step(pick(ALL_DIRS));
    }
  }

  /** AttackingTarget(): attack_animal() on the target */
  attackTarget(t: Living) {
    if (Date.now() - this.lastAttack < 1000) return;
    this.lastAttack = Date.now();
    t.attackAnimal(this);
  }

  /** UnarmedAttack(): what's clicked becomes the target and is attacked, unless a dextrous one handles an object */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (this.dextrous && !(A instanceof Mob)) return super.unarmedAttack(A, proximity);
    if (A instanceof Living) {
      this.target = A;
      this.lastAttack = 0;
      this.attackTarget(A);
    } else A.attackAnimal(this);
  }
}

/**
 * retaliate.dm: peaceful until hurt. Then everything it can see outside its faction (or inside it, for the
 * attack_same ones like goats) becomes an enemy, its friends nearby join in, and it only ever fights enemies
 */
export class RetaliateAnimal extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate";
  enemies = new Set<Living>();
  attackSame = 0;
  sameFaction(m: Living) {
    return m instanceof SimpleAnimal && m.faction.some((f) => this.faction.includes(f));
  }
  override findTarget(): Living | null {
    if (!this.enemies.size) return null;
    let best: Living | null = null;
    let bestD = Infinity;
    for (const m of world.mobsInView(this, this.visionRange)) {
      if (!(m instanceof Living) || !this.enemies.has(m) || m.stat === Stat.Dead) continue;
      const d = Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y));
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }
  retaliate() {
    const around = world.mobsInView(this, this.visionRange);
    for (const m of around) {
      if (!(m instanceof Living) || m === this) continue;
      if (!this.sameFaction(m) || this.attackSame) this.enemies.add(m);
    }
    for (const m of around) {
      if (m instanceof RetaliateAnimal && m !== this && this.sameFaction(m) && !this.attackSame && !m.attackSame) for (const e of this.enemies) m.enemies.add(e);
    }
  }
  override onAttacked(user: Mob) {
    if (this.stat !== Stat.Conscious) return;
    this.retaliate();
    super.onAttacked(user);
  }
  override loseTarget() {
    this.target = null;
  }
  // adjustHealth(): any real damage while awake sets it off, not just melee
  override adjustBruteLoss(amount: number, update = true) {
    const r = super.adjustBruteLoss(amount, update);
    if (amount > 0 && this.stat === Stat.Conscious) this.retaliate();
    return r;
  }
  override adjustFireLoss(amount: number, update = true) {
    const r = super.adjustFireLoss(amount, update);
    if (amount > 0 && this.stat === Stat.Conscious) this.retaliate();
    return r;
  }
}

/** Pets: ian, runtime, poly etc. They're simple animals that don't fight back */
export class Pet extends SimpleAnimal {
  override type = "/mob/living/simple_animal/pet";
}

class SimpleAISubsystem extends Subsystem {
  override name = "npcpool";
  override wait = 5;
  override priority = 32;
  override fire() {
    for (const m of world.mobs) {
      if (!(m instanceof SimpleAnimal) || m.client || m.aiOff) continue;
      // Only think when someone could be watching, like the original's AI_IDLE when no clients nearby
      try {
        m.aiTick();
      } catch (e) {
        console.warn(`npc ${m.type} AI threw an error`, e);
      }
    }
  }
}
Master.add(new SimpleAISubsystem());

/** /mob/living/simple_animal/cockroach: explosions are a terrible way to handle a cockroach */
class Cockroach extends SimpleAnimal {
  override type = "/mob/living/simple_animal/cockroach";
  override exAct() {}
}

registerType("/mob/living/simple_animal", SimpleAnimal);
registerType("/mob/living/simple_animal/cockroach", Cockroach);
registerType("/mob/living/simple_animal/hostile", HostileAnimal);
registerType("/mob/living/simple_animal/pet", Pet);
registerType("/mob/living/simple_animal/hostile/retaliate", RetaliateAnimal);
