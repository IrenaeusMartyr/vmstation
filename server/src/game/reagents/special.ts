// The on_reaction() effects of the chemical reactions: explosions, smoke, foam, flashes, bangs, EMPs, vortexes, fire,
// lightning, temperature changes, and the reactions that make items or mobs (dough, cheese, sheets, soap, corgis...).
// Ported from modules/reagents/chemistry/recipes/pyrotechnics.dm and others.dm,
// modules/food_and_drinks/recipes/food_mixtures.dm, and goonchem_vortex() from modules/reagents/chemistry/recipes.dm.
// Each handler is called by handle_reactions() (reagents/holder.ts) with the whole number of times the reaction ran.
import { dirTo } from "@vmstation/shared";
import { ChemSmokeSpread, SmokeSpread } from "../effects/smoke";
import { FoamSpread, metalFoamSpread, smartFoamSpread } from "../effects/foam";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat } from "../../engine/mob";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Movable } from "../../engine/movable";
import { SPECIAL_REACTIONS, type Reagents } from "./holder";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { dynExplosion, empulse } from "../explosion";
import { log, LogCategory } from "../../log";
import { messageAdminsHtml } from "../announce";
import { pick, prob, rand } from "../util";
import { doSparks } from "../effects/effects";
import { flashLightingFx } from "../items/flash";
import { Hotspot, atmosSpawnAir } from "../atmos/air";
import { OpenTurf } from "../turfs/turfs";
import { teslaZap, TESLA } from "../power/singularity";
import { edgeTarget } from "../effects/edge";
import { chemicalMobSpawn } from "./slime_reactions";
import { Revenant } from "../antag/revenant";
import { isCultist } from "../antag/cult";
import { religion } from "../religion/religion";
import { Bee } from "../botany/bees";
import { fingerprintsLast } from "../forensics";
import { globalProc } from "../../engine/datum";

const RX = "/datum/chemical_reaction/";
const STABILIZING_AGENT = "/datum/reagent/stabilizing_agent";
type Handler = (holder: Reagents, createdVolume: number) => void;

function on(id: string, fn: Handler) {
  SPECIAL_REACTIONS.set(RX + id, fn);
}
const turfOf = (holder: Reagents): Turf | null => holder.owner?.getTurf() ?? null;
const getDist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** get_hearers_in_view() */
const hearers = (range: number, T: Atom) => world.mobsInView(T, range);
/** sleep(): the rest of an on_reaction() that waits a while first */
const sleep = (ms: number, fn: () => void) => globalProc.addTimer(fn, ms);

// ---- shared helpers that other effects also use ----

/** Spread a holder's reagents onto everyone nearby */
export function dose(holder: Reagents, t: Turf, range: number, verb: string) {
  const victims = world.mobsInView(t, range).filter((m): m is Living => m instanceof Living);
  if (!victims.length || holder.total <= 0) return;
  const share = holder.total / (victims.length + 1);
  for (const m of victims) {
    const r = (m as unknown as { reagents?: Reagents }).reagents;
    if (r) holder.transferTo(r, Math.min(share, 10));
    m.toChat(`<span class='warning'>You ${verb}!</span>`);
  }
}

/** smoke_spread/chem: a spreading smoke carrying a copy of the holder's reagents (effects/smoke.ts) */
export function chemSmokeSpread(t: Turf, holder: Reagents, amount: number) {
  new ChemSmokeSpread().setUpChem(holder, Math.max(0, amount), t).start();
}

/** A short-lived visual effect cloud */
export function cloud(t: Turf, range: number, path: string, seconds: number) {
  if (!typeExists(path)) return;
  // Smoke is a real smoke spread, with its own lifetime
  if (path.startsWith("/obj/effect/particle_effect/smoke")) return void new SmokeSpread(path).setUp(range, t).start();
  for (const n of world.turfsInRange(t, range)) {
    if (n.density) continue;
    const e = world.spawn(path, n);
    e.addTimer(() => e.qdel(), seconds * 1000);
  }
}

/**
 * goonchem_vortex(): throws or steps everything loose around a turf away from it (settingType 1) or towards it (0).
 * Things close to a strong vortex are thrown; the rest take a step or two.
 */
