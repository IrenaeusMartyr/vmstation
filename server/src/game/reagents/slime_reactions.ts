// Slime extract reactions, ported from modules/reagents/chemistry/recipes/slime_extracts.dm, and chemical_mob_spawn()
// from modules/reagents/chemistry/recipes.dm. Plasma, blood, water or another reagent dropped into an extract reacts
// once per use; handle_reactions() (reagents/holder.ts) spends the use. The recipes and their result reagents come from
// the typetree (/datum/chemical_reaction/slime/*); this file holds their on_reaction() behaviour. A used-up extract that
// made no chemicals is deleted, except after the delayed reactions, which delete it five and a half seconds later.
import { TimerFlag, deltimer, globalProc, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { SPECIAL_REACTIONS, type Reagents } from "./holder";
import { empulse, explosion } from "../explosion";
import { atmosSpawnAir } from "../atmos/air";
import { Carbon } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Slime } from "../mobs/slime";
import { SlimeExtract } from "../research/xenobiology";
import { DeepFryHolder } from "../kitchen/machines";
import type { Grenade } from "../combat/weapons";
import { OpenTurf } from "../turfs/turfs";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const R = "/datum/chemical_reaction/slime/";
/** HOSTILE_SPAWN and FRIENDLY_SPAWN, the gold_core_spawnable values */
export const HOSTILE_SPAWN = 1;
export const FRIENDLY_SPAWN = 2;
const CARDINALS = [1, 2, 4, 8];

const turfOf = (h: Reagents): Turf | null => h.owner?.getTurf() ?? null;
const extractOf = (h: Reagents) => (h.owner instanceof SlimeExtract ? h.owner : null);
/** new path(get_turf(holder.my_atom), amount) */
function spawnAt(h: Reagents, type: string, amount?: number) {
  const t = turfOf(h);
  if (!t) return null;
  const a = world.spawn(type, t);
  if (amount !== undefined) (a as Atom & { amount?: number }).amount = amount;
  return a;
}
const lastFingerprint = (A: Atom | null) => (A as (Atom & { fingerprintslast?: string | null }) | null)?.fingerprintslast ?? null;

/** atmos_spawn_air() with a single gas */
export function spawnAir(t: Turf | null, gas: string, moles: number, temp: number) {
  if (t instanceof OpenTurf) atmosSpawnAir(t, `${gas}=${moles};TEMP=${temp}`);
}

// ---- chemical_mob_spawn() ----

let meanCritters: string[] | null = null;
let niceCritters: string[] | null = null;
/** create_random_mob(): a random simple animal of the kind a gold core may summon */
export function createRandomMob(spawnLocation: Atom, mobClass = HOSTILE_SPAWN): SimpleAnimal | null {
  if (!meanCritters?.length || !niceCritters?.length) {
    meanCritters = [];
    niceCritters = [];
    for (const T of ["/mob/living/simple_animal", ...subtypesOf("/mob/living/simple_animal")]) {
      const g = Number(resolvedVars(T).goldCoreSpawnable ?? 0);
      if (g === HOSTILE_SPAWN) meanCritters.push(T);
      else if (g === FRIENDLY_SPAWN) niceCritters.push(T);
    }
  }
  const chosen = pick(mobClass === FRIENDLY_SPAWN ? niceCritters : meanCritters);
  return chosen ? world.spawn<SimpleAnimal>(chosen, spawnLocation) : null;
}

/**
 * chemical_mob_spawn(): summons creatures from a reaction, with a flash for everyone who sees it. `mobClass` is
 * HOSTILE_SPAWN or FRIENDLY_SPAWN for a random creature, or a specific mob type when `random` is false.
 */
