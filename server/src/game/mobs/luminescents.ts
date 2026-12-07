// Luminescents, from species_types/jellypeople.dm and the extract activate() procs in xenobiology.dm. A jellyperson
// branch that glows, can take a slime extract into their body and pulse it for a minor or major effect, with a
// cooldown that depends on what it did.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Intent } from "../../engine/mob";
import { Human, Carbon } from "./human";
import { SimpleAnimal } from "./simple";
import { Slime } from "./slime";
import { addSpecies, getSpecies, speciesBase, type Species } from "./species";
import { SlimeExtract } from "../research/xenobiology";
import { spawnAir } from "../reagents/slime_reactions";
import { Reagents } from "../reagents/holder";
import { cloud } from "../reagents/special";
import { FoamSpread } from "../effects/foam";
import { empulse, explosion } from "../explosion";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { forceContractDisease, makeDisease } from "../disease/disease";
import { pick } from "../util";

export const LUMINESCENT_DEFAULT_GLOW = 2;
const MINOR = 1;
const MAJOR = 2;
const SLIME_ICONS = "icons/mob/actions/actions_slime";

interface Lum {
  glow: number;
  extract: SlimeExtract | null;
  cooldown: number;
  /** adamantine's hardened skin */
  armor: number;
}
const lums = new WeakMap<Human, Lum>();
function lum(h: Human): Lum {
  let l = lums.get(h);
  if (!l) lums.set(h, (l = { glow: LUMINESCENT_DEFAULT_GLOW, extract: null, cooldown: -1, armor: 0 }));
  return l;
}
export const luminescentOf = (h: Human) => lums.get(h) ?? null;

/** update_glow(): shine in your own colour */
export function updateGlow(h: Human, intensity?: number) {
  const l = lum(h);
  if (intensity) l.glow = intensity;
  h.lightRange = l.glow;
  h.lightPower = l.glow;
  h.lightColor = h.mutantColor ?? "#00ff90";
}

