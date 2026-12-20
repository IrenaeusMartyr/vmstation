// The butchering component (datums/components/butchering.dm): on harm intent, a dead mob with butchering results is
// carved up instead of hit. Its yield rolls the tool's effectiveness, less the mob's difficulty, for each piece, with
// a doubled piece for the bonus chance beyond a hundred; the guaranteed results always drop. The mob gives up its
// harvest and bursts without its limbs. Every sharp item gets the component at 80 times its toolspeed; the types
// below add their own, replacing it, as their Initialize() procs do.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { onItemAttack, onItemInitialize, type Item } from "../../engine/item";
import { Intent, Mob, Stat } from "../../engine/mob";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { prob } from "../util";

/** /datum/component/butchering */
export class Butchering {
  /** time in milliseconds taken to butcher something */
  speed = 8000;
  /** percentage effectiveness; numbers above 100 yield extra drops */
  effectiveness = 100;
  /** percentage increase to bonus item chance */
  bonusModifier = 0;
  butcherSound = "sound/weapons/slice.ogg";
  butcheringEnabled = true;
  canBeBlunt = false;

  constructor(speed = 0, effectiveness = 0, bonusModifier = 0, butcherSound: string | null = null, disabled = false, canBeBlunt = false) {
    if (speed) this.speed = speed;
    if (effectiveness) this.effectiveness = effectiveness;
    if (bonusModifier) this.bonusModifier = bonusModifier;
    if (butcherSound) this.butcherSound = butcherSound;
    if (disabled) this.butcheringEnabled = false;
    if (canBeBlunt) this.canBeBlunt = canBeBlunt;
  }

  /** onItemAttack(): COMPONENT_ITEM_NO_ATTACK when it starts carving */
  onItemAttack(source: Item, M: Mob, user: Mob): boolean {
    if (!(M instanceof Living) || !(user instanceof Living)) return false;
    if (user.intent !== Intent.Harm || M.stat !== Stat.Dead || !(M.butcherResults || M.guaranteedButcherResults)) return false;
    if (!this.butcheringEnabled || !(this.canBeBlunt || source.sharpness)) return false;
    void this.startButcher(source, M, user);
    return true;
  }

  async startButcher(source: Item, M: Living, user: Living) {
    user.toChat(`<span class='notice'>You begin to butcher ${e(M.name)}...</span>`);
    M.getTurf()?.playSound(this.butcherSound, 50, true, -1);
    if ((await user.doMob(M, this.speed)) && M.adjacent(source)) this.butcher(user, M);
  }

  /** Butcher(): the butcher may be a mech rather than a mob */
  butcher(butcher: Atom | null, meat: Living) {
    const T = meat.getTurf();
    const finalEffectiveness = this.effectiveness - meat.butcherDifficulty;
    // so 125 total effectiveness = 25% extra chance
    const bonusChance = Math.max(0, finalEffectiveness - 100 + this.bonusModifier);
    const tell = (msg: string) => {
      if (butcher instanceof Mob) butcher.toChat(msg);
    };
    for (const [bones, amount] of Object.entries(meat.butcherResults ?? {})) {
      const name = String(initial(bones, "name") ?? "");
      for (let i = 0; i < Number(amount); i++) {
        if (!prob(finalEffectiveness)) tell(`<span class='warning'>You fail to harvest some of the ${e(name)} from ${e(meat.name)}.</span>`);
        else if (prob(bonusChance)) {
          tell(`<span class='info'>You harvest some extra ${e(name)} from ${e(meat.name)}!</span>`);
          for (let j = 0; j < 2; j++) world.spawn(bones, T);
        } else world.spawn(bones, T);
      }
    }
    // Taken off the list, in case it would drop them again when gibbed. The emptied list still counts as having some
    if (meat.butcherResults) meat.butcherResults = {};
    for (const [sinew, amount] of Object.entries(meat.guaranteedButcherResults ?? {})) for (let i = 0; i < Number(amount); i++) world.spawn(sinew, T);
    if (meat.guaranteedButcherResults) meat.guaranteedButcherResults = {};
    butcher?.visibleMessage(`<span class='notice'>${e(butcher.name)} butchers ${e(meat.name)}.</span>`, `<span class='notice'>You butcher ${e(meat.name)}.</span>`);
    meat.harvest(butcher);
    meat.gib(false, false, true);
  }
}

const components = new WeakMap<Atom, Butchering>();