export function chemicalMobSpawn(holder: Reagents, amountToSpawn: number, reactionName: string, mobClass: number | string = HOSTILE_SPAWN, mobFaction = "chemicalsummon", random = true) {
  const A = holder.owner;
  if (!A) return;
  const T = A.getTurf();
  if (!T) return;
  const where = `${T.area?.name ?? "nowhere"} (${T.x}, ${T.y}, ${T.z})`;
  let carrier: Mob | null = null;
  for (let l: Atom | null = A; l && !carrier; l = l.loc) if (l.isType("/mob")) carrier = l as Mob;
  const lastkey = lastFingerprint(A);
  messageAdmins(`A ${escapeHtml(reactionName)} reaction has occurred in ${escapeHtml(where)}${carrier ? ` - Carried By: ${escapeHtml(carrier.name)}` : ` - Last Fingerprint: ${escapeHtml(lastkey ?? "N/A")}`}`);
  log(LogCategory.Game, `${reactionName} chemical mob spawn reaction occuring at ${where} carried by ${carrier?.ckey ?? "*null*"} with last fingerprint ${lastkey ?? "N/A"}`);
  world.playSound(T, "sound/effects/phasein.ogg", 100, true);
  for (const C of world.mobsInView(T)) if (C instanceof Carbon) C.flashAct();
  for (let i = 1; i <= amountToSpawn; i++) {
    const S = random ? createRandomMob(T, Number(mobClass)) : world.spawn<SimpleAnimal>(String(mobClass), T);
    if (!S) continue;
    if (S instanceof SimpleAnimal && !S.faction.includes(mobFaction)) S.faction.push(mobFaction);
    if (prob(50)) for (let j = 1, n = rand(1, 3); j <= n; j++) S.step(pick(CARDINALS));
  }
}

// ---- the extract's lifetime ----

/** delete_extract(): a used-up extract that made no chemicals goes away */
function deleteExtract(h: Reagents, results: Record<string, number>) {
  const M = extractOf(h);
  if (M && !M.destroyed && M.uses <= 0 && !Object.keys(results).length) M.qdel();
}
/** The extract's qdel_timer: each delayed reaction replaces it, so the extract outlives the newest of them */
const qdelTimers = new WeakMap<SlimeExtract, TimerId | null>();
function deleteLater(h: Reagents) {
  const M = extractOf(h);
  if (!M) return;
  deltimer(qdelTimers.get(M));
  qdelTimers.set(M, M.addTimer(() => deleteExtract(h, {}), 55, TimerFlag.Stoppable));
}
/** addtimer() on the reaction datum: it runs whether or not the extract is still around */
const after = (ds: number, fn: () => void) => globalProc.addTimer(fn, ds);
/** The delayed callbacks check `holder && holder.my_atom` first */
const stillThere = (h: Reagents) => !!h.owner && !h.owner.destroyed;

type Effect = (h: Reagents, createdVolume: number) => void;
interface SlimeReaction {
  fx: Effect;
  /** deletes_extract = FALSE: the reaction deletes the extract itself, later */
  keepsExtract: boolean;
}
const FX: Record<string, SlimeReaction> = {};
const def = (id: string, fx: Effect, keepsExtract = false) => (FX[id] = { fx, keepsExtract });

// Grey
def("slimespawn", (h) => {
  const S = spawnAt(h, "/mob/living/simple_animal/slime");
  S?.visibleMessage("<span class='danger'>Infused with plasma, the core begins to quiver and grow, and a new baby slime emerges from it!</span>");
});
def("slimemonkey", (h) => {
  for (let i = 1; i <= 3; i++) spawnAt(h, "/obj/item/reagent_containers/food/snacks/monkeycube");
});

// Metal
def("slimemetal", (h) => {
  spawnAt(h, "/obj/item/stack/sheet/plasteel", 5);
  spawnAt(h, "/obj/item/stack/sheet/metal", 15);
});
def("slimeglass", (h) => {
  spawnAt(h, "/obj/item/stack/sheet/rglass", 5);
  spawnAt(h, "/obj/item/stack/sheet/glass", 15);
});

