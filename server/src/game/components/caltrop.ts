// The caltrop component, from datums/components/caltrop.dm: stepping on the thing hurts a bare (or, with
// CALTROP_BYPASS_SHOES, any) foot and knocks you down. Glass shards, broken lights, d4s, cacti and punji sticks
// use it. Call caltropCrossed() from the parent's crossed().
import type { Atom } from "../../engine/atom";
import { MovementType, type Movable } from "../../engine/movable";
import { escapeHtml as e } from "../../engine/atom";
import { Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { hasGravity } from "../power/gravity";
import { pick, prob, rand } from "../util";
import { world } from "../../engine/world";

export const CALTROP_BYPASS_SHOES = 1;
export const CALTROP_IGNORE_WALKERS = 2;
const FEET = (1 << 5) | (1 << 6);
const cooldowns = new WeakMap<Atom, number>();

export function caltropCrossed(parent: Atom, AM: Movable, minDamage = 0, maxDamage = 0, probability = 100, flags = 0) {
  maxDamage = Math.max(minDamage, maxDamage);
  if (!hasGravity(parent.getTurf())) return;
  if (!prob(probability)) return;
  if (!(AM instanceof Human)) return;
  const H = AM;
  if (H.hasTrait(Trait.PiercImmune)) return;
  if (flags & CALTROP_IGNORE_WALKERS && H.moveIntent === "walk") return;
  const zone = pick(["l_leg", "r_leg"]);
  if (H.missingLimbs.has(zone) || H.roboticLimbs.has(zone)) return;
  const feetCover = (H.slots.wear_suit && H.slots.wear_suit.bodyPartsCovered & FEET) || (H.slots.w_uniform && H.slots.w_uniform.bodyPartsCovered & FEET);
  if (!(flags & CALTROP_BYPASS_SHOES) && (H.slots.shoes || feetCover)) return;
  if (H.buckledTo || H.movementType & MovementType.Flying) return;
  let damage = rand(minDamage, maxDamage);
  if (H.hasTrait(Trait.LightStep)) damage *= 0.75;
  H.applyDamage(damage, "brute", zone);
  const now = world.time;
  if ((cooldowns.get(parent) ?? 0) < now - 1000) {
    if (!H.incapacitated()) H.visibleMessage(`<span class='danger'>${e(H.name)} steps on ${e(parent.name)}.</span>`, `<span class='userdanger'>You step on ${e(parent.name)}!</span>`);
    else H.visibleMessage(`<span class='danger'>${e(H.name)} slides on ${e(parent.name)}!</span>`, `<span class='userdanger'>You slide on ${e(parent.name)}!</span>`);
    cooldowns.set(parent, now);
  }
  H.paralyze(H.speciesId === "squid" ? 9000 : 6000);
}
