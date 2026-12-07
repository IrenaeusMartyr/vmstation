// Thermite on a floor or wall (datums/components/thermite.dm). It sits there as a powder until something hot touches
// it or a fire hot enough reaches it, then it burns through: enough of it melts the turf away. Diamond walls and the
// indestructible turfs take the powder but don't burn, and reinforced walls need four times as much. Any cleaning
// wipes it off.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Turf } from "../../engine/turf";
import { isLitFlame } from "../items/gear";
import { addHiddenprint } from "../forensics";
import { Floor } from "./turfs";

/** Turfs thermite won't stick to */
const BLACKLIST = ["/turf/open/lava", "/turf/open/space", "/turf/open/water", "/turf/open/chasm"];
/** Turfs it sticks to but can't burn */
const IMMUNE = ["/turf/closed/wall/mineral/diamond", "/turf/closed/indestructible", "/turf/open/indestructible"];
/** Turfs it burns a quarter as well */
const RESISTANT = ["/turf/closed/wall/r_wall"];
/** About what real thermite needs to ignite */
const IGNITION_TEMPERATURE = 1922;

interface Thermite {
  amount: number;
  burnCoeff: number;
  overlay: Overlay;
}

const coated = new WeakMap<Turf, Thermite>();

const inTypecache = (T: Turf, paths: string[]) => paths.some((p) => T.type === p || T.type.startsWith(`${p}/`));

/** AddComponent(/datum/component/thermite, amount): more powder on top of what is there adds to it */
export function addThermite(T: Turf, amount: number): void {
  if (inTypecache(T, BLACKLIST)) {
    return;
  }
  const existing = coated.get(T);
  if (existing) {
    existing.amount += amount * 10;
    return;
  }
  const burnCoeff = inTypecache(T, IMMUNE) ? 0 : inTypecache(T, RESISTANT) ? 0.25 : 1;
  const thermite = { amount: amount * 10, burnCoeff, overlay: { icon: "icons/effects/effects", state: "thermite" } };
  coated.set(T, thermite);
  T.addOverlay(thermite.overlay);
}

/** How much thermite is on a turf, in the component's units (ten per unit of reagent) */
export function thermiteOn(T: Turf): number {
  return coated.get(T)?.amount ?? 0;
}

function removeThermite(T: Turf): void {
  const thermite = coated.get(T);
  if (!thermite) {
    return;
  }
  coated.delete(T);
  T.cutOverlay(thermite.overlay);
}

/** thermite_melt(): it burns away, and with fifty or more behind it the turf melts */
function thermiteMelt(T: Turf, user: Mob | null): void {
  const thermite = coated.get(T)!;
  removeThermite(T);
  const fakefire = world.spawn("/obj/effect/overlay/thermite", T);
  T.playSound("sound/items/welder.ogg", 100, true);
  if (thermite.amount * thermite.burnCoeff >= 50) {
    const melted = T.scrapeAway();
    if (melted instanceof Floor) {
      melted.burnTile();
    }
    if (user) {
      addHiddenprint(melted, user);
    }
  }
  fakefire.addTimer(() => fakefire.qdel(), 100);
}

// clean_react(): it's only loose powder
world.events.on("cleanAct", (A: Atom) => {
  if (A instanceof Turf) {
    removeThermite(A);
  }
});

// attackby_react(): anything hot sets it off
world.events.on("itemUsedOn", (thing: Item, user: Mob, target: Atom) => {
  if (target instanceof Turf && coated.has(target) && isLitFlame(thing)) {
    thermiteMelt(target, user);
  }
});

// flame_react(): so does a hot enough fire
world.events.on("turfFireAct", (T: Turf, exposedTemperature: number) => {
  if (coated.has(T) && exposedTemperature > IGNITION_TEMPERATURE) {
    thermiteMelt(T, null);
  }
});
