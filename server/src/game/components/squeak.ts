// The squeak component (datums/components/squeak.dm): squeaks when it's stepped on, bumped, thrown, used, hit or
// hit with, and as shoes every few steps; one squeak per two seconds from using it in hand, and the disposal pipes'
// bends count as a bump
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { ABSTRACT, Item, type ItemAttachment } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { pickWeight, prob } from "../util";
import type { Turf } from "../../engine/turf";
import { hasGravity } from "../power/gravity";

const DEFAULT_SQUEAK_SOUNDS: Record<string, number> = { "sound/items/toysqueak1.ogg": 1, "sound/items/toysqueak2.ogg": 1, "sound/items/toysqueak3.ogg": 1 };

export class Squeak implements ItemAttachment {
  overrideSqueakSounds: Record<string, number> | null;
  squeakChance = 100;
  volume = 30;
  /** This is so shoes don't squeak every step */
  steps = 0;
  stepDelay = 1;
  /** This is to stop squeak spam from inhand usage */
  lastUse = 0;
  useDelay = 20;
  /** The disposal holder it's riding, whose turns are squeaked at */
  holder: Atom | null = null;

  constructor(public parent: Atom, customSounds: Record<string, number> | null = null, volumeOverride = 0, chanceOverride = 0, stepDelayOverride: number | null = null, useDelayOverride: number | null = null) {
    this.overrideSqueakSounds = customSounds;
    if (chanceOverride) this.squeakChance = chanceOverride;
    if (volumeOverride) this.volume = volumeOverride;
    if (typeof stepDelayOverride === "number") this.stepDelay = stepDelayOverride;
    if (typeof useDelayOverride === "number") this.useDelay = useDelayOverride;
  }

  /** play_squeak() */
  playSqueak() {
    if (!prob(this.squeakChance)) return;
    const file = pickWeight(this.overrideSqueakSounds ?? DEFAULT_SQUEAK_SOUNDS);
    if (file) this.parent.playSound(file, this.volume, true, -1);
  }
  /** step_squeak() */
  stepSqueak() {
    if (this.steps > this.stepDelay) {
      this.playSqueak();
      this.steps = 0;
    } else this.steps++;
  }
  /** play_squeak_crossed(): not for abstract things, stray projectiles or the phased */
  playSqueakCrossed(AM: Movable) {
    if (AM instanceof Item) {
      if (AM.itemFlags & ABSTRACT) return;
      if (AM.isType("/obj/item/projectile") && (AM as Item & { original?: Atom | null }).original !== this.parent) return;
    }
    if (AM.isType("/obj/effect/dummy/phased_mob")) return;
    if (this.parent.loc?.isType("/turf")) this.playSqueak();
  }
  /** COMSIG_ITEM_ATTACK_SELF, as an attachment of the item */
  attackSelf(_user: Mob) {
    return this.useSqueak();
  }
  /** use_squeak() */
  useSqueak() {
    if (this.lastUse + this.useDelay < world.time) {
      this.lastUse = world.time;
      this.playSqueak();
    }
    return false;
  }
}

const squeakers = new WeakMap<Atom, Squeak>();
/** The squeakers riding a disposal holder, waiting for its turns */
const riding = new Set<Squeak>();

/** AddComponent(/datum/component/squeak, ...) */
export function addSqueak(parent: Atom, customSounds: Record<string, number> | null = null, volumeOverride = 0, chanceOverride = 0, stepDelayOverride: number | null = null, useDelayOverride: number | null = null) {
  removeSqueak(parent);
  const S = new Squeak(parent, customSounds, volumeOverride, chanceOverride, stepDelayOverride, useDelayOverride);
  squeakers.set(parent, S);
  if (parent instanceof Item) parent.attachments.push(S);
  return S;
}
/** qdel(GetComponent(/datum/component/squeak)) */
export function removeSqueak(parent: Atom) {
  const S = squeakers.get(parent);
  if (!S) return;
  squeakers.delete(parent);
  riding.delete(S);
  if (parent instanceof Item) {
    const i = parent.attachments.indexOf(S);
    if (i >= 0) parent.attachments.splice(i, 1);
  }
}
export const getSqueak = (parent: Atom) => squeakers.get(parent) ?? null;

const squeak = (A: Atom | null | undefined) => (A ? squeakers.get(A)?.playSqueak() : undefined);

// COMSIG_ATOM_ENTERED, COMSIG_ATOM_BLOB_ACT, COMSIG_ATOM_HULK_ATTACK, COMSIG_PARENT_ATTACKBY
world.events.on("atomEntered", (A: Atom) => squeak(A));
world.events.on("atomBlobAct", (A: Atom) => squeak(A));
world.events.on("hulkAttacked", (A: Atom) => squeak(A));
world.events.on("itemUsedOn", (_I: Item, _user: Mob, target: Atom) => squeak(target));
// COMSIG_MOVABLE_BUMP, COMSIG_MOVABLE_IMPACT, COMSIG_MOVABLE_CROSSED
world.events.on("movableBump", (AM: Movable) => squeak(AM));
world.events.on("movableImpact", (AM: Movable) => squeak(AM));
world.events.on("movableCrossed", (crossed: Atom, AM: Movable) => squeakers.get(crossed)?.playSqueakCrossed(AM));
// COMSIG_ITEM_ATTACK, COMSIG_ITEM_ATTACK_OBJ, COMSIG_ITEM_HIT_REACT
world.events.on("itemAttack", (I: Item) => squeak(I));
world.events.on("itemAttackObj", (I: Item) => squeak(I));
world.events.on("itemHitReact", (I: Item) => squeak(I));
// COMSIG_SHOES_STEP_ACTION
world.events.on("shoesStep", (shoes: Item) => squeakers.get(shoes)?.stepSqueak());
// COMSIG_MOVABLE_DISPOSING, from itself or (on_equip) the mob holding it: the holder's turns squeak
world.events.on("movableDisposing", (AM: Movable, holder: Atom) => {
  const ride = (S: Squeak | undefined) => {
    if (!S) return;
    S.holder = holder;
    riding.add(S);
  };
  ride(squeakers.get(AM));
  const equipped = (AM as Movable & { allItems?(): Item[]; held?: (Item | null)[] }).allItems?.() ?? (AM as Movable & { held?: (Item | null)[] }).held ?? [];
  for (const I of equipped) if (I) ride(squeakers.get(I));
});
// COMSIG_ATOM_DIR_CHANGE on the holder: a bend in the pipes is a bump
world.events.on("atomDirChange", (A: Atom, oldDir: number, newDir: number) => {
  for (const S of [...riding]) {
    if (S.holder?.destroyed || S.parent.destroyed) {
      riding.delete(S);
      continue;
    }
    if (S.holder === A && oldDir !== newDir) S.playSqueak();
  }
});
// human/Move(): standing shoes on a gravity turf take a step (shoes/step_action())
world.events.on("mobMoved", (m: Mob, old: Atom | null) => {
  if (!(m as Mob & { slots?: Record<string, Item | null> }).slots || !m.isType("/mob/living/carbon/human")) return;
  const S = (m as Mob & { slots: Record<string, Item | null> }).slots.shoes;
  if (!S || (m as Mob & { lying?: boolean }).lying || !m.loc?.isType("/turf") || m.loc === old) return;
  if (!hasGravity(m.loc as Turf)) return;
  world.events.emit("shoesStep", S, m);
});
