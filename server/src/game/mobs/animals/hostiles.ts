// Assorted hostile mobs with their own tricks. Ported from modules/mob/living/simple_animal/hostile/
// {mimic,statue}.dm: crate mimics sit still until you're right next to them, and the statue can only move or
// attack while nobody is looking at it
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { HostileAnimal, SimpleAnimal } from "../simple";
import type { Movable } from "../../../engine/movable";
import { Beam, BeamSegment, beam } from "../../effects/beam";
import { Living } from "../living";
import { Carbon } from "../human";
import { Light } from "../../machinery/lights";
import { Structure } from "../../objects/structures";
import { pick, prob } from "../../util";
import { dirTo } from "@vmstation/shared";
import { getLumcount } from "../../lighting";
import { transferMind } from "../observer";
import { LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE } from "../../medical/internal_organs/eyes";
import { type Spell, AoeTurfSpell, registerSpell, createSpell, addSpell } from "../../spells/spell";
import "../../spells/night_vision";

/** \the: a proper name stands alone, anything else takes "the" */
const theName = (name: string) => (/^[A-Z]/.test(name) ? name : `the ${name}`);

const e = escapeHtml;

// ---- crate mimics ----
export class CrateMimic extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/mimic/crate";
  attemptOpen = false;
  baseIcon = "";
  override initialize() {
    super.initialize();
    this.baseIcon = this.iconState;
    // A mapped mimic swallows the loot it was placed on
    for (const c of [...(this.getTurf()?.contents ?? [])]) if (c instanceof Item) c.forceMove(this);
  }
  /** ListTargets(1): until it's woken up, it only notices someone right next to it */
  override findTarget() {
    if (this.attemptOpen) return super.findTarget();
    const t = world.mobsInView(this, 1).find((m): m is Living => m instanceof Living && m !== this && m.stat !== Stat.Dead && !(m instanceof HostileAnimal && m.faction.some((f) => this.faction.includes(f))));
    if (t) this.trigger();
    return t ?? null;
  }
  trigger() {
    if (this.attemptOpen) return;
    this.visibleMessage(`<b>${e(this.name)}</b> starts to move!`);
    this.attemptOpen = true;
  }
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) this.trigger();
    return super.adjustBruteLoss(amount, update);
  }
  override attackTarget(t: Living) {
    const before = this.lastAttack;
    this.iconState = `${this.baseIcon}open`;
    super.attackTarget(t);
    if (this.lastAttack === before) return;
    this.addTimer(() => (this.iconState = this.baseIcon), 5);
    if (prob(15) && t instanceof Carbon) {
      t.paralyze(40);
      t.visibleMessage(`<span class='danger'>${e(this.name)} knocks down ${e(t.name)}!</span>`, `<span class='userdanger'>${e(this.name)} knocks you down!</span>`);
    }
  }
  /** It dies back into a crate, with the loot still inside */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    const crate = world.spawn<Atom>("/obj/structure/closet/crate", this.getTurf());
    for (const c of [...this.contents]) if (c instanceof Item) c.forceMove(crate);
    super.death(gibbed);
    this.qdel();
  }
}

// ---- statue.dm: the statue ----

const SPELL = "/obj/effect/proc_holder/spell";

