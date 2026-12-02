// organs. Ported (simplified) from modules/surgery/organs. Every human gets a brain, heart, lungs, liver,
// stomach, eyes, tongue, ears and an appendix as real items inside them. Take one out (organ manipulation
// surgery) and you find out what it was for. Brains go in MMIs, MMIs go in cyborgs (silicon/assembly.ts)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, NOBLUDGEON, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { checkZone } from "../mobs/bodyparts";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human, Carbon } from "../mobs/human";
import type { Species } from "../mobs/species";
import { Observer, transferMind, ghostOf } from "../mobs/observer";
import { BrainMob } from "../mobs/brain";
import { Living, HEALTH_THRESHOLD_DEAD } from "../mobs/living";
import { type Trauma, traumaGained, traumaLost } from "./traumas";
import { Subsystem, Master } from "../../controllers/master";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

/** slot -> original type path. The body gets one of each */
const DEFAULT_ORGANS: Record<string, string> = {
  brain: "/obj/item/organ/brain",
  heart: "/obj/item/organ/heart",
  lungs: "/obj/item/organ/lungs",
  liver: "/obj/item/organ/liver",
  stomach: "/obj/item/organ/stomach",
  eye_sight: "/obj/item/organ/eyes",
  tongue: "/obj/item/organ/tongue",
  ears: "/obj/item/organ/ears",
  appendix: "/obj/item/organ/appendix",
};
/** Which surgery zone each slot lives in (eyes/mouth count as head for surgery) */
export const ORGAN_ZONE: Record<string, "head" | "chest"> = {
  brain: "head", eye_sight: "head", tongue: "head", ears: "head",
  heart: "chest", lungs: "chest", liver: "chest", stomach: "chest", appendix: "chest",
  dwarf_organ: "chest",
};

const ORGAN_SYNTHETIC = 1 << 0;
const ORGAN_FROZEN = 1 << 1;
const ORGAN_FAILING = 1 << 2;

/** Every organ ever made, so the ones lying around (or in a corpse) can decay */
const allOrgans = new Set<Organ>();

export class Organ extends Item {
  /** Hearts only: stopped beating (heart attack, heart-stopper nanites). Defibs restart it */
  stopped = false;
  override type = "/obj/item/organ";
  slot = "";
  zone = "chest";
  // organ_internal.dm damage model. Healing and decay are fractions of maxHealth per tick
  organFlags = 0;
  maxHealth = 100;
  damage = 0;
  healingFactor = 0;
  decayFactor = 0;
  highThreshold = 45;
  lowThreshold = 10;
  prevDamage = 0;
  lowThresholdPassed = "";
  highThresholdPassed = "";
  nowFailing = "";
  nowFixed = "";
  highThresholdCleared = "";
  lowThresholdCleared = "";
  /** coronary bypass / lobectomy has been done on it already */
  operated = false;

  override initialize() {
    super.initialize();
    // The typetree gives every organ its zone; anything without one falls back to where its slot lives
    if (!this.zone || (this.zone === "chest" && ORGAN_ZONE[this.slot] === "head")) this.zone = ORGAN_ZONE[this.slot] ?? "chest";
    allOrgans.add(this);
  }
  get failing() {
    return !!(this.organFlags & ORGAN_FAILING);
  }
  /** applyOrganDamage: hurt (or heal, with a negative amount) up to a ceiling */
  applyDamage(d: number, maximum = this.maxHealth) {
    if (maximum < d + this.damage) d = Math.max(0, maximum - this.damage);
    this.damage = Math.max(0, this.damage + d);
  }
  /** setOrganDamage: also sets or clears the failing flag, so it can fix a dead organ */
  setDamage(d: number) {
    this.damage = Math.max(0, Math.min(this.maxHealth, d));
    if (d >= this.maxHealth) this.organFlags |= ORGAN_FAILING;
    else this.organFlags &= ~ORGAN_FAILING;
  }
  /** check_damage_thresholds: tell the owner when the organ gets better or worse */
  checkThresholds(m: Mob) {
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
    if (msg) m.toChat(msg);
  }
  /** on_life(): failing at full damage, otherwise slowly healing */
  onLife(owner: Human) {
    if (this.damage >= this.maxHealth) {
      this.organFlags |= ORGAN_FAILING;
      this.damage = this.maxHealth;
    } else this.damage = Math.max(0, this.damage - this.maxHealth * this.healingFactor);
    this.checkThresholds(owner);
    this.prevDamage = this.damage;
  }
  /** process(): organs out of a living body rot, unless they're synthetic, frozen or in an MMI */
  decay() {
    if (this.organFlags & (ORGAN_SYNTHETIC | ORGAN_FROZEN) || this.loc?.isType("/obj/item/mmi")) return;
    if (this.loc?.isType?.("/obj/machinery/smartfridge/organ")) return;
    if (this.damage >= this.maxHealth) {
      this.organFlags |= ORGAN_FAILING;
      this.damage = this.maxHealth;
      return;
    }
    this.damage = Math.min(this.maxHealth, this.damage + this.maxHealth * this.decayFactor);
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.failing) out.push(this.organFlags & ORGAN_SYNTHETIC ? `<span class='warning'>${escapeHtml(this.name)} seems to be broken!</span>` : `<span class='warning'>${escapeHtml(this.name)} has decayed for too long, and has turned a sickly color! It doesn't look like it will work anymore!</span>`);
    else if (this.damage > this.highThreshold) out.push(`<span class='warning'>${escapeHtml(this.name)} is starting to look discolored.</span>`);
    return out;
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
  override onLife(owner: Human) {
    super.onLife(owner);
    if (owner.lightingAlpha !== this.alphaFor(owner) || owner.seeInDark !== this.seeInDark) this.applyTo(owner);
  }
}

