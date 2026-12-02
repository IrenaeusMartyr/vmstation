// Internal organs (modules/surgery/organs/organ_internal.dm, helpers.dm). Every carbon carries its organs: a heart,
// lungs, a liver, a stomach, eyes, a tongue, ears, an appendix and a brain. Each is a real item that heals while its
// owner lives and rots once it doesn't, and taking one out shows what it was for. The organs themselves are in
// internal_organs/ (heart, lungs, liver, stomach, appendix) and here (the brain and the eyes, for now); the carbon's
// Life() calls on_life() on each (handle_organs). Brains go in MMIs, and MMIs go in cyborgs (silicon/assembly.ts).
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, NOBLUDGEON, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { checkZone } from "../mobs/bodyparts";
import { registerType } from "../../engine/registry";
import { typeExists, resolvedVars, define } from "../../engine/typetree";
import { Human, Carbon } from "../mobs/human";
import { Observer, transferMind, ghostOf } from "../mobs/observer";
import { BrainMob } from "../mobs/brain";
import { Living, HEALTH_THRESHOLD_DEAD } from "../mobs/living";
import { type Trauma, traumaGained, traumaLost } from "./traumas";
import { ProcessingSubsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";

/** organ_flags */
export const ORGAN_SYNTHETIC = 1 << 0;
export const ORGAN_FROZEN = 1 << 1;
export const ORGAN_FAILING = 1 << 2;
export const ORGAN_VITAL = 1 << 4;
/** STANDARD_ORGAN_THRESHOLD, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY */
export const STANDARD_ORGAN_THRESHOLD = 100;
export const STANDARD_ORGAN_HEALING = 0.001;
/** Designed to fail organs left to decay for about fifteen minutes */
export const STANDARD_ORGAN_DECAY = 0.00222;
/** MAX_SATIETY */
const MAX_SATIETY = 600;

/** Which surgery zone each slot lives in (eyes and mouth count as the head for surgery) */
export const ORGAN_ZONE: Record<string, "head" | "chest"> = {
  brain: "head", eye_sight: "head", tongue: "head", ears: "head",
  heart: "chest", lungs: "chest", liver: "chest", stomach: "chest", appendix: "chest",
  dwarf_organ: "chest",
};

/** Organs process (decay) on SSobj, which fires every two seconds in the original */
export const SSorgans = Master.add(new ProcessingSubsystem("Organs", 20, 41));

export class Organ extends Item {
  override type = "/obj/item/organ";
  /** The carbon this organ is in */
  owner: Carbon | null = null;
  slot = "";
  zone = "chest";
  organFlags = 0;
  maxHealth = STANDARD_ORGAN_THRESHOLD;
  /** Total damage this organ has sustained */
  damage = 0;
  /** Healing and decay are fractions of maxHealth per tick, not fixed amounts */
  healingFactor = 0;
  decayFactor = 0;
  /** When severe organ damage occurs */
  highThreshold = STANDARD_ORGAN_THRESHOLD * 0.45;
  /** When minor organ damage occurs */
  lowThreshold = STANDARD_ORGAN_THRESHOLD * 0.1;
  /** The messages the owner gets as it passes and clears its thresholds */
  prevDamage = 0;
  lowThresholdPassed = "";
  highThresholdPassed = "";
  nowFailing = "";
  nowFixed = "";
  highThresholdCleared = "";
  lowThresholdCleared = "";
  /** Coronary bypass or lobectomy has already been done on it */
  operated = false;

  override initialize() {
    super.initialize();
    // The typetree gives every organ its zone; anything without one falls back to where its slot lives
    if (!this.zone || (this.zone === "chest" && ORGAN_ZONE[this.slot] === "head")) this.zone = ORGAN_ZONE[this.slot] ?? "chest";
    SSorgans.processing.add(this);
    if (this.loc instanceof Carbon && !this.owner) this.insert(this.loc, true);
  }

  get failing() {
    return !!(this.organFlags & ORGAN_FAILING);
  }

  /**
   * Insert(): goes into a carbon, replacing (and dropping, unless told not to) whatever was in its slot. Special is
   * for instant replacements like autosurgeons
   */
  insert(M: Carbon, special = false, dropIfReplaced = true) {
    if (!(M instanceof Carbon) || this.owner === M) return;
    const replaced = getOrgan(M, this.slot);
    if (replaced && replaced !== this) {
      replaced.remove(M, true);
      if (dropIfReplaced) replaced.forceMove(M.getTurf());
      else replaced.qdel();
    }
    this.owner = M;
    if (this.loc !== M) this.forceMove(M);
    this.onInsert(M);
    world.events.emit("organInserted", M, this, special);
  }

  /** What an organ does as it goes in (its Insert() override past the parent call) */
  onInsert(_M: Carbon) {}
  /** What an organ does as it comes out (its Remove() override before the parent call) */
  onRemove(_M: Carbon, _noIdTransfer = false) {}

  /** Remove(): out of the carbon. A vital organ (the brain) kills, unless it's special or they're in godmode */
  remove(M: Carbon, special = false, noIdTransfer = false) {
    if (M) this.onRemove(M, noIdTransfer);
    this.owner = null;
    if (M) {
      if (this.loc === M) this.forceMove(M.getTurf());
      if (this.organFlags & ORGAN_VITAL && !special && !M.hasTrait(Trait.Godmode)) M.death();
    }
    world.events.emit("organRemoved", M, this, special);
  }

  /** on_find(): something to do when surgery finds it */
  onFind(_finder: Living) {}

  /** process(): out of a living body, organs rot, unless they're synthetic, frozen or in an MMI */
  process() {
    if (this.organFlags & (ORGAN_SYNTHETIC | ORGAN_FROZEN) || this.loc?.isType("/obj/item/mmi")) return;
    if (this.loc?.isType("/obj/machinery/smartfridge/organ")) return;
    if (this.damage >= this.maxHealth) {
      this.organFlags |= ORGAN_FAILING;
      this.damage = this.maxHealth;
      return;
    }
    if (!this.owner) this.damage = Math.min(this.maxHealth, this.damage + this.maxHealth * this.decayFactor);
    else if (this.owner.stat === Stat.Dead && !(this.owner as Carbon & { stasisFrom?: unknown }).stasisFrom) {
      this.damage = Math.min(this.maxHealth, this.damage + this.maxHealth * this.decayFactor);
    }
  }

  /** on_life(): heal, unless it's failing; a well-fed owner heals it up to four times as fast */
  onLife() {
    const C = this.owner;
    if (!C) return;
    if (this.damage >= this.maxHealth) {
      this.organFlags |= ORGAN_FAILING;
      this.damage = this.maxHealth;
      this.checkDamageThresholds(C);
      this.prevDamage = this.damage;
      return;
    }
    if (!(this.organFlags & ORGAN_FAILING) && C.stat !== Stat.Dead) {
      this.damage = Math.max(0, this.damage - this.maxHealth * this.healingFactor);
      const satiety = (C as Carbon & { satiety?: number }).satiety ?? 0;
      if (satiety > 0) this.damage = Math.max(0, this.damage - this.maxHealth * this.healingFactor * (satiety / MAX_SATIETY) * 4);
      this.checkDamageThresholds(C);
      this.prevDamage = this.damage;
    }
  }

  /** check_damage_thresholds(): tell the owner when the organ passes or clears a threshold */
  checkDamageThresholds(M: Mob) {
    const { damage, prevDamage: prev } = this;
    if (damage === prev) return;
    let msg = "";
    if (damage > prev) {
      if (damage === this.maxHealth) msg = this.nowFailing;
      else if (damage > this.highThreshold && prev <= this.highThreshold) msg = this.highThresholdPassed;
      else if (damage > this.lowThreshold && prev <= this.lowThreshold) msg = this.lowThresholdPassed;
    } else if (prev > this.lowThreshold && damage <= this.lowThreshold) msg = this.lowThresholdCleared;
    else if (prev > this.highThreshold && damage <= this.highThreshold) msg = this.highThresholdCleared;
    else if (prev === this.maxHealth) msg = this.nowFixed;
    if (msg) M.toChat(msg);
  }

  /** applyOrganDamage(): hurt (or heal, with a negative amount) up to a ceiling */
  applyDamage(d: number, maximum = this.maxHealth) {
    if (maximum < d + this.damage) d = Math.max(0, maximum - this.damage);
    this.damage = Math.max(0, this.damage + d);
  }
  /** setOrganDamage(): also sets or clears the failing flag, so it can fix a dead organ */
  setDamage(d: number) {
    this.damage = Math.max(0, Math.min(this.maxHealth, d));
    if (d >= this.maxHealth) this.organFlags |= ORGAN_FAILING;
    else this.organFlags &= ~ORGAN_FAILING;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.organFlags & ORGAN_SYNTHETIC && this.failing) out.push(`<span class='warning'>${escapeHtml(this.name)} seems to be broken!</span>`);
    else if (this.failing) out.push(`<span class='warning'>${escapeHtml(this.name)} has decayed for too long, and has turned a sickly color! It doesn't look like it will work anymore!</span>`);
    else if (this.damage > this.highThreshold) out.push(`<span class='warning'>${escapeHtml(this.name)} is starting to look discolored.</span>`);
    return out;
  }

  /** prepare_eat(): the snack version of this organ, for eating it */
  prepareEat(_eater?: Human): Item | null {
    const S = world.spawn<Item & { reagents?: { add(p: string, n: number): number } }>("/obj/item/reagent_containers/food/snacks/organ", null);
    S.name = this.name;
    S.desc = this.desc;
    S.icon = this.icon;
    S.iconState = this.iconState;
    S.wClass = this.wClass;
    return S;
  }

  /** attack(): an organic organ bitten into by whoever holds it becomes food */
  override attack(M: Mob, user: Mob) {
    if (M === user && user instanceof Human && !(this.organFlags & ORGAN_SYNTHETIC)) {
      const S = this.prepareEat(user);
      if (S) {
        this.qdel();
        if (user.putInActiveHand(S)) S.attack(user, user);
      }
      return true;
    }
    return super.attack(M, user);
  }

  override destroy() {
    SSorgans.processing.delete(this);
    // Special, so a body being transformed doesn't die of it
    if (this.owner) this.remove(this.owner, true);
    super.destroy();
  }
}