/** put_in_active_hand(), or the floor */
function spit(h: Human, path: string, vars?: Record<string, unknown>): Item {
  const o = world.spawn<Item>(path, h.getTurf(), vars);
  if (!h.putInActiveHand(o)) o.forceMove(h.getTurf());
  h.playSound("sound/effects/splat.ogg", 50, true);
  h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(o.name)}!</span>`, `<span class='notice'>You spit out ${e(o.name)}!</span>`);
  return o;
}
function setSpeciesFromExtract(h: Human, id: string) {
  h.setSpecies(id);
}
const turfOf = (h: Human) => h.getTurf() as Turf | null;
const addReagent = (h: Human, path: string, amount: number) => h.reagents?.add(path, amount);
const GOLD_POOL: { hostile: string[]; friendly: string[] } = { hostile: [], friendly: [] };
/** create_random_mob(): the gold core spawn lists */
function randomMob(t: Turf, friendly: boolean): SimpleAnimal | null {
  if (!GOLD_POOL.hostile.length) {
    for (const p of subtypesOf("/mob/living/simple_animal")) {
      const g = Number(resolvedVars(p).goldCoreSpawnable ?? 0);
      if (g === 1) GOLD_POOL.hostile.push(p);
      else if (g === 2) GOLD_POOL.friendly.push(p);
    }
  }
  const path = pick(friendly ? GOLD_POOL.friendly : GOLD_POOL.hostile);
  return path ? world.spawn<SimpleAnimal>(path, t) : null;
}
const RAINBOW = ["FFFFFF", "7F7F7F", "7FFF7F", "7F7FFF", "FF7F7F", "7FFFFF", "FF7FFF", "FFFF7F"];
const bluespaceAnchors = new WeakMap<SlimeExtract, Turf>();

/** activate(): returns the cooldown in deciseconds */
type Activation = (h: Human, x: SlimeExtract, kind: number) => Promise<number> | number;
const ACTIVATIONS: Record<string, Activation> = {
  grey: async (h, _x, k) => {
    if (k === MINOR) {
      const cube = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/monkeycube", h.getTurf());
      if (!h.putInActiveHand(cube)) cube.forceMove(h.getTurf());
      h.playSound("sound/effects/splat.ogg", 50, true);
      h.toChat("<span class='notice'>You spit out a monkey cube.</span>");
      return 120;
    }
    h.toChat(`<span class='notice'>Your ${e(_x.name)} starts pulsing...</span>`);
    if (!(await h.doAfter(40, h))) return 0;
    const s = world.spawn<Slime>("/mob/living/simple_animal/slime", h.getTurf(), { colour: "grey" });
    h.playSound("sound/effects/splat.ogg", 50, true);
    h.toChat(`<span class='notice'>You spit out ${e(s.name)}.</span>`);
    return 350;
  },
  gold: async (h, x, k) => {
    if (k === MINOR) {
      h.visibleMessage(`<span class='warning'>${e(h.name)} starts shaking!</span>`, `<span class='notice'>Your ${e(x.name)} starts pulsing gently...</span>`);
      if (!(await h.doAfter(40, h))) return 0;
      const s = randomMob(turfOf(h)!, true);
      if (!s) return 0;
      if (!s.faction.includes("neutral")) s.faction.push("neutral");
      h.playSound("sound/effects/splat.ogg", 50, true);
      h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(s.name)}!</span>`, `<span class='notice'>You spit out ${e(s.name)}!</span>`);
      return 300;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)} starts shaking violently!</span>`, `<span class='warning'>Your ${e(x.name)} starts pulsing violently...</span>`);
    if (!(await h.doAfter(50, h))) return 0;
    const s = randomMob(turfOf(h)!, false);
    if (!s) return 0;
    s.faction.push(h.intent !== Intent.Harm ? "neutral" : "slime");
    h.playSound("sound/effects/splat.ogg", 50, true);
    h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(s.name)}!</span>`, `<span class='warning'>You spit out ${e(s.name)}!</span>`);
    return 600;
  },
  silver: (h, _x, k) => {
    const pool = k === MINOR
      ? subtypesOf("/obj/item/reagent_containers/food/snacks").filter((p) => resolvedVars(p).icon && !/\/(snacks|store|customizable)$/.test(p))
      : subtypesOf("/obj/item/reagent_containers/food/drinks").filter((p) => resolvedVars(p).icon && !/\/drinks$/.test(p));
    spit(h, pick(pool));
    return 200;
  },
  metal: (h, _x, k) => {
    spit(h, k === MINOR ? "/obj/item/stack/sheet/glass" : "/obj/item/stack/sheet/metal", { amount: 5 });
    return k === MINOR ? 150 : 200;
  },
  purple: (h, x, k) => {
    if (k === MINOR) {
      h.nutrition += 50;
      h.bloodVolume += 50;
      h.toChat(`<span class='notice'>You activate ${e(x.name)}, and your body is refilled with fresh slime jelly!</span>`);
      return 150;
    }
    h.toChat(`<span class='notice'>You activate ${e(x.name)}, and it releases regenerative chemicals!</span>`);
    addReagent(h, "/datum/reagent/medicine/regen_jelly", 10);
    return 600;
  },
  darkpurple: (h, x, k) => {
    if (k === MINOR) {
      spit(h, "/obj/item/stack/sheet/mineral/plasma", { amount: 1 });
      return 150;
    }
    spawnAir(turfOf(h), "plasma", 20, 293.15);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and a cloud of plasma bursts out of your skin!</span>`);
    return 900;
  },
  orange: (h, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling hot!</span>`);
      addReagent(h, "/datum/reagent/consumable/capsaicin", 10);
      return 150;
    }
    // phosphorus, potassium and sugar: smoke, carrying whatever's in you
    addReagent(h, "/datum/reagent/phosphorus", 5);
    addReagent(h, "/datum/reagent/potassium", 5);
    addReagent(h, "/datum/reagent/consumable/sugar", 5);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and a cloud of smoke bursts out of your skin!</span>`);
    return 450;
  },
  yellow: async (h, _x, k) => {
    if (k === MINOR) {
      if (lum(h).glow !== LUMINESCENT_DEFAULT_GLOW) {
        h.toChat("<span class='warning'>Your glow is already enhanced!</span>");
        return 0;
      }
      updateGlow(h, 5);
      h.addTimer(() => updateGlow(h, LUMINESCENT_DEFAULT_GLOW), 600);
      h.toChat("<span class='notice'>You start glowing brighter.</span>");
      return 0;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts flashing intermittently...</span>`, "<span class='warning'>Your skin starts flashing intermittently...</span>");
    if (!(await h.doAfter(25, h))) return 0;
    empulse(h, 1, 2);
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin flashes!</span>`, "<span class='warning'>Your skin flashes as you emit an electromagnetic pulse!</span>");
    return 600;
  },
  red: (h, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling fast!</span>`);
      addReagent(h, "/datum/reagent/medicine/ephedrine", 5);
      return 450;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin flashes red for a moment...</span>`, "<span class='warning'>Your skin flashes red as you emit rage-inducing pheromones...</span>");
    for (const s of world.mobsInView(h, 7)) if (s instanceof Slime) {
      s.rabid = true;
      s.visibleMessage(`<span class='danger'>The ${e(s.name)} is driven into a frenzy!</span>`);
    }
    return 600;
  },
  blue: (h, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. Your genome feels more stable!</span>`);
      h.adjustCloneLoss(-15);
      addReagent(h, "/datum/reagent/medicine/mutadone", 10);
      addReagent(h, "/datum/reagent/medicine/potass_iodide", 10);
      return 250;
    }
    // A foam spread carrying everything in you
    const t = turfOf(h);
    if (t && h.reagents) new FoamSpread().setUp(20, t, h.reagents).start();
    h.reagents?.clear();
    h.visibleMessage(`<span class='danger'>Foam spews out from ${e(h.name)}'s skin!</span>`, `<span class='warning'>You activate ${e(x.name)}, and foam bursts out of your skin!</span>`);
    return 600;
  },
  darkblue: (h, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling colder!</span>`);
      h.extinguish();
      h.adjustFireStacks(-20);
      addReagent(h, "/datum/reagent/consumable/frostoil", 4);
      addReagent(h, "/datum/reagent/medicine/cryoxadone", 5);
      return 100;
    }
    spawnAir(turfOf(h), "n2", 40, 2.7);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and icy air bursts out of your skin!</span>`);
    return 900;
  },
  pink: (h, _x, k) => {
    if (k === MINOR) {
      if (h.gender !== "male" && h.gender !== "female") {
        h.toChat("<span class='warning'>You can't swap your gender!</span>");
        return 0;
      }
      h.gender = h.gender === "male" ? "female" : "male";
      h.visibleMessage(`<span class='boldnotice'>${e(h.name)} suddenly looks more ${h.gender === "female" ? "feminine" : "masculine"}!</span>`, `<span class='boldwarning'>You suddenly feel more ${h.gender === "female" ? "feminine" : "masculine"}!</span>`);
      h.updateIcon();
      return 100;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts flashing hypnotically...</span>`, "<span class='notice'>Your skin starts forming odd patterns, pacifying creatures around you.</span>");
    for (const c of world.mobsInView(h, 7)) if (c instanceof Carbon && c !== h) c.reagents?.add("/datum/reagent/pax", 2);
    return 600;
  },
  green: async (h, _x, k) => {
    h.toChat(k === MINOR ? "<span class='warning'>You feel yourself reverting to human form...</span>" : "<span class='warning'>You feel yourself radically changing your slime type...</span>");
    if (!(await h.doAfter(120, h))) {
      h.toChat("<span class='notice'>You stop the transformation.</span>");
      return 0;
    }
    h.toChat(k === MINOR ? "<span class='warning'>You feel human again!</span>" : "<span class='warning'>You feel different!</span>");
    setSpeciesFromExtract(h, k === MINOR ? "human" : pick(["slime", "stargazer"]));
    return 0;
  },
  lightpink: (h, _x, k) => {
    spit(h, k === MINOR ? "/obj/item/slimepotion/slime/renaming" : "/obj/item/slimepotion/slime/sentience");
    return k === MINOR ? 150 : 450;
  },
  black: async (h, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='userdanger'>You feel something <i>wrong</i> inside you...</span>");
      forceContractDisease(h, makeDisease("/datum/disease/transformation/slime"), false);
      return 100;
    }
    h.toChat("<span class='warning'>You feel your own light turning dark...</span>");
    if (!(await h.doAfter(120, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}.</span>`);
      return 0;
    }
    h.toChat("<span class='warning'>You feel a longing for darkness.</span>");
    setSpeciesFromExtract(h, "shadow");
    return 0;
  },
  oil: async (h, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='warning'>You vomit slippery oil.</span>");
      h.playSound("sound/effects/splat.ogg", 50, true);
      world.spawn("/obj/effect/decal/cleanable/oil/slippery", h.getTurf());
      return 450;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts pulsing and glowing ominously...</span>`, "<span class='userdanger'>You feel unstable...</span>");
    if (!(await h.doAfter(60, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}, and the feeling passes.</span>`);
      return 0;
    }
    h.toChat("<span class='userdanger'>You explode!</span>");
    const t = turfOf(h);
    if (t) explosion(t, 1, 3, 6);
    h.gib();
    return 0;
  },
  adamantine: async (h, x, k) => {
    const l = lum(h);
    if (k === MINOR) {
      if (l.armor > 0) {
        h.toChat("<span class='warning'>Your skin is already hardened!</span>");
        return 0;
      }
      h.toChat("<span class='notice'>You feel your skin harden and become more resistant.</span>");
      l.armor = 25;
      h.speciesArmorOverride = (h.species.armor ?? 0) + 25;
      h.addTimer(() => {
        l.armor = 0;
        h.speciesArmorOverride = null;
      }, 1200);
      return 450;
    }
    h.toChat("<span class='warning'>You feel your body rapidly crystallizing...</span>");
    if (!(await h.doAfter(120, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}, and your body returns to its slimelike state.</span>`);
      return 0;
    }
    h.toChat("<span class='warning'>You feel solid.</span>");
    setSpeciesFromExtract(h, "adamantine golem");
    return 0;
  },
  bluespace: async (h, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='warning'>You feel your body vibrating...</span>");
      if (!(await h.doAfter(25, h))) return 0;
      h.toChat("<span class='warning'>You teleport!</span>");
      const T = h.getTurf();
      if (T) doTeleport(h, T, { precision: 6, asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
      return 300;
    }
    const anchor = bluespaceAnchors.get(x);
    if (!anchor) {
      h.toChat("<span class='notice'>You feel yourself anchoring to this spot...</span>");
      const t = turfOf(h);
      if (t) bluespaceAnchors.set(x, t);
      return 0;
    }
    bluespaceAnchors.delete(x);
    h.toChat("<span class='notice'>You snap back to your anchor point!</span>");
    doTeleport(h, anchor, { asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
    return 450;
  },
  pyrite: (h, _x, k) => {
    const crayons = subtypesOf("/obj/item/toy/crayon").filter((p) => !p.startsWith("/obj/item/toy/crayon/spraycan"));
    const cans = subtypesOf("/obj/item/toy/crayon/spraycan").filter((p) => p !== "/obj/item/toy/crayon/spraycan");
    spit(h, pick(k === MINOR ? crayons : cans));
    return k === MINOR ? 150 : 250;
  },
  cerulean: (h, x, k) => {
    if (k === MINOR) {
      addReagent(h, "/datum/reagent/medicine/salbutamol", 15);
      h.toChat("<span class='notice'>You feel like you don't need to breathe!</span>");
      return 150;
    }
    const t = turfOf(h);
    if (!t) return 0;
    spawnAir(t, "o2", 11, 293.15);
    spawnAir(t, "n2", 41, 293.15);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and fresh air bursts out of your skin!</span>`);
    return 600;
  },
  sepia: async (h, _x, k) => {
    if (k === MINOR) {
      spit(h, "/obj/item/camera");
      return 150;
    }
    h.toChat("<span class='warning'>You feel time slow down...</span>");
    if (!(await h.doAfter(30, h))) return 0;
    const stop = world.spawn("/obj/effect/timestop", h.getTurf()) as unknown as { immune?: Set<unknown> | unknown[] };
    if (Array.isArray(stop.immune)) stop.immune.push(h);
    else if (stop.immune instanceof Set) stop.immune.add(h);
    return 900;
  },
  rainbow: (h, _x, k) => {
    if (k === MINOR) {
      h.mutantColor = "#" + pick(RAINBOW);
      h.updateIcon();
      updateGlow(h);
      h.toChat("<span class='notice'>You feel different...</span>");
      return 100;
    }
    spit(h, pick(subtypesOf("/obj/item/slime_extract")));
    return 150;
  },
};
/** The extract's colour, from its type */
const colourOf = (x: SlimeExtract) => x.type.replace("/obj/item/slime_extract/", "").split("/")[0];

