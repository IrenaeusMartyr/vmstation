// More hostile mobs: the bear and the armour you can strap to one (bear.dm), the pine tree breathing in carbon dioxide
// and knocking people over (tree.dm), the faithless knocking people down (faithless.dm), the cat butcherer taking
// tails (cat_butcher.dm), Nanotrasen soldiers calling for backup (nanotrasen.dm), and the walking mushrooms
// (mushroom.dm): each one a little different, regenerating, eating their own kind's corpses to level up, bruised by
// those who'd cheat them, and brought back with a mushroom
import { BulletAct } from "../../../engine/atom";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Item } from "../../../engine/item";
import { Intent, Stat, type Mob } from "../../../engine/mob";
import type { Movable, ThrownThing } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { HostileAnimal, type SimpleAnimal } from "../simple";
import { Living } from "../living";
import { Carbon, Human } from "../human";
import { OpenTurf } from "../../turfs/turfs";
import { airOf, atmosSpawnAir } from "../../atmos/air";
import { getOrganByType } from "../../medical/organs";
import { Projectile } from "../../combat/weapons";
import { MobSpawn } from "../../mob_spawn";
import { JOBS } from "../../jobs";
import { flatHumanIcon, randomCharacter } from "../../preferences";
import { defaultPreferences } from "../../../net/player";
import { tryToZombieInfect } from "../zombies";
import { capitalize, pTheir, prob, rand, theName } from "../../util";

// ---- the bear ----
/** /mob/living/simple_animal/hostile/bear: armour plates over it once it's been armoured up */
export class Bear extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/bear";
  armored = false;
  /** update_icons() */
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.armored) out.push({ icon: this.icon, state: "armor_bear" });
    return out;
  }
}

/** /obj/item/bear_armor: strapped to a bear, it's tougher, hits harder and gets through armour. This seems like an awful idea */
export class BearArmor extends Item {
  override type = "/obj/item/bear_armor";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!(target instanceof Bear) || !proximity) return;
    const A = target;
    if (A.armored) {
      user.toChat(`<span class='warning'>${escapeHtml(A.name)} has already been armored up!</span>`);
      return;
    }
    A.armored = true;
    A.maxHealth += 60;
    A.health += 60;
    A.armourPenetration += 20;
    A.meleeDamageLower += 5;
    A.meleeDamageUpper += 5;
    A.updateIcon();
    user.toChat(`<span class='info'>You strap the armor plating to ${escapeHtml(A.name)} and sharpen ${pTheir(A)} claws with the nail filer. This was a great idea.</span>`);
    this.qdel();
  }
}

/** The knockdown of the tree and the faithless: paralysed for six seconds, with a message */
function knockDown(src: Mob, C: Carbon) {
  C.paralyze(60);
  const name = escapeHtml(capitalize(theName(src.name)));
  C.visibleMessage(`<span class='danger'>${name} knocks down ${escapeHtml(theName(C.name))}!</span>`, `<span class='userdanger'>${name} knocks you down!</span>`);
}

// ---- the tree ----
/** /mob/living/simple_animal/hostile/tree: turns the carbon dioxide around it into oxygen, nine moles at a time */
export class TreeMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/tree";
  override life(seconds: number) {
    super.life(seconds);
    const T = this.loc;
    if (!(T instanceof OpenTurf)) return;
    const air = airOf(T);
    const co2 = air?.get("co2") ?? 0;
    if (air && co2 > 0 && prob(25)) {
      const amt = Math.min(co2, 9);
      air.set("co2", co2 - amt);
      atmosSpawnAir(T, `o2=${amt}`);
    }
  }
  /** AttackingTarget(): a chance to knock carbons down (whether or not the hit landed) */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (t instanceof Carbon && prob(15)) knockDown(this, t);
    return r;
  }
}

/** /mob/living/simple_animal/hostile/faithless: a landed hit may knock carbons down */
export class Faithless extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/faithless";
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && prob(12) && t instanceof Carbon) knockDown(this, t);
    return r;
  }
}

/** /mob/living/simple_animal/hostile/cat_butcherer: a landed hit may take a cat tail, which drops in its owner's hair colour */
export class CatButcherer extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/cat_butcherer";
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && prob(35) && t instanceof Carbon) {
      const tail = getOrganByType(t, "/obj/item/organ/tail/cat");
      if (tail && !tail.destroyed) {
        this.visibleMessage(`${escapeHtml(this.name)} severs ${escapeHtml(t.name)}'s tail in one swift swipe!`, `<span class='notice'>You sever ${escapeHtml(t.name)}'s tail in one swift swipe.</span>`);
        tail.remove(t);
        const droppedTail = world.spawn("/obj/item/organ/tail/cat", t.getTurf());
        if (t instanceof Human) droppedTail.color = t.hairColor;
      }
      return true;
    }
    return r;
  }
}