/** A mob which only moves when it isn't being watched by living beings */
export class Statue extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/statue";
  cannotBeSeen = true;
  /** Whoever made it, and isn't attacked by it */
  creator: Living | null = null;
  override sentienceAct() {
    this.faction = this.faction.filter((f) => f !== "neutral");
  }
  override initialize() {
    super.initialize();
    this.gender = "neuter";
    this.maxHealth = this.health = 50000;
    this.harmIntentDamage = 10;
    this.objDamage = 100;
    this.meleeDamageLower = 68;
    this.meleeDamageUpper = 83;
    this.minbodytemp = 0;
    this.atmosRequirements = null;
    this.faction = ["statue"];
    this.visionRange = 12;
    this.aggroVisionRange = 12;
    this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
    // Its powers
    for (const p of [`${SPELL}/aoe_turf/flicker_lights`, `${SPELL}/aoe_turf/blindness`, `${SPELL}/targeted/night_vision`]) addSpell(this, createSpell(p));
  }

  /** Initialize(mapload, creator) */
  setCreator(creator: Living | null) {
    if (creator) this.creator = creator;
  }

  /** restrained(): being watched holds it as fast as cuffs */
  override restrained(ignoreGrab = false) {
    return super.restrained(ignoreGrab) || !!this.canBeSeen(this.getTurf());
  }
  /** Move(): not while someone is watching, here or at the destination */
  override relayMove(dir: number) {
    const dest = this.getTurf()?.getStep(dir) ?? null;
    if (this.canBeSeen(dest)) {
      if (this.client) this.toChat("<span class='warning'>You cannot move, there are eyes on you!</span>");
      return;
    }
    super.relayMove(dir);
  }
  override step(dir: number, ignoreAnchored = false) {
    if (this.canBeSeen(this.getTurf()?.getStep(dir) ?? null)) {
      if (this.client) this.toChat("<span class='warning'>You cannot move, there are eyes on you!</span>");
      return false;
    }
    return super.step(dir, ignoreAnchored);
  }

  override life(seconds: number) {
    super.life(seconds);
    // An AI-controlled statue goes for whoever is watching it, if they're closer
    if (!this.client && this.target) {
      const watching = this.canBeSeen();
      if (watching instanceof Living && watching !== this.target) {
        const d = (a: Atom) => Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y));
        if (d(watching) > d(this.target)) {
          this.loseTarget();
          this.target = watching;
        }
      }
    }
  }

  /** AttackingTarget(): not while watched */
  override attackTarget(t: Living) {
    if (this.canBeSeen(this.getTurf())) {
      if (this.client) this.toChat("<span class='warning'>You cannot attack, there are eyes on you!</span>");
      return;
    }
    super.attackTarget(t);
  }

  override faceAtom(a: Atom) {
    if (!this.canBeSeen(this.getTurf())) super.faceAtom(a);
  }

  /** can_be_seen(): a watcher with a client who isn't blind, unless both tiles are dark */
  canBeSeen(destination: Turf | null = null): Mob | null {
    if (!this.cannotBeSeen) return null;
    // No one can see us in the darkness
    const T = this.getTurf();
    if (T && destination && T.area?.dynamicLighting) {
      if (getLumcount(T) < 0.1 && getLumcount(destination) < 0.1) return null;
      if (T === destination) destination = null;
    }
    const checkList: Atom[] = [this];
    if (destination) checkList.push(destination);
    // At most two loops
    for (const check of checkList) {
      for (const M of world.mobsInView(check, 8)) {
        if (M === this || !(M instanceof Living)) continue;
        if (M.client && this.canAttack(M) && !hasUnlimitedSiliconPrivilege(M) && !M.eyeBlind) return M;
      }
      // Mech pilots see out of their mechs
      for (const t of world.turfsInRange(check, 8)) {
        for (const M of t.contents) {
          if (!M.isType("/obj/mecha")) continue;
          const occupant = (M as Atom & { occupant?: Living | null }).occupant;
          if (occupant?.client && !occupant.eyeBlind) return occupant;
        }
      }
    }
    return null;
  }

  /** CanAttack(): never clientless mobs */
  canAttack(L: Atom) {
    if (L instanceof Living && !L.client && !L.ckey) return false;
    return true;
  }

  /** ListTargets() minus the creator, and nobody without a player */
  override findTarget(): Living | null {
    let best: Living | null = null;
    let bestD = Infinity;
    for (const m of world.mobsInView(this, this.visionRange)) {
      if (!(m instanceof Living) || m === this || m === this.creator || m.stat === Stat.Dead || !this.canAttack(m)) continue;
      if (m instanceof SimpleAnimal && m.faction.some((f) => this.faction.includes(f))) continue;
      const d = Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y));
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /** It cannot talk */
  override say(_message: string) {}

  /** Turn to dust when gibbed */
  override gib() {
    this.dust();
  }
}