/** AddComponent(/datum/component/butchering, ...): a second one replaces the first */
export function addButchering(parent: Atom, speed = 0, effectiveness = 0, bonusModifier = 0, butcherSound: string | null = null, disabled = false, canBeBlunt = false): Butchering {
  const B = new Butchering(speed, effectiveness, bonusModifier, butcherSound, disabled, canBeBlunt);
  components.set(parent, B);
  return B;
}
export const getButchering = (parent: Atom): Butchering | null => components.get(parent) ?? null;

type ButcheringArgs = [speed: number, effectiveness: number, bonusModifier?: number, butcherSound?: string | null, disabled?: boolean, canBeBlunt?: boolean];

/** The types that add their own in Initialize(); the closest one to an item's type is the last added */
const BY_TYPE: [string, (I: Item) => ButcheringArgs | null][] = [
  ["/obj/item/melee/cultblade", () => [40, 100]],
  ["/obj/item/twohanded/required/cult_bastard", () => [50, 80]],
  ["/obj/item/twohanded/cult_spear", () => [100, 90]],
  ["/obj/item/scalpel", (I) => [80 * I.toolspeed, 100, 0]],
  // saws are very accurate and fast at butchering
  ["/obj/item/circular_saw", (I) => [40 * I.toolspeed, 100, 5, "sound/weapons/circsawhit.ogg"]],
  // technically it's huge and bulky, but this provides an incentive to use it
  ["/obj/item/twohanded/kinetic_crusher", () => [60, 110]],
  ["/obj/item/melee/ghost_sword", () => [150, 90]],
  ["/obj/item/light_eater", () => [80, 70]],
  ["/obj/item/melee/arm_blade", () => [60, 80]],
  // enabled only while attached to a mech
  ["/obj/item/mecha_parts/mecha_equipment/drill", () => [50, 100, 0, null, true]],
  // the harvest gives a high bonus chance
  ["/obj/item/nullrod/scythe", () => [70, 110]],
  ["/obj/item/nullrod/chainsaw", (I) => [30, 100, 0, I.hitsound]],
  ["/obj/item/nullrod/armblade", () => [80, 70]],
  ["/obj/item/nullrod/tribal_knife", () => [50, 100]],
  ["/obj/item/gun/energy/plasmacutter", () => [25, 105, 0, "sound/weapons/plasma_cutter.ogg"]],
  ["/obj/item/claymore", () => [40, 105]],
  // very imprecise
  ["/obj/item/melee/synthetic_arm_blade", () => [60, 80]],
  // fast and effective, but as a sword, it might damage the results
  ["/obj/item/melee/sabre", () => [30, 95, 5]],
  // axes are not known for being precision butchering tools
  ["/obj/item/twohanded/fireaxe", (I) => [100, 80, 0, I.hitsound]],
  // decent in a pinch, but pretty bad
  ["/obj/item/twohanded/spear", () => [100, 70]],
  // enabled only while it runs
  ["/obj/item/twohanded/required/chainsaw", () => [30, 100, 0, "sound/weapons/chainsawhit.ogg", true]],
  ["/obj/item/twohanded/vibro_weapon", () => [20, 105]],
  ["/obj/item/broken_bottle", () => [200, 55]],
  ["/obj/item/shard", () => [150, 65]],
  ["/obj/item/hatchet", () => [70, 100]],
  ["/obj/item/scythe", () => [90, 105]],
  // it's sharp, so it works, but barely
  ["/obj/item/shovel", () => [150, 40]],
  ["/obj/item/gun/magic/staff/spellblade", (I) => [15, 125, 0, I.hitsound]],
  // bonus chance increases depending on force
  ["/obj/item/kitchen/knife", (I) => [80 - I.force, 100, I.force - 10]],
  ["/obj/item/melee/transforming", (I) => (I.sharpness ? [50, 100, 0, I.hitsound] : null)],
  // the pen is mightier than the sword
  ["/obj/item/pen/fountain/captain", () => [200, 115]],
  ["/obj/item/pen/edagger", () => [60, 100, 0, "sound/weapons/blade1.ogg"]],
];

onItemInitialize((I) => {
  // give sharp objects butchering functionality, for consistency
  if (I.sharpness) addButchering(I, 80 * I.toolspeed);
  let best: [string, (I: Item) => ButcheringArgs | null] | null = null;
  for (const entry of BY_TYPE) if (I.isType(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  const args = best?.[1](I);
  if (args) addButchering(I, ...args);
});

onItemAttack((item, target, user) => components.get(item)?.onItemAttack(item, target, user) ?? false);