export function goonchemVortex(T: Turf, settingType: number, range: number) {
  const r = Math.floor(range);
  for (const n of world.turfsInRange(T, r)) {
    for (const X of [...n.contents]) {
      if (!(X instanceof Movable) || X.anchored) continue;
      if (X.isType("/obj/effect") || X.isType("/mob/camera") || (X instanceof Living && X.stat === Stat.Dead)) continue;
      const distance = getDist(X, T);
      const movingPower = Math.max(range - distance, 1);
      // A powerful vortex close by throws you
      if (movingPower > 2) {
        if (settingType) {
          const throwTarget = edgeTarget(X, dirTo(T.x, T.y, X.x, X.y));
          if (throwTarget) X.throwAt(throwTarget, movingPower, 1, null);
        } else X.throwAt(T, movingPower, 1, null);
      } else if (settingType) {
        // Can happen twice at most
        if (stepAway(X, T) && movingPower > 1) X.addTimer(() => stepAway(X, T), 200);
      } else if (stepTowards(X, T) && movingPower > 1) X.addTimer(() => stepTowards(X, T), 200);
    }
  }
}
function stepAway(X: Movable, from: Atom): boolean {
  const d = dirTo(from.x, from.y, X.x, X.y);
  return d ? X.step(d) : false;
}
function stepTowards(X: Movable, to: Atom): boolean {
  const d = dirTo(X.x, X.y, to.x, to.y);
  return d ? X.step(d) : false;
}

/**
 * /datum/effect_system/reagents_explosion: an explosion of `amount` TNT equivalent. Below one, only sparks and a chance
 * of knocking down whoever stands next to it.
 */
export function reagentsExplosion(amount: number, loca: Atom, flashFact = 0, message = true) {
  const location = loca.isTurf() ? (loca as Turf) : loca.getTurf();
  if (!location) return;
  if (message) location.visibleMessage("<span class='danger'>The solution violently explodes!</span>", "<span class='italics'>You hear an explosion!</span>");
  if (amount < 1) {
    doSparks(2, true, location);
    for (const L of world.mobsInView(location, 1)) {
      if (!(L instanceof Living) || !prob(50 * amount)) continue;
      L.toChat("<span class='danger'>The explosion knocks you down.</span>");
      L.paralyze(rand(20, 100) * 100);
    }
    return;
  }
  dynExplosion(location, amount, flashFact);
}

// ---- pyrotechnics.dm ----

/** strengthdiv and modifier of each explosive reaction. Holy water raises its own strength for good once it's big enough */
const explosionVars = new Map<string, { strengthdiv: number; modifier: number }>();
function explosionVarsOf(path: string) {
  let v = explosionVars.get(path);
  if (!v) {
    const r = resolvedVars(path);
    v = { strengthdiv: Number(r.strengthdiv ?? 10), modifier: Number(r.modifier ?? 0) };
    explosionVars.set(path, v);
  }
  return v;
}

/** /datum/chemical_reaction/reagent_explosion/on_reaction() */
function reagentExplosion(path: string, holder: Reagents, createdVolume: number) {
  const T = turfOf(holder);
  const myAtom = holder.owner;
  if (!T || !myAtom) return;
  const insideMsg = myAtom.isType("/mob") ? ` inside ${escapeHtml(myAtom.name)}` : "";
  const lastkey = fingerprintsLast(myAtom);
  const where = `${T.area?.name ?? "nowhere"} (${T.x}, ${T.y}, ${T.z})`;
  messageAdminsHtml(`Reagent explosion reaction occurred at ${escapeHtml(where)}${insideMsg}. Last Fingerprint: ${lastkey ? escapeHtml(lastkey) : "N/A"}.`);
  log(LogCategory.Game, `Reagent explosion reaction occurred at ${where}. Last Fingerprint: ${lastkey ?? "N/A"}.`);
  const { strengthdiv, modifier } = explosionVarsOf(path);
  reagentsExplosion(modifier + Math.round(createdVolume / strengthdiv), T, 0, true);
  holder.clear();
}

/** Every explosive reaction without its own on_reaction() */
const PLAIN_EXPLOSIONS = ["reagent_explosion", "reagent_explosion/nitroglycerin_explosion", "reagent_explosion/potassium_explosion", "reagent_explosion/nitrous_oxide"];
for (const id of PLAIN_EXPLOSIONS) on(id, (h, v) => reagentExplosion(RX + id, h, v));

on("reagent_explosion/nitroglycerin", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  holder.remove("/datum/reagent/nitroglycerin", createdVolume * 2);
  reagentExplosion(RX + "reagent_explosion/nitroglycerin", holder, createdVolume);
});