/** has_unlimited_silicon_privilege: silicons and admin ghosts */
function hasUnlimitedSiliconPrivilege(M: Living) {
  return M.isType("/mob/living/silicon");
}

/** Flicker Lights: every light around flickers */
export class FlickerLightsSpell extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/flicker_lights`;
  override name = "Flicker Lights";
  override desc = "You will trigger a large amount of lights around you to flicker.";
  override chargeMax = 300;
  override clothesReq = false;
  override range = 14;
  override cast(targets: Atom[]) {
    for (const T of targets) for (const L of T.contents) if (L instanceof Light) L.flicker();
  }
}

/** Blindness: everyone alive in range is blinded for a moment */
export class StatueBlindnessSpell extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/blindness`;
  override name = "Blindness";
  override desc = "Your prey will be momentarily blind for you to advance on them.";
  override message = "<span class='notice'>You glare your eyes.</span>";
  override chargeMax = 600;
  override clothesReq = false;
  override range = 10;
  override cast(targets: Atom[]) {
    const set = new Set(targets);
    for (const L of world.mobs) {
      if (!(L instanceof Living) || L.stat === Stat.Dead) continue;
      const T = L.getTurf();
      // blind_eyes()
      if (T && set.has(T)) L.eyeBlind = Math.max(L.eyeBlind, 4);
    }
  }
}

for (const C of [FlickerLightsSpell, StatueBlindnessSpell]) registerSpell(new C().type, C as unknown as new () => Spell);

// ---- hostile/wizard.dm: the Space Wizard ----

/** A wizard that keeps its distance and casts: fireball when lined up, magic missile, then blink */
export class HostileWizard extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/wizard";
  fireball: Spell | null = null;
  blink: Spell | null = null;
  mm: Spell | null = null;
  nextCast = 0;
  override initialize() {
    super.initialize();
    this.faction = ["wizard"];
    // Out of fireball range
    this.retreatDistance = 3;
    this.minimumDistance = 3;
    this.delOnDeath = 1;
    const ready = (path: string) => {
      const S = createSpell(path);
      S.clothesReq = false;
      S.humanReq = false;
      S.playerLock = false;
      addSpell(this, S);
      return S;
    };
    this.fireball = ready(`${SPELL}/aimed/fireball`);
    world.spawn("/obj/item/implant/exile", this);
    this.mm = ready(`${SPELL}/targeted/projectile/magic_missile`);
    this.blink = ready(`${SPELL}/targeted/turf_teleport/blink`);
    (this.blink as Spell & { outerTeleRadius: number }).outerTeleRadius = 3;
  }
  /** handle_automated_action(): one spell a second */
  override aiTick() {
    super.aiTick();
    const target = this.target;
    if (!target || this.nextCast >= world.time || this.client) return;
    const dir = dirTo(this.x, this.y, target.x, target.y);
    // Lined up for a fireball
    if ([1, 2, 4, 8].includes(dir) && this.fireball?.castCheck(false, this)) {
      this.dir = dir;
      this.fireball.perform([target], true, this);
      this.nextCast = world.time + 10;
      return;
    }
    if (this.mm?.castCheck(false, this)) {
      this.mm.chooseTargets(this);
      this.nextCast = world.time + 10;
      return;
    }
    // Spam Blink when it can
    if (this.blink?.castCheck(false, this)) {
      this.blink.chooseTargets(this);
      this.nextCast = world.time + 10;
    }
  }
  /** loot: a wizard's corpse and staff */
}
registerType("/mob/living/simple_animal/hostile/wizard", HostileWizard);

