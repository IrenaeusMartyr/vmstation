// Status effects, ported from datums/status_effects (status_effect.dm and the effects whose sources exist
// in /vm/station so far). A status effect sits on a living mob for a duration (or until removed), ticks
// every tick_interval, can show a screen alert, and comes as unique, replace, refresh or multiple.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Trait } from "../engine/traits";
import { resolvedVars } from "../engine/typetree";
import { Subsystem, Master } from "../controllers/master";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { pick } from "./util";
import { ALL_DIRS, type Overlay } from "@vmstation/shared";
import { dmiPath, iconSize } from "../engine/iconpaths";
import { gainTrauma, cureTraumaType } from "./medical/traumas";
import type { InvisibleLoveHeart } from "./effects/love_heart";
import { addClientColour, removeClientColour } from "./client_colour";

export type StatusType = "unique" | "replace" | "refresh" | "multiple";
export interface StatusDef {
  id: string;
  /** deciseconds, -1 for until removed */
  duration: number;
  tickInterval?: number;
  statusType?: StatusType;
  /** /obj/screen/alert/status_effect/<alert> for the name, desc and icon state */
  alert?: string;
  examineText?: string;
  /** The alert's icon state when it changes as the effect runs (linked_alert.icon_state) */
  alertState?(s: StatusEffect): string;
  /** The alert's direction, for alerts that point somewhere (linked_alert.setDir()) */
  alertDir?(s: StatusEffect): number;
  /** The alert's description when it changes as the effect runs (linked_alert.desc) */
  alertDesc?(s: StatusEffect): string;
  apply?(s: StatusEffect, ...args: unknown[]): boolean | void;
  tick?(s: StatusEffect): void;
  remove?(s: StatusEffect): void;
  /** on_remove_on_mob_delete: remove() runs when the owner is deleted too */
  onRemoveOnMobDelete?: boolean;
}
export interface StatusEffect {
  def: StatusDef;
  owner: Living;
  expires: number;
  nextTick: number;
  data: Record<string, unknown>;
  /** examine_text, which some effects change as they run */
  examineText: string | null;
}

const DEFS = new Map<string, StatusDef>();
export function defineStatus(d: StatusDef) {
  DEFS.set(d.id, d);
}
const EFFECTS = new WeakMap<Living, StatusEffect[]>();
const ACTIVE = new Set<StatusEffect>();

export function statusEffects(m: Living): StatusEffect[] {
  let l = EFFECTS.get(m);
  if (!l) EFFECTS.set(m, (l = []));
  return l;
}

/** apply_status_effect() */
export function applyStatus(m: Living, id: string, ...args: unknown[]): StatusEffect | null {
  const def = DEFS.get(id);
  if (!def) return null;
  const list = statusEffects(m);
  const type = def.statusType ?? "unique";
  for (const s of list) {
    if (s.def.id !== id || type === "multiple") continue;
    if (type === "replace") { removeOne(s, false); break; }
    if (type === "refresh") { if (def.duration !== -1) s.expires = Date.now() + def.duration * 100; return s; }
    return null;
  }
  const s: StatusEffect = { def, owner: m, expires: 0, nextTick: 0, data: {}, examineText: def.examineText ?? null };
  list.push(s);
  if (def.apply && def.apply(s, ...args) === false) {
    list.splice(list.indexOf(s), 1);
    return null;
  }
  const duration = typeof s.data.duration === "number" ? s.data.duration : def.duration;
  s.expires = duration === -1 ? Infinity : Date.now() + duration * 100;
  s.nextTick = Date.now() + (def.tickInterval ?? 10) * 100;
  ACTIVE.add(s);
  m.updateHud();
  return s;
}

function removeOne(s: StatusEffect, callRemove = true) {
  const list = statusEffects(s.owner);
  const i = list.indexOf(s);
  if (i >= 0) list.splice(i, 1);
  ACTIVE.delete(s);
  if (callRemove) s.def.remove?.(s);
  s.owner.updateHud();
}

/** qdel() of one effect: that instance alone ends (for STATUS_EFFECT_MULTIPLE effects held by reference) */
export function endStatus(s: StatusEffect) {
  if (statusEffects(s.owner).includes(s)) removeOne(s);
}

/** remove_status_effect() */
export function removeStatus(m: Living, id: string) {
  let any = false;
  for (const s of [...statusEffects(m)]) if (s.def.id === id) { removeOne(s); any = true; }
  return any;
}
export function hasStatus(m: Living, id: string) {
  return statusEffects(m).find((s) => s.def.id === id) ?? null;
}