world.events.on("organRemoved", (h: Human, o: Organ) => {
  if (!(o instanceof Eyes)) return;
  h.seeInDark = 2;
  h.lightingAlpha = 255;
  h.removeAction(o.actionId);
});

/** Livers filter small amounts of toxins and get hurt by bigger ones (liver.dm) */
export class Liver extends Organ {
  override type = "/obj/item/organ/liver";
  alcoholTolerance = 0.005;
  toxTolerance = 3;
  toxLethality = 0.01;
  filterToxins = true;
  override onLife(owner: Human) {
    super.onLife(owner);
    const reagents = owner.reagents;
    if (!reagents || owner.hasTrait("no_metabolism" as Trait)) return;
    if (!this.failing) {
      let pain = false;
      if (this.filterToxins && !owner.hasTrait("toxinlover" as Trait)) {
        for (const r of [...reagents.list]) {
          if (!r.path.startsWith("/datum/reagent/toxin")) continue;
          if (r.volume <= this.toxTolerance) reagents.remove(r.path, 1);
          else {
            this.damage += r.volume * this.toxLethality;
            pain = true;
          }
        }
      }
      if (pain && this.damage > 10 && Math.random() * 100 < this.damage / 3) owner.toChat("<span class='warning'>You feel a dull pain in your abdomen.</span>");
    } else if (!owner.hasTrait("stable_liver" as Trait)) {
      // liver_failure()
      owner.adjustToxLoss(4);
      if (Math.random() < 0.3) owner.toChat("<span class='warning'>You feel a stabbing pain in your abdomen!</span>");
    }
    if (this.damage > this.maxHealth) this.damage = this.maxHealth;
  }
}

