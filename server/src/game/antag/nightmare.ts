// The nightmare and the shadow people, from species_types/shadowpeople.dm, antagonists/nightmare,
// spells/shadow_walk.dm and events/nightmare.dm. Shadow people heal in the dark and burn in the light. A nightmare
// also walks unseen through the dark (shadow walk), dodges bullets in the shadows, eats lights with its arm blade,
// and its heart of darkness brings it back from the dead if the body is left in the dark. Eat the heart and you
// get the blade; let it revive you and you become one of the shadow people.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { addSpecies, speciesBase } from "../mobs/species";
import { Organ, Brain, getOrgan, organs } from "../medical/organs";
import { lit } from "../quirks";
import { Space } from "../turfs/turfs";
import { AntagDatum } from "./antag";
import { registerEvent } from "../events/events";
import { pollGhosts } from "../ghost_poll";
import { landmarks } from "../jobs";
import { messageAdmins } from "../announce";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

/** SHADOW_SPECIES_LIGHT_THRESHOLD: our light check is lit or not */
const inDark = (a: Atom) => {
  const t = a.getTurf();
  return !!t && !lit(t);
};
/** HEART_RESPAWN_THRESHHOLD */
const HEART_RESPAWN_THRESHOLD = 40;

const NIGHTMARE_INFO = "You are a <span class='danger'>Nightmare</span>. The ability <span class='warning'>shadow walk</span> allows unlimited, unrestricted movement in the dark while activated. Your <span class='warning'>light eater</span> will destroy any light producing objects you attack, as well as destroy any lights a living creature may be holding. You will automatically dodge gunfire and melee attacks when on a dark tile. If killed, you will eventually revive if left in darkness.";

/** spec_life(): heal in the dark, burn in the light */
function shadowLife(h: Human) {
  if (!h.loc?.isTurf()) return;
  if (inDark(h)) {
    h.adjustBruteLoss(-1);
    h.adjustFireLoss(-1);
  } else {
    h.adjustBruteLoss(1);
    h.adjustFireLoss(1);
  }
}

addSpecies(speciesBase({
  id: "shadow",
  name: "???",
  sexes: false,
  greyscale: false,
  traits: [Trait.RadImmune, Trait.VirusImmune, Trait.NoBreath, "noflash" as Trait],
  mutantEyes: "/obj/item/organ/eyes/night_vision",
  life: (h) => shadowLife(h),
}));
const NO_EQUIP = new Set(["wear_mask", "wear_suit", "gloves", "shoes", "w_uniform", "s_store"]);
addSpecies(speciesBase({
  id: "nightmare",
  name: "Nightmare",
  limbsId: "shadow",
  sexes: false,
  greyscale: false,
  burnMod: 1.5,
  noUnderwear: true,
  noUniformNeeded: true,
  traits: [Trait.ResistCold, Trait.NoBreath, Trait.ResistHighPressure, Trait.ResistLowPressure, Trait.ChunkyFingers, Trait.RadImmune, Trait.VirusImmune, Trait.PiercImmune, "nodismember" as Trait, "nohunger" as Trait, "noflash" as Trait],
  mutantEyes: "/obj/item/organ/eyes/night_vision/nightmare",
  canWear: (slot) => !NO_EQUIP.has(slot),
  life: (h) => shadowLife(h),
  onGain: (h) => {
    h.toChat(NIGHTMARE_INFO);
    h.name = h.realName = pick(namesFile("nightmare"));
    // mutant_brain and mutant_organs: the tumorous mass and the heart of darkness replace the old ones
    if (!getOrgan(h, "brain")?.isType("/obj/item/organ/brain/nightmare")) swapOrgan(h, "brain", "/obj/item/organ/brain/nightmare");
    if (!getOrgan(h, "heart")?.isType("/obj/item/organ/heart/nightmare")) swapOrgan(h, "heart", "/obj/item/organ/heart/nightmare");
  },
}));

function swapOrgan(h: Human, slot: string, path: string) {
  const old = organs(h).find((o) => o.slot === slot);
  if (old) {
    (old as Organ & { onRemove?(h: Human): void }).onRemove?.(h);
    old.qdel();
  }
  const o = world.spawn<Organ>(path, h);
  (o as Organ & { onInsert?(h: Human): void }).onInsert?.(h);
}

/** species/shadow/nightmare/bullet_act(): dancing in the shadows */
world.events.on("mobProjectileHit", (h: Atom, proj: Atom, out: { pierce: boolean }) => {
  if (!(h instanceof Human) || h.species.id !== "nightmare" || !h.loc?.isTurf() || !inDark(h)) return;
  h.visibleMessage(`<span class='danger'>${e(h.name)} dances in the shadows, evading ${e(proj.name)}!</span>`);
  h.playSound("bullet_miss", 75, true);
  out.pierce = true;
});

