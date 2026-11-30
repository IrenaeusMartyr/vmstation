// Slime extract reactions, ported from reagents/chemistry/recipes/slime_extracts.dm. Drop plasma, blood or
// water into an extract and it reacts once per use. The recipes and their result reagents come from the
// typetree (/datum/chemical_reaction/slime/*); this file is their on_reaction behaviour.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { escapeHtml } from "../../engine/atom";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { SPECIAL_REACTIONS, type Reagents, type Reaction } from "./holder";
import { explosion } from "../explosion";
import { airOf, airUpdate } from "../atmos/air";
import { GasMixture } from "../atmos/gas";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Slime } from "../mobs/slime";
import { SlimeExtract } from "../research/xenobiology";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

const R = "/datum/chemical_reaction/slime/";
const turfOf = (h: Reagents): Turf | null => h.owner?.getTurf() ?? null;
const spawnAt = (h: Reagents, type: string, amount?: number) => {
  const t = turfOf(h);
  if (!t) return null;
  const a = world.spawn(type, t);
  if (amount !== undefined) (a as Atom & { amount?: number }).amount = amount;
  return a;
};
const extractOf = (h: Reagents) => (h.owner instanceof SlimeExtract ? h.owner : null);

/** delete_extract(): a used-up extract that made no chemicals goes away */
function deleteExtract(h: Reagents, rx: Reaction) {
  const x = extractOf(h);
  if (x && x.uses <= 0 && !Object.keys(rx.results).length) x.qdel();
}
/** reactions with deletes_extract = FALSE clean up 5.5 seconds later instead */
function deleteLater(h: Reagents, rx: Reaction) {
  const x = extractOf(h);
  x?.addTimer(() => deleteExtract(h, rx), 55);
}

/** chemical_mob_spawn(): gold extracts summon creatures */
let hostile: string[] | null = null, friendly: string[] | null = null;
export function chemicalMobSpawn(h: Reagents, amount: number, reactionName: string, mobClass: 1 | 2 | string, faction = "chemicalsummon") {
  const t = turfOf(h);
  if (!t) return;
  if (!hostile || !friendly) {
    hostile = [];
    friendly = [];
    for (const p of subtypesOf("/mob/living/simple_animal")) {
      const g = Number(resolvedVars(p).goldCoreSpawnable ?? 0);
      if (g === 1) hostile.push(p);
      else if (g === 2) friendly.push(p);
    }
  }
  log(LogCategory.Game, `${reactionName} chemical mob spawn reaction occuring at ${t.x},${t.y},${t.z}`);
  t.playSound("sound/effects/phasein.ogg", 100, true);
  for (const m of world.mobsInView(t, 7)) if (m instanceof Carbon) (m as Carbon & { flashAct?(): void }).flashAct?.();
  for (let i = 0; i < amount; i++) {
    const type = typeof mobClass === "string" ? mobClass : pick(mobClass === 2 ? friendly : hostile);
    if (!type) continue;
    const s = world.spawn<SimpleAnimal>(type, t);
    if (s instanceof SimpleAnimal && !s.faction.includes(faction)) s.faction.push(faction);
    if (prob(50)) for (let j = rand(1, 3); j > 0; j--) s.step(pick([1, 2, 4, 8]));
  }
}

/** atmos_spawn_air(): dump gas on the turf */
export function spawnAir(t: Turf | null, gas: string, moles: number, temp: number) {
  const air = airOf(t);
  if (!t || !air) return;
  const g = new GasMixture();
  g.set(gas, moles);
  g.temperature = temp;
  air.merge(g);
  airUpdate(t);
}