// LIGHTING_PLANE_ALPHA_*: how much of the darkness a pair of eyes leaves in place
const LIGHTING_ALPHAS = [255, 192, 128, 0];
const LIGHTING_PLANE_ALPHA_NV_TRAIT = 245;

/** eyes.dm: the eyes set how dark the dark looks (lighting_alpha). Night vision eyes cycle it from an action button */
export class Eyes extends Organ {
  override type = "/obj/item/organ/eyes";
  seeInDark = 2;
  /** Unset on ordinary eyes: normal darkness, or a little less with the Night Vision quirk */
  lightingAlpha: number | null = null;
  nightVision = false;
  get actionId() {
    return `eyes_${this.id}`;
  }
  alphaFor(owner: Human) {
    const eyes = this.lightingAlpha ?? (owner.hasTrait("night_vision" as Trait) ? LIGHTING_PLANE_ALPHA_NV_TRAIT : 255);
    // update_sight(): glasses can let more of the dark through (lighting_alpha = min(...))
    const g = owner.slots.glasses as (Item & { lightingAlpha?: number | null }) | null;
    return g?.lightingAlpha != null ? Math.min(eyes, g.lightingAlpha) : eyes;
  }
  /** update_sight() for the parts the eyes own */
  applyTo(owner: Human) {
    owner.seeInDark = this.seeInDark;
    owner.lightingAlpha = this.alphaFor(owner);
    if (this.nightVision && !owner.actions.some((a) => a.id === this.actionId)) {
      owner.addAction({ id: this.actionId, name: `Use ${this.name}`, icon: this.icon, state: this.iconState, use: () => this.cycle(owner) });
    }
  }
  /** night_vision/ui_action_click: visible, mostly visible, mostly invisible, invisible, round again */
  cycle(owner: Human) {
    const i = LIGHTING_ALPHAS.indexOf(this.lightingAlpha ?? 255);
    this.lightingAlpha = LIGHTING_ALPHAS[(i + 1) % LIGHTING_ALPHAS.length];
    if (this.loc === owner) owner.lightingAlpha = this.lightingAlpha;
  }
  override onLife() {
    super.onLife();
    const owner = this.owner;
    if (!(owner instanceof Human)) return;
    if (owner.lightingAlpha !== this.alphaFor(owner) || owner.seeInDark !== this.seeInDark) this.applyTo(owner);
    // Past 20 damage sight is impaired, and a failed pair is blind
    if (this.failing && this.damage < this.maxHealth) this.organFlags &= ~ORGAN_FAILING;
    if (this.failing) owner.eyeBlind = Math.max(owner.eyeBlind, 2);
    else if (this.damage > 20) owner.eyeBlurry = Math.max(owner.eyeBlurry, this.damage > 30 ? 2 : 1);
  }
  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    if (M instanceof Human) this.applyTo(M);
  }
  override remove(M: Carbon, special = false) {
    if (M instanceof Human) {
      M.seeInDark = 2;
      M.lightingAlpha = 255;
      M.removeAction(this.actionId);
    }
    super.remove(M, special);
  }
}