/** use_extract: pulse it, minor or major */
export async function useExtract(h: Human, kind: number) {
  const l = lum(h);
  const x = l.extract;
  if (!x || world.time <= l.cooldown || h.speciesId !== "lum" || h.stat !== Stat.Conscious) return;
  l.cooldown = world.time + 100;
  const fn = ACTIVATIONS[colourOf(x)];
  if (!fn) {
    h.toChat("<span class='warning'>Nothing happened... This slime extract cannot be activated this way.</span>");
    l.cooldown = world.time;
    return;
  }
  const cd = await fn(h, x, kind);
  l.cooldown = world.time + (cd || 0);
}

/** integrate_extract: swallow the one in your hand, or spit the current one back out */
export function integrateExtract(h: Human) {
  if (h.speciesId !== "lum" || h.stat !== Stat.Conscious) return;
  const l = lum(h);
  if (l.extract) {
    const x = l.extract;
    l.extract = null;
    if (!h.putInActiveHand(x)) x.forceMove(h.getTurf());
    h.toChat(`<span class='notice'>You eject ${e(x.name)}.</span>`);
    return updateActions(h);
  }
  const held = h.held[h.activeHand];
  if (!(held instanceof SlimeExtract)) return h.toChat("<span class='warning'>You need to hold an unused slime extract in your active hand!</span>");
  if (!held.uses) return h.toChat(`<span class='warning'>${e(held.name)} is spent! You cannot integrate it.</span>`);
  if (!h.unequip(held, true)) return;
  held.forceMove(h);
  l.extract = held;
  h.toChat(`<span class='notice'>You consume ${e(held.name)}, and you feel it pulse within you...</span>`);
  updateActions(h);
}

