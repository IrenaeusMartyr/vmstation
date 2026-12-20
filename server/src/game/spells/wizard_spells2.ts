// The wizard's spells, part two (modules/spells/spell_types: barnyard.dm, infinite_guns.dm, lichdom.dm, rod_form.dm,
// santa.dm, shapeshift.dm, soultap.dm, spacetime_distortion.dm, summonitem.dm, telepathy.dm, the_traps.dm,
// voice_of_god.dm).
import { Effect } from "../effects/effects";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Mob, Stat, NODROP } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item, ABSTRACT } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { dirTo, dirName } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { organs } from "../medical/organs";
import { SimpleAnimal } from "../mobs/simple";
import { Observer, transferMind } from "../mobs/observer";
import { antiMagicCheck } from "../combat/anti_magic";
import { voiceOfGod } from "../medical/internal_organs/vocal_cords";
import { spawnRod, type WizardRod } from "../effects/immovable_rod";
import { rangedTarget } from "../effects/edge";
import { beam } from "../effects/beam";
import type { Trap } from "../objects/traps";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { Spell, TargetedSpell, SelfSpell, registerSpell, spellsOf, mindAddSpell, mindRemoveSpell } from "./spell";
import { ConjureSpell } from "./wizard_spells";

import { stationLovingOf } from "../components/stationloving";

const SPELL = "/obj/effect/proc_holder/spell";

// ---- souls (mind.hasSoul): lost to lichdom, soul tapping and devils; kept in ../souls ----
export { hasSoul, setSoul } from "../souls";
import { hasSoul, setSoul } from "../souls";

// ---- barnyard.dm ----

export class BarnyardCurse extends TargetedSpell {
  override type = `${SPELL}/targeted/barnyardcurse`;
  override name = "Curse of the Barnyard";
  override desc = "This spell dooms an unlucky soul to possess the speech and facial attributes of a barnyard animal.";
  override school = "transmutation";
  override chargeType: Spell["chargeType"] = "recharge";
  override chargeMax = 15000;
  override chargeCounter = 0;
  override clothesReq = false;
  override statAllowed = false;
  override invocation = "KN'A FTAGHU, PUCK 'BTHNK!";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 7;
  override cooldownMin = 3000;
  override selectionType: Spell["selectionType"] = "range";
  override actionIconState = "barn";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    if (!targets.length) return void user.toChat("<span class='warning'>No target found in range!</span>");
    const target = targets[0];
    if (!(target instanceof Human) && !target.isType("/mob/living/carbon/monkey")) return void user.toChat(`<span class='warning'>You are unable to curse ${e(target.name)}'s head!</span>`);
    const C = target as Carbon;
    if (!(C !== user && Math.max(Math.abs(C.x - user.x), Math.abs(C.y - user.y)) <= this.range && world.inView(user, C, this.range))) return void user.toChat(`<span class='warning'>${e(C.name)} is too far away!</span>`);
    if (antiMagicCheck(C)) {
      user.toChat("<span class='warning'>The spell had no effect!</span>");
      C.visibleMessage(`<span class='danger'>${e(C.name)}'s face bursts into flames, which instantly burst outward, leaving ${e(C.name)} unharmed!</span>`, "<span class='danger'>Your face starts burning up, but the flames are repulsed by your anti-magic protection!</span>");
      return;
    }
    const choice = pick(["/obj/item/clothing/mask/pig/cursed", "/obj/item/clothing/mask/cowmask/cursed", "/obj/item/clothing/mask/horsehead/cursed"]);
    const magichead = world.spawn<Item>(choice, C.getTurf());
    C.visibleMessage(`<span class='danger'>${e(C.name)}'s face bursts into flames, and a barnyard animal's head takes its place!</span>`, "<span class='danger'>Your face burns up, and shortly after the fire you realise you have the face of a barnyard animal!</span>");
    cursedMask(C, magichead);
    C.flashAct();
  }
}
/** dropItemToGround(wear_mask) or delete it, then the cursed mask on, stuck */
export function cursedMask(C: Carbon, mask: Item) {
  if (C instanceof Human) {
    const old = C.slots.wear_mask;
    if (old) {
      C.unequip(old, true);
      if (old.itemFlags & NODROP) old.qdel();
      else old.forceMove(C.getTurf());
    }
    C.equipToSlot(mask, "wear_mask", true);
  }
}

// ---- infinite_guns.dm ----