world.events.on("organRemoved", (h: Human, o: Organ) => {
  if (!(o instanceof Eyes)) return;
  h.seeInDark = 2;
  h.lightingAlpha = 255;
  h.removeAction(o.actionId);
});

/** ears.dm: failed ears leave their owner deaf */
export class Ears extends Organ {
  override type = "/obj/item/organ/ears";
  override onLife() {
    super.onLife();
    const owner = this.owner;
    if (!owner) return;
    if (this.failing && this.damage < this.maxHealth) this.organFlags &= ~ORGAN_FAILING;
    if (this.failing) owner.earDeaf = Math.max(owner.earDeaf, 2);
  }
}

/** carbon/is_eyes_covered(): the head, mask or glasses covering the eyes, if any */
export function eyesCovered(C: Human): Item | null {
  const { head, wear_mask: mask, glasses } = C.slots;
  if (head && head.flagsCover & (1 << 2)) return head;
  if (mask && mask.flagsCover & (1 << 1)) return mask;
  if (glasses && glasses.flagsCover & (1 << 0)) return glasses;
  return null;
}

/** BRAIN_DAMAGE_DEATH: the brain's maxHealth; at this much damage it dies for good */
export const BRAIN_DAMAGE_DEATH = 200;

/**
 * /obj/item/organ/brain (mob/living/brain/brain_item.dm). The person lives in it: taken out of a head it carries a
 * brain mob with them inside, and their traumas go with it. Put back in a head (or any head without a brain), the
 * person goes with it. While in a body its damage is the body's brain damage.
 */