/** the screen alerts for a mob's effects */
export function statusAlerts(m: Living) {
  const out: { id: string; icon: string; state: string; name: string; desc: string; dir?: number }[] = [];
  for (const s of statusEffects(m)) {
    if (!s.def.alert) continue;
    const v = resolvedVars(`/obj/screen/alert/status_effect/${s.def.alert}`);
    const icon = typeof v.icon === "string" ? v.icon.replace(/\.dmi$/, "") : "icons/mob/screen_alert";
    out.push({ id: `status_${s.def.id}`, icon, state: s.def.alertState?.(s) ?? String(v.iconState ?? s.def.alert), name: String(v.name ?? s.def.id), desc: s.def.alertDesc?.(s) ?? String(v.desc ?? ""), dir: s.def.alertDir?.(s) });
  }
  return out;
}

class StatusSubsystem extends Subsystem {
  override name = "Status effects";
  override wait = 2;
  override priority = 40;
  override fire() {
    const now = Date.now();
    for (const s of [...ACTIVE]) {
      if (s.owner.destroyed) {
        ACTIVE.delete(s);
        if (s.def.onRemoveOnMobDelete) s.def.remove?.(s);
        continue;
      }
      if (s.nextTick <= now) {
        s.def.tick?.(s);
        s.nextTick = now + (s.def.tickInterval ?? 10) * 100;
      }
      if (s.expires <= now) removeOne(s);
    }
  }
}
Master.add(new StatusSubsystem());

// examine text ("SUBJECTPRONOUN seems slow and unfocused.")
world.events.on("examineLiving", (m: Living, lines: string[]) => {
  for (const s of statusEffects(m)) if (s.examineText) lines.push(s.examineText.replace("SUBJECTPRONOUN", m instanceof Human ? (m.gender === "female" ? "She" : m.gender === "male" ? "He" : "They") : "It"));
});

// ---- strandling (debuffs.dm): the durathread golem's strand around the neck, choking until it's taken off ----
const STRANDLING = "strandling";
defineStatus({
  id: STRANDLING,
  duration: -1,
  alert: "strandling",
  apply: (s) => void s.owner.traits.add(Trait.MagicChoke, "dumbmoron"),
  remove: (s) => void s.owner.traits.delete(Trait.MagicChoke, "dumbmoron"),
});
/** The strand taken off over a do_after (the alert, help_shake_act on yourself and wirecutters) */
async function removeStrand(owner: Living, user: Mob, delay: number) {
  owner.toChat("<span class='notice'>You attempt to remove the durathread strand from around your neck.</span>");
  if (!(await user.doAfter(delay, owner))) return;
  owner.toChat("<span class='notice'>You succesfuly remove the durathread strand.</span>");
  removeStatus(owner, STRANDLING);
}
// /obj/screen/alert/status_effect/strandling/Click()
world.events.on("alertClicked", (m: Mob, id: string) => {
  if (id !== `status_${STRANDLING}` || !(m instanceof Living)) return;
  void removeStrand(m, m, 35);
});
Human.removeOwnStrand = (h) => {
  if (!hasStatus(h, STRANDLING)) return false;
  void removeStrand(h, h, 35);
  return true;
};
Human.cutStrand = (C, user) => {
  if (!hasStatus(C, STRANDLING)) return false;
  void removeStrand(C, user, 15);
  return true;
};