export class InfiniteGuns extends TargetedSpell {
  override type = `${SPELL}/targeted/infinite_guns`;
  override name = "Lesser Summon Guns";
  override desc = "Why reload when you have infinite guns? Summons an unending stream of bolt action rifles that deal little damage, but will knock targets down. Requires both hands free to use. Learning this spell makes you unable to learn Arcane Barrage.";
  override invocationType: Spell["invocationType"] = "none";
  override includeUser = true;
  override range = -1;
  override school = "conjuration";
  override chargeMax = 75000;
  override clothesReq = true;
  override cooldownMin = 1000;
  override actionIconState = "bolt_action";
  summonPath = "/obj/item/gun/ballistic/rifle/boltaction/enchanted";
  override cast(targets: Atom[]) {
    for (const C of targets) {
      if (!(C instanceof Carbon)) continue;
      C.dropAllHeld();
      C.putInHands(world.spawn<Item>(this.summonPath, C.getTurf()));
    }
  }
}
export class InfiniteGunsGun extends InfiniteGuns {
  override type = `${SPELL}/targeted/infinite_guns/gun`;
}
export class ArcaneBarrage extends InfiniteGuns {
  override type = `${SPELL}/targeted/infinite_guns/arcane_barrage`;
  override name = "Arcane Barrage";
  override desc = "Fire a torrent of arcane energy at your foes with this (powerful) spell. Deals much more damage than Lesser Summon Guns, but won't knock targets down. Requires both hands free to use. Learning this spell makes you unable to learn Lesser Summon Gun.";
  override actionIconState = "arcane_barrage";
  override summonPath = "/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage";
}

// ---- lichdom.dm ----

export class Lichdom extends TargetedSpell {
  override type = `${SPELL}/targeted/lichdom`;
  override name = "Bind Soul";
  override desc = "A dark necromantic pact that can forever bind your soul to an item of your choosing. So long as both your body and the item remain intact and on the same plane you can revive from death, though the time between reincarnations grows steadily with use, along with the weakness that the new skeleton body will experience upon 'birth'. Note that becoming a lich destroys all internal organs except the brain.";
  override school = "necromancy";
  override chargeMax = 1000;
  override clothesReq = false;
  override centcomCancast = false;
  override invocation = "NECREM IMORTIUM!";
  override invocationType: Spell["invocationType"] = "shout";
  override range = -1;
  // It cannot be improved
  override levelMax = 0;
  override cooldownMin = 1000;
  override includeUser = true;
  override actionIcon = "icons/mob/actions/actions_spells";
  override actionIconState = "skeleton";
  override cast(targets: Atom[], user: Mob | null) {
    for (const M of targets) if (M instanceof Mob) void this.bind(M, user);
  }
  async bind(M: Mob, user: Mob | null) {
    const handItems = M instanceof Carbon ? [M.getActiveHeld(), M.getInactiveHeld()] : [];
    if (!handItems.length) return void M.toChat("<span class='caution'>You must hold an item you wish to make your phylactery...</span>");
    if (!hasSoul(M)) return void user?.toChat("<span class='caution'>You do not possess a soul.</span>");
    let marked: Item | null = null;
    for (const item of handItems) {
      // Ensouling the nuke disk is a really mean tactic (COMSIG_ITEM_IMBUE_SOUL)
      if (!item || item.itemFlags & NODROP || stationLovingOf(item)?.disallowSoulImbue) continue;
      marked = item;
      M.toChat(`<span class='warning'>You begin to focus your very being into ${e(item.name)}...</span>`);
      break;
    }
    if (!marked) return void M.toChat("<span class='warning'>None of the items you hold are suitable for emplacement of your fragile soul.</span>");
    if (user) user.playSound("sound/effects/pope_entry.ogg", 100);
    if (!(await M.doAfter(5000, marked, { needHands: false }))) return void M.toChat(`<span class='warning'>Your soul snaps back to your body as you stop ensouling ${e(marked.name)}!</span>`);
    marked.name = `ensouled ${marked.name}`;
    marked.desc += "\nA terrible aura surrounds this item, its very existence is offensive to life itself...";
    marked.color = "#003300";
    pendingPhylactery = M;
    try {
      world.spawn("/obj/item/phylactery", marked);
    } finally {
      pendingPhylactery = null;
    }
    M.toChat("<span class='userdanger'>With a hideous feeling of emptiness you watch in horrified fascination as skin sloughs off bone! Blood boils, nerves disintegrate, eyes boil in their sockets! As your organs crumble to dust in your fleshless chest you come to terms with your choice. You're a lich!</span>");
    setSoul(M, false);
    if (M instanceof Human) {
      M.setSpecies("skeleton");
      for (const slot of ["w_uniform", "wear_suit", "head"] as const) {
        const I: Item | null = M.slots[slot] ?? null;
        if (I) M.dropItem(I) || (M.unequip(I, true), I.forceMove(M.getTurf()));
      }
      M.equipToSlot(world.spawn<Item>("/obj/item/clothing/suit/wizrobe/black", M), "wear_suit", true);
      M.equipToSlot(world.spawn<Item>("/obj/item/clothing/head/wizard/black", M), "head", true);
      M.equipToSlot(world.spawn<Item>("/obj/item/clothing/under/color/black", M), "w_uniform", true);
    }
    // You only get one phylactery
    mindRemoveSpell(M, this.type);
  }
}