export class Brain extends Organ {
  override type = "/obj/item/organ/brain";
  override maxHealth = BRAIN_DAMAGE_DEATH;
  override lowThreshold = 45;
  override highThreshold = 120;
  suicided = false;
  brainmob: BrainMob | null = null;
  /** brain_death: the brain mob was killed after removal, or by severe brain damage */
  brainDeath = false;
  /** decoy_override: a fake brain with no brain mob that pretends to have one (changelings, dullahans) */
  decoyOverride = false;
  /** The brain traumas this brain carries */
  traumas: Trauma[] = [];

  /** Insert(): the person in the brain takes over the body; its traumas come back */
  override onInsert(C: Human) {
    this.name = "brain";
    C.brainLoss = this.damage;
    const B = this.brainmob;
    if (B) {
      if (C.client) C.ghostize(false);
      if (!transferMind(B, C)) C.ckey = B.ckey;
      this.brainmob = null;
      B.qdel();
    }
    for (const t of this.traumas) {
      t.owner = C;
      traumaGained(t, true);
    }
    C.updateIcon();
  }

  /** Remove(): the traumas go quiet and the person comes out with the brain */
  override onRemove(C: Human, noIdTransfer = false) {
    this.damage = C.brainLoss;
    for (const t of this.traumas) traumaLost(t, true);
    if (!this.destroyed && !noIdTransfer) this.transferIdentity(C);
    C.updateIcon();
  }

  /** transfer_identity(): the brain takes the person's name, and the person moves into its brain mob */
  transferIdentity(L: Living) {
    this.name = `${L.name}'s brain`;
    if (this.brainmob || this.decoyOverride) return;
    // Nobody behind the body: an empty brain
    if (!L.client && !ghostOf(L, true)) return;
    const B = world.spawn<BrainMob>("/mob/living/brain", this);
    this.brainmob = B;
    B.name = L.realName || L.name;
    B.realName = B.name;
    B.timeOfHostDeath = L.timeOfDeath;
    B.suiciding = (L as Living & { suiciding?: boolean }).suiciding ?? false;
    B.storedDna = { realName: B.realName, bloodType: (L as Human).bloodType, species: (L as Human).species?.id };
    transferMind(L, B);
    B.toChat("<span class='notice'>You feel slightly disoriented. That's normal when you're just a brain.</span>");
  }

