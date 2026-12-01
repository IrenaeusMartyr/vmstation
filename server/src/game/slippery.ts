// The slippery component and slipping, from datums/components/slippery.dm, carbon_movement.dm slip(),
// human_movement.dm slip() and open.dm handle_slip(). Banana peels, soap, the clown's PDA, foam, robot oil and
// anything made of bananium knock down whoever walks over them. Wet floors have their own handling in turfs.ts.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { Item } from "../engine/item";
import { resolvedVars } from "../engine/typetree";
import { Trait } from "../engine/traits";
import { Carbon, Human } from "./mobs/human";
import { hasGravity } from "./power/gravity";
import { log, LogCategory } from "../log";

export const NO_SLIP_WHEN_WALKING = 1;
export const SLIDE = 2;
export const GALOSHES_DONT_HELP = 4;
export const SLIDE_ICE = 8;
export const SLIP_WHEN_CRAWLING = 16;

interface Slippery {
  knockdown: number;
  lube: number;
  paralyze: number;
  forceDrop: boolean;
  /** signal_enabled: the bananium sword and shield only slip while they're switched on */
  enabled: boolean;
  callback?(victim: Mob): void;
}
const slippers = new WeakMap<Atom, Slippery>();

/** AddComponent(/datum/component/slippery, ...) */
export function makeSlippery(a: Atom, knockdown: number, lube = 0, callback?: (m: Mob) => void, paralyze = 0, forceDrop = false) {
  slippers.set(a, { knockdown: Math.max(knockdown, 0), lube, paralyze: Math.max(paralyze, 0), forceDrop, enabled: true, callback });
}
export function removeSlippery(a: Atom) {
  slippers.delete(a);
}
export function setSlipperyEnabled(a: Atom, on: boolean) {
  const s = slippers.get(a);
  if (s) s.enabled = on;
}
export const isSlippery = (a: Atom) => !!slippers.get(a)?.enabled;

/** slip(): a carbon slipping on something. Returns true if they went down */
export function slip(m: Mob, knockdown: number, source: Atom | null, lube = 0, paralyze = 0, forceDrop = false): boolean {
  if (!(m instanceof Carbon)) return false;
  if ((m as Carbon & { flying?: boolean }).flying) return false;
  // human/slip(): no-slip shoes (and traits) help, unless it's the stuff that gets past galoshes
  if (m instanceof Human) {
    if (m.hasTrait("noslip_all" as Trait)) return false;
    if (!(lube & GALOSHES_DONT_HELP)) {
      if (m.hasTrait(Trait.NoSlipWater) || m.hasTrait(Trait.NoSlip)) return false;
      const shoes = m.slots.shoes as (Item & { noslip?: boolean; clothingFlags?: number }) | null;
      // NOSLIP (1<<4)
      if (shoes && (shoes.noslip || (Number(shoes.clothingFlags ?? 0) & 16))) return false;
    }
  }
  const t = m.getTurf();
  if (!t || !t.isType("/turf/open") || !hasGravity(t)) return false;
  // handle_slip()
  const buckled = m.buckledTo;
  if (buckled) {
    // can't slip while buckled unless it's lube
    if (!(lube & GALOSHES_DONT_HELP)) return false;
  } else {
    // can't slip if they're lying down already
    if (!(lube & SLIP_WHEN_CRAWLING) && m.lying) return false;
    if (m.moveIntent === "walk" && lube & NO_SLIP_WHEN_WALKING) return false;
  }
  if (!(lube & SLIDE_ICE)) {
    m.toChat(`<span class='notice'>You slipped${source ? ` on the ${e(source.name)}` : ""}!</span>`);
    m.playSound("sound/misc/slip.ogg", 50, true, -3);
    log(LogCategory.Attack, `${m.ckey ?? "npc"}/${m.name} slipped on the ${source?.name ?? "floor"}${lube & SLIDE ? " (LUBE)" : ""}`);
  }
  world.events.emit("slipped", m);
  if (forceDrop) for (const i of [...m.held]) if (i) m.dropItem(i);
  const olddir = m.dir;
  if (!(lube & SLIDE_ICE)) {
    m.knockdown(knockdown);
    if (paralyze) m.paralyze(paralyze);
    m.stopPulling();
  } else m.knockdown(20);
  if (buckled) {
    (buckled as Atom & { userUnbuckle?(m: Mob, u: Mob): void }).userUnbuckle?.(m, m);
    lube |= SLIDE_ICE;
  }
  // SLIDE: off you go, four tiles the way you were facing; ice only takes you one
  const dist = lube & SLIDE ? 4 : lube & SLIDE_ICE ? 1 : 0;
  if (dist) {
    let dest = t;
    for (let i = 0; i < dist; i++) dest = dest.getStep(olddir) ?? dest;
    if (dest !== t) m.throwAt(dest, dist, 1, null);
  }
  return true;
}