let pendingPhylactery: Mob | null = null;
let activePhylacteries = 0;
/** The lich's phylactery: while it lasts, a dead lich rises again beside it */
export class Phylactery extends Item {
  override type = "/obj/item/phylactery";
  lonRange = 3;
  resurrections = 0;
  /** The mind it holds: whoever this body's person is now */
  mindCurrent: Mob | null = null;
  mindName = "";
  respawnTime = 180000;
  private rising = false;
  override initialize() {
    super.initialize();
    const M = pendingPhylactery;
    this.color = "#003300";
    if (M) {
      this.mindCurrent = M;
      this.mindName = M instanceof Human ? M.realName : M.name;
      this.name = `phylactery of ${this.mindName}`;
    }
    activePhylacteries++;
    SSobj.processing.add(this);
    this.lightRange = this.lonRange;
    this.lightColor = "#003300";
    world.events.emit("roundEndsWithAntagDeath", false);
  }
  override destroy() {
    SSobj.processing.delete(this);
    activePhylacteries--;
    if (!activePhylacteries) world.events.emit("roundEndsWithAntagDeath", null);
    super.destroy();
  }
  process() {
    if (!this.mindCurrent) {
      this.qdel();
      return PROCESS_KILL;
    }
    const current = this.mindCurrent;
    if ((current.destroyed || current.stat === Stat.Dead) && !this.rising) {
      // TIMER_UNIQUE: one rising at a time
      this.rising = true;
      this.addTimer(() => {
        this.rising = false;
        this.rise();
      }, this.respawnTime);
    }
  }
  /** rise() */
  rise(): string {
    const current = this.mindCurrent;
    if (current && !current.destroyed && current.stat !== Stat.Dead) return `${this.mindName} already has a living body: ${current.name}`;
    const itemTurf = this.getTurf();
    if (!itemTurf) return `${this.name} is not at a turf? NULLSPACE!?`;
    const oldBody = current;
    const lich = world.spawn<Human>("/mob/living/carbon/human", itemTurf);
    lich.equipToSlot(world.spawn<Item>("/obj/item/clothing/shoes/sandal/magic", lich), "shoes", true);
    lich.equipToSlot(world.spawn<Item>("/obj/item/clothing/under/color/black", lich), "w_uniform", true);
    lich.equipToSlot(world.spawn<Item>("/obj/item/clothing/suit/wizrobe/black", lich), "wear_suit", true);
    lich.equipToSlot(world.spawn<Item>("/obj/item/clothing/head/wizard/black", lich), "head", true);
    lich.realName = lich.name = this.mindName;
    if (oldBody) {
      transferMind(oldBody, lich);
      // grab_ghost(force)
      for (const g of world.mobs) if (g instanceof Observer && g.body === lich && g.client) g.client.setMob(lich);
    }
    this.mindCurrent = lich;
    lich.setSpecies("skeleton");
    lich.toChat("<span class='warning'>Your bones clatter and shudder as you are pulled back into this world!</span>");
    const bodyTurf = oldBody?.getTurf() ?? null;
    lich.paralyze(200 + 200 * this.resurrections);
    this.resurrections++;
    if (oldBody && !oldBody.destroyed && oldBody.loc && bodyTurf) {
      if (oldBody instanceof Carbon) {
        for (const W of [...oldBody.contents]) if (W instanceof Item) (oldBody as Human).dropItem?.(W) || W.forceMove(bodyTurf);
        for (const I of organs(oldBody)) {
          I.remove(oldBody);
          I.forceMove(bodyTurf);
        }
      }
      const wheresWizdo = dirName(dirTo(bodyTurf.x, bodyTurf.y, itemTurf.x, itemTurf.y));
      if (wheresWizdo) {
        oldBody.visibleMessage(`<span class='warning'>Suddenly ${e(oldBody.name)}'s corpse falls to pieces! You see a strange energy rise from the remains, and speed off towards the ${wheresWizdo}!</span>`);
        beam(bodyTurf, itemTurf, "lichbeam", "icons/effects/beam", 1000 + 1000 * this.resurrections, Infinity);
      }
      (oldBody as Living).dust?.();
    }
    return `Respawn of ${this.mindName} successful.`;
  }
}
world.events.on("mindTransferred", (from: Mob, to: Mob) => {
  for (const P of world.instancesOf(Phylactery)) if (P.mindCurrent === from) P.mindCurrent = to;
});

// ---- rod_form.dm ----

export class RodForm extends TargetedSpell {
  override type = `${SPELL}/targeted/rod_form`;
  override name = "Rod Form";
  override desc = "Take on the form of an immovable rod, destroying all in your path. Purchasing this spell multiple times will also increase the rod's damage and travel range.";
  override clothesReq = true;
  override humanReq = false;
  override chargeMax = 25000;
  override cooldownMin = 10000;
  override range = -1;
  override includeUser = true;
  override invocation = "CLANG!";
  override invocationType: Spell["invocationType"] = "shout";
  override actionIconState = "immrod";
  override cast(targets: Atom[]) {
    for (const M of targets) {
      if (!(M instanceof Living)) continue;
      const start = M.getTurf();
      if (!start) continue;
      const W = spawnRod<WizardRod>("/obj/effect/immovablerod/wizard", start, rangedTarget(start, M.dir, 15 + this.spellLevel * 3));
      W.wizard = M;
      // Each level goes further and hits harder
      W.maxDistance += this.spellLevel * 3;
      W.damageBonus += this.spellLevel * 20;
      W.startTurf = start;
      M.forceMove(W);
      M.notransform = true;
      M.traits.add(Trait.Godmode, "rod_form");
    }
  }
}

// ---- santa.dm ----