on("reagent_explosion/potassium_explosion/holyboom", (holder, createdVolume) => {
  const path = RX + "reagent_explosion/potassium_explosion/holyboom";
  if (createdVolume < 150) return reagentExplosion(path, holder, createdVolume);
  const T = turfOf(holder);
  if (!T) return;
  world.playSound(T, "sound/effects/pray.ogg", 80, false, Math.floor(createdVolume / 48));
  explosionVarsOf(path).strengthdiv = 8;
  for (const R of hearers(7, T)) {
    if (!(R instanceof Revenant)) continue;
    const deity = religion.deity ?? "Christ";
    R.toChat(`<span class='userdanger'>The power of ${escapeHtml(deity)} compels you!</span>`);
    R.stun(2000);
    R.reveal(10000);
    R.adjustHealth(50);
  }
  sleep(2000, () => {
    for (const C of hearers(Math.floor(createdVolume / 48), T)) {
      if (!(C instanceof Carbon) || !isCultist(C)) continue;
      C.toChat("<span class='userdanger'>The divine explosion sears you!</span>");
      C.paralyze(4000);
      C.adjustFireStacks(5);
      C.igniteMob();
    }
    reagentExplosion(path, holder, createdVolume);
  });
});

on("reagent_explosion/blackpowder_explosion", (holder, createdVolume) => {
  sleep(rand(50, 100) * 100, () => reagentExplosion(RX + "reagent_explosion/blackpowder_explosion", holder, createdVolume));
});

on("emp_pulse", (holder, createdVolume) => {
  const location = turfOf(holder);
  // 100 created volume is 4 heavy range and 7 light range, a few tiles smaller than a traitor EMP grenade;
  // 200 is 8 heavy and 14 light, four tiles larger
  empulse(location, Math.floor(createdVolume / 12), Math.floor(createdVolume / 7), true);
  holder.clear();
});

on("beesplosion", (holder, createdVolume) => {
  const myAtom = holder.owner;
  if (!myAtom) return;
  const location = (myAtom as Atom & { dropLocation?(): Atom | null }).dropLocation?.() ?? myAtom.getTurf();
  if (!location) return;
  if (createdVolume < 5) {
    world.playSound(location, "sound/effects/sparks1.ogg", 100, true);
    return;
  }
  world.playSound(location, "sound/creatures/bee.ogg", 100, true);
  const required = resolvedVars(RX + "beesplosion").requiredReagents as Record<string, number>;
  const beeagents = holder.list.map((R) => R.type).filter((p) => !required[p]);
  const beeAmount = Math.floor(createdVolume * 0.2);
  for (let i = 1; i <= beeAmount; i++) {
    const bee = world.spawn<Bee>("/mob/living/simple_animal/hostile/poison/bees/short", location);
    if (beeagents.length) bee.assignReagent(pick(beeagents));
  }
});

/** Chlorine trifluoride and the meth explosions set everything around them on fire, and get very hot */
function hotspotsAround(holder: Reagents) {
  const T = turfOf(holder);
  if (T) for (const turf of world.turfsInRange(T, 1)) world.spawn("/obj/effect/hotspot", turf);
  holder.chemTemp = 1000;
}
on("clf3", (holder) => hotspotsAround(holder));
for (const id of ["reagent_explosion/methsplosion", "reagent_explosion/methsplosion/methboom2"]) {
  on(id, (holder, createdVolume) => {
    hotspotsAround(holder);
    reagentExplosion(RX + id, holder, createdVolume);
  });
}

on("sorium", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  holder.remove("/datum/reagent/sorium", createdVolume * 4);
  const T = turfOf(holder);
  if (T) goonchemVortex(T, 1, Math.max(1, Math.min(6, Math.sqrt(createdVolume * 4))));
});
on("sorium_vortex", (holder, createdVolume) => {
  const T = turfOf(holder);
  if (T) goonchemVortex(T, 1, Math.max(1, Math.min(6, Math.sqrt(createdVolume))));
});
on("liquid_dark_matter", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  holder.remove("/datum/reagent/liquid_dark_matter", createdVolume * 3);
  const T = turfOf(holder);
  if (T) goonchemVortex(T, 0, Math.max(1, Math.min(6, Math.sqrt(createdVolume * 3))));
});
on("ldm_vortex", (holder, createdVolume) => {
  const T = turfOf(holder);
  if (T) goonchemVortex(T, 0, Math.max(1, Math.min(6, Math.sqrt(createdVolume / 2))));
});