  override async attackBy(O: Item, user: Mob): Promise<boolean> {
    // Borg organ bags shouldn't be killing brains
    if (O.isType("/obj/item/organ_storage")) return true;
    const R = (O as Item & { reagents?: { has(p: string, amount?: number): boolean; clear(): void } }).reagents;
    if (this.failing && R && (O as Item & { isDrainable?(): boolean }).isDrainable?.() !== false && R.has("/datum/reagent/medicine/mannitol")) {
      // Heal it with mannitol, unless it is too far gone
      if (this.brainDeath || (this.brainmob && this.brainmob.health <= HEALTH_THRESHOLD_DEAD)) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is far too damaged, there's nothing else we can do for it!</span>`);
        return true;
      }
      if (!R.has("/datum/reagent/medicine/mannitol", 10)) {
        user.toChat(`<span class='warning'>There's not enough mannitol in ${escapeHtml(O.name)} to restore ${escapeHtml(this.name)}!</span>`);
        return true;
      }
      user.visibleMessage(`${escapeHtml(user.name)} starts to pour the contents of ${escapeHtml(O.name)} onto ${escapeHtml(this.name)}.`, `<span class='notice'>You start to slowly pour the contents of ${escapeHtml(O.name)} onto ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doAfter(60, this))) {
        user.toChat(`<span class='warning'>You failed to pour ${escapeHtml(O.name)} onto ${escapeHtml(this.name)}!</span>`);
        return true;
      }
      user.visibleMessage(`${escapeHtml(user.name)} pours the contents of ${escapeHtml(O.name)} onto ${escapeHtml(this.name)}, causing it to reform its original shape and turn a slightly brighter shade of pink.`, `<span class='notice'>You pour the contents of ${escapeHtml(O.name)} onto ${escapeHtml(this.name)}, causing it to reform its original shape and turn a slightly brighter shade of pink.</span>`);
      // setOrganDamage clears the failing flag
      this.setDamage(this.damage - 0.05 * this.maxHealth);
      R.clear();
      return true;
    }
    // Any other attack goes to the person in it
    if (this.brainmob) O.attack(this.brainmob, user);
    // Brains are fragile: a real hit fails it
    if (O.force !== 0 && !(O.itemFlags & NOBLUDGEON)) this.setDamage(this.maxHealth);
    return true;
  }

  override examine(user: Mob): string[] {
    const out = Item.prototype.examine.call(this, user);
    const B = this.brainmob;
    if (this.suicided) out.push("<span class='info'>It's started turning slightly grey. They must not have been able to handle the stress of it all.</span>");
    else if (B) {
      if (B.client || ghostOf(B)) {
        if (this.brainDeath || B.health <= HEALTH_THRESHOLD_DEAD) out.push("<span class='info'>It's lifeless and severely damaged.</span>");
        else if (this.failing) out.push("<span class='info'>It seems to still have a bit of energy within it, but it's rather damaged... You may be able to restore it with some <b>mannitol</b>.</span>");
        else out.push("<span class='info'>You can feel the small spark of life still left in this one.</span>");
      } else if (this.failing) out.push("<span class='info'>It seems particularly lifeless and is rather damaged... You may be able to restore it with some <b>mannitol</b> incase it becomes functional again later.</span>");
      else out.push("<span class='info'>This one seems particularly lifeless. Perhaps it will regain some of its luster later.</span>");
    } else if (this.decoyOverride) {
      if (this.failing) out.push("<span class='info'>It seems particularly lifeless and is rather damaged... You may be able to restore it with some <b>mannitol</b> incase it becomes functional again later.</span>");
      else out.push("<span class='info'>This one seems particularly lifeless. Perhaps it will regain some of its luster later.</span>");
    } else out.push("<span class='info'>This one is completely devoid of life.</span>");
    return out;
  }

  /** attack(): aimed at the head of someone with no brain, it goes in */
  override attack(C: Mob, user: Mob) {
    if (!(C instanceof Human) || user.zoneSelected !== "head") return super.attack(C, user);
    const targetHasBrain = !!getOrgan(C, "brain");
    if (!targetHasBrain && eyesCovered(C)) {
      user.toChat("<span class='warning'>You're going to need to remove their head cover first!</span>");
      return true;
    }
    if (targetHasBrain) return super.attack(C, user);
    if (C.missingLimbs?.has("head") || !user.unequip(this)) return true;
    const msg = C === user ? `${escapeHtml(user.name)} inserts ${escapeHtml(this.name)} into their head!` : `${escapeHtml(C.name)} has ${escapeHtml(this.name)} inserted into their head by ${escapeHtml(user.name)}.`;
    C.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
    if (C !== user) {
      C.toChat(`<span class='notice'>${escapeHtml(user.name)} inserts ${escapeHtml(this.name)} into your head.</span>`);
      user.toChat(`<span class='notice'>You insert ${escapeHtml(this.name)} into ${escapeHtml(C.name)}'s head.</span>`);
    } else user.toChat(`<span class='notice'>You insert ${escapeHtml(this.name)} into your head.</span>`);
    this.insert(C);
    return true;
  }

  /** prepare_eat(): braaaaaains... otherwise, too important to eat */
  override prepareEat(eater?: Human): Item | null {
    return eater?.species.id === "zombie" ? super.prepareEat(eater) : null;
  }

  /** Brains don't rot on their own: the brain mob's death and brain damage stand in for it */
  override process() {}

  override destroy() {
    this.brainmob?.qdel();
    this.brainmob = null;
    this.traumas = [];
    super.destroy();
  }

  /** on_life(): at full damage the last spark goes out. Brain damage lives on the mob (adjustBrainLoss) */
  override onLife() {
    const owner = this.owner;
    if (!owner) return;
    if (owner.brainLoss >= BRAIN_DAMAGE_DEATH) {
      owner.toChat("<span class='userdanger'>The last spark of life in your brain fizzles out...</span>");
      owner.death();
      this.brainDeath = true;
    }
  }
}

/** /obj/item/organ/brain/alien */
export class AlienBrain extends Brain {
  override type = "/obj/item/organ/brain/alien";
}


// carbon/could_speak_in_language asks which tongue a body has
Carbon.tongueOf = (c) => getOrgan(c, "tongue")?.type ?? null;

/** internal_organs: every organ in a carbon */
export function organs(h: Carbon): Organ[] {
  return h.contents.filter((c): c is Organ => c instanceof Organ && c.owner === h);
}
/** getorganslot() */
export function getOrgan(h: Carbon, slot: string): Organ | null {
  return organs(h).find((o) => o.slot === slot) ?? null;
}
/** getorgan(): the first organ of a type */
export function getOrganByType(h: Carbon, path: string): Organ | null {
  return organs(h).find((o) => o.isType(path)) ?? null;
}
/** getorganszone(): the organs in a zone, with the eyes and mouth for the head and the groin for the chest */
export function getOrgansZone(h: Carbon, zone: string, subzones = false): Organ[] {
  const out: Organ[] = [];
  if (subzones) {
    if (zone === "head") out.push(...getOrgansZone(h, "eyes"), ...getOrgansZone(h, "mouth"));
    if (zone === "chest") out.push(...getOrgansZone(h, "groin"));
  }
  for (const O of organs(h)) if (O.zone === zone) out.push(O);
  return out;
}