export class ConjurePresents extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/presents`;
  override name = "Conjure Presents!";
  override desc = "This spell lets you reach into S-space and retrieve presents! Yay!";
  override school = "santa";
  override chargeMax = 60000;
  override clothesReq = false;
  override antimagicAllowed = true;
  override invocation = "HO HO HO";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 3;
  override cooldownMin = 5000;
  override summonType = ["/obj/item/a_gift"];
  override summonLifespan = 0;
  override summonAmt = 5;
}

// ---- shapeshift.dm ----

export class Shapeshift extends TargetedSpell {
  override type = `${SPELL}/targeted/shapeshift`;
  override name = "Shapechange";
  override desc = "Take on the shape of another for a time to use their natural abilities. Once you've made your choice it cannot be changed.";
  override clothesReq = false;
  override humanReq = false;
  override chargeMax = 20000;
  override cooldownMin = 5000;
  override range = -1;
  override includeUser = true;
  override invocation = "RAC'WA NO!";
  override invocationType: Spell["invocationType"] = "shout";
  override actionIconState = "shapeshift";
  revertOnDeath = true;
  dieWithShapeshiftedForm = true;
  /** Turn the caster's health into the shape's, and back */
  convertDamage = true;
  convertDamageType: "brute" | "burn" | "clone" = "brute";
  shapeshiftType: string | null = null;
  possibleShapes = [
    "/mob/living/simple_animal/mouse",
    "/mob/living/simple_animal/pet/dog/corgi",
    "/mob/living/simple_animal/hostile/carp/ranged/chaos",
    "/mob/living/simple_animal/bot/ed209",
    "/mob/living/simple_animal/hostile/poison/giant_spider/hunter/viper",
    "/mob/living/simple_animal/hostile/construct/armored",
  ];
  override cast(targets: Atom[], user: Mob | null) {
    void this.castAsync(targets, user);
  }
  async castAsync(targets: Atom[], user: Mob | null) {
    if (!user) return;
    // A mob spell becomes a mind spell, so it goes with the caster into the shape
    const L = spellsOf(user);
    if (L.mob.includes(this)) {
      L.mob.splice(L.mob.indexOf(this), 1);
      mindAddSpell(user, this);
    }
    user.buckledTo?.unbuckleMob(user, true);
    for (const M of targets) {
      if (!(M instanceof Living)) continue;
      if (!this.shapeshiftType) {
        const animals = new Map<string, string>();
        for (const path of this.possibleShapes) animals.set(String(resolvedVars(path).name ?? path), path);
        const choice = await prompts.choose(M, "It's Morphing Time!: Choose Your Animal Form!", [...animals.keys()]);
        if (this.shapeshiftType) return;
        // If you aren't going to decide, I am
        this.shapeshiftType = animals.get(choice ?? pick([...animals.keys()])) ?? null;
      }
      const S = M.contents.find((c): c is ShapeshiftHolder => c instanceof ShapeshiftHolder);
      if (S) this.restore(M);
      else this.shapeshift(M);
    }
  }
  shapeshift(caster: Living) {
    if (caster.contents.some((c) => c instanceof ShapeshiftHolder)) return void caster.toChat("<span class='warning'>You're already shapeshifted!</span>");
    if (!this.shapeshiftType) return;
    const shape = world.spawn<Living>(this.shapeshiftType, caster.loc);
    pendingHolder = { source: this, caster };
    try {
      world.spawn("/obj/shapeshift_holder", shape);
    } finally {
      pendingHolder = null;
    }
    this.clothesReq = false;
    this.humanReq = false;
  }
  restore(shape: Living) {
    const H = shape.contents.find((c): c is ShapeshiftHolder => c instanceof ShapeshiftHolder);
    if (!H) return;
    H.restore();
    const initial = new (this.constructor as new () => Shapeshift)();
    this.clothesReq = initial.clothesReq;
    this.humanReq = initial.humanReq;
  }
}
export class DragonForm extends Shapeshift {
  override type = `${SPELL}/targeted/shapeshift/dragon`;
  override name = "Dragon Form";
  override desc = "Take on the shape a lesser ash drake.";
  override invocation = "RAAAAAAAAWR!";
  override convertDamage = false;
  override shapeshiftType: string | null = "/mob/living/simple_animal/hostile/megafauna/dragon/lesser";
}

/** Burning black slime extract's slime form (crossbreeding/_mobs.dm) */
export class SlimeForm extends Shapeshift {
  override type = `${SPELL}/targeted/shapeshift/slimeform`;
  override name = "Slime Transformation";
  override desc = "Transform from a human to a slime, or back again!";
  override actionIconState = "transformslime";
  override cooldownMin = 0;
  override chargeMax = 0;
  override invocationType: Spell["invocationType"] = "none";
  override shapeshiftType: string | null = "/mob/living/simple_animal/slime/transformedslime";
  override convertDamage = true;
  override convertDamageType: "brute" | "burn" | "clone" = "clone";
  removeOnRestore = false;
  override restore(M: Living) {
    if (this.removeOnRestore) mindRemoveSpell(M, this.type);
    super.restore(M);
  }
}
/** The vampire's bat form (species_types/vampire.dm) */
export class BatForm extends Shapeshift {
  override type = `${SPELL}/targeted/shapeshift/bat`;
  override name = "Bat Form";
  override desc = "Take on the shape a space bat.";
  override invocation = "Squeak!";
  override chargeMax = 5000;
  override cooldownMin = 5000;
  override shapeshiftType: string | null = "/mob/living/simple_animal/hostile/retaliate/bat";
}

let pendingHolder: { source: Shapeshift; caster: Living } | null = null;
/** /obj/shapeshift_holder: the caster, kept safe inside the shape */
export class ShapeshiftHolder extends Obj {
  override type = "/obj/shapeshift_holder";
  stored: Living | null = null;
  shape: Living | null = null;
  restoring = false;
  source: Shapeshift | null = null;
  override initialize() {
    super.initialize();
    const P = pendingHolder;
    if (!P) return;
    this.source = P.source;
    this.shape = this.loc instanceof Living ? this.loc : null;
    if (!this.shape) return;
    this.stored = P.caster;
    const stored = this.stored;
    transferMind(stored, this.shape);
    stored.forceMove(this);
    stored.notransform = true;
    if (P.source.convertDamage) {
      const damagePercent = (stored.maxHealth - stored.health) / stored.maxHealth;
      this.shape.applyDamage(damagePercent * this.shape.maxHealth, P.source.convertDamageType as never);
    }
    holders.add(this);
  }
  override destroy() {
    holders.delete(this);
    if (!this.restoring) this.restore();
    this.stored = null;
    this.shape = null;
    super.destroy();
  }
  /** Out of the shape it belongs in, or emptied: the caster is themself again */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.stored && !this.restoring) this.restore();
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.stored && !this.restoring) this.restore();
  }
  override exited(AM: Movable, newLoc: Atom | null) {
    super.exited(AM, newLoc);
    if (AM === this.stored && !this.restoring) this.restore();
  }
  /** casterDeath(): something killed the stored caster directly */
  casterDeath() {
    if (this.source?.revertOnDeath) this.restore(true);
    else this.shape?.death();
  }
  /** shapeDeath() */
  shapeDeath() {
    if (this.source?.dieWithShapeshiftedForm) {
      if (this.source.revertOnDeath) this.restore(true);
    } else this.restore();
  }
  /** restore() */
  restore(death = false) {
    if (this.restoring) return;
    this.restoring = true;
    holders.delete(this);
    const stored = this.stored;
    const shape = this.shape;
    if (!stored || !shape) return void this.qdel();
    stored.forceMove(this.getTurf());
    stored.notransform = false;
    transferMind(shape, stored);
    if (death) stored.death();
    else if (this.source?.convertDamage) {
      stored.revive(true);
      const damagePercent = (shape.maxHealth - shape.health) / shape.maxHealth;
      stored.applyDamage(stored.maxHealth * damagePercent, this.source.convertDamageType as never);
    }
    shape.qdel();
    this.qdel();
  }
}
const holders = new Set<ShapeshiftHolder>();
// The soullink: either one dying is the other's business
world.events.on("mobDeath", (m: Mob) => {
  for (const H of [...holders]) {
    if (H.restoring) continue;
    if (m === H.stored) H.casterDeath();
    else if (m === H.shape) H.shapeDeath();
  }
});

// ---- soultap.dm ----

/** HEALTH_LOST_PER_SOUL_TAP */
const HEALTH_LOST_PER_SOUL_TAP = 20;
export class SoulTap extends SelfSpell {
  override type = `${SPELL}/self/tap`;
  override name = "Soul Tap";
  override desc = "Fuel your spells using your own soul!";
  override school = "necromancy";
  override chargeMax = 1000;
  override invocation = "AT ANY COST!";
  override invocationType: Spell["invocationType"] = "shout";
  override levelMax = 0;
  override cooldownMin = 1000;
  override actionIcon = "icons/mob/actions/actions_spells";
  override actionIconState = "soultap";
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return;
    if (!hasSoul(user)) return void user.toChat("<span class='warning'>You do not possess a soul to tap into!</span>");
    user.toChat("<span class='danger'>Your body feels drained and there is a burning pain in your chest.</span>");
    user.maxHealth -= HEALTH_LOST_PER_SOUL_TAP;
    user.health = Math.min(user.health, user.maxHealth);
    if (user.maxHealth <= 0) {
      user.toChat("<span class='userdanger'>Your weakened soul is completely consumed by the tap!</span>");
      setSoul(user, false);
    }
    for (const S of spellsOf(user).mind) {
      S.chargeCounter = S.chargeMax;
      S.recharging = false;
      S.updateIcon();
    }
  }
}

// ---- spacetime_distortion.dm ----

export class SpacetimeDistortion extends Spell {
  override type = `${SPELL}/spacetime_dist`;
  override name = "Spacetime Distortion";
  override desc = "Entangle the strings of space-time in an area around you, randomizing the layout and making proper movement impossible. The strings vibrate...";
  override chargeMax = 30000;
  duration = 15000;
  override range = 7;
  effects: SpacetimeDist[] = [];
  ready = true;
  override centcomCancast = false;
  override sound = "sound/effects/magic.ogg";
  override cooldownMin = 30000;
  override levelMax = 0;
  override actionIconState = "spacetime";
  override canCast(user: Mob | null = this.owner) {
    return this.ready ? super.canCast(user) : false;
  }
  override chooseTargets(user: Mob) {
    const turfs = spiralRangeTurfs(this.range, user);
    if (!turfs.length) return void this.revertCast(user);
    this.ready = false;
    const pairs: Atom[] = [];
    const take = () => turfs.splice(Math.floor(Math.random() * turfs.length), 1)[0];
    const length = Math.floor(turfs.length * 0.5);
    for (let i = 0; i < length; i++) pairs.push(take(), take());
    if (turfs.length) {
      // The odd one out leads somewhere else in the caster's area
      const loner = pick(turfs);
      const A = user.getTurf()?.area;
      const elsewhere = A?.turfs.length ? pick(A.turfs) : null;
      if (elsewhere) pairs.push(loner, elsewhere);
    }
    this.perform(pairs, true, user);
  }
  override afterCast() {
    this.addTimer(() => this.cleanTurfs(), this.duration);
  }
  override cast(targets: Atom[]) {
    this.effects = [];
    for (let i = 0; i + 1 < targets.length; i += 2) {
      const T0 = targets[i];
      const T1 = targets[i + 1];
      if (!T0 || !T1) continue;
      const STD0 = world.spawn<SpacetimeDist>("/obj/effect/cross_action/spacetime_dist", T0);
      const STD1 = world.spawn<SpacetimeDist>("/obj/effect/cross_action/spacetime_dist", T1);
      for (const o of T1.getTurf()!.photograph()) STD0.addOverlay(o);
      for (const o of T0.getTurf()!.photograph()) STD1.addOverlay(o);
      STD0.linkedDist = STD1;
      STD1.linkedDist = STD0;
      STD1.lightRange = 4;
      STD1.lightColor = "#c9fff5";
      this.effects.push(STD0, STD1);
    }
  }
  cleanTurfs() {
    for (const E of this.effects) E.qdel();
    this.effects = [];
    this.ready = true;
  }
}
/** spiral_range_turfs(): the turfs out to a distance, nearest rings first */
export function spiralRangeTurfs(dist: number, center: Atom): Turf[] {
  const T = center.getTurf();
  if (!T) return [];
  return [...world.turfsInRange(T, dist)].sort((a, b) => Math.max(Math.abs(a.x - T.x), Math.abs(a.y - T.y)) - Math.max(Math.abs(b.x - T.x), Math.abs(b.y - T.y)));
}
/** /obj/effect/cross_action/spacetime_dist: step on it, and you're on its twin */
export class SpacetimeDist extends Effect {
  override type = "/obj/effect/cross_action/spacetime_dist";
  override anchored = true;
  linkedDist: SpacetimeDist | null = null;
  busy = false;
  sound: string | null = null;
  /** So minigun fire can't hang the game */
  walksLeft = 50;
  override initialize() {
    super.initialize();
    this.dir = pick([1, 2, 4, 8]);
  }
  walkLink(AM: Movable) {
    if (AM instanceof Mob && antiMagicCheck(AM, true, false, false, 0)) return;
    if (this.linkedDist && this.walksLeft > 0) {
      this.flick("purplesparkles");
      this.linkedDist.getWalker(AM);
      this.walksLeft--;
    }
  }
  getWalker(AM: Movable) {
    this.busy = true;
    this.flick("purplesparkles");
    AM.forceMove(this.getTurf());
    if (this.sound) this.playSound(this.sound, 70, false);
    this.busy = false;
  }
  override crossed(AM: Movable) {
    if (!this.busy) this.walkLink(AM);
  }
  override attackBy(W: Item, user: Mob) {
    if (user.isHolding(W) && !(W.itemFlags & NODROP)) {
      user.unequip(W, true);
      W.forceMove(this.getTurf());
      this.walkLink(W);
    } else this.walkLink(user);
    return true;
  }
  override attackHand(user: Mob) {
    this.walkLink(user);
    return true;
  }
  override attackPaw(user: Mob) {
    this.walkLink(user);
    return true;
  }
  override destroy() {
    this.busy = true;
    this.linkedDist = null;
    super.destroy();
  }
}

// ---- summonitem.dm ----

/** An item recalled out of a wound it was embedded in */
function unembed(C: Carbon, I: Item) {
  const part = C.bodyparts.find((BP) => BP.embeddedObjects.includes(I));
  if (!part) return;
  part.embeddedObjects.splice(part.embeddedObjects.indexOf(I), 1);
  C.toChat(`<span class='warning'>The ${e(I.name)} that was embedded in your ${e(part.name)} has mysteriously vanished. How fortunate!</span>`);
  if (C.hasEmbeddedObjects()) return;
  C.clearAlert("embeddedobject");
  world.events.emit("clearMoodEvent", C, "embedded");
}

export class InstantSummons extends TargetedSpell {
  override type = `${SPELL}/targeted/summonitem`;
  override name = "Instant Summons";
  override desc = "This spell can be used to recall a previously marked item to your hand from anywhere in the universe.";
  override school = "transmutation";
  override chargeMax = 10000;
  override clothesReq = false;
  override invocation = "GAR YOK";
  override invocationType: Spell["invocationType"] = "whisper";
  override range = -1;
  override levelMax = 0;
  override cooldownMin = 10000;
  override includeUser = true;
  markedItem: Movable | null = null;
  override actionIconState = "summons";
  override cast(targets: Atom[]) {
    for (const L of targets) {
      if (!(L instanceof Living)) continue;
      const handItems = [L.getActiveHeld(), L.getInactiveHeld()].filter((i): i is Item => !!i);
      let message = "";
      if (!this.markedItem) {
        // Linking an item to the spell
        message = "<span class='notice'>";
        for (const item of handItems) {
          if (item.itemFlags & ABSTRACT) continue;
          // COMSIG_ITEM_MARK_RETRIEVAL: station-loving things can't be marked
          if (stationLovingOf(item)) continue;
          if (item.itemFlags & NODROP) message += "Though it feels redundant, ";
          this.markedItem = item;
          message += `You mark ${e(item.name)} for recall.</span>`;
          this.name = `Recall ${item.name}`;
          break;
        }
        if (!this.markedItem) message = handItems.length ? "<span class='caution'>You aren't holding anything that can be marked for recall.</span>" : "<span class='notice'>You must hold the desired item in your hands to mark it for recall.</span>";
      } else if (handItems.includes(this.markedItem as Item)) {
        message = `<span class='notice'>You remove the mark on ${e(this.markedItem.name)} to use elsewhere.</span>`;
        this.name = "Instant Summons";
        this.markedItem = null;
      } else if (this.markedItem.destroyed) {
        message = "<span class='warning'>You sense your marked item has been destroyed!</span>";
        this.name = "Instant Summons";
        this.markedItem = null;
      } else {
        // Getting the marked item back, and whatever it's inside
        let itemToRetrieve: Movable | null = this.markedItem;
        let infiniteRecursion = 0;
        if (!itemToRetrieve.loc) {
          // Organs live in nullspace
          const owner = (itemToRetrieve as Item & { owner?: Carbon | null }).owner;
          if (itemToRetrieve.isType("/obj/item/organ") && owner) {
            log(LogCategory.Attack, `${L.userkey} magically removed ${itemToRetrieve.name} from ${owner.userkey ?? owner.name}`);
            (itemToRetrieve as Item & { remove?(C: Carbon): void }).remove?.(owner);
          }
        } else {
          while (itemToRetrieve && !itemToRetrieve.loc?.isTurf() && infiniteRecursion < 10) {
            const loc: Atom | null = itemToRetrieve.loc;
            if (loc instanceof Item && loc.isType("/obj/item/melee/touch_attack")) break;
            if (loc instanceof Mob) {
              if (loc.isType("/mob/living/silicon")) {
                // Items in silicons warp the whole silicon
                loc.loc?.visibleMessage(`<span class='warning'>${e(loc.name)} suddenly disappears!</span>`);
                loc.forceMove(L.loc);
                loc.loc?.visibleMessage(`<span class='caution'>${e(loc.name)} suddenly appears!</span>`);
                itemToRetrieve = null;
                break;
              }
              loc.dropItem(itemToRetrieve as Item) || (loc.unequip(itemToRetrieve as Item, true), itemToRetrieve.forceMove(loc.getTurf()));
              if (loc instanceof Carbon) unembed(loc, itemToRetrieve as Item);
            } else {
              if (loc?.isType("/obj/machinery/portable_atmospherics")) {
                (loc as Atom & { disconnect?(): void }).disconnect?.();
                loc.updateIcon();
              }
              itemToRetrieve = loc as Movable;
            }
            infiniteRecursion++;
          }
        }
        if (!itemToRetrieve) return;
        itemToRetrieve.loc?.visibleMessage(`<span class='warning'>The ${e(itemToRetrieve.name)} suddenly disappears!</span>`);
        if (!(itemToRetrieve instanceof Item) || !L.putInHands(itemToRetrieve)) {
          itemToRetrieve.forceMove(L.getTurf());
          itemToRetrieve.loc?.visibleMessage(`<span class='caution'>The ${e(itemToRetrieve.name)} suddenly appears!</span>`);
        } else itemToRetrieve.loc?.visibleMessage(`<span class='caution'>The ${e(itemToRetrieve.name)} suddenly appears in ${e(L.name)}'s hand!</span>`);
        world.playSound(L.getTurf()!, "sound/magic/summonitems_generic.ogg", 50, true);
      }
      if (message) L.toChat(message);
    }
  }
}

