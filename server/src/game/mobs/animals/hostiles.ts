// Assorted hostile mobs with their own tricks. Ported from modules/mob/living/simple_animal/hostile/
// {mimic,statue}.dm: crate mimics sit still until you're right next to them, and the statue can only move or
// attack while nobody is looking at it
import { SpecialRole } from "../../antag/roles";
import { Resin } from "../../antag/xeno_structures";
import { world } from "../../../engine/world";
import { CooldownAction } from "../../action";
import { escapeHtml, ColourPriority, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { Obj } from "../../../engine/obj";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { HostileAnimal, SimpleAnimal } from "../simple";
import type { Movable } from "../../../engine/movable";
import { Beam, BeamSegment, beam } from "../../effects/beam";
import { Living } from "../living";
import { Carbon } from "../human";
import { Light } from "../../machinery/lights";
import { capitalize, getLine, pick, prob, rand, theName } from "../../util";
import { namesFile } from "../../strings";
import { addTether, type Tether } from "../../effects/tether";
import { dirTo } from "@vmstation/shared";
import { getLumcount } from "../../lighting";
import { notifyGhosts, transferMind } from "../observer";
import { LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE } from "../../medical/internal_organs/eyes";
import { type Spell, AoeTurfSpell, registerSpell, createSpell, addSpell } from "../../spells/spell";
import "../../spells/night_vision";


const e = escapeHtml;

// ---- crate mimics ----
/** mimic/crate: a crate that bites when you try to open it, keeping the loot it was mapped on until it dies */
export class CrateMimic extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/mimic/crate";
  attemptOpen = false;
  /** initial(icon_state) */
  private baseIcon = "";
  override initialize() {
    super.initialize();
    this.baseIcon = this.iconState;
    // A mapped mimic picks up the loot it was placed on
    if (world.mapload) for (const c of [...(this.loc?.contents ?? [])]) if (c instanceof Item) c.forceMove(this);
  }
  /** DestroyPathToTarget(): its lid flaps as it goes */
  override destroyPathToTarget() {
    super.destroyPathToTarget();
    this.iconState = prob(90) ? `${this.baseIcon}open` : this.baseIcon;
  }
  /**
   * ListTargets(): the original passes ..(1) for a closed mimic, to an argument ListTargets() doesn't take, so it sees
   * as far as any hostile mob. FindTarget(): finding one sets it moving
   */
  override findTarget(possibleTargets: Atom[] | null = null, hasTargetsList = false) {
    const t = super.findTarget(possibleTargets, hasTargetsList);
    if (t) this.trigger();
    return t;
  }
  /** AttackingTarget(): the lid shuts, and now and then the target is knocked down */
  override attackTarget(t: Atom) {
    const r = super.attackTarget(t);
    if (r) {
      this.iconState = this.baseIcon;
      if (prob(15) && this.target instanceof Carbon) {
        const C = this.target;
        C.paralyze(4000);
        C.visibleMessage(`<span class='danger'>The ${e(this.name)} knocks down the ${e(C.name)}!</span>`, `<span class='userdanger'>The ${e(this.name)} knocks you down!</span>`);
      }
    }
    return r;
  }
  trigger() {
    if (this.attemptOpen) return;
    this.visibleMessage(`<b>${e(this.name)}</b> starts to move!`);
    this.attemptOpen = true;
  }
  override adjustHealth(amount: number, update = true, forced = false) {
    this.trigger();
    return super.adjustHealth(amount, update, forced);
  }
  override loseTarget() {
    super.loseTarget();
    this.iconState = this.baseIcon;
  }
  /** It dies back into a crate, with the loot still inside */
  override death(gibbed = false) {
    const C = world.spawn<Atom>("/obj/structure/closet/crate", this.getTurf());
    // Put loot in crate
    for (const O of [...this.contents]) if (O.isType("/obj")) (O as Movable).forceMove(C);
    super.death(gibbed);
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
      // This one is closer, it says, but it checks for further
      if (watching && watching !== this.target) {
        const d = (a: Atom) => Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y));
        if (d(watching) > d(this.target)) {
          this.loseTarget();
          this.giveTarget(watching);
        }
      }
    }
  }

  /** AttackingTarget(): not while watched */
  override attackTarget(t: Atom) {
    if (this.canBeSeen(this.getTurf())) {
      if (this.client) this.toChat("<span class='warning'>You cannot attack, there are eyes on you!</span>");
      return false;
    }
    return super.attackTarget(t);
  }

  /** DestroyPathToTarget(): not while watched */
  override destroyPathToTarget() {
    if (!this.canBeSeen(this.getTurf())) super.destroyPathToTarget();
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

  /** CanAttack(): never mobs without a player */
  override canAttack(L: Atom | null) {
    if (L instanceof Living && !L.client && !L.userkey) return false;
    return super.canAttack(L);
  }

  /** ListTargets(): never its creator */
  override listTargets() {
    return super.listTargets().filter((A) => A !== this.creator);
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
  override chargeMax = 30000;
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
  override chargeMax = 60000;
  override clothesReq = false;
  override range = 10;
  override cast(targets: Atom[]) {
    const set = new Set(targets);
    for (const L of world.mobs) {
      if (!(L instanceof Living) || L.stat === Stat.Dead) continue;
      const T = L.getTurf();
      // blind_eyes()
      if (T && set.has(T)) L.blindEyes(4);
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
  override handleAutomatedAction() {
    const r = super.handleAutomatedAction();
    const target = this.target;
    if (!target || this.nextCast >= world.time) return r;
    const dir = dirTo(this.x, this.y, target.x, target.y);
    // Lined up for a fireball
    if ([1, 2, 4, 8].includes(dir) && this.fireball?.castCheck(false, this)) {
      this.dir = dir;
      this.fireball.perform([target], true, this);
      this.nextCast = world.time + 1000;
      return r;
    }
    if (this.mm?.castCheck(false, this)) {
      this.mm.chooseTargets(this);
      this.nextCast = world.time + 1000;
      return r;
    }
    // Spam Blink when it can
    if (this.blink?.castCheck(false, this)) {
      this.blink.chooseTargets(this);
      this.nextCast = world.time + 1000;
    }
    return r;
  }
  /** loot: a wizard's corpse and staff */
}
registerType("/mob/living/simple_animal/hostile/wizard", HostileWizard);

// ---- space carp (carp.dm): random colours (silver is rare), the mouth stays its own colour; megacarp regenerate ----
const CARP_COLORS: Record<string, string> = {
  lightpurple: "#c3b9f1", lightpink: "#da77a8", green: "#70ff25", grape: "#df0afb", swamp: "#e5e75a", turquoise: "#04e1ed", brown: "#ca805a",
  teal: "#20e28e", lightblue: "#4d88cc", rusty: "#dd5f34", beige: "#bbaeaf", yellow: "#f3ca4a", blue: "#09bae1", palegreen: "#7ef099",
};
/** CARP_COLORS_RARE */
const CARP_COLORS_RARE: Record<string, string> = { silver: "#fdfbf3" };
/** REGENERATION_DELAY: after taking damage, how long it takes for a megacarp's regeneration to begin */
const REGENERATION_DELAY = 6000;

export class Carp extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/carp";
  /** If the carp uses random colouring */
  randomColor = true;
  /** Chance for the rare colour variant */
  rarechance = 1;
  override initialize() {
    super.initialize();
    this.carpRandomify(this.rarechance);
    this.updateIcon();
  }
  /** carp_randomify(): a random colour, rarely silver; the mouth overlay keeps its own */
  carpRandomify(rarechance: number) {
    if (!this.randomColor) return;
    const colours = prob(rarechance) ? CARP_COLORS_RARE : CARP_COLORS;
    this.addAtomColour(colours[pick(Object.keys(colours))], ColourPriority.Fixed);
  }
  /** add_carp_overlay() and add_dead_carp_overlay() */
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.randomColor) out.push({ icon: this.icon, state: this.stat === Stat.Dead ? "base_dead_mouth" : "base_mouth" });
    return out;
  }
  override death(gibbed = false) {
    super.death(gibbed);
    this.updateIcon();
  }
  override revive(fullHeal = false, adminRevive = false) {
    const revived = super.revive(fullHeal, adminRevive);
    if (revived) this.updateIcon();
    return revived;
  }
}