// ---- trance (debuffs.dm): the hypnotic flash and hypnotic stupor; the next thing heard becomes a hypnosis ----
defineStatus({
  id: "trance",
  duration: 300,
  tickInterval: 10,
  alert: "trance",
  examineText: "<span class='warning'>SUBJECTPRONOUN seems slow and unfocused.</span>",
  apply: (s, duration, stun = true) => {
    if (!(s.owner instanceof Human)) return false;
    if (typeof duration === "number") s.data.duration = duration;
    s.data.stun = stun !== false;
    s.owner.traits.add(Trait.Mute);
    addClientColour(s.owner, "/datum/client_colour/monochrome/trance");
    s.owner.visibleMessage(s.data.stun ? `<span class='warning'>${s.owner.name} stands still as their eyes seem to focus on a distant point.</span>` : "",
      `<span class='warning'>${pick(["You feel your thoughts slow down...", "You suddenly feel extremely dizzy...", "You feel like you're in the middle of a dream...", "You feel incredibly relaxed..."])}</span>`);
    return true;
  },
  tick: (s) => {
    if (s.data.stun) s.owner.stun(60);
    s.owner.dizziness = 20;
  },
  remove: (s) => {
    s.owner.traits.delete(Trait.Mute);
    removeClientColour(s.owner, "/datum/client_colour/monochrome/trance");
    s.owner.dizziness = 0;
    s.owner.toChat("<span class='warning'>You snap out of your trance!</span>");
  },
});
// hypnotize(): the next words heard while in a trance stick (weapons.ts and traumas.ts read hypnosis)
world.events.on("modifyHeard", (m: Mob, speaker: Mob, out: { text: string }) => {
  if (!(m instanceof Living) || speaker === m || m.earDeaf || !hasStatus(m, "trance")) return;
  const text = out.text.replace(/<[^>]*>/g, "");
  removeStatus(m, "trance");
  // cure_trauma_type(hypnosis) then gain_trauma(hypnosis, phrase) a second later
  if (m instanceof Human) {
    cureTraumaType(m, "/datum/brain_trauma/hypnosis", 2);
    m.addTimer(() => void gainTrauma(m as Human, "/datum/brain_trauma/hypnosis", 2, { phrase: text }), 10);
  }
  m.addTimer(() => m.stun(60), 15);
});

// ---- sleeping (debuffs.dm): stamina comes back, the drink wears off, and you dream and snore ----
defineStatus({
  id: "sleeping",
  duration: -1,
  tickInterval: 10,
  alert: "asleep",
  tick: (s) => {
    const L = s.owner;
    if (!L.isSleeping()) return void removeStatus(L, "sleeping");
    if (L.getStaminaLoss()) L.adjustStaminaLoss(-0.5);
    if (L instanceof Human && L.drunkenness) L.drunkenness *= 0.997;
    if (Math.random() < 0.2) {
      if (L.isType("/mob/living/carbon")) world.events.emit("handleDreams", L);
      if (Math.random() < 0.1 && L.health > L.critThreshold) L.emote("snore");
    }
  },
});
world.events.on("fellAsleep", (L: Living) => void applyStatus(L, "sleeping"));

// ---- freon (gas.dm): frozen solid in an ice cube until warmed up or broken out of ----
/** Held while frozen: living canMove() checks it */
const FROZEN_TRAIT = "frozen" as Trait;
const ICE_CUBE = { icon: "icons/effects/freeze", state: "ice_cube", layer: 10 };
function defineFreon(id: string, duration: number, canMelt: boolean) {
  defineStatus({
    id,
    duration,
    alert: "freon",
    apply: (s) => {
      if (s.owner.stat === Stat.Conscious) s.owner.toChat("<span class='userdanger'>You become frozen in a cube!</span>");
      s.data.cube = { ...ICE_CUBE };
      s.owner.addOverlay(s.data.cube as typeof ICE_CUBE);
      s.owner.traits.add(FROZEN_TRAIT);
      s.owner.updateMobility();
    },
    tick: (s) => {
      s.owner.updateMobility();
      if (canMelt && s.owner.bodytemperature >= 310.15) removeStatus(s.owner, id);
    },
    remove: (s) => {
      if (s.owner.stat === Stat.Conscious) s.owner.toChat("The cube melts!");
      s.owner.cutOverlay(s.data.cube as typeof ICE_CUBE);
      if (!statusEffects(s.owner).some((o) => o !== s && o.def.id.startsWith("frozen"))) s.owner.traits.delete(FROZEN_TRAIT);
      s.owner.bodytemperature += 100;
      s.owner.updateMobility();
    },
  });
}
defineFreon("frozen", 100, true);
/** freon/watcher: the watcher's freezing beam, briefly */
defineFreon("frozen_watcher", 8, false);
/** IsFrozen() */
export function isFrozen(m: Living) {
  return hasStatus(m, "frozen") || hasStatus(m, "frozen_watcher");
}
world.events.on("freonFreeze", (L: Living) => void applyStatus(L, "frozen"));
// owner_resist(): break out of the cube
world.events.on("resist", (L: Living, held: { handled: boolean }) => {
  if (held.handled || !isFrozen(L)) return;
  held.handled = true;
  L.toChat("You start breaking out of the ice cube!");
  void L.doAfter(40, L).then((ok) => {
    if (!ok || !isFrozen(L)) return;
    L.toChat("You break out of the ice cube!");
    removeStatus(L, "frozen");
    removeStatus(L, "frozen_watcher");
    L.updateMobility();
  });
});