/** Flash powder: sparks, a flash of light, and everyone who sees it is stunned, close ones knocked down */
function flashPowder(holder: Reagents, range: number) {
  const location = turfOf(holder);
  if (!location) return;
  doSparks(2, true, location);
  if (holder.owner) flashLightingFx(holder.owner, range + 2);
  for (const C of hearers(range, location)) {
    if (!(C instanceof Carbon) || !C.flashAct()) continue;
    if (getDist(C, location) < 4) C.paralyze(6000);
    else C.stun(10000);
  }
}
on("flash_powder", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  flashPowder(holder, createdVolume / 3);
  holder.remove("/datum/reagent/flash_powder", createdVolume * 3);
});
on("flash_powder_flash", (holder, createdVolume) => flashPowder(holder, createdVolume / 10));

/** Smoke powder: a chemical smoke carrying the rest of the mix */
function smokePowder(holder: Reagents, smokeRadius: number) {
  const location = turfOf(holder);
  if (!location) return;
  const S = new ChemSmokeSpread();
  S.attach(location);
  world.playSound(location, "sound/effects/smoke.ogg", 50, true, -3);
  S.setUpChem(holder, smokeRadius, location, false);
  S.start();
  if (holder.owner) holder.clear();
}
on("smoke_powder", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  holder.remove("/datum/reagent/smoke_powder", createdVolume * 3);
  smokePowder(holder, Math.round(Math.sqrt(createdVolume * 1.5)));
});
on("smoke_powder_smoke", (holder, createdVolume) => smokePowder(holder, Math.round(Math.sqrt(createdVolume / 2))));

/** Sonic powder: a bang that deafens and stuns those who hear it */
function sonicPowder(holder: Reagents, range: number) {
  const location = turfOf(holder);
  if (!location) return;
  world.playSound(location, "sound/effects/bang.ogg", 25, true);
  for (const C of hearers(range, location)) if (C instanceof Carbon) C.soundbangAct(1, 100, rand(0, 5));
}
on("sonic_powder", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  holder.remove("/datum/reagent/sonic_powder", createdVolume * 3);
  sonicPowder(holder, createdVolume / 3);
});
on("sonic_powder_deafen", (holder, createdVolume) => sonicPowder(holder, createdVolume / 10));

on("phlogiston", (holder, createdVolume) => {
  if (holder.has(STABILIZING_AGENT)) return;
  const T = turfOf(holder);
  if (T instanceof OpenTurf) atmosSpawnAir(T, `plasma=${createdVolume};TEMP=1000`);
  holder.clear();
});

on("cryostylane", (holder) => {
  holder.chemTemp = 20;
});
on("cryostylane_oxygen", (holder, createdVolume) => {
  holder.chemTemp = Math.max(holder.chemTemp - 10 * createdVolume, 0);
});
on("pyrosium_oxygen", (holder, createdVolume) => {
  holder.chemTemp += 10 * createdVolume;
});
on("pyrosium", (holder) => {
  holder.chemTemp = 20;
});

/**
 * Teslium destabilisation: up to three lightning bolts, then a (powerless) explosion. 100 units zap three times, with
 * powers of 2000, 5000 and 12000; a tesla revolver has a power of 10000 for comparison. Ten units are needed for any
 * lightning, forty for a second bolt and seventy-five for a third.
 */
const TESLIUM_FLAGS = TESLA.MOB_DAMAGE | TESLA.OBJ_DAMAGE | TESLA.MOB_STUN;
for (const id of ["reagent_explosion/teslium_lightning", "reagent_explosion/teslium_lightning/heat"]) {
  on(id, (holder, createdVolume) => {
    const T1 = createdVolume * 20;
    const T2 = createdVolume * 50;
    const T3 = createdVolume * 120;
    const zap = (power: number) => {
      const A = holder.owner;
      if (!A || A.destroyed) return;
      teslaZap(A, 7, power, TESLIUM_FLAGS);
      A.playSound("sound/machines/defib_zap.ogg", 50, true);
    };
    const steps: [number, number][] = [];
    if (createdVolume >= 75) steps.push([T1, 15]);
    if (createdVolume >= 40) steps.push([T2, 15]);
    if (createdVolume >= 10) steps.push([T3, 0]);
    let delay = 500;
    for (const [power, after] of steps) {
      sleep(delay, () => zap(power));
      delay += after;
    }
    sleep(delay, () => reagentExplosion(RX + id, holder, createdVolume));
  });
}