/** Take an organ out (Remove()), leaving it on the floor */
export function removeOrgan(h: Carbon, o: Organ, user: Mob | null, special = false) {
  o.remove(h, special);
  if (o.loc === h) o.forceMove(h.getTurf());
  log(LogCategory.Attack, `${user?.ckey ?? "?"} removed ${o.name} from ${h.ckey ?? "npc"}/${h.realName}`);
}

/** Put an organ in (Insert()), replacing whatever was in its slot */
export function insertOrgan(h: Carbon, o: Organ, user: Mob | null, special = false) {
  if (user) user.unequip(o, true);
  o.insert(h, special);
  log(LogCategory.Attack, `${user?.ckey ?? "?"} inserted ${o.name} into ${h.ckey ?? "npc"}/${h.realName}`);
  return o.owner === h;
}

/** organ helpers on the carbon (damage_procs.dm adjustOrganLoss, setOrganLoss, getOrganLoss) */
export function adjustOrganLoss(h: Carbon, slot: string, amount: number, maximum = 500) {
  getOrgan(h, slot)?.applyDamage(amount, maximum);
}
export function setOrganLoss(h: Carbon, slot: string, amount: number) {
  getOrgan(h, slot)?.setDamage(amount);
}
export function getOrganLoss(h: Carbon, slot: string) {
  return getOrgan(h, slot)?.damage ?? 0;
}
world.events.on("adjustOrganLoss", (m: Mob, slot: string, amount: number, maximum?: number) => {
  if (m instanceof Carbon) adjustOrganLoss(m, slot, amount, maximum);
});
world.events.on("setOrganLoss", (m: Mob, slot: string, amount: number) => {
  if (m instanceof Carbon) setOrganLoss(m, slot, amount);
});

/** handle_organs(): every organ's on_life(), before the rest of the carbon's Life() */
export function handleOrgans(C: Carbon) {
  for (const O of organs(C)) O.onLife();
}
Carbon.handleOrgansHook = handleOrgans;

// ---- species/regenerate_organs() ----
const NOBLOOD = () => define<number>("NOBLOOD") ?? 6;
const NOSTOMACH = () => define<number>("NOSTOMACH") ?? 18;
const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** The species' organ types: the typetree's mutant organs, with the port's own species table filling in */
function speciesOrganVars(h: Human) {
  const path = h.speciesPath();
  const v = path && typeExists(path) ? resolvedVars(path) : {};
  const sp = h.species;
  const traits = (v.speciesTraits as unknown[] | undefined) ?? [];
  const inherent = (v.inherentTraits as unknown[] | undefined) ?? [];
  const mutantOrgans = ((v.mutantOrgans as unknown[] | undefined) ?? []).map(pathOf).filter((x): x is string => !!x);
  for (const p of sp.mutantOrgans ?? []) if (!mutantOrgans.includes(p)) mutantOrgans.push(p);
  return {
    noblood: traits.includes(NOBLOOD()),
    nostomach: traits.includes(NOSTOMACH()),
    nobreath: inherent.includes("no_breath"),
    nohunger: inherent.includes("no_hunger"),
    nometabolism: inherent.includes("no_metabolism"),
    brain: pathOf(v.mutantBrain) ?? "/obj/item/organ/brain",
    heart: pathOf(v.mutantHeart) ?? "/obj/item/organ/heart",
    lungs: pathOf(v.mutantlungs) ?? "/obj/item/organ/lungs",
    liver: pathOf(v.mutantliver) ?? "/obj/item/organ/liver",
    stomach: sp.mutantStomach ?? pathOf(v.mutantstomach) ?? "/obj/item/organ/stomach",
    eyes: sp.mutantEyes ?? pathOf(v.mutanteyes) ?? "/obj/item/organ/eyes",
    ears: sp.mutantEars ?? pathOf(v.mutantears) ?? "/obj/item/organ/ears",
    tongue: pathOf(v.mutanttongue) ?? "/obj/item/organ/tongue",
    tail: pathOf(v.mutanttail),
    mutantOrgans,
  };
}

/**
 * regenerate_organs(): give a carbon the organs its species should have, removing the ones it shouldn't. With
 * replaceCurrent, even organs it already has are replaced with fresh ones of the species' kind
 */