// ---- in_love (neutral.dm): shown as being in love with someone, with hearts around them that only you can see ----
defineStatus({
  id: "in_love",
  duration: -1,
  alert: "in_love",
  apply: (s, loveInterest) => void (s.data.date = loveInterest ?? null),
  alertDesc: (s) => `You're in love with ${(s.data.date as Living | null)?.realName}! How lovely.`,
  tick: (s) => {
    const date = s.data.date as Living | null;
    if (date) world.spawn<InvisibleLoveHeart>("/obj/effect/temp_visual/love_heart/invisible", date.loc?.getTurf() ?? null).seer = s.owner;
  },
});

// ---- throat_soothed (neutral.dm): honey and menthol stop the nervous cough ----
defineStatus({
  id: "throat_soothed",
  duration: 600,
  statusType: "refresh",
  apply: (s) => void s.owner.traits.add("soothed_throat" as Trait),
  remove: (s) => void s.owner.traits.delete("soothed_throat" as Trait),
});

// ---- regenerative_core (buffs.dm): a legion core holds you together for a minute ----
defineStatus({
  id: "Regenerative Core",
  duration: 600,
  statusType: "replace",
  alert: "regenerative_core",
  apply: (s) => {
    const o = s.owner;
    o.traits.add("ignore_damage_slowdown" as Trait);
    o.adjustBruteLoss(-25);
    o.adjustFireLoss(-25);
    // remove_CC(): stuns, knockdowns, sleep
    o.stunnedUntil = 0;
    o.knockdownUntil = 0;
    o.unconsciousUntil = 0;
    o.bodytemperature = 310.15;
    o.updateStat();
    return true;
  },
  remove: (s) => void s.owner.traits.delete("ignore_damage_slowdown" as Trait),
});

void Stat;

// ---- pacify (debuffs.dm): the hypnotic flash's fallback ----
defineStatus({
  id: "pacify",
  duration: 100,
  statusType: "replace",
  apply: (s, duration) => {
    if (typeof duration === "number") s.data.duration = duration;
    s.owner.traits.add(Trait.Pacifism);
  },
  remove: (s) => void s.owner.traits.delete(Trait.Pacifism),
});

/** carbon/hypnosis_vulnerable() */
export function hypnosisVulnerable(m: Living) {
  if (m.hasTrait(Trait.Mindshield)) return false;
  if (((m as Living & { hallucination?: number }).hallucination ?? 0) > 0) return true;
  if (m.stat === Stat.Unconscious) return true;
  if (m.hasTrait(Trait.Dumb)) return true;
  const sanity = (m instanceof Human ? Human.sanityOf?.(m) : undefined) ?? 100;
  return sanity < 50;
}

// other modules apply effects through the event bus to avoid import cycles
world.events.on("applyStatus", (m: Living, id: string, ...args: unknown[]) => void applyStatus(m, id, ...args));
world.events.on("removeStatus", (m: Living, id: string) => void removeStatus(m, id));
Human.statusAlerts = (h) => statusAlerts(h);
Living.hypnosisVulnerable = hypnosisVulnerable;

// ---- /datum/status_effect/stacking: stacks that decay after a delay, with an effect when they reach a threshold ----

export interface StackingDef {
  id: string;
  /** Deciseconds between decays once decay starts */
  tickInterval: number;
  /** Deciseconds added before the next decay whenever stacks are gained */
  delayBeforeDecay: number;
  /** Stacks lost per decay */
  stackDecay?: number;
  stackThreshold: number;
  maxStacks: number;
  /** Whether the status goes once the threshold is crossed */
  consumedOnThreshold?: boolean;
  overlayFile: string;
  underlayFile: string;
  overlayState: string;
  underlayState: string;
  thresholdCrossEffect?(s: StatusEffect): void;
  stacksConsumedEffect?(s: StatusEffect): void;
  fadeoutEffect?(s: StatusEffect): void;
  stackDecayEffect?(s: StatusEffect): void;
  onThresholdDrop?(s: StatusEffect): void;
}

interface StackingData {
  stacks: number;
  thresholdCrossed: boolean;
  overlay: Overlay;
  underlay: Overlay;
}

const STACKING = new Map<string, StackingDef>();
const stackingData = (s: StatusEffect) => s.data as unknown as StackingData;