// ---- space carp (carp.dm): random colours (silver is rare), the mouth stays its own colour; megacarp regenerate ----
const CARP_COLORS: Record<string, string> = {
  lightpurple: "#c3b9f1", lightpink: "#da77a8", green: "#70ff25", grape: "#df0afb", swamp: "#e5e75a", turquoise: "#04e1ed", brown: "#ca805a",
  teal: "#20e28e", lightblue: "#4d88cc", rusty: "#dd5f34", beige: "#bbaeaf", yellow: "#f3ca4a", blue: "#09bae1", palegreen: "#7ef099",
};
export class Carp extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/carp";
  randomColor = true;
  rarechance = 1;
  regenCooldown = 0;
  override initialize() {
    super.initialize();
    if (this.isType("/mob/living/simple_animal/hostile/carp/holocarp") || this.isType("/mob/living/simple_animal/hostile/carp/megacarp")) this.randomColor = false;
    if (this.randomColor) this.color = prob(this.rarechance) ? "#fdfbf3" : Object.values(CARP_COLORS)[Math.floor(Math.random() * Object.keys(CARP_COLORS).length)];
    if (this.isType("/mob/living/simple_animal/hostile/carp/megacarp")) {
      this.meleeDamageLower += 2 + Math.floor(Math.random() * 9);
      this.meleeDamageUpper += 10 + Math.floor(Math.random() * 11);
      this.maxHealth += 30 + Math.floor(Math.random() * 31);
      this.health = this.maxHealth;
      this.moveToDelay = 3 + Math.floor(Math.random() * 5);
    }
    this.updateIcon();
  }
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.randomColor) out.push({ icon: this.icon, state: this.stat === Stat.Dead ? "base_dead_mouth" : "base_mouth" });
    return out;
  }
  override death(gibbed = false) {
    super.death(gibbed);
    this.updateIcon();
  }
  // Megacarp heal 4 a tick once they've gone six seconds without being hurt
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) this.regenCooldown = world.time + 60;
    return super.adjustBruteLoss(amount, update);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.isType("/mob/living/simple_animal/hostile/carp/megacarp") && this.stat !== Stat.Dead && this.regenCooldown < world.time && this.getBruteLoss() + this.getFireLoss() > 0) {
      this.adjustBruteLoss(-4);
    }
  }
}

