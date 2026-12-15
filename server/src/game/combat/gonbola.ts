// The gonbola (handcuffs.dm) and the gonbolaPacify status effect (debuffs.dm), kept apart from weapons.ts, which
// status_effects.ts can't be imported into without a cycle
import type { Atom } from "../../engine/atom";
import type { ThrownThing } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Carbon } from "../mobs/human";
import { defineStatus, applyStatus, endStatus, type StatusEffect } from "../status_effects";
import { Bola } from "../items/restraints";

/** The gonbola: whoever it wraps around is pacified, muted and jolly until it comes off */
class Gonbola extends Bola {
  override type = "/obj/item/restraints/legcuffs/bola/gonbola";
  /** effectReference: the gonbolaPacify it gave */
  private effectReference: StatusEffect | null = null;
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const r = super.throwImpact(hit, TT);
    if (hit instanceof Carbon) this.effectReference = applyStatus(hit, GONBOLA_PACIFY);
    return r;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.effectReference) endStatus(this.effectReference);
    this.effectReference = null;
  }
}

/** /datum/status_effect/gonbolaPacify */
const GONBOLA_PACIFY = "gonbolaPacify";
defineStatus({
  id: GONBOLA_PACIFY,
  duration: -1,
  statusType: "multiple",
  tickInterval: -1,
  apply(s) {
    s.owner.traits.add(Trait.Pacifism, "gonbolaPacify");
    s.owner.traits.add(Trait.Mute, "gonbolaMute");
    s.owner.traits.add(Trait.Jolly, "gonbolaJolly");
    s.owner.toChat("<span class='notice'>You suddenly feel at peace and feel no need to make any sudden or rash actions...</span>");
  },
  remove(s) {
    s.owner.traits.delete(Trait.Pacifism, "gonbolaPacify");
    s.owner.traits.delete(Trait.Mute, "gonbolaMute");
    s.owner.traits.delete(Trait.Jolly, "gonbolaJolly");
  },
});

registerType("/obj/item/restraints/legcuffs/bola/gonbola", Gonbola);
