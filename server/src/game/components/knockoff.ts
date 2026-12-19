// The knockoff component (datums/components/knockoff.dm): something worn that a disarm may knock off its wearer, now
// only cigarettes, nine times in ten when the attacker aims at the mouth while it's in the mask slot
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { prob } from "../util";

/** /datum/component/knockoff */
export class Knockoff {
  constructor(
    readonly parent: Item,
    /** chance to knock it off */
    readonly knockoffChance = 100,
    /** aiming for these zones will cause the knockoff, null means all zones allowed */
    readonly targetZones: readonly string[] | null = null,
    /** can be only knocked off from these slots, null means all slots allowed */
    readonly slotsKnockoffable: readonly string[] | null = null,
  ) {}

  knockoff(attacker: Mob, zone: string) {
    const I = this.parent;
    const wearer = I.loc;
    if (!(wearer instanceof Human)) return;
    if (this.targetZones && !this.targetZones.includes(zone)) return;
    if (!prob(this.knockoffChance)) return;
    if (!wearer.dropItemToGround(I)) return;
    wearer.visibleMessage(`<span class='warning'>${e(attacker.name)} knocks off ${e(wearer.name)}'s ${e(I.name)}!</span>`, `<span class='userdanger'>${e(attacker.name)} knocks off your ${e(I.name)}!</span>`);
  }

  onEquipped(H: Mob, slot: string) {
    if (!(H instanceof Human)) return;
    if (this.slotsKnockoffable && !this.slotsKnockoffable.includes(slot)) {
      registered.get(H)?.delete(this);
      return;
    }
    let set = registered.get(H);
    if (!set) registered.set(H, (set = new Set()));
    set.add(this);
  }

  onDropped(M: Mob) {
    registered.get(M)?.delete(this);
  }
}

const components = new WeakMap<Item, Knockoff>();
/** Each wearer's COMSIG_HUMAN_DISARM_HIT registrations */
const registered = new WeakMap<Mob, Set<Knockoff>>();

/** AddComponent(/datum/component/knockoff, chance, zones, slots) */
export function addKnockoff(parent: Item, knockoffChance: number, targetZones: readonly string[] | null, slotsKnockoffable: readonly string[] | null): Knockoff {
  const K = new Knockoff(parent, knockoffChance, targetZones, slotsKnockoffable);
  components.set(parent, K);
  return K;
}
export const getKnockoff = (parent: Item): Knockoff | null => components.get(parent) ?? null;

world.events.on("humanDisarmHit", (target: Human, attacker: Mob, zone: string) => {
  for (const K of [...(registered.get(target) ?? [])]) K.knockoff(attacker, zone);
});