// ---- the regal rat (regalrat.dm): a mouse that ate royal cheese. Fills its coffers, raises an army of rats ----
const RAT_TRASH = ["/obj/item/cigbutt", "/obj/item/trash/cheesie", "/obj/item/trash/candy", "/obj/item/trash/chips", "/obj/item/trash/pistachios", "/obj/item/trash/plate", "/obj/item/trash/popcorn", "/obj/item/trash/raisins", "/obj/item/trash/sosjerky", "/obj/item/trash/syndi_cakes"];
const RAT_COINS = ["/obj/item/coin/iron", "/obj/item/coin/silver", "/obj/item/coin/gold"];
/** Rats and their kings fight anyone serving another king */
function ratLoyal(a: Living, b: Living) {
  return a instanceof HostileAnimal && b instanceof HostileAnimal && a.faction.join() === b.faction.join();
}
export class RegalRat extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/regalrat";
  cofferReady = 0;
  riotReady = 0;
  override initialize() {
    super.initialize();
    addSpell(this, createSpell(`${SPELL}/targeted/night_vision/revenant`));
    this.actions.push(
      { id: "coffer", name: "Fill Coffers", icon: "icons/mob/actions/actions_animal.dmi", state: "coffer", bg: "bg_clock", use: () => this.fillCoffers() },
      { id: "riot", name: "Raise Army", icon: "icons/mob/actions/actions_animal.dmi", state: "riot", bg: "bg_clock", use: () => this.raiseArmy() },
    );
    // A ghost may take the throne
    void import("../../ghost_poll").then(({ pollGhosts }) => pollGhosts("Do you want to play as the Royal Rat?", 10)).then((c) => {
      if (!c.length || this.client || this.destroyed) return;
      pick(c).setMob(this);
      for (const p of world.players) if (p.mob?.isType("/mob/dead")) p.toChat(`<span class='ghostalert'>All rise for the rat king, ascendant to the throne in ${e(this.getTurf()?.area.name ?? "maintenance")}!</span>`);
    });
  }
  override findTarget(): Living | null {
    const base = super.findTarget();
    if (base && (base instanceof RegalRat || base instanceof Rat) && ratLoyal(this, base)) return null;
    return base;
  }
  override aiTick() {
    if (!this.client && this.stat === Stat.Conscious) {
      if (prob(20)) this.raiseArmy();
      else if (prob(50)) this.fillCoffers();
    }
    super.aiTick();
  }
  /** Trash, dirt, coins and (rarely) cheese */
  fillCoffers() {
    if (world.time < this.cofferReady) return;
    this.cofferReady = world.time + 50;
    const t = this.getTurf();
    const roll = 1 + Math.floor(Math.random() * 100);
    if (roll <= 2) {
      this.toChat("<span class='notice'>AMAZING! You found a cheese wheel!</span>");
      world.spawn("/obj/item/reagent_containers/food/snacks/store/cheesewheel", t);
    } else if (roll <= 5) {
      this.toChat("<span class='notice'>Score! You find some cheese!</span>");
      world.spawn("/obj/item/reagent_containers/food/snacks/cheesewedge", t);
    } else if (roll <= 10) {
      this.toChat("<span class='notice'>You find some leftover coins.</span>");
      const coin = pick(RAT_COINS);
      for (let i = 1 + Math.floor(Math.random() * 3); i > 0; i--) world.spawn(coin, t);
    } else if (roll === 11) {
      this.toChat("<span class='notice'>You find a... Hmm... This coin doesn't look right.</span>");
      world.spawn(prob(50) ? "/obj/item/coin/twoheaded" : "/obj/item/coin/antagtoken", t);
    } else if (roll <= 40) {
      this.toChat("<span class='notice'>You just find more garbage and dirt. Lovely, but beneath you now.</span>");
      world.spawn("/obj/effect/decal/cleanable/dirt", t);
      world.spawn(pick(RAT_TRASH), t);
    } else {
      this.toChat("<span class='notice'>Drat. Nothing.</span>");
      world.spawn("/obj/effect/decal/cleanable/dirt", t);
    }
  }
  /** Every mouse nearby becomes one of our rats; with none around, a mouse comes to our side */
  raiseArmy() {
    if (world.time < this.riotReady) return;
    this.riotReady = world.time + 80;
    let any = false;
    for (const m of world.mobsInView(this, 5)) {
      if (!m.isType("/mob/living/simple_animal/mouse") || m === (this as unknown)) continue;
      const rat = world.spawn<Rat>("/mob/living/simple_animal/hostile/rat", m.getTurf());
      rat.faction = [...this.faction];
      // M.mind.transfer_to(new_rat)
      if (m.stat === Stat.Conscious) transferMind(m, rat);
      m.qdel();
      any = true;
    }
    if (any) this.visibleMessage(`<span class='warning'>${e(this.name)} commands its army to action, mutating them into rats!</span>`);
    else {
      world.spawn("/mob/living/simple_animal/mouse", this.getTurf());
      this.visibleMessage(`<span class='warning'>${e(this.name)} commands a mouse to its side!</span>`);
    }
  }
  /** AttackingTarget(): the bite, then a cheese wedge or wheel heals the king. The message names the rat, as the
   *  original's did */
  override unarmedAttack(A: Atom, proximity: boolean) {
    super.unarmedAttack(A, proximity);
    const wheel = A.isType("/obj/item/reagent_containers/food/snacks/store/cheesewheel");
    if (!wheel && !A.isType("/obj/item/reagent_containers/food/snacks/cheesewedge")) return;
    if (this.health >= this.maxHealth) return this.toChat("<span class='warning'>You are not hurt!</span>");
    this.toChat(`<span class='green'>You eat ${e(theName(this.name))}, restoring some health.</span>`);
    this.adjustBruteLoss(wheel ? -50 : -10);
    A.qdel();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(ratLoyal(user, this) ? "<span class='notice'>This is your king. Long live his majesty!</span>" : "<span class='warning'>This is a false king! Strike him down!</span>");
    else if (user instanceof RegalRat && user !== this) out.push("<span class='warning'>Who is this foolish false king? This will not stand!</span>");
    return out;
  }
}
export class Rat extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/rat";
  override initialize() {
    super.initialize();
    addSpell(this, createSpell(`${SPELL}/targeted/night_vision/revenant`));
  }
  /** handle_automated_action(): chewing through exposed cable, which may be the end of it */
  override aiTick() {
    super.aiTick();
    if (this.client || this.stat !== Stat.Conscious || !prob(40)) return;
    const F = this.getTurf();
    if (!F?.isType("/turf/open/floor") || F.intact) return;
    const C = F.contents.find((c) => c.isType("/obj/structure/cable")) as (Atom & { powernet?: { avail: number } | null; deconstruct(d?: boolean): void }) | undefined;
    const avail = !!C?.powernet?.avail;
    if (C && prob(15)) {
      if (avail) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(C.name)}. It's toast!</span>`);
        this.playSound("sound/effects/sparks2.ogg", 100, true);
        C.deconstruct();
        this.death();
      }
    } else if (C && avail) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} chews through the ${e(C.name)}. It looks unharmed!</span>`);
      this.playSound("sound/effects/sparks2.ogg", 100, true);
      C.deconstruct();
    }
  }
  /** AttackingTarget(): the bite, then a cheese wedge heals it. The message names the rat, as the original's did */
  override unarmedAttack(A: Atom, proximity: boolean) {
    super.unarmedAttack(A, proximity);
    if (!A.isType("/obj/item/reagent_containers/food/snacks/cheesewedge")) return;
    if (this.health >= this.maxHealth) return this.toChat("<span class='warning'>You are not hurt!</span>");
    this.toChat(`<span class='green'>You eat ${e(theName(this.name))}, restoring some health.</span>`);
    this.adjustBruteLoss(-5);
    A.qdel();
  }
  override findTarget(): Living | null {
    const base = super.findTarget();
    if (base && (base instanceof RegalRat || base instanceof Rat) && ratLoyal(this, base)) return null;
    return base;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(ratLoyal(user, this) ? "<span class='notice'>You both serve the same king.</span>" : "<span class='warning'>This fool serves a different king!</span>");
    else if (user instanceof RegalRat) out.push(ratLoyal(user, this) ? "<span class='notice'>This rat serves under you.</span>" : "<span class='warning'>This peasant serves a different king! Strike him down!</span>");
    return out;
  }
}
// ---- the venus human trap (venus_human_trap.dm): entangles up to four victims and reels them in ----
export class VenusHumanTrap extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/venus_human_trap";
  /** Each victim and the vine holding them */
  entangled = new Map<Living, Beam>();
  maxGrasps = 4;
  graspChance = 20;
  graspPullChance = 85;
  graspRange = 4;
  clearLine(to: Atom) {
    const a = this.getTurf(), b = to.getTurf();
    return !!a && !!b && world.lineOfSight(a, b) && !b.density;
  }
  override findTarget() {
    const t = super.findTarget();
    return t && this.entangled.has(t) ? null : t;
  }
  override aiTick() {
    super.aiTick();
    if (this.client || this.stat !== Stat.Conscious) return this.releaseAll();
    for (const l of [...this.entangled.keys()]) {
      const vine = this.entangled.get(l);
      if (l.destroyed || l.stat === Stat.Dead || vine?.finished || Math.max(Math.abs(l.x - this.x), Math.abs(l.y - this.y)) > this.graspRange + 1) {
        vine?.end();
        this.entangled.delete(l);
        continue;
      }
      if (this.adjacent(l)) this.attackTarget(l);
      else if (prob(this.graspPullChance)) {
        this.faceAtom(l);
        l.step(dirBetweenAtoms(l, this)); // reel them in
        l.paralyze(60); // you can't get away now
      }
    }
    if (this.entangled.size >= this.maxGrasps) return;
    for (const l of world.mobsInView(this, this.graspRange)) {
      if (!(l instanceof Living) || l === this || this.entangled.has(l) || l === this.target || l.stat === Stat.Dead) continue;
      if (l instanceof HostileAnimal && l.faction.some((f) => this.faction.includes(f))) continue;
      if (!this.clearLine(l) || !prob(this.graspChance)) continue;
      l.toChat(`<span class='userdanger'>${e(this.name)} has you entangled!</span>`);
      this.entangled.set(l, beam(this, l, "vine", "icons/effects/beam.dmi", Infinity, 5, "/obj/effect/ebeam/vine"));
      break; // one new victim per cycle
    }
  }
  releaseAll() {
    for (const v of this.entangled.values()) v.end();
    this.entangled.clear();
  }
  override death(gibbed = false) {
    this.releaseAll();
    super.death(gibbed);
  }
  override qdel() {
    this.releaseAll();
    super.qdel();
  }
  /** A lash of vines at range */
  override openFire(t: Atom) {
    if (!this.clearLine(t) || !(t instanceof Living)) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    t.attackedUnarmed(this, this.meleeDamageLower, this.attacktext, "sound/weapons/bladeslice.ogg");
  }
}
function dirBetweenAtoms(a: Atom, b: Atom) {
  const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || 1;
}
/** The flower bud: two minutes after it appears, it bears fruit */
export class FlowerBud extends Structure {
  override type = "/obj/structure/alien/resin/flower_bud_enemy";
  vines: Beam[] = [];
  override initialize() {
    super.initialize();
    // Anchored by four vines to the corners around it
    for (const [dx, dy] of [[-2, 2], [2, 2], [-2, -2], [2, -2]]) {
      const t = world.turfAt(this.x + dx, this.y + dy, this.z);
      // These don't move, so a second between updates is plenty
      if (t) this.vines.push(beam(this, t, "vine", "icons/effects/beam.dmi", Infinity, 5, "/obj/effect/ebeam/vine", 10));
    }
    this.addTimer(() => {
      if (this.destroyed) return;
      this.visibleMessage("<span class='danger'>the plant has borne fruit!</span>");
      world.spawn("/mob/living/simple_animal/hostile/venus_human_trap", this.getTurf());
      this.qdel();
    }, 1200);
  }
}

/** A thick, thorny vine: it hurts to walk through */
export class VineSegment extends BeamSegment {
  override type = "/obj/effect/ebeam/vine";
  override initialize() {
    super.initialize();
    this.mouseOpacity = 1;
  }
  override crossed(thing: Movable) {
    if (!(thing instanceof Living) || (thing instanceof SimpleAnimal && thing.faction.includes("vines"))) return;
    thing.adjustBruteLoss(5);
    thing.toChat("<span class='alert'>You cut yourself on the thorny vines.</span>");
  }
}
registerType("/obj/effect/ebeam/vine", VineSegment);
registerType("/mob/living/simple_animal/hostile/venus_human_trap", VenusHumanTrap);
registerType("/obj/structure/alien/resin/flower_bud_enemy", FlowerBud);
registerType("/mob/living/simple_animal/hostile/regalrat", RegalRat);
registerType("/mob/living/simple_animal/hostile/rat", Rat);
registerType("/mob/living/simple_animal/hostile/carp", Carp);
registerType("/mob/living/simple_animal/hostile/mimic/crate", CrateMimic);
registerType("/mob/living/simple_animal/hostile/statue", Statue);