// Gold: the creatures arrive five seconds after the extract starts vibrating
function goldSummon(id: string, message: string, amount: number, name: string, mobClass: number | string, faction?: string, random = true) {
  def(
    id,
    (h) => {
      turfOf(h)?.visibleMessage(`<span class='danger'>${message}</span>`);
      after(50, () => chemicalMobSpawn(h, amount, name, mobClass, faction, random));
      deleteLater(h);
    },
    true,
  );
}
goldSummon("slimemobspawn", "The slime extract begins to vibrate violently!", 5, "Gold Slime", HOSTILE_SPAWN);
goldSummon("slimemobspawn/lesser", "The slime extract begins to vibrate violently!", 3, "Lesser Gold Slime", HOSTILE_SPAWN, "neutral");
goldSummon("slimemobspawn/friendly", "The slime extract begins to vibrate adorably!", 1, "Friendly Gold Slime", FRIENDLY_SPAWN, "neutral");
goldSummon("slimemobspawn/spider", "The slime extract begins to vibrate crikey-ingly!", 3, "Traitor Spider Slime", "/mob/living/simple_animal/hostile/poison/giant_spider/nurse/midwife", "neutral", false);

// Silver: random food (or drinks), some of it deep-fried, some of it hopping a few tiles
const FOOD_BLOCKED = [
  "/obj/item/reagent_containers/food/snacks/store/bread",
  "/obj/item/reagent_containers/food/snacks/breadslice",
  "/obj/item/reagent_containers/food/snacks/store/cake",
  "/obj/item/reagent_containers/food/snacks/cakeslice",
  "/obj/item/reagent_containers/food/snacks/store",
  "/obj/item/reagent_containers/food/snacks/pie",
  "/obj/item/reagent_containers/food/snacks/kebab",
  "/obj/item/reagent_containers/food/snacks/pizza",
  "/obj/item/reagent_containers/food/snacks/pizzaslice",
  "/obj/item/reagent_containers/food/snacks/salad",
  "/obj/item/reagent_containers/food/snacks/meat",
  "/obj/item/reagent_containers/food/snacks/meat/slab",
  "/obj/item/reagent_containers/food/snacks/soup",
  "/obj/item/reagent_containers/food/snacks/grown",
  "/obj/item/reagent_containers/food/snacks/grown/mushroom",
  "/obj/item/reagent_containers/food/snacks/deepfryholder",
  "/obj/item/reagent_containers/food/snacks/clothing",
  "/obj/item/reagent_containers/food/snacks/grown/shell",
  "/obj/item/reagent_containers/food/snacks/grown/nettle",
];
/** get_random_food(): any food but the base types and the customisable ones */
export function getRandomFood(): string {
  const custom = "/obj/item/reagent_containers/food/snacks/customizable";
  return pick(subtypesOf("/obj/item/reagent_containers/food/snacks").filter((p) => !FOOD_BLOCKED.includes(p) && p !== custom && !isSubtype(p, custom)));
}
/** get_random_drink() */
export function getRandomDrink(): string {
  const blocked = ["/obj/item/reagent_containers/food/drinks/soda_cans", "/obj/item/reagent_containers/food/drinks/bottle"];
  return pick(subtypesOf("/obj/item/reagent_containers/food/drinks").filter((p) => !blocked.includes(p)));
}
function bork(h: Reagents, getbork: () => string) {
  const T = turfOf(h);
  if (!T) return;
  world.playSound(T, "sound/effects/phasein.ogg", 100, true);
  for (const C of world.mobsInView(T)) if (C instanceof Carbon) C.flashAct();
  for (let i = 1, n = 4 + rand(1, 2); i <= n; i++) {
    let B: Atom = world.spawn(getbork(), T);
    // Fry it!
    if (prob(5) && B instanceof Item) {
      const fried = world.spawn<DeepFryHolder>("/obj/item/reagent_containers/food/snacks/deepfryholder", T);
      fried.takeFrom(B);
      // Sets the name and colour
      fried.fry();
      B = fried;
    }
    if (prob(50)) for (let j = 1, m = rand(1, 3); j <= m; j++) (B as Atom & { step?(d: number): boolean }).step?.(pick(CARDINALS));
  }
}
def("slimebork", (h) => bork(h, getRandomFood));
def("slimebork/drinks", (h) => bork(h, getRandomDrink));