/** /mob/living/simple_animal/hostile/carp/megacarp: a named shark of a carp, regenerating once it's left alone for six seconds */
export class Megacarp extends Carp {
  override type = "/mob/living/simple_animal/hostile/carp/megacarp";
  regenCooldown = 0;
  override initialize() {
    super.initialize();
    this.name = `${pick(namesFile("megacarp1"))} ${pick(namesFile("megacarp2"))}`;
    this.meleeDamageLower += rand(2, 10);
    this.meleeDamageUpper += rand(10, 20);
    // Its health stays where it was, so it starts hurt and heals up
    this.maxHealth += rand(30, 60);
    this.moveToDelay = rand(3, 7) * 100;
  }
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r) this.regenCooldown = world.time + REGENERATION_DELAY;
    return r;
  }
  override life(seconds: number) {
    super.life(seconds);
    // heal_overall_damage(4)
    if (!this.destroyed && this.regenCooldown < world.time) this.adjustBruteLoss(-4);
  }
}
registerType("/mob/living/simple_animal/hostile/carp/megacarp", Megacarp);

// ---- the regal rat (regalrat.dm): a mouse that ate royal cheese. Fills its coffers, raises an army of rats ----
const RAT_TRASH = ["/obj/item/cigbutt", "/obj/item/trash/cheesie", "/obj/item/trash/candy", "/obj/item/trash/chips", "/obj/item/trash/pistachios", "/obj/item/trash/plate", "/obj/item/trash/popcorn", "/obj/item/trash/raisins", "/obj/item/trash/sosjerky", "/obj/item/trash/syndi_cakes"];
const RAT_COINS = ["/obj/item/coin/iron", "/obj/item/coin/silver", "/obj/item/coin/gold"];