/** /mob/living/simple_animal/hostile/nanotrasen: calls for backup when it spots you */
export class NanotrasenMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/nanotrasen";
  override aggro() {
    super.aggro();
    this.summonBackup(15);
    this.say("411 in progress, requesting backup!");
  }
}

// ---- the zombie ----
/** /mob/living/simple_animal/hostile/zombie: a dead medical doctor with claws, left behind as a corpse */
export class SimpleZombie extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/zombie";
  zombiejob = "Medical Doctor";
  infectionChance = 0;
  corpse: MobSpawn | null = null;

  override initialize() {
    super.initialize();
    this.setupVisuals();
  }

  /** setup_visuals(): a random body of the zombie species in its job's outfit, and the corpse it'll leave */
  setupVisuals() {
    const prefs = defaultPreferences("");
    randomCharacter(prefs);
    prefs.species = "zombie";
    prefs.randomBody = true;
    const J = JOBS.get(this.zombiejob) ?? null;
    // They have claws now
    const outfitVars = J?.outfit ? { rHand: null, lHand: null } : undefined;
    const [base, ...overlays] = flatHumanIcon(J, prefs, outfitVars);
    this.icon = base.icon;
    this.iconState = this.iconLiving = base.state;
    this.addedOverlays = [];
    for (const o of overlays) this.addOverlay({ icon: o.icon, state: o.state, color: o.color });
    const corpse = world.spawn<MobSpawn>("/obj/effect/mob_spawn/human/corpse/delayed", this);
    corpse.outfit = J?.outfit ?? null;
    corpse.outfitVars = outfitVars ?? null;
    corpse.mobSpecies = "/datum/species/zombie";
    corpse.mobName = this.name;
    this.corpse = corpse;
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && t instanceof Human && prob(this.infectionChance)) tryToZombieInfect(t);
    return r;
  }

  override dropLoot() {
    super.dropLoot();
    const corpse = this.corpse;
    if (!corpse || !this.loc) return;
    corpse.forceMove(this.loc);
    corpse.create(null);
  }
}

// ---- mushrooms ----
const MUSHROOM = "/mob/living/simple_animal/hostile/mushroom";

/** /mob/living/simple_animal/hostile/mushroom: a walking mushroom, every one a little unique */
export class Mushroom extends HostileAnimal {
  override type = MUSHROOM;
  capColor = "#ffffff";
  /** Tracks our general strength level gained from eating other shrooms */
  powerlevel = 0;
  /** If someone tries to cheat the system by attacking a shroom to lower its health, it won't award levels to shrooms that eat it */
  bruised = 0;
  /** So you can't repeatedly revive it during a fight */
  recoveryCooldown = 0;
  /** If we hit three, another mushroom's gonna eat us */
  faintTicker = 0;