// ---- others.dm ----

/** The reactions that turn into a number of items, one for each time they ran */
const MAKES_ITEMS: [string, string][] = [
  ["plasmasolidification", "/obj/item/stack/sheet/mineral/plasma"],
  ["goldsolidification", "/obj/item/stack/sheet/mineral/gold"],
  ["soapification", "/obj/item/soap/homemade"],
  ["candlefication", "/obj/item/candle"],
  ["meatification", "/obj/item/reagent_containers/food/snacks/meat/slab/meatproduct"],
  ["plastic_polymers", "/obj/item/stack/sheet/plastic"],
  // food_mixtures.dm
  ["tofu", "/obj/item/reagent_containers/food/snacks/tofu"],
  ["chocolate_bar", "/obj/item/reagent_containers/food/snacks/chocolatebar"],
  ["chocolate_bar2", "/obj/item/reagent_containers/food/snacks/chocolatebar"],
  ["cheesewheel", "/obj/item/reagent_containers/food/snacks/store/cheesewheel"],
  ["synthmeat", "/obj/item/reagent_containers/food/snacks/meat/slab/synthmeat"],
  ["dough", "/obj/item/reagent_containers/food/snacks/dough"],
  ["cakebatter", "/obj/item/reagent_containers/food/snacks/cakebatter"],
  ["cakebatter/vegan", "/obj/item/reagent_containers/food/snacks/cakebatter"],
  // Ash and water make soap too (tgstation PR #27761, the dwarfs' soap)
  ["soapification/two", "/obj/item/soap/homemade"],
];
for (const [id, item] of MAKES_ITEMS) {
  on(id, (holder, createdVolume) => {
    const location = turfOf(holder);
    if (!location) return;
    for (let i = 1; i <= createdVolume; i++) world.spawn(item, location);
  });
}

/** Imitation carp meat and rice bowls replace their container with the food */
for (const [id, item] of [
  ["imitationcarpmeat", "/obj/item/reagent_containers/food/snacks/carpmeat/imitation"],
  ["ricebowl", "/obj/item/reagent_containers/food/snacks/salad/ricebowl"],
]) {
  on(id, (holder) => {
    const location = turfOf(holder);
    if (!location) return;
    world.spawn(item, location);
    if (holder.owner) holder.owner.qdel();
  });
}

on("foam", (holder, createdVolume) => {
  const location = turfOf(holder);
  if (!location) return;
  for (const M of world.mobsInView(location, 5)) M.toChat("<span class='danger'>The solution spews out foam!</span>");
  new FoamSpread().setUp(createdVolume * 2, location, holder).start();
  holder.clear();
});
on("metalfoam", (holder, createdVolume) => {
  const location = turfOf(holder);
  if (!location) return;
  for (const M of world.mobsInView(location, 5)) M.toChat("<span class='danger'>The solution spews out a metallic foam!</span>");
  metalFoamSpread().setUp(createdVolume * 5, location, holder, 1).start();
  holder.clear();
});
on("smart_foam", (holder, createdVolume) => {
  const location = turfOf(holder);
  if (!location) return;
  location.visibleMessage("<span class='danger'>The solution spews out metallic foam!</span>");
  smartFoamSpread().setUp(createdVolume * 5, location, holder, 1).start();
  holder.clear();
});
on("ironfoam", (holder, createdVolume) => {
  const location = turfOf(holder);
  if (!location) return;
  for (const M of world.mobsInView(location, 5)) M.toChat("<span class='danger'>The solution spews out a metallic foam!</span>");
  metalFoamSpread().setUp(createdVolume * 5, location, holder, 2).start();
  holder.clear();
});

on("life", (holder, createdVolume) => chemicalMobSpawn(holder, rand(1, Math.round(createdVolume)), "Life (hostile)", 1));
on("life_friendly", (holder, createdVolume) => chemicalMobSpawn(holder, rand(1, Math.round(createdVolume)), "Life (friendly)", 2));

on("corgium", (holder, createdVolume) => {
  const location = turfOf(holder);
  if (!location) return;
  for (let i = rand(1, createdVolume); i <= createdVolume; i++) world.spawn("/mob/living/simple_animal/pet/dog/corgi", location);
});

void Hotspot;