// ---- shadow walk ----
const SHADOWWALK = "shadowwalk";
function shadowWalking(m: Living) {
  return m.traits.has(Trait.Jaunting) && !!(m as Living & { shadowWalk?: boolean }).shadowWalk;
}
function enterShadows(m: Living) {
  if (!inDark(m)) return m.toChat("<span class='warning'>It isn't dark enough here!</span>");
  m.playSound("sound/magic/ethereal_enter.ogg", 50, true, -1);
  m.visibleMessage(`<span class='boldwarning'>${e(m.name)} melts into the shadows!</span>`);
  // SetAllImmobility(0)
  m.stunnedUntil = m.knockdownUntil = m.paralyzedUntil = 0;
  m.staminaLoss = 0;
  (m as Living & { shadowWalk?: boolean }).shadowWalk = true;
  m.invisibility = 60;
  m.density = false;
  m.traits.add(Trait.Jaunting);
  let lastSafe = m.getTurf();
  // the phased dummy's process(): the light ends it, the dark heals
  const tick = () => {
    if (!shadowWalking(m) || m.destroyed) return;
    const t = m.getTurf();
    if (t instanceof Space) {
      m.toChat("<span class='warning'>It really would not be wise to go into space.</span>");
      if (lastSafe) m.forceMove(lastSafe);
    } else if (t) lastSafe = t;
    if (!inDark(m)) return endShadows(m, true);
    m.adjustBruteLoss(-1);
    m.adjustFireLoss(-1);
    m.addTimer(tick, 2);
  };
  m.addTimer(tick, 2);
}
function endShadows(m: Living, forced: boolean) {
  (m as Living & { shadowWalk?: boolean }).shadowWalk = false;
  m.traits.delete(Trait.Jaunting);
  m.invisibility = 0;
  m.density = true;
  m.visibleMessage(forced ? `<span class='boldwarning'>${e(m.name)} is revealed by the light!</span>` : `<span class='boldwarning'>${e(m.name)} emerges from the darkness!</span>`);
  m.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
}
function grantShadowWalk(m: Mob) {
  m.addAction({ id: SHADOWWALK, name: "Shadow Walk", icon: "icons/mob/actions/actions_minor_antag", state: "ninja_cloak", bg: "bg_alien", use: (u) => {
    if (!(u instanceof Living)) return;
    if (shadowWalking(u)) endShadows(u, false);
    else enterShadows(u);
  } });
}

// ---- organs ----
export class NightmareBrain extends Brain {
  override type = "/obj/item/organ/brain/nightmare";
  override onInsert(h: Human) {
    super.onInsert(h);
    if (h.species.id !== "nightmare") {
      h.setSpecies("nightmare");
      h.visibleMessage(`<span class='warning'>${e(h.name)} thrashes as ${e(this.name)} takes root in their body!</span>`);
    }
    grantShadowWalk(h);
  }
  override onRemove(h: Human) {
    super.onRemove(h);
    h.removeAction(SHADOWWALK);
    if (shadowWalking(h)) endShadows(h, true);
  }
}

export class NightmareHeart extends Organ {
  override type = "/obj/item/organ/heart/nightmare";
  respawnProgress = 0;
  blade: Item | null = null;
  /** HEART_SPECIAL_SHADOWIFY: moving between bodies without growing a new blade */
  private shadowify = false;
  override initialize() {
    super.initialize();
    this.slot = "heart";
    this.decayFactor = 0;
    this.addTimer(() => this.process(), 20);
  }
  get owner(): Human | null {
    return this.loc instanceof Human ? this.loc : null;
  }
  /** attack(): eat it yourself */
  override attack(target: Mob, user: Mob) {
    if (target !== user || !(user instanceof Human)) return super.attack(target, user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} raises ${e(this.name)} to their mouth and tears into it with their teeth!</span>`, `<span class='danger'>${e(this.name)} feels unnaturally cold in your hands. You raise ${e(this.name)} your mouth and devour it!</span>`);
    user.playSound("sound/magic/demon_consume.ogg", 50, true);
    user.visibleMessage(`<span class='warning'>Blood erupts from ${e(user.name)}'s arm as it reforms into a weapon!</span>`, "<span class='userdanger'>Icy blood pumps through your veins as your arm reforms itself!</span>");
    user.unequip(this, true);
    const old = getOrgan(user, "heart");
    if (old) old.qdel();
    this.forceMove(user);
    this.onInsert(user);
    return true;
  }
  onInsert(h: Human) {
    if (this.shadowify) return;
    this.blade = world.spawn<Item>("/obj/item/light_eater", h.getTurf());
    if (!h.putInHands(this.blade)) this.blade.forceMove(h.getTurf());
  }
  onRemove(h: Human) {
    this.respawnProgress = 0;
    if (this.blade && !this.shadowify) {
      h.visibleMessage(`<span class='warning'>${e(this.blade.name)} disintegrates!</span>`);
      this.blade.qdel();
      this.blade = null;
    }
  }
  /** Stop(): it never stops */
  stop() {
    return false;
  }
  process() {
    if (this.destroyed) return;
    this.addTimer(() => this.process(), 20);
    const o = this.owner;
    if (!o || o.stat !== Stat.Dead) {
      this.respawnProgress = 0;
      return;
    }
    if (o.loc?.isTurf() && inDark(o)) {
      this.respawnProgress++;
      o.playSound("sound/effects/singlebeat.ogg", 40, true);
    }
    if (this.respawnProgress < HEART_RESPAWN_THRESHOLD) return;
    o.revive(true);
    if (o.species.id !== "shadow" && o.species.id !== "nightmare") {
      this.shadowify = true;
      o.setSpecies("shadow");
      this.shadowify = false;
      o.toChat("<span class='userdanger'>You feel the shadows invade your skin, leaping into the center of your chest! You're alive!</span>");
      o.client?.sendSound({ file: "sound/effects/ghost", volume: 100 });
    }
    o.visibleMessage(`<span class='warning'>${e(o.name)} staggers to their feet!</span>`);
    o.playSound("sound/hallucinations/far_noise.ogg", 50, true);
    this.respawnProgress = 0;
  }
}