function updateActions(h: Human) {
  const x = lum(h).extract;
  h.removeAction("lum_integrate");
  h.addAction({ id: "lum_integrate", name: x ? "Eject Extract" : "Integrate Extract", icon: SLIME_ICONS, state: x ? "slimeeject" : "slimeconsume", bg: "bg_alien", use: () => integrateExtract(h) });
}

const base: Species = getSpecies("jelly");
addSpecies(speciesBase({
  ...base,
  id: "lum",
  name: "Luminescent",
  sayMod: "says",
  onGain: (h) => {
    base.onGain?.(h);
    lums.delete(h);
    updateGlow(h);
    updateActions(h);
    h.addAction({ id: "lum_minor", name: "Extract Minor Activation", icon: SLIME_ICONS, state: "slimeuse1", bg: "bg_alien", use: () => void useExtract(h, MINOR) });
    h.addAction({ id: "lum_major", name: "Extract Major Activation", icon: SLIME_ICONS, state: "slimeuse2", bg: "bg_alien", use: () => void useExtract(h, MAJOR) });
  },
  onLose: (h) => {
    const l = lums.get(h);
    if (l?.extract) l.extract.forceMove(h.getTurf());
    if (l?.armor) h.speciesArmorOverride = null;
    lums.delete(h);
    h.lightRange = 0;
    for (const id of ["lum_integrate", "lum_minor", "lum_major"]) h.removeAction(id);
    base.onLose?.(h);
  },
}));