// ---- telepathy.dm ----

export class Telepathy extends TargetedSpell {
  override type = `${SPELL}/targeted/telepathy`;
  override name = "Telepathy";
  override desc = "Telepathically transmits a message to the target.";
  override chargeMax = 0;
  override clothesReq = false;
  override range = 7;
  override includeUser = false;
  override actionIcon = "icons/mob/actions/actions_revenant";
  override actionIconState = "r_transmit";
  override actionBackgroundIconState = "bg_spell";
  notice = "notice";
  boldnotice = "boldnotice";
  magicCheck = false;
  holyCheck = false;
  tinfoilCheck = true;
  override cast(targets: Atom[], user: Mob | null) {
    if (user) void this.transmit(targets, user);
  }
  async transmit(targets: Atom[], user: Mob) {
    for (const M of targets) {
      if (!(M instanceof Living)) continue;
      const msg = (await prompts.text(user, `What do you wish to tell ${M.name}?`, "", 1024))?.replace(/[<>]/g, "").trim();
      if (!msg) {
        this.chargeCounter = this.chargeMax;
        return;
      }
      log(LogCategory.Say, `${user.userkey}/${user.name} (${this.name}) to ${M.userkey ?? "npc"}/${M.name}: ${msg}`);
      user.toChat(`<span class='${this.boldnotice}'>You transmit to ${e(M.name)}:</span> <span class='${this.notice}'>${e(msg)}</span>`);
      // Hear no evil
      if (!antiMagicCheck(M, this.magicCheck, this.holyCheck, this.tinfoilCheck, 0)) M.toChat(`<span class='${this.boldnotice}'>You hear something behind you talking...</span> <span class='${this.notice}'>${e(msg)}</span>`);
      for (const ded of world.mobs) {
        if (!(ded instanceof Observer)) continue;
        ded.toChat(`<span class='${this.boldnotice}'>${e(user.name)} ${e(this.name)}:</span> <span class='${this.notice}'>"${e(msg)}" to</span> <span class='name'>${e(M.name)}</span>`);
      }
    }
  }
}