/** COMSIG_MOVABLE_CROSSED: walking onto a slippery thing */
export function crossSlippery(thing: Atom, crosser: Movable) {
  const s = slippers.get(thing);
  if (!s || !s.enabled || !(crosser instanceof Carbon)) return false;
  if (slip(crosser, s.knockdown, thing, s.lube, s.paralyze, s.forceDrop)) {
    s.callback?.(crosser);
    return true;
  }
  return false;
}
world.events.on("mobMoved", (m: Mob) => {
  if (!(m instanceof Carbon)) return;
  const t = m.loc;
  if (!t?.isTurf()) return;
  for (const c of [...t.contents]) if (c !== m && crossSlippery(c, m)) break;
});

// ---- what's slippery ----
const BANANIUM = "/datum/material/bananium";
/** The fixed ones; peels depend on their plant's potency */
const FIXED: [string, number, number][] = [
  ["/obj/item/grown/bananapeel/specialpeel", 40, 0],
  ["/obj/item/soap", 80, 0],
  ["/obj/item/reagent_containers/food/snacks/butterdog", 80, 0],
  ["/obj/item/pda/clown", 120, NO_SLIP_WHEN_WALKING],
  ["/obj/effect/particle_effect/foam", 100, 0],
  ["/obj/effect/decal/cleanable/oil/slippery", 80, NO_SLIP_WHEN_WALKING | SLIDE],
];
world.events.on("atomSpawned", (a: Atom) => {
  if (!(a instanceof Movable)) return;
  for (const [type, kd, lube] of FIXED) {
    if (!a.isType(type)) continue;
    makeSlippery(a, kd, lube, type === "/obj/item/pda/clown" ? (m) => clownPdaAfterSlip(a, m) : undefined);
    return;
  }
  // plant_gene/trait/slip: banana peels slip for potency * 1.6 (up to 140)
  if (a.isType("/obj/item/grown/bananapeel")) {
    const potency = Number((a as Atom & { seed?: { potency?: number } }).seed?.potency ?? resolvedVars("/obj/item/seeds/banana").potency ?? 10);
    makeSlippery(a, Math.min(potency * 1.6, 140));
    return;
  }
  // material/bananium on_applied(): anything made of it
  const mats = (a as Atom & { materials?: Record<string, number> }).materials;
  const amount = mats ? Number(mats[BANANIUM] ?? mats.bananium ?? 0) : 0;
  if (amount > 0) makeSlippery(a, Math.min(amount / 10, 80));
});

/** clown PDA AfterSlip(): honk charges for the clown cartridge, unless it's the owner falling over */
function clownPdaAfterSlip(pda: Atom, m: Mob) {
  const p = pda as Atom & { owner?: string | null; cartridge?: { isType(t: string): boolean; charges?: number } | null };
  if (!(m instanceof Human) || m.realName === p.owner) return;
  const cart = p.cartridge;
  if (cart?.isType("/obj/item/cartridge/virus/clown") && (cart.charges ?? 0) < 5) cart.charges = (cart.charges ?? 0) + 1;
}