export function regenerateOrgans(C: Human, oldMutantOrgans: string[] = [], replaceCurrent = true) {
  const want = speciesOrganVars(C);
  const slot = (s: string, should: boolean, path: string | null) => {
    let O = getOrgan(C, s);
    if (O && (!should || replaceCurrent)) {
      if (s === "brain" && (O as Organ & { decoyOverride?: boolean }).decoyOverride) return;
      O.remove(C, true, s === "brain");
      O.qdel();
      O = null;
    }
    if (should && !O && path && typeExists(path)) world.spawn<Organ>(path, null).insert(C, s === "brain");
  };
  slot("heart", !want.noblood, want.heart);
  slot("lungs", !want.nobreath, want.lungs);
  slot("liver", !want.nometabolism, want.liver);
  slot("stomach", !want.nostomach, want.stomach);
  slot("appendix", !want.nohunger, "/obj/item/organ/appendix");
  slot("tail", !!want.tail, want.tail);
  if (C.getBodypart("head")) {
    slot("brain", true, want.brain);
    slot("eye_sight", true, want.eyes);
    slot("ears", true, want.ears);
    slot("tongue", true, want.tongue);
  }
  for (const path of oldMutantOrgans) {
    const I = getOrganByType(C, path);
    if (I) {
      I.remove(C);
      I.qdel();
    }
  }
  for (const path of want.mutantOrgans) if (typeExists(path)) world.spawn<Organ>(path, null).insert(C);
}

/** monkey/create_internal_organs() */
export const MONKEY_ORGANS = [
  "/obj/item/organ/appendix", "/obj/item/organ/lungs", "/obj/item/organ/heart", "/obj/item/organ/brain", "/obj/item/organ/tongue",
  "/obj/item/organ/eyes", "/obj/item/organ/ears", "/obj/item/organ/liver", "/obj/item/organ/stomach",
];
export function createInternalOrgans(C: Carbon, paths: string[]) {
  for (const path of paths) if (typeExists(path)) world.spawn<Organ>(path, null).insert(C, true);
}

world.events.on("monkeyCreated", (m: Carbon) => createInternalOrgans(m, MONKEY_ORGANS));

// Every new human gets the organs of their species; a new species brings its own
world.events.on("humanCreated", (h: Human) => regenerateOrgans(h, [], false));
world.events.on("speciesChanged", (h: Human, old: { mutantOrgans?: string[] } | null, oldPath?: string) => {
  const oldOrgans = [...(old?.mutantOrgans ?? [])];
  if (oldPath && typeExists(oldPath)) for (const p of ((resolvedVars(oldPath).mutantOrgans as unknown[] | undefined) ?? []).map(pathOf)) if (p && !oldOrgans.includes(p)) oldOrgans.push(p);
  regenerateOrgans(h, oldOrgans, true);
});

// Defibs can't restart a heart that isn't there
world.events.on("defibCheck", (h: Human, result: { reason: string | null }) => {
  const heart = getOrgan(h, "heart");
  if (!heart) result.reason = "Resuscitation failed - Patient's heart is missing.";
  else if (heart.failing) result.reason = "Resuscitation failed - Patient's heart too damaged.";
  else if (!getOrgan(h, "brain")) result.reason = "Resuscitation failed - No brain activity detected.";
});

registerType("/obj/item/organ", Organ);
registerType("/obj/item/organ/brain", Brain);
registerType("/obj/item/organ/brain/alien", AlienBrain);
registerType("/obj/item/organ/eyes", Eyes);
registerType("/obj/item/organ/ears", Ears);

world.events.on("healAllOrgans", (m: Mob) => {
  if (!(m instanceof Carbon)) return;
  for (const o of organs(m)) o.setDamage(0);
});

// Brain damage lives on the mob (adjustBrainLoss), so the health analyzer leaves the brain item out
const damageable = (o: Organ) => !(o instanceof Brain);

// health analyzer: the organ damage report (scanners.dm)
world.events.on("healthScan", (m: Mob, lines: string[]) => {
  if (!(m instanceof Human)) return;
  const failed: string[] = [], major: string[] = [], minor: string[] = [];
  for (const o of organs(m)) {
    if (!damageable(o)) continue;
    if (o.failing) failed.push(o.name);
    else if (o.damage > o.highThreshold) major.push(o.name);
    else if (o.damage > o.lowThreshold) minor.push(o.name);
  }
  if (!failed.length && !major.length && !minor.length) return;
  lines.push(`<span class='alert'>Non-Functional Organs: ${escapeHtml(failed.join(", "))}</span>`);
  lines.push(`<span class='info'>Severely Damaged Organs: ${escapeHtml(major.join(", "))}</span>`);
  lines.push(`<span class='info'>Mildly Damaged Organs: ${escapeHtml(minor.join(", "))}</span>`);
});