type Effect = (h: Reagents, rx: Reaction, created: number) => void | "keep";
const FX: Record<string, Effect> = {
  // grey
  slimespawn: (h) => {
    const s = spawnAt(h, "/mob/living/simple_animal/slime");
    s?.visibleMessage("<span class='danger'>Infused with plasma, the core begins to quiver and grow, and a new baby slime emerges from it!</span>");
  },
  slimemonkey: (h) => { for (let i = 0; i < 3; i++) spawnAt(h, "/obj/item/reagent_containers/food/snacks/monkeycube"); },
  // metal
  slimemetal: (h) => { spawnAt(h, "/obj/item/stack/sheet/plasteel", 5); spawnAt(h, "/obj/item/stack/sheet/metal", 15); },
  slimeglass: (h) => { spawnAt(h, "/obj/item/stack/sheet/rglass", 5); spawnAt(h, "/obj/item/stack/sheet/glass", 15); },
  // gold: summons after 5 seconds
  slimemobspawn: (h, rx) => {
    const x = extractOf(h);
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate violently!</span>");
    x?.addTimer(() => chemicalMobSpawn(h, 5, "Gold Slime", 1), 50);
    deleteLater(h, rx);
    return "keep";
  },
  "slimemobspawn/lesser": (h, rx) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate violently!</span>");
    extractOf(h)?.addTimer(() => chemicalMobSpawn(h, 3, "Lesser Gold Slime", 1, "neutral"), 50);
    deleteLater(h, rx);
    return "keep";
  },
  "slimemobspawn/friendly": (h, rx) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate adorably!</span>");
    extractOf(h)?.addTimer(() => chemicalMobSpawn(h, 1, "Friendly Gold Slime", 2, "neutral"), 50);
    deleteLater(h, rx);
    return "keep";
  },
  "slimemobspawn/spider": (h, rx) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate crikey-ingly!</span>");
    extractOf(h)?.addTimer(() => chemicalMobSpawn(h, 3, "Traitor Spider Slime", "/mob/living/simple_animal/hostile/poison/giant_spider/nurse/midwife", "neutral"), 50);
    deleteLater(h, rx);
    return "keep";
  },
  // silver: random food or drinks
  slimebork: (h) => bork(h, "/obj/item/reagent_containers/food/snacks"),
  "slimebork/drinks": (h) => bork(h, "/obj/item/reagent_containers/food/drinks"),
  // blue
  slimestabilizer: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/stabilizer"),
  // dark blue
  slimefreeze: (h, rx) => {
    const t = turfOf(h);
    t?.visibleMessage("<span class='danger'>The slime extract starts to feel extremely cold!</span>");
    extractOf(h)?.addTimer(() => spawnAir(turfOf(h), "n2", 50, 2.7), 50);
    deleteLater(h, rx);
    return "keep";
  },
  slimefireproof: (h) => void spawnAt(h, "/obj/item/slimepotion/fireproof"),
  // orange
  slimefire: (h, rx) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime extract begins to vibrate adorably!</span>");
    extractOf(h)?.addTimer(() => spawnAir(turfOf(h), "plasma", 50, 1000), 50);
    deleteLater(h, rx);
    return "keep";
  },
  // yellow
  slimeoverload: (h) => {
    const t = turfOf(h);
    if (!t) return;
    for (const n of world.turfsInRange(t, 7)) for (const c of n.contents) c.empAct(Math.hypot(n.x - t.x, n.y - t.y) <= 3 ? 1 : 2);
    t.playSound("sound/effects/empulse.ogg", 80, true);
  },
  slimecell: (h) => void spawnAt(h, "/obj/item/stock_parts/cell/high/slime"),
  slimeglow: (h) => {
    turfOf(h)?.visibleMessage("<span class='danger'>The slime begins to emit a soft light. Squeezing it will cause it to grow brightly.</span>");
    spawnAt(h, "/obj/item/flashlight/slime");
  },
  // purple
  slimepsteroid: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/steroid"),
  // dark purple
  slimeplasma: (h) => void spawnAt(h, "/obj/item/stack/sheet/mineral/plasma", 3),
  // red
  slimemutator: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/mutator"),
  slimebloodlust: (h) => {
    const t = turfOf(h);
    if (!t) return;
    for (const s of world.mobsInView(t, 7)) {
      if (!(s instanceof Slime)) continue;
      if (s.docile) {
        s.visibleMessage(`<span class='danger'>${escapeHtml(s.name)} forgets its training, becoming wild once again!</span>`);
        s.docile = false;
        s.updateName();
        continue;
      }
      s.rabid = true;
      s.visibleMessage(`<span class='danger'>The ${escapeHtml(s.name)} is driven into a frenzy!</span>`);
    }
  },
  slimespeed: (h) => void spawnAt(h, "/obj/item/slimepotion/speed"),
  // pink
  docility: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/docility"),
  gender: (h) => void spawnAt(h, "/obj/item/slimepotion/genderchange"),
  // oil
  slimeexplosion: (h, rx) => {
    const t = turfOf(h);
    if (!t) return;
    log(LogCategory.Admin, `Slime Explosion reaction started at ${t.area.name} (${t.x},${t.y},${t.z}).`);
    t.visibleMessage("<span class='danger'>The slime extract begins to vibrate violently !</span>");
    extractOf(h)?.addTimer(() => explosion(turfOf(h), 1, 3, 6), 50);
    deleteLater(h, rx);
    return "keep";
  },
  // light pink
  slimepotion2: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/sentience"),
  renaming: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/renaming"),
  // adamantine
  adamantine: (h) => void spawnAt(h, "/obj/item/stack/sheet/mineral/adamantine"),
  // bluespace
  slimefloor2: (h) => void spawnAt(h, "/obj/item/stack/tile/bluespace", 25),
  slimecrystal: (h) => {
    const bc = spawnAt(h, "/obj/item/stack/ore/bluespace_crystal");
    bc?.visibleMessage(`<span class='notice'>The ${escapeHtml(bc.name)} appears out of thin air!</span>`);
  },
  slimeradio: (h) => void spawnAt(h, "/obj/item/slimepotion/slime/slimeradio"),
  // cerulean
  slimepsteroid2: (h) => void spawnAt(h, "/obj/item/slimepotion/enhancer"),
  slime_territory: (h) => void spawnAt(h, "/obj/item/areaeditor/blueprints/slime"),
  // sepia
  slimestop: (h) => {
    extractOf(h)?.addTimer(() => {
      const t = turfOf(h);
      if (t) spawnAt(h, "/obj/effect/timestop");
    }, 50);
  },
  slimecamera: (h) => { spawnAt(h, "/obj/item/camera"); spawnAt(h, "/obj/item/camera_film"); },
  slimefloor: (h) => void spawnAt(h, "/obj/item/stack/tile/sepia", 25),
  // pyrite
  slimepaint: (h) => {
    const paints = subtypesOf("/obj/item/paint").filter((p) => p !== "/obj/item/paint");
    if (paints.length) spawnAt(h, pick(paints));
  },
  slimecrayon: (h) => {
    const crayons = subtypesOf("/obj/item/toy/crayon").filter((p) => p !== "/obj/item/toy/crayon" && !isSubtype(p, "/obj/item/toy/crayon/spraycan"));
    if (crayons.length) spawnAt(h, pick(crayons));
  },
  // rainbow
  slimeRNG: (h, _rx, created) => {
    if (created >= 5) {
      const g = spawnAt(h, "/obj/item/grenade/clusterbuster/slime") as (Atom & { prime?(): void }) | null;
      g?.visibleMessage("<span class='danger'>Infused with plasma, the core begins to expand uncontrollably!</span>");
      g?.addTimer(() => g.prime?.(), rand(15, 60));
      h.owner?.qdel();
      return "keep";
    }
    spawnAt(h, "/mob/living/simple_animal/slime/random")?.visibleMessage("<span class='danger'>Infused with plasma, the core begins to quiver and grow, and a new baby slime emerges from it!</span>");
  },
  slimebomb: (h) => {
    const g = spawnAt(h, "/obj/item/grenade/clusterbuster/slime/volatile") as (Atom & { prime?(): void }) | null;
    g?.visibleMessage("<span class='danger'>Infused with slime jelly, the core begins to expand uncontrollably!</span>");
    g?.addTimer(() => g.prime?.(), rand(15, 60));
    h.owner?.qdel();
    return "keep";
  },
  slime_transfer: (h) => void spawnAt(h, "/obj/item/slimepotion/transference"),
  flight_potion: (h) => void spawnAt(h, "/obj/item/reagent_containers/glass/bottle/potion/flight"),
};