/** riot/Trigger(): every mouse in oview(5) becomes a rat of the owner's faction, its player and all; with none, a mouse
 *  comes to the owner's side */
function raiseArmy(owner: Mob) {
  let any = false;
  const here = owner.getTurf();
  for (const m of world.mobsInView(owner, 5)) {
    if (!m.isType("/mob/living/simple_animal/mouse") || m.getTurf() === here) continue;
    const rat = world.spawn<Rat>("/mob/living/simple_animal/hostile/rat", m.getTurf());
    if (owner instanceof RegalRat) rat.faction = [...owner.faction];
    // M.mind.transfer_to(new_rat)
    if (m.stat === Stat.Conscious) transferMind(m, rat);
    m.qdel();
    any = true;
  }
  if (any) owner.visibleMessage(`<span class='warning'>${e(owner.name)} commands its army to action, mutating them into rats!</span>`);
  else {
    world.spawn("/mob/living/simple_animal/mouse", owner.loc);
    owner.visibleMessage(`<span class='warning'>${e(owner.name)} commands a mouse to its side!</span>`);
  }
}

/** /datum/action/cooldown/coffer: trash, money, dirt and cheese */
class CofferAction extends CooldownAction {
  override name = "Fill Coffers";
  override desc = "Your newly granted regality and poise let you scavenge for lost junk, but more importantly, cheese.";
  override iconIcon = "icons/mob/actions/actions_animal";
  override backgroundIconState = "bg_clock";
  override buttonIconState = "coffer";
  override cooldownTime = 5000;
  override trigger(): boolean {
    if (!super.trigger()) return false;
    if (this.owner instanceof RegalRat) this.owner.fillCoffers();
    this.startCooldown();
    return true;
  }
}

/** /datum/action/cooldown/riot: the mice nearby become rats, or a mouse comes along */
class RiotAction extends CooldownAction {
  override name = "Raise Army";
  override desc = "Raise an army out of the hordes of mice and pests crawling around the maintenance shafts.";
  override iconIcon = "icons/mob/actions/actions_animal";
  override backgroundIconState = "bg_clock";
  override buttonIconState = "riot";
  override cooldownTime = 8000;
  override trigger(): boolean {
    if (!super.trigger()) return false;
    if (this.owner) raiseArmy(this.owner);
    this.startCooldown();
    return true;
  }
}