  override initialize() {
    this.meleeDamageLower += rand(3, 5);
    this.meleeDamageUpper += rand(10, 20);
    this.maxHealth += rand(40, 60);
    this.moveToDelay = rand(3, 11);
    this.capColor = `#${[0, 0, 0].map(() => rand(0, 255).toString(16).padStart(2, "0")).join("")}`;
    this.updateMushroomCap();
    this.health = this.maxHealth;
    super.initialize();
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.health >= this.maxHealth ? "<span class='info'>It looks healthy.</span>" : "<span class='info'>It looks like it's been roughed up.</span>");
    return out;
  }

  /** Life(): slowly regenerating while conscious, for people who want to save them from being eaten */
  override life(seconds: number) {
    super.life(seconds);
    if (!this.stat && !this.destroyed) this.adjustBruteLoss(-2);
  }

  /** CanAttack(): only the living, and (with attack_same 2) only its own faction */
  override canAttack(theTarget: Atom | null): boolean {
    if (!theTarget || theTarget.isTurf()) return false;
    // Target's invisible to us, forget it
    if (this.seeInvisible < theTarget.invisibility) return false;
    if (theTarget instanceof Living) {
      if (!this.factionCheckMob(theTarget) && this.attackSame === 2) return false;
      if (theTarget.stat > this.statAttack) return false;
      return true;
    }
    return false;
  }

  /** adjustHealth(): a chance to flee for three seconds, just to make the fight more visually interesting */
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (!this.retreatDistance && prob(33)) {
      this.retreatDistance = 5;
      this.addTimer(() => this.stopRetreat(), 30);
    }
    return super.adjustHealth(amount, update, forced);
  }

  /** stop_retreat() */
  stopRetreat() {
    this.retreatDistance = null;
  }

  /** attack_animal(): another mushroom chews on its corpse, then devours it and levels up */
  override attackAnimal(L: SimpleAnimal): boolean {
    if (L instanceof Mushroom && this.stat === Stat.Dead) {
      const M = L;
      if (this.faintTicker < 2) {
        M.visibleMessage(`${escapeHtml(M.name)} chews a bit on ${escapeHtml(this.name)}.`);
        this.faintTicker++;
        return true;
      }
      M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} devours ${escapeHtml(this.name)}!</span>`);
      let levelGain = this.powerlevel - M.powerlevel;
      // Player shrooms can't level up to become robust gods
      if (levelGain >= -1 && !this.bruised && !M.ckey) {
        // So we still gain a level if two mushrooms were the same level
        if (levelGain < 1) levelGain = 1;
        M.levelUp(levelGain);
      }
      M.adjustBruteLoss(-M.maxHealth);
      this.qdel();
      return true;
    }
    return super.attackAnimal(L);
  }

  override revive(fullHeal = false) {
    const r = super.revive(fullHeal);
    if (r) {
      this.iconState = "mushroom_color";
      this.updateMushroomCap();
    }
    return r;
  }

  override death(gibbed = false) {
    super.death(gibbed);
    this.updateMushroomCap();
  }

  /** UpdateMushroomCap(): its cap in its own colour, the dead one at no health */
  updateMushroomCap() {
    this.addedOverlays = [];
    this.addOverlay({ icon: this.icon, state: this.health === 0 ? "mushroom_cap_dead" : "mushroom_cap", color: this.capColor });
  }

  /** Recover(): eating a mushroom brings it back, once every thirty seconds */
  recover() {
    this.visibleMessage(`${escapeHtml(this.name)} slowly begins to recover.`);
    this.faintTicker = 0;
    this.revive(true);
    this.updateMushroomCap();
    this.recoveryCooldown = 1;
    this.addTimer(() => (this.recoveryCooldown = 0), 300);
  }

  /** LevelUp(): stronger up to level ten, and always fully healed */
  levelUp(levelGain: number) {
    if (this.powerlevel <= 9) {
      this.powerlevel += levelGain;
      if (prob(25)) this.meleeDamageLower += levelGain * rand(1, 5);
      else this.meleeDamageUpper += levelGain * rand(1, 5);
      this.maxHealth += levelGain * rand(1, 5);
    }
    // They'll always heal, even if they don't gain a level, in case you want to keep this shroom around instead of harvesting it
    this.adjustBruteLoss(-this.maxHealth);
  }

  /** Bruise() */
  bruise() {
    if (!this.bruised && !this.stat) {
      this.visibleMessage(`The ${escapeHtml(this.name)} was bruised!`);
      this.bruised = 1;
    }
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/reagent_containers/food/snacks/grown/mushroom")) {
      if (this.stat === Stat.Dead && !this.recoveryCooldown) {
        this.recover();
        I.qdel();
      } else user.toChat(`<span class='warning'>${escapeHtml(this.name)} won't eat it!</span>`);
      return true;
    }
    if (I.force) this.bruise();
    return super.attackBy(I, user);
  }

  override attackHand(M: Mob) {
    const r = super.attackHand(M);
    if (M.intent === Intent.Harm) this.bruise();
    return r;
  }

  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    const r = super.hitby(AM, skipcatch, hitpush, blocked, TT);
    if (AM instanceof Item && AM.throwforce) this.bruise();
    return r;
  }

  /** bullet_act(): bruised by the shots that do no damage */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (P.nodamage) this.bruise();
    return r;
  }

  /** harvest(): a slice for every level, dosed with its power */
  override harvest(_user: Atom | null) {
    for (let counter = 0; counter <= this.powerlevel; counter++) {
      const S = world.spawn<Item & { reagents: { add(t: string, n: number): number } | null }>("/obj/item/reagent_containers/food/snacks/hugemushroomslice", this.loc);
      S.reagents?.add("/datum/reagent/drug/mushroomhallucinogen", this.powerlevel);
      S.reagents?.add("/datum/reagent/medicine/omnizine", this.powerlevel);
      S.reagents?.add("/datum/reagent/medicine/synaptizine", this.powerlevel);
    }
  }
}

registerType("/mob/living/simple_animal/hostile/bear", Bear);
registerType("/obj/item/bear_armor", BearArmor);
registerType("/mob/living/simple_animal/hostile/tree", TreeMob);
registerType("/mob/living/simple_animal/hostile/faithless", Faithless);
registerType("/mob/living/simple_animal/hostile/cat_butcherer", CatButcherer);
registerType("/mob/living/simple_animal/hostile/nanotrasen", NanotrasenMob);
registerType(MUSHROOM, Mushroom);
registerType("/mob/living/simple_animal/hostile/zombie", SimpleZombie);