/** slimebork: 4-6 random foods (or drinks), some of them hopping a few tiles */
function bork(h: Reagents, base: string) {
  const t = turfOf(h);
  if (!t) return;
  t.playSound("sound/effects/phasein.ogg", 100, true);
  for (const m of world.mobsInView(t, 7)) if (m instanceof Living) (m as Living & { flashAct?(): void }).flashAct?.();
  const pool = subtypesOf(base).filter((p) => resolvedVars(p).icon && !/\/(snacks|drinks)$/.test(p));
  for (let i = 4 + rand(1, 2); i > 0 && pool.length; i--) {
    const b = world.spawn(pick(pool), t);
    if (prob(50)) for (let j = rand(1, 3); j > 0; j--) (b as Atom & { step?(d: number): boolean }).step?.(pick([1, 2, 4, 8]));
  }
}

// every slime recipe: use up one use (handle_reactions), run the effect, then delete_extract() unless
// the effect keeps the extract around for a delayed reaction
export function registerSlimeReactions() {
  for (const path of subtypesOf("/datum/chemical_reaction/slime")) {
    const fx = FX[path.slice(R.length)];
    const results = (resolvedVars(path).results ?? {}) as Record<string, number>;
    const rx = { path, results } as unknown as Reaction;
    SPECIAL_REACTIONS.set(path, (h, mult) => {
      const x = extractOf(h);
      if (x) {
        x.uses--;
        if (x.uses <= 0) {
          x.visibleMessage(`<span class='notice'>The ${escapeHtml(x.name)}'s power is consumed in the reaction.</span>`);
          x.name = "used slime extract";
          x.desc = "This extract has been used up.";
        }
      }
      if (fx?.(h, rx, mult) !== "keep") deleteExtract(h, rx);
    });
  }
}