// carbon_defense.dm flash_act: bright light without enough eye protection hurts the eyes
world.events.on("eyesFlashed", (m: Mob, damage: number) => {
  if (!(m instanceof Human) || damage <= 0) return;
  const eyes = getOrgan(m, "eye_sight");
  if (!eyes) return;
  if (damage === 1) {
    m.toChat("<span class='warning'>Your eyes sting a little.</span>");
    if (Math.random() < 0.4) eyes.applyDamage(1);
  } else if (damage === 2) {
    m.toChat("<span class='warning'>Your eyes burn.</span>");
    eyes.applyDamage(2 + Math.floor(Math.random() * 3));
  } else {
    m.toChat("<span class='warning'>Your eyes itch and burn severely!</span>");
    eyes.applyDamage(12 + Math.floor(Math.random() * 5));
  }
  if (eyes.damage > 10) {
    m.eyeBlind = Math.max(m.eyeBlind, damage);
    m.eyeBlurry = Math.max(m.eyeBlurry, damage * (3 + Math.floor(Math.random() * 4)));
    if (eyes.damage > 20) {
      if (Math.random() * 100 < eyes.damage - 25) {
        m.toChat("<span class='warning'>You can't see anything!</span>");
        eyes.applyDamage(eyes.maxHealth);
      }
    } else m.toChat("<span class='warning'>Your eyes are really starting to hurt. This can't be good for you!</span>");
  }
});


// carbon_defense.dm flash_act: bright light without enough eye protection hurts the eyes
world.events.on("eyesFlashed", (m: Mob, damage: number) => {
  if (!(m instanceof Carbon) || damage <= 0) return;
  const eyes = getOrgan(m, "eye_sight");
  if (!eyes) return;
  if (damage === 1) {
    m.toChat("<span class='warning'>Your eyes sting a little.</span>");
    if (Math.random() < 0.4) eyes.applyDamage(1);
  } else if (damage === 2) {
    m.toChat("<span class='warning'>Your eyes burn.</span>");
    eyes.applyDamage(2 + Math.floor(Math.random() * 3));
  } else {
    m.toChat("<span class='warning'>Your eyes itch and burn severely!</span>");
    eyes.applyDamage(12 + Math.floor(Math.random() * 5));
  }
  if (eyes.damage > 10) {
    m.eyeBlind = Math.max(m.eyeBlind, damage);
    m.eyeBlurry = Math.max(m.eyeBlurry, damage * (3 + Math.floor(Math.random() * 4)));
    if (eyes.damage > 20) {
      if (Math.random() * 100 < eyes.damage - 25) {
        m.toChat("<span class='warning'>You can't see anything!</span>");
        eyes.applyDamage(eyes.maxHealth);
      }
    } else m.toChat("<span class='warning'>Your eyes are really starting to hurt. This can't be good for you!</span>");
  }
});

// eyes/on_life(): damaged eyes blur the edges of your sight (a failed pair blinds you, see isBlind)
world.events.on("humanScreens", (h: Human, out: string[]) => {
  if (h.stat === Stat.Dead) return;
  const eyes = getOrgan(h, "eye_sight");
  if (!eyes || eyes.failing || eyes.damage <= 20) return;
  out.push(eyes.damage > 30 ? "impaired:2" : "impaired:1");
});

// ---- organs and the limbs they live in (dismemberment.dm transfer_to_limb, attach_limb) ----
/** The organs in a body zone, by each organ's own zone (a dullahan's head organs live in its chest) */
world.events.on("organsInZone", (C: Mob, zone: string, out: { organs: Item[] }) => {
  if (!(C instanceof Human)) return;
  for (const O of organs(C)) if (checkZone(O.zone) === zone) out.organs.push(O);
});
/** transfer_to_limb(): an organ is removed with its limb; the head keeps track of its brain, eyes, ears and tongue */
world.events.on("organTransferToLimb", (C: Mob, O: Item, LB: Item) => {
  if (!(C instanceof Human) || !(O instanceof Organ)) return;
  removeOrgan(C, O, null);
  const head = LB as Item & { brain?: Item | null; brainmob?: Mob | null; eyes?: Item | null; ears?: Item | null; tongue?: Item | null };
  if (!LB.isType("/obj/item/bodypart/head")) return;
  if (O instanceof Brain) {
    head.brain = O;
    if (O.brainmob) {
      // The person stays in the brain, now inside the head, and is as dead as a head on the floor
      head.brainmob = O.brainmob;
      O.brainmob.stat = Stat.Dead;
    }
  } else if (O.slot === "eye_sight") head.eyes = O;
  else if (O.slot === "ears") head.ears = O;
  else if (O.slot === "tongue") head.tongue = O;
});
/** attach_limb(): the organs inside a limb go back in */
world.events.on("organInsertFromLimb", (C: Mob, O: Item) => {
  if (C instanceof Human && O instanceof Organ) insertOrgan(C, O, null);
});
/** The chest's dismember(): its organs spill out */
world.events.on("organRemoveFor", (C: Mob, O: Item) => {
  if (C instanceof Human && O instanceof Organ) removeOrgan(C, O, null);
});