/** The light eater: as opposed to heavy eater */
export class LightEater extends Item {
  override type = "/obj/item/light_eater";
  override initialize() {
    super.initialize();
    this.force = 25;
    this.sharpness = 1;
    // ABSTRACT | DROPDEL, TRAIT_NODROP
    this.itemFlags |= 2;
    (this as Item & { armourPenetration?: number }).armourPenetration = 35;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || target.isTurf()) return;
    if (target instanceof Living) {
      if ((target as Human).species?.id === "ethereal") target.empAct(2);
      if (target.isType("/mob/living/silicon/robot")) {
        const borg = target as Living & { lampFried?: boolean; lightRange: number };
        if (!borg.lampFried) {
          borg.lampFried = true;
          borg.lightRange = 0;
          borg.toChat("<span class='danger'>Your headlamp is fried! You'll need a human to help replace it.</span>");
        }
      } else for (const o of [...target.contents]) if (o instanceof Item && o.lightRange > 0 && o.lightPower) this.disintegrate(o);
      const pulled = target.pulling;
      if (pulled instanceof Item && pulled.lightRange > 0) this.disintegrate(pulled);
    } else if (target instanceof Item && target.lightRange > 0 && target.lightPower) this.disintegrate(target);
  }
  disintegrate(o: Item) {
    if (o.isType("/obj/item/pda")) {
      o.lightRange = 0;
      (o as Item & { fon?: boolean }).fon = false;
      o.updateIcon();
      this.visibleMessage(`<span class='danger'>The light in ${e(o.name)} shorts out!</span>`);
    } else {
      this.visibleMessage(`<span class='danger'>${e(o.name)} is disintegrated by ${e(this.name)}!</span>`);
      o.qdel();
    }
    this.playSound("sound/items/welder.ogg", 50, true);
  }
}

registerType("/obj/item/organ/brain/nightmare", NightmareBrain);
registerType("/obj/item/organ/heart/nightmare", NightmareHeart);
registerType("/obj/item/light_eater", LightEater);

export class NightmareAntag extends AntagDatum {
  override id = "nightmare";
  override name = "Nightmare";
}

/** Spawn Nightmare: somewhere dark on the station */
export async function spawnNightmare() {
  const candidates = await pollGhosts("Do you want to play as a nightmare?", 30);
  if (!candidates.length) return null;
  const spots = landmarks("/obj/effect/landmark/xeno_spawn").map((l) => l.getTurf()!).filter((t) => t && !lit(t));
  if (!spots.length) {
    messageAdmins("No valid spawn locations found, aborting...");
    return null;
  }
  const p = pick(candidates);
  const h = world.spawn<Human>("/mob/living/carbon/human", pick(spots));
  p.setMob(h);
  h.setSpecies("nightmare");
  const a = new NightmareAntag(h, p.ckey);
  a.onGain();
  h.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
  messageAdmins(`${e(p.ckey)} has been made into a Nightmare by an event.`);
  log(LogCategory.Game, `${p.ckey} was spawned as a Nightmare by an event.`);
  return h;
}
registerEvent({ id: "nightmare", name: "Spawn Nightmare", path: "/datum/round_event_control/nightmare", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, run: () => void spawnNightmare() });