/** add_stacks(): the overlay shows the stacks; crossing the threshold triggers its effect, and dropping under one ends it */
export function addStacks(s: StatusEffect, stacksAdded: number): boolean {
  const d = STACKING.get(s.def.id);
  const owner = s.owner;
  if (!d) return false;
  // can_gain_stacks()
  if (stacksAdded > 0 && owner.stat === Stat.Dead) return false;
  const data = stackingData(s);
  owner.cutOverlay(data.overlay);
  owner.cutOverlay(data.underlay);
  data.stacks += stacksAdded;
  if (data.stacks > 0) {
    // The threshold_crossed check keeps it from triggering again while it stays above the threshold
    if (data.stacks >= d.stackThreshold && !data.thresholdCrossed) {
      data.thresholdCrossed = true;
      d.thresholdCrossEffect?.(s);
      if (d.consumedOnThreshold ?? true) {
        d.stacksConsumedEffect?.(s);
        removeOne(s);
        return true;
      }
    } else if (data.stacks < d.stackThreshold && data.thresholdCrossed) {
      data.thresholdCrossed = false;
      d.onThresholdDrop?.(s);
    }
    // Refreshes the time until decay
    if (stacksAdded > 0) s.nextTick += d.delayBeforeDecay * 100;
    data.stacks = Math.min(data.stacks, d.maxStacks);
    data.overlay = { ...data.overlay, state: `${d.overlayState}${data.stacks}` };
    data.underlay = { ...data.underlay, state: `${d.underlayState}${data.stacks}` };
    owner.addOverlay(data.overlay);
    owner.addOverlay(data.underlay);
  } else {
    d.fadeoutEffect?.(s);
    removeOne(s);
  }
  return true;
}

/** Defines a stacking status effect: applied with the stacks to start with */
export function defineStackingStatus(d: StackingDef) {
  STACKING.set(d.id, d);
  defineStatus({
    id: d.id,
    duration: -1,
    tickInterval: d.tickInterval,
    apply(s, stacksToApply) {
      const owner = s.owner;
      // can_have_status()
      if (owner.stat === Stat.Dead) return false;
      // Sized to the owner's icon, the underlay three times over and faint
      const scale = iconSize(owner.icon).height / 32;
      const data: StackingData = {
        stacks: 0,
        thresholdCrossed: false,
        overlay: { icon: dmiPath(d.overlayFile), state: `${d.overlayState}0`, px: -owner.pixelX, py: Math.floor(iconSize(owner.icon).height * 0.25), layer: 20, resize: scale },
        underlay: { icon: dmiPath(d.underlayFile), state: `${d.underlayState}0`, px: -owner.pixelX, layer: -1, alpha: 40, resize: scale * 3 },
      };
      Object.assign(s.data, data);
      owner.addOverlay(data.overlay);
      owner.addOverlay(data.underlay);
      // on_creation(): the stacks go on once it's applied
      queueMicrotask(() => addStacks(s, Number(stacksToApply) || 0));
    },
    tick(s) {
      if (s.owner.stat === Stat.Dead) removeOne(s);
      else {
        addStacks(s, -(d.stackDecay ?? 1));
        d.stackDecayEffect?.(s);
      }
    },
    remove(s) {
      const data = stackingData(s);
      s.owner.cutOverlay(data.overlay);
      s.owner.cutOverlay(data.underlay);
    },
  });
}

/** /datum/status_effect/stacking/saw_bleed: cleaving saw cuts building to a burst of two hundred damage */
defineStackingStatus({
  id: "saw_bleed",
  tickInterval: 6,
  delayBeforeDecay: 5,
  stackThreshold: 10,
  maxStacks: 10,
  overlayFile: "icons/effects/bleed",
  underlayFile: "icons/effects/bleed",
  overlayState: "bleed",
  underlayState: "bleed",
  fadeoutEffect(s) {
    world.spawn("/obj/effect/temp_visual/bleed", s.owner.getTurf());
  },
  thresholdCrossEffect(s) {
    const owner = s.owner;
    owner.adjustBruteLoss(200);
    const T = owner.getTurf();
    world.spawn("/obj/effect/temp_visual/bleed/explode", T);
    for (const d of ALL_DIRS) world.spawn("/obj/effect/temp_visual/dir_setting/bloodsplatter", T).dir = d;
    if (T) world.playSound(T, "desceration", 100, true, -1);
  },
});
