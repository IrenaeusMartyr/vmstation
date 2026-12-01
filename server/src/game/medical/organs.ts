// organs. Ported (simplified) from modules/surgery/organs. Every human gets a brain, heart, lungs, liver,
// stomach, eyes, tongue, ears and an appendix as real items inside them. Take one out (organ manipulation
// surgery) and you find out what it was for. Brains go in MMIs, MMIs go in cyborgs (silicon/assembly.ts)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human, Carbon } from "../mobs/human";
import type { Species } from "../mobs/species";
import { Observer } from "../mobs/observer";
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
    if (this.organFlags & (ORGAN_SYNTHETIC | ORGAN_FROZEN) || this.loc instanceof MMI) return;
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

/** Brains remember whose head they came out of */
export class Brain extends Organ {
  override type = "/obj/item/organ/brain";
  ownerCkey: string | null = null;
  ownerName = "";
}

// carbon/could_speak_in_language asks which tongue a body has
Carbon.tongueOf = (c) => (c instanceof Human ? getOrgan(c, "tongue")?.type ?? null : undefined);

export function organs(h: Human): Organ[] {
  return h.contents.filter((c): c is Organ => c instanceof Organ);
}
export function getOrgan(h: Human, slot: string): Organ | null {
  return organs(h).find((o) => o.slot === slot) ?? null;
}

/** Pull an organ out. The brain takes the person with it */
export function removeOrgan(h: Human, o: Organ, user: Mob | null) {
  o.forceMove(h.getTurf());
  (o as Organ & { onRemove?(h: Human): void }).onRemove?.(h);
  world.events.emit("organRemoved", h, o);
  log(LogCategory.Attack, `${user?.ckey ?? "?"} removed ${o.name} from ${h.ckey ?? "npc"}/${h.realName}`);
  if (o instanceof Brain) {
    o.ownerCkey = h.ckey;
    o.ownerName = h.realName;
    o.name = `${h.realName}'s brain`;
    if (h.stat !== Stat.Dead) h.death();
    // The person is in the brain now, which means ghost with no way back into this body
    if (h.client) h.ghostize(false);
  }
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

// ---- the man-machine interface ----
export class MMI extends Item {
  override type = "/obj/item/mmi";
  brain: Brain | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Brain && !this.brain) {
      if (!user.transferItemTo(item, this)) return true;
      this.brain = item;
      this.iconState = "mmi_full";
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} sticks ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (!this.brain) return;
    this.brain.forceMove(user.getTurf());
    user.putInHand(this.brain, user.activeHand);
    this.brain = null;
    this.iconState = "mmi_off";
  }
  /** The ghost of whoever's brain this is, if they're still around to be put in a borg */
  occupant() {
    const ck = this.brain?.ownerCkey;
    if (!ck) return null;
    return [...world.players].find((p) => p.ckey === ck && p.mob instanceof Observer) ?? null;
  }
}

// Organ manipulation surgery picks: remove one or put the held one in
registerUI("organsurgery", (p, action, params) => {
  const u = p.mob;
  const h = world.get(Number(params.target));
  if (!u || !(h instanceof Human) || !u.adjacent(h)) return;
  if (action === "pick") {
    const op = String(params.op ?? "");
    if (op === "insert") {
      const held = u.getActiveHeld();
      if (held instanceof Organ && insertOrgan(h, held, u)) u.visibleMessage(`<span class='notice'>${escapeHtml(u.name)} inserts ${escapeHtml(held.name)} into ${escapeHtml(h.name)}.</span>`);
      return;
    }
    const o = organs(h).find((x) => x.id === Number(op));
    if (o) {
      removeOrgan(h, o, u);
      u.putInHand(o, u.activeHand);
      u.visibleMessage(`<span class='notice'>${escapeHtml(u.name)} removes ${escapeHtml(o.name)} from ${escapeHtml(h.name)}.</span>`);
    }
  }
});

/** Called by the organ manipulation surgery step */
export function organMenu(user: Mob, target: Human, zone: string) {
  const here = organs(target).filter((o) => ORGAN_ZONE[o.slot] === zone);
  const held = user.getActiveHeld();
  const options = [
    ...here.map((o) => ({ id: String(o.id), name: `Remove ${o.name}` })),
    ...(held instanceof Organ && ORGAN_ZONE[held.slot] === zone && !getOrgan(target, held.slot) ? [{ id: "insert", name: `Insert ${held.name}` }] : []),
  ];
  if (!options.length) return user.toChat("<span class='notice'>There's nothing to do in there.</span>");
  user.client?.openWindow({ id: "picker:organs", kind: "picker", title: `Organs (${zone})`, width: 280, height: 260, data: { ui: "organsurgery", action: "pick", arg: "op", extra: { target: target.id }, options } });
}

registerType("/obj/item/organ", Organ);
registerType("/obj/item/organ/brain", Brain);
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
registerType("/obj/item/mmi", MMI);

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