// Blue
def("slimestabilizer", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/stabilizer"));

// Dark blue
def(
  "slimefreeze",
  (h) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract starts to feel extremely cold!</span>");
    after(50, () => {
      if (stillThere(h)) spawnAir(turfOf(h), "n2", 50, 2.7);
    });
    deleteLater(h);
  },
  true,
);
def("slimefireproof", (h) => void spawnAt(h, "/obj/item/slimepotion/fireproof"));

// Orange
def(
  "slimefire",
  (h) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate adorably!</span>");
    after(50, () => {
      if (stillThere(h)) spawnAir(turfOf(h), "plasma", 50, 1000);
    });
    deleteLater(h);
  },
  true,
);

// Yellow
def("slimeoverload", (h) => void empulse(turfOf(h), 3, 7));
def("slimecell", (h) => void spawnAt(h, "/obj/item/stock_parts/cell/high/slime"));
def("slimeglow", (h) => {
  turfOf(h)?.visibleMessage("<span class='danger'>The slime begins to emit a soft light. Squeezing it will cause it to grow brightly.</span>");
  spawnAt(h, "/obj/item/flashlight/slime");
});

// Purple
def("slimepsteroid", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/steroid"));

// Dark purple
def("slimeplasma", (h) => void spawnAt(h, "/obj/item/stack/sheet/mineral/plasma", 3));

// Red
def("slimemutator", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/mutator"));
def("slimebloodlust", (h) => {
  const T = turfOf(h);
  if (!T) return;
  for (const slime of world.mobsInView(T)) {
    if (!(slime instanceof Slime)) continue;
    // Undoes docility, but doesn't make it rabid
    if (slime.docile) {
      slime.visibleMessage(`<span class='danger'>${escapeHtml(slime.name)} forgets its training, becoming wild once again!</span>`);
      slime.docile = false;
      slime.updateName();
      continue;
    }
    slime.rabid = true;
    slime.visibleMessage(`<span class='danger'>The ${escapeHtml(slime.name)} is driven into a frenzy!</span>`);
  }
});
def("slimespeed", (h) => void spawnAt(h, "/obj/item/slimepotion/speed"));

// Pink
def("docility", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/docility"));
def("gender", (h) => void spawnAt(h, "/obj/item/slimepotion/genderchange"));

// Oil
def(
  "slimeexplosion",
  (h) => {
    const T = turfOf(h);
    if (!T) return;
    const lastkey = lastFingerprint(h.owner);
    const where = `${T.area?.name ?? "nowhere"} (${T.x}, ${T.y}, ${T.z})`;
    messageAdmins(`Slime Explosion reaction started at ${escapeHtml(where)}. Last Fingerprint: ${escapeHtml(lastkey ?? "N/A")}`);
    log(LogCategory.Game, `Slime Explosion reaction started at ${where}. Last Fingerprint: ${lastkey ?? "N/A"}.`);
    T.visibleMessage("<span class='danger'>The slime extract begins to vibrate violently !</span>");
    after(50, () => {
      if (stillThere(h)) explosion(turfOf(h), 1, 3, 6);
    });
    deleteLater(h);
  },
  true,
);

// Light pink
def("slimepotion2", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/sentience"));
def("renaming", (h) => {
  const A = h.owner;
  const loc = (A as (Atom & { dropLocation?(): Atom | null }) | null)?.dropLocation?.() ?? A?.getTurf();
  if (loc) world.spawn("/obj/item/slimepotion/slime/renaming", loc);
});

// Adamantine
def("adamantine", (h) => void spawnAt(h, "/obj/item/stack/sheet/mineral/adamantine"));

// Bluespace
def("slimefloor2", (h) => void spawnAt(h, "/obj/item/stack/tile/bluespace", 25));
def("slimecrystal", (h) => {
  const BC = spawnAt(h, "/obj/item/stack/ore/bluespace_crystal");
  BC?.visibleMessage(`<span class='notice'>The ${escapeHtml(BC.name)} appears out of thin air!</span>`);
});
def("slimeradio", (h) => void spawnAt(h, "/obj/item/slimepotion/slime/slimeradio"));

// Cerulean
def("slimepsteroid2", (h) => void spawnAt(h, "/obj/item/slimepotion/enhancer"));
def("slime_territory", (h) => void spawnAt(h, "/obj/item/areaeditor/blueprints/slime"));

// Sepia: time stops five seconds later, and an extract with uses left goes back to whoever last held it
def(
  "slimestop",
  (h) => {
    after(50, () => {
      const extract = h.owner;
      const T = extract?.getTurf();
      if (T) world.spawn("/obj/effect/timestop", T);
      if (extract instanceof SlimeExtract && !extract.destroyed && extract.uses > 0) {
        const lastkey = lastFingerprint(extract);
        const lastheld = lastkey ? ([...world.mobs].find((m) => m.ckey === lastkey) ?? null) : null;
        if (lastheld && !lastheld.putInHands(extract, false)) {
          const LT = lastheld.getTurf();
          if (LT) extract.forceMove(LT);
        }
      }
      deleteExtract(h, {});
    });
  },
  true,
);
def("slimecamera", (h) => {
  spawnAt(h, "/obj/item/camera");
  spawnAt(h, "/obj/item/camera_film");
});
def("slimefloor", (h) => void spawnAt(h, "/obj/item/stack/tile/sepia", 25));

// Pyrite
def("slimepaint", (h) => void spawnAt(h, pick(subtypesOf("/obj/item/paint"))));
def("slimecrayon", (h) => void spawnAt(h, pick(subtypesOf("/obj/item/toy/crayon").filter((p) => p !== "/obj/item/toy/crayon/spraycan" && !isSubtype(p, "/obj/item/toy/crayon/spraycan")))));

// Rainbow
/** A slime clusterbuster, already armed, that goes off a few seconds later; the extract is consumed making it */
function slimeClusterbuster(h: Reagents, type: string, loc: Atom | null, message: string) {
  if (!loc) return;
  const S = world.spawn<Grenade>(type, loc);
  S.visibleMessage(`<span class='danger'>${message}</span>`);
  S.iconState = `${String(resolvedVars(type).iconState ?? S.iconState)}_active`;
  S.active = true;
  S.addTimer(() => S.detonate(), rand(15, 60));
  h.owner?.qdel();
}
def("slimeRNG", (h, createdVolume) => {
  if (createdVolume >= 5) return slimeClusterbuster(h, "/obj/item/grenade/clusterbuster/slime", turfOf(h), "Infused with plasma, the core begins to expand uncontrollably!");
  const S = spawnAt(h, "/mob/living/simple_animal/slime/random");
  S?.visibleMessage("<span class='danger'>Infused with plasma, the core begins to quiver and grow, and a new baby slime emerges from it!</span>");
});
def("slimebomb", (h) => slimeClusterbuster(h, "/obj/item/grenade/clusterbuster/slime/volatile", h.owner?.loc ?? null, "Infused with slime jelly, the core begins to expand uncontrollably!"));
def("slime_transfer", (h) => void spawnAt(h, "/obj/item/slimepotion/transference"));
def("flight_potion", (h) => void spawnAt(h, "/obj/item/reagent_containers/glass/bottle/potion/flight"));

/**
 * Every slime recipe: its effect, then /datum/chemical_reaction/slime/on_reaction(), which deletes a used-up extract
 * that made no chemicals unless the reaction keeps the extract for a delayed effect.
 */
export function registerSlimeReactions() {
  for (const path of subtypesOf("/datum/chemical_reaction/slime")) {
    const entry = FX[path.slice(R.length)];
    // Only the reagent entries: an empty list() comes through the typetree as {"$new": "/list"}
    const raw = resolvedVars(path).results;
    const results = Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).filter(([k]) => k.startsWith("/datum/reagent"))) as Record<string, number>;
    SPECIAL_REACTIONS.set(path, (h, createdVolume) => {
      entry?.fx(h, createdVolume);
      // The original tallies the literal string "type"
      SSblackbox.recordFeedback(FeedbackType.Tally, "slime_cores_used", 1, "type");
      if (!entry?.keepsExtract) deleteExtract(h, results);
    });
  }
}