/** organ helpers on the carbon (damage_procs.dm adjustOrganLoss/setOrganLoss/getOrganLoss) */
export function adjustOrganLoss(h: Human, slot: string, amount: number, maximum = 500) {
  getOrgan(h, slot)?.applyDamage(amount, maximum);
}
export function setOrganLoss(h: Human, slot: string, amount: number) {
  getOrgan(h, slot)?.setDamage(amount);
}
export function getOrganLoss(h: Human, slot: string) {
  return getOrgan(h, slot)?.damage ?? 0;
}
world.events.on("adjustOrganLoss", (m: Mob, slot: string, amount: number, maximum?: number) => {
  if (m instanceof Human) adjustOrganLoss(m, slot, amount, maximum);
});
world.events.on("setOrganLoss", (m: Mob, slot: string, amount: number) => {
  if (m instanceof Human) setOrganLoss(m, slot, amount);
});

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
  onInsert(C: Human) {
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
  onRemove(C: Human) {
    this.damage = C.brainLoss;
    for (const t of this.traumas) traumaLost(t, true);
    if (!this.destroyed) this.transferIdentity(C);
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
    insertOrgan(C, this, null);
    return true;
  }

  override destroy() {
    this.brainmob?.qdel();
    this.brainmob = null;
    this.traumas = [];
    super.destroy();
  }

  /** on_life(): at full damage the last spark goes out */
  override onLife(owner: Human) {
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
Carbon.tongueOf = (c) => (c instanceof Human ? getOrgan(c, "tongue")?.type ?? null : undefined);

export function organs(h: Human): Organ[] {
  return h.contents.filter((c): c is Organ => c instanceof Organ);
}
export function getOrgan(h: Human, slot: string): Organ | null {
  return organs(h).find((o) => o.slot === slot) ?? null;
}

/** Remove(): pull an organ out. A vital organ (the brain) kills; the brain takes the person with it */
export function removeOrgan(h: Human, o: Organ, user: Mob | null, special = false) {
  o.forceMove(h.getTurf());
  if (o instanceof Brain && !special && h.stat !== Stat.Dead && !h.hasTrait(Trait.Godmode)) h.death();
  (o as Organ & { onRemove?(h: Human): void }).onRemove?.(h);
  world.events.emit("organRemoved", h, o);
  log(LogCategory.Attack, `${user?.ckey ?? "?"} removed ${o.name} from ${h.ckey ?? "npc"}/${h.realName}`);
}

export function insertOrgan(h: Human, o: Organ, user: Mob | null) {
  if (getOrgan(h, o.slot)) return false;
  if (user) user.unequip(o, true);
  o.forceMove(h);
  if (o instanceof Eyes) o.applyTo(h);
  (o as Organ & { onInsert?(h: Human): void }).onInsert?.(h);
  log(LogCategory.Attack, `${user?.ckey ?? "?"} inserted ${o.name} into ${h.ckey ?? "npc"}/${h.realName}`);
  return true;
}

/** species/regenerate_organs(): the species' own eyes and its mutant organs, the old species' ones gone */
function regenerateOrgans(h: Human, old: Species | null) {
  const sp = h.species;
  for (const path of old?.mutantOrgans ?? []) {
    if (sp.mutantOrgans?.includes(path)) continue;
    for (const o of organs(h)) if (o.type === path) o.qdel();
  }
  const wantEyes = sp.mutantEyes ?? DEFAULT_ORGANS.eye_sight;
  const eyes = getOrgan(h, "eye_sight");
  if (eyes && eyes.type !== wantEyes && (old?.mutantEyes || sp.mutantEyes)) {
    world.events.emit("organRemoved", h, eyes);
    eyes.qdel();
    if (typeExists(wantEyes)) {
      const e = world.spawn<Organ>(wantEyes, h);
      if (e instanceof Eyes) e.applyTo(h);
    }
  }
  // mutantstomach and mutantears: the ethereal battery or cat ears in place of the usual ones, and back again
  for (const [slot, want, had] of [["stomach", sp.mutantStomach, old?.mutantStomach], ["ears", sp.mutantEars, old?.mutantEars]] as const) {
    const path = want ?? DEFAULT_ORGANS[slot];
    const cur = getOrgan(h, slot);
    if (!cur || cur.type === path || !(want || had)) continue;
    world.events.emit("organRemoved", h, cur);
    cur.qdel();
    if (typeExists(path)) world.spawn(path, h);
  }
  for (const path of sp.mutantOrgans ?? []) {
    if (!typeExists(path) || organs(h).some((o) => o.type === path)) continue;
    world.spawn(path, h);
  }
}

// Every new human gets their insides
world.events.on("humanCreated", (h: Human) => {
  for (const path of Object.values(DEFAULT_ORGANS)) if (typeExists(path)) world.spawn(path, h);
  if (h.species.mutantEyes || h.species.mutantOrgans || h.species.mutantStomach || h.species.mutantEars) regenerateOrgans(h, null);
});
world.events.on("speciesChanged", (h: Human, old: Species) => regenerateOrgans(h, old));

// Brain damage lives on the mob (adjustBrainLoss), so the brain item stays out of the organ damage model
const damageable = (o: Organ) => !(o instanceof Brain);

/** What a damaged or failed organ does to its owner, per tick */
function organEffects(m: Human, o: Organ) {
  switch (o.slot) {
    case "heart":
      // heart.dm: a failed heart stops, and that's a heart attack
      if (o.failing && !o.stopped) {
        if (m.stat === Stat.Conscious) m.visibleMessage(`<span class='danger'>${escapeHtml(m.name)} clutches at their chest as if their heart is stopping!</span>`, "<span class='userdanger'>You feel a terrible pain in your chest, as if your heart has stopped!</span>");
        o.stopped = true;
      }
      break;
    case "stomach": {
      // stomach.dm: a hurt stomach can't hold down a full meal
      if (o.damage < o.lowThreshold) break;
      const food = m.reagents?.get("/datum/reagent/consumable/nutriment");
      if (food && Math.random() * 100 < (o.damage / 40) * food.volume * food.volume) {
        m.vomit(o.damage);
        m.toChat("<span class='warning'>Your stomach reels in pain as you're incapable of holding down all that food!</span>");
      }
      break;
    }
    case "appendix":
      if (o.failing) m.adjustToxLoss(4);
      break;
    case "eye_sight":
      // eyes.dm: past 20 damage your sight is impaired, a failed pair is blind
      if (o.failing && o.damage < o.maxHealth) o.organFlags &= ~ORGAN_FAILING;
      if (o.failing) m.eyeBlind = Math.max(m.eyeBlind, 2);
      else if (o.damage > 20) m.eyeBlurry = Math.max(m.eyeBlurry, o.damage > 30 ? 2 : 1);
      break;
    case "ears":
      if (o.failing && o.damage < o.maxHealth) o.organFlags &= ~ORGAN_FAILING;
      if (o.failing) m.earDeaf = Math.max(m.earDeaf, 2);
      break;
  }
}

// No heart, no lungs, no liver: bad times. Damaged ones heal slowly, dead ones rot
class OrganSubsystem extends Subsystem {
  name = "Organs";
  override wait = 20;
  fire() {
    for (const m of world.mobs) {
      if (!(m instanceof Human) || m.stat === Stat.Dead || m.destroyed) continue;
      const list = organs(m);
      const have = new Set(list.map((o) => o.slot));
      if (!have.has("brain")) {
        m.death();
        continue;
      }
      for (const o of list) {
        if (!damageable(o)) continue;
        o.onLife(m);
        organEffects(m, o);
      }
      // No heart, or a heart that stopped: no blood going anywhere
      const heart = getOrgan(m, "heart");
      if (!heart || heart.stopped) m.adjustOxyLoss(8);
      const lungs = getOrgan(m, "lungs");
      if ((!lungs || lungs.failing) && !m.hasTrait(Trait.NoBreath)) m.adjustOxyLoss(4);
      if (!have.has("liver")) m.adjustToxLoss(1);
    }
    // Out of a living body: decay
    for (const o of allOrgans) {
      if (o.destroyed) {
        allOrgans.delete(o);
        continue;
      }
      if (!damageable(o)) continue;
      const owner = o.loc;
      if (owner instanceof Human && owner.stat !== Stat.Dead) continue;
      o.decay();
    }
  }
}
export const SSorgans = Master.add(new OrganSubsystem());

// Defibs can't restart a heart that isn't there
world.events.on("defibCheck", (h: Human, result: { reason: string | null }) => {
  const heart = getOrgan(h, "heart");
  if (!heart) result.reason = "Resuscitation failed - Patient's heart is missing.";
  else if (heart.failing) result.reason = "Resuscitation failed - Patient's heart too damaged.";
  else if (!getOrgan(h, "brain")) result.reason = "Resuscitation failed - No brain activity detected.";
});

// Organ manipulation surgery picks: remove one or put the held one in
registerType("/obj/item/organ", Organ);
registerType("/obj/item/organ/brain", Brain);
registerType("/obj/item/organ/brain/alien", AlienBrain);
registerType("/obj/item/organ/liver", Liver);
registerType("/obj/item/organ/eyes", Eyes);

world.events.on("healAllOrgans", (m: Mob) => {
  if (!(m instanceof Human)) return;
  for (const o of organs(m)) {
    o.setDamage(0);
    o.stopped = false;
  }
});
world.events.on("liverAlcohol", (m: Mob, power: number) => {
  const liver = m instanceof Human ? getOrgan(m, "liver") : null;
  if (liver instanceof Liver) liver.applyDamage(Math.max(power * liver.alcoholTolerance, 0) / 150);
});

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

// heart/on_life(): the heartbeat in your ears. Slow once you're in crit, fast while you're shaking, quiet otherwise
const BEAT_NONE = 0;
const BEAT_FAST = 1;
const BEAT_SLOW = 2;
const HEALTH_THRESHOLD_FULLCRIT = -30;
const beats = new WeakMap<Human, number>();
world.events.on("lifeEnvironment", (m: Mob) => {
  if (!(m instanceof Human) || !m.client || m.stat === Stat.Dead) return;
  const heart = getOrgan(m, "heart");
  if (!heart || heart.stopped) return;
  let beat = beats.get(m) ?? BEAT_NONE;
  const play = (file: string) => m.client?.sendSound({ file, volume: 40, loop: true, channel: "heartbeat" });
  const stop = () => m.client?.sendSound({ file: "", volume: 0, channel: "heartbeat", stop: true });
  if (m.health <= m.critThreshold && beat !== BEAT_SLOW) {
    beat = BEAT_SLOW;
    play("sound/health/slowbeat");
    m.toChat("<span class='notice'>You feel your heart slow down...</span>");
  }
  if (beat === BEAT_SLOW && m.health > m.critThreshold) {
    stop();
    beat = BEAT_NONE;
  }
  if (m.jitteriness) {
    if (m.health > HEALTH_THRESHOLD_FULLCRIT && (!beat || beat === BEAT_SLOW)) {
      play("sound/health/fastbeat");
      beat = BEAT_FAST;
    }
  } else if (beat === BEAT_FAST) {
    stop();
    beat = BEAT_NONE;
  }
  beats.set(m, beat);
});
// human/death() stops the heartbeat channel; forget the beat so a revived heart starts fresh
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Human) beats.delete(m);
});

// eyes/on_life(): damaged eyes blur the edges of your sight (a failed pair blinds you, see isBlind)
world.events.on("humanScreens", (h: Human, out: string[]) => {
  if (h.stat === Stat.Dead) return;
  const eyes = getOrgan(h, "eyes");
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