// ---- the_traps.dm ----

export class TheTraps extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/the_traps`;
  override name = "The Traps!";
  override desc = "Summon a number of traps around you. They will damage and enrage any enemies that step on them.";
  override chargeMax = 25000;
  override cooldownMin = 5000;
  override clothesReq = true;
  override invocation = "CAVERE INSIDIAS";
  override invocationType: Spell["invocationType"] = "shout";
  override range = 3;
  override summonType = ["/obj/structure/trap/stun", "/obj/structure/trap/fire", "/obj/structure/trap/chill", "/obj/structure/trap/damage"];
  override summonLifespan = 300000;
  override summonAmt = 5;
  override actionIconState = "the_traps";
  override postSummon(T: Atom, user: Mob | null) {
    const trap = T as Trap;
    if (user) trap.immuneMinds.add(user);
    trap.charges = 1;
  }
}

// ---- voice_of_god.dm ----

export class VoiceOfGod extends Spell {
  override type = `${SPELL}/voice_of_god`;
  override name = "Voice of God";
  override desc = "Speak with an incredibly compelling voice, forcing listeners to obey your commands.";
  // Set by each command
  override chargeMax = 120000;
  override cooldownMin = 0;
  override levelMax = 1;
  override clothesReq = false;
  override antimagicAllowed = true;
  override actionIcon = "icons/mob/actions/actions_items";
  override actionIconState = "voice_of_god";
  command = "";
  cooldownMod = 1;
  powerMod = 1;
  spans = ["colossus", "yell"];
  speechSound = "sound/magic/clockwork/invoke_general.ogg";
  override canCast(user: Mob | null = this.owner) {
    if (!user?.canSpeak()) {
      user?.toChat("<span class='warning'>You are unable to speak!</span>");
      return false;
    }
    return true;
  }
  override chooseTargets(user: Mob) {
    this.perform(null, true, user);
  }
  override perform(targets: Atom[] | null, recharge = true, user: Mob | null = this.owner) {
    if (!user) return;
    void prompts.text(user, "Command", "Speak with the Voice of God", 1024).then((command) => {
      if (this.destroyed || user.destroyed) return;
      if (!command) return void this.revertCast(user);
      this.command = command;
      super.perform(targets, recharge, user);
    });
  }
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return;
    world.playSound(user.getTurf()!, this.speechSound, 300, true, 5);
    const cooldown = voiceOfGod(this.command.toUpperCase(), user, this.spans, this.powerMod);
    this.chargeMax = cooldown * this.cooldownMod;
  }
}
export class VoiceOfClown extends VoiceOfGod {
  override type = `${SPELL}/voice_of_god/clown`;
  override name = "Voice of Clown";
  override desc = "Speak with an incredibly funny voice, startling people into obeying you for a brief moment.";
  override powerMod = 0.1;
  override cooldownMod = 0.5;
  override spans = ["clown"];
}

registerType("/obj/item/phylactery", Phylactery);
registerType("/obj/shapeshift_holder", ShapeshiftHolder);
registerType("/obj/effect/cross_action/spacetime_dist", SpacetimeDist);

for (const C of [
  BarnyardCurse, InfiniteGuns, InfiniteGunsGun, ArcaneBarrage, Lichdom, RodForm, ConjurePresents, Shapeshift, DragonForm, SlimeForm, BatForm, SoulTap,
  SpacetimeDistortion, InstantSummons, Telepathy, TheTraps, VoiceOfGod, VoiceOfClown,
]) registerSpell(new C().type, C as unknown as new () => Spell);

void SimpleAnimal;
void Obj;