export class RegalRat extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/regalrat";
  coffer = new CofferAction();
  riot = new RiotAction();
  override initialize() {
    super.initialize();
    addSpell(this, createSpell(`${SPELL}/targeted/night_vision/revenant`));
    this.coffer.grant(this);
    this.riot.grant(this);
    // A ghost may take the throne
    void import("../../ghost_poll").then(({ pollGhostCandidates }) => pollGhostCandidates("Do you want to play as the Royal Rat?", SpecialRole.Sentience, { pollTime: 10000, ignoreCategory: "sentience_potion" })).then((c) => {
      if (!c.length || this.client || this.destroyed) return;
      pick(c).setMob(this);
      notifyGhosts(`All rise for the rat king, ascendant to the throne in ${e(theName(this.getTurf()?.area.name ?? "maintenance"))}!`, { source: this, action: "orbit", flashwindow: false, header: "Sentient Rat Created" });
    });
  }
  /** handle_automated_action(): now and then it raises an army or fills its coffers */
  override handleAutomatedAction(): unknown {
    if (prob(20)) this.riot.trigger();
    else if (prob(50)) this.coffer.trigger();
    return super.handleAutomatedAction();
  }
  /**
   * CanAttack(): other kings, and the rats of another king. Anything that isn't a simple animal falls through
   * to nothing, as the original's did
   */
  override canAttack(theTarget: Atom | null): boolean {
    if (!(theTarget instanceof SimpleAnimal)) return false;
    if (theTarget instanceof RegalRat && theTarget.stat === Stat.Conscious) return true;
    if (theTarget instanceof Rat && theTarget.stat === Stat.Conscious) return !theTarget.factionCheckMob(this, true);
    return super.canAttack(theTarget);
  }
  /** Trash, dirt, coins and (rarely) cheese */
  fillCoffers() {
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
  /** AttackingTarget(): the bite, then a cheese wedge or wheel heals the king. The message names the rat, as the
   *  original's did */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    const wheel = t.isType("/obj/item/reagent_containers/food/snacks/store/cheesewheel");
    if (!wheel && !t.isType("/obj/item/reagent_containers/food/snacks/cheesewedge")) return r;
    if (this.health >= this.maxHealth) {
      this.toChat("<span class='warning'>You are not hurt!</span>");
      return r;
    }
    this.toChat(`<span class='green'>You eat ${e(theName(this.name))}, restoring some health.</span>`);
    this.adjustBruteLoss(wheel ? -50 : -10);
    t.qdel();
    return r;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(user.factionCheckMob(this, true) ? "<span class='notice'>This is your king. Long live his majesty!</span>" : "<span class='warning'>This is a false king! Strike him down!</span>");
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
  override handleAutomatedAction(): unknown {
    const r = super.handleAutomatedAction();
    if (!prob(40)) return r;
    const F = this.getTurf();
    if (!F?.isType("/turf/open/floor") || F.intact) return r;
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
    return r;
  }
  /** AttackingTarget(): the bite, then a cheese wedge heals it. The message names the rat, as the original's did */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (!t.isType("/obj/item/reagent_containers/food/snacks/cheesewedge")) return r;
    if (this.health >= this.maxHealth) {
      this.toChat("<span class='warning'>You are not hurt!</span>");
      return r;
    }
    this.toChat(`<span class='green'>You eat ${e(theName(this.name))}, restoring some health.</span>`);
    this.adjustBruteLoss(-5);
    t.qdel();
    return r;
  }
  /** CanAttack(): kings and rats serving another king */
  override canAttack(theTarget: Atom | null): boolean {
    if (theTarget instanceof SimpleAnimal) {
      if (theTarget instanceof RegalRat && theTarget.stat === Stat.Conscious) return !theTarget.factionCheckMob(this, true);
      if (theTarget instanceof Rat && theTarget.stat === Stat.Conscious) return !theTarget.factionCheckMob(this, true);
    }
    return super.canAttack(theTarget);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(user.factionCheckMob(this, true) ? "<span class='notice'>You both serve the same king.</span>" : "<span class='warning'>This fool serves a different king!</span>");
    else if (user instanceof RegalRat) out.push(user.factionCheckMob(this, true) ? "<span class='notice'>This rat serves under you.</span>" : "<span class='warning'>This peasant serves a different king! Strike him down!</span>");
    return out;
  }
}
// ---- the venus human trap (venus_human_trap.dm): entangles up to four victims and reels them in ----
export class VenusHumanTrap extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/venus_human_trap";
  /** Each victim and the vine holding them */
  grasping = new Map<Living, Beam>();
  /** The tethers it made: one on each victim, and its own */
  tethers: Tether[] = [];
  maxGrasps = 4;
  graspChance = 20;
  graspPullChance = 85;
  graspRange = 4;

  override destroy() {
    for (const B of this.grasping.values()) B.end();
    for (const tether of this.tethers) tether.remove();
    this.grasping.clear();
    super.destroy();
  }

  /** A clear line from it to there: no dense turfs or objects on the way */
  private clearLine(to: Atom): boolean {
    const a = this.getTurf(), b = to.getTurf();
    if (!a || !b) return false;
    for (const T of getLine(a, b)) {
      if (T.density) return false;
      for (const O of T.contents) if (O instanceof Obj && O.density) return false;
    }
    return true;
  }

  /**
   * handle_automated_action(): every victim is mauled if next to it, or reeled in. A dead one is let go but still
   * hit or pulled that cycle. Then perhaps one new victim in clear sight, tethered to it
   */
  override handleAutomatedAction(): unknown {
    if (!super.handleAutomatedAction()) return undefined;
    for (const [L, B] of [...this.grasping]) {
      if (L.destroyed) {
        this.grasping.delete(L);
        continue;
      }
      if (L.stat === Stat.Dead) {
        B.end();
        this.grasping.delete(L);
      }
      // Can attack and pull multiple times per cycle
      if (L.adjacent(this)) L.attackAnimal(this);
      else if (prob(this.graspPullChance)) {
        this.dir = dirTo(this.x, this.y, L.x, L.y); // staaaare
        L.step(dirTo(L.x, L.y, this.x, this.y)); // reel them in
        L.paralyze(6000); // you can't get away now
      }
    }
    if (this.grasping.size >= this.maxGrasps) return undefined;
    for (const L of world.mobsInView(this, this.graspRange)) {
      if (!(L instanceof Living) || L === this || this.factionCheckMob(L) || this.grasping.has(L) || L === this.target) continue;
      if (!this.clearLine(L)) continue;
      if (prob(this.graspChance)) {
        L.toChat(`<span class='userdanger'>${e(capitalize(theName(this.name)))} has you entangled!</span>`);
        this.grasping.set(L, beam(this, L, "vine", "icons/effects/beam", Infinity, 5, "/obj/effect/ebeam/vine"));
        for (const t of [addTether(L, this, this.graspRange + 1, "/obj/effect/ebeam/vine"), addTether(this, L, this.graspRange + 1, "/obj/effect/ebeam/vine")]) if (t) this.tethers.push(t);
        break; // Only take one new victim per cycle
      }
    }
    return undefined;
  }

  /** OpenFire(): a lash of vines down a clear line to its target, with no cooldown of its own */
  override openFire(theTarget: Atom) {
    if (!this.target || !this.clearLine(this.target)) return;
    const dist = Math.max(Math.abs(theTarget.x - this.x), Math.abs(theTarget.y - this.y));
    beam(this, theTarget, "vine", "icons/effects/beam", dist * 200, dist + 2, "/obj/effect/ebeam/vine");
    theTarget.attackAnimal(this);
  }

  /** CanAttack(): not what it already holds */
  override canAttack(theTarget: Atom | null): boolean {
    return super.canAttack(theTarget) && !(theTarget instanceof Living && this.grasping.has(theTarget));
  }
}
/** The flower bud: two minutes after it appears, it bears fruit */
export class FlowerBud extends Resin {
  override type = "/obj/structure/alien/resin/flower_bud_enemy";
  vines: Beam[] = [];
  override initialize() {
    super.initialize();
    // Anchored by four vines to the corners around it
    for (const [dx, dy] of [[-2, 2], [2, 2], [-2, -2], [2, -2]]) {
      const t = world.turfAt(this.x + dx, this.y + dy, this.z);
      // These don't move, so a second between updates is plenty
      if (t) this.vines.push(beam(this, t, "vine", "icons/effects/beam", Infinity, 5, "/obj/effect/ebeam/vine", 1000));
    }
    this.addTimer(() => {
      if (this.destroyed) return;
      this.visibleMessage("<span class='danger'>the plant has borne fruit!</span>");
      world.spawn("/mob/living/simple_animal/hostile/venus_human_trap", this.getTurf());
      this.qdel();
    }, 120000);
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
