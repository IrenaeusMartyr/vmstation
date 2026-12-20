// Luminescents, from species_types/jellypeople.dm and the extract activate() procs in xenobiology.dm. A jellyperson
// branch that glows, can take a slime extract into their body and pulse it for a minor or major effect, with a
// cooldown that depends on what it did.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Intent } from "../../engine/mob";
import { Human, Carbon } from "./human";
import { SimpleAnimal } from "./simple";
import { Slime } from "./slime";
import { registerSpecies, type Species } from "./species";
import { JellySpecies } from "./jellypeople";
import { InnateAction, ActionCheck } from "../action";
import { globalProc } from "../../engine/datum";
import type { Atom } from "../../engine/atom";
import { SlimeExtract } from "../research/xenobiology";
import { spawnAir } from "../reagents/slime_reactions";


import { FoamSpread } from "../effects/foam";
import { empulse, explosion } from "../explosion";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { forceContractDisease, makeDisease } from "../disease/disease";
import { pick } from "../util";

export const LUMINESCENT_DEFAULT_GLOW = 2;
const MINOR = 1;
const MAJOR = 2;
const SLIME_ICONS = "icons/mob/actions/actions_slime";

/** put_in_active_hand(), or the floor */
function spit(h: Human, path: string, vars?: Record<string, unknown>): Item {
  const o = world.spawn<Item>(path, h.getTurf(), vars);
  if (!h.putInActiveHand(o)) o.forceMove(h.getTurf());
  h.playSound("sound/effects/splat.ogg", 50, true);
  h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(o.name)}!</span>`, `<span class='notice'>You spit out ${e(o.name)}!</span>`);
  return o;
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

/** activate(): returns the cooldown in milliseconds */
type Activation = (h: Human, sp: LuminescentSpecies, x: SlimeExtract, kind: number) => Promise<number> | number;
const ACTIVATIONS: Record<string, Activation> = {
  grey: async (h, _sp, _x, k) => {
    if (k === MINOR) {
      const cube = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/monkeycube", h.getTurf());
      if (!h.putInActiveHand(cube)) cube.forceMove(h.getTurf());
      h.playSound("sound/effects/splat.ogg", 50, true);
      h.toChat("<span class='notice'>You spit out a monkey cube.</span>");
      return 12000;
    }
    h.toChat(`<span class='notice'>Your ${e(_x.name)} starts pulsing...</span>`);
    if (!(await h.doAfter(4000, h))) return 0;
    const s = world.spawn<Slime>("/mob/living/simple_animal/slime", h.getTurf(), { colour: "grey" });
    h.playSound("sound/effects/splat.ogg", 50, true);
    h.toChat(`<span class='notice'>You spit out ${e(s.name)}.</span>`);
    return 35000;
  },
  gold: async (h, _sp, x, k) => {
    if (k === MINOR) {
      h.visibleMessage(`<span class='warning'>${e(h.name)} starts shaking!</span>`, `<span class='notice'>Your ${e(x.name)} starts pulsing gently...</span>`);
      if (!(await h.doAfter(4000, h))) return 0;
      const s = randomMob(turfOf(h)!, true);
      if (!s) return 0;
      if (!s.faction.includes("neutral")) s.faction.push("neutral");
      h.playSound("sound/effects/splat.ogg", 50, true);
      h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(s.name)}!</span>`, `<span class='notice'>You spit out ${e(s.name)}!</span>`);
      return 30000;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)} starts shaking violently!</span>`, `<span class='warning'>Your ${e(x.name)} starts pulsing violently...</span>`);
    if (!(await h.doAfter(5000, h))) return 0;
    const s = randomMob(turfOf(h)!, false);
    if (!s) return 0;
    s.faction.push(h.intent !== Intent.Harm ? "neutral" : "slime");
    h.playSound("sound/effects/splat.ogg", 50, true);
    h.visibleMessage(`<span class='warning'>${e(h.name)} spits out ${e(s.name)}!</span>`, `<span class='warning'>You spit out ${e(s.name)}!</span>`);
    return 60000;
  },
  silver: (h, _sp, _x, k) => {
    const pool = k === MINOR
      ? subtypesOf("/obj/item/reagent_containers/food/snacks").filter((p) => resolvedVars(p).icon && !/\/(snacks|store|customizable)$/.test(p))
      : subtypesOf("/obj/item/reagent_containers/food/drinks").filter((p) => resolvedVars(p).icon && !/\/drinks$/.test(p));
    spit(h, pick(pool));
    return 20000;
  },
  metal: (h, _sp, _x, k) => {
    spit(h, k === MINOR ? "/obj/item/stack/sheet/glass" : "/obj/item/stack/sheet/metal", { amount: 5 });
    return k === MINOR ? 150 : 200;
  },
  purple: (h, _sp, x, k) => {
    if (k === MINOR) {
      h.nutrition += 50;
      h.bloodVolume += 50;
      h.toChat(`<span class='notice'>You activate ${e(x.name)}, and your body is refilled with fresh slime jelly!</span>`);
      return 15000;
    }
    h.toChat(`<span class='notice'>You activate ${e(x.name)}, and it releases regenerative chemicals!</span>`);
    addReagent(h, "/datum/reagent/medicine/regen_jelly", 10);
    return 60000;
  },
  darkpurple: (h, _sp, x, k) => {
    if (k === MINOR) {
      spit(h, "/obj/item/stack/sheet/mineral/plasma", { amount: 1 });
      return 15000;
    }
    spawnAir(turfOf(h), "plasma", 20, 293.15);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and a cloud of plasma bursts out of your skin!</span>`);
    return 90000;
  },
  orange: (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling hot!</span>`);
      addReagent(h, "/datum/reagent/consumable/capsaicin", 10);
      return 15000;
    }
    // phosphorus, potassium and sugar: smoke, carrying whatever's in you
    addReagent(h, "/datum/reagent/phosphorus", 5);
    addReagent(h, "/datum/reagent/potassium", 5);
    addReagent(h, "/datum/reagent/consumable/sugar", 5);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and a cloud of smoke bursts out of your skin!</span>`);
    return 45000;
  },
  yellow: async (h, sp, _x, k) => {
    if (k === MINOR) {
      if (sp.glowIntensity !== LUMINESCENT_DEFAULT_GLOW) {
        h.toChat("<span class='warning'>Your glow is already enhanced!</span>");
        return 0;
      }
      sp.updateGlow(h, 5);
      globalProc.addTimer(() => sp.updateGlow(h, LUMINESCENT_DEFAULT_GLOW), 60000);
      h.toChat("<span class='notice'>You start glowing brighter.</span>");
      return 0;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts flashing intermittently...</span>`, "<span class='warning'>Your skin starts flashing intermittently...</span>");
    if (!(await h.doAfter(2500, h))) return 0;
    empulse(h, 1, 2);
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin flashes!</span>`, "<span class='warning'>Your skin flashes as you emit an electromagnetic pulse!</span>");
    return 60000;
  },
  red: (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling fast!</span>`);
      addReagent(h, "/datum/reagent/medicine/ephedrine", 5);
      return 45000;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin flashes red for a moment...</span>`, "<span class='warning'>Your skin flashes red as you emit rage-inducing pheromones...</span>");
    for (const s of world.mobsInView(h, 7)) if (s instanceof Slime) {
      s.rabid = true;
      s.visibleMessage(`<span class='danger'>The ${e(s.name)} is driven into a frenzy!</span>`);
    }
    return 60000;
  },
  blue: (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. Your genome feels more stable!</span>`);
      h.adjustCloneLoss(-15);
      addReagent(h, "/datum/reagent/medicine/mutadone", 10);
      addReagent(h, "/datum/reagent/medicine/potass_iodide", 10);
      return 25000;
    }
    // A foam spread carrying everything in you
    const t = turfOf(h);
    if (t && h.reagents) new FoamSpread().setUp(20, t, h.reagents).start();
    h.reagents?.clear();
    h.visibleMessage(`<span class='danger'>Foam spews out from ${e(h.name)}'s skin!</span>`, `<span class='warning'>You activate ${e(x.name)}, and foam bursts out of your skin!</span>`);
    return 60000;
  },
  darkblue: (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat(`<span class='notice'>You activate ${e(x.name)}. You start feeling colder!</span>`);
      h.extinguish();
      h.adjustFireStacks(-20);
      addReagent(h, "/datum/reagent/consumable/frostoil", 4);
      addReagent(h, "/datum/reagent/medicine/cryoxadone", 5);
      return 10000;
    }
    spawnAir(turfOf(h), "n2", 40, 2.7);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and icy air bursts out of your skin!</span>`);
    return 90000;
  },
  pink: (h, _sp, _x, k) => {
    if (k === MINOR) {
      if (h.gender !== "male" && h.gender !== "female") {
        h.toChat("<span class='warning'>You can't swap your gender!</span>");
        return 0;
      }
      h.gender = h.gender === "male" ? "female" : "male";
      h.visibleMessage(`<span class='boldnotice'>${e(h.name)} suddenly looks more ${h.gender === "female" ? "feminine" : "masculine"}!</span>`, `<span class='boldwarning'>You suddenly feel more ${h.gender === "female" ? "feminine" : "masculine"}!</span>`);
      h.updateIcon();
      return 10000;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts flashing hypnotically...</span>`, "<span class='notice'>Your skin starts forming odd patterns, pacifying creatures around you.</span>");
    for (const c of world.mobsInView(h, 7)) if (c instanceof Carbon && c !== h) c.reagents?.add("/datum/reagent/pax", 2);
    return 60000;
  },
  green: async (h, _sp, _x, k) => {
    h.toChat(k === MINOR ? "<span class='warning'>You feel yourself reverting to human form...</span>" : "<span class='warning'>You feel yourself radically changing your slime type...</span>");
    if (!(await h.doAfter(12000, h))) {
      h.toChat("<span class='notice'>You stop the transformation.</span>");
      return 0;
    }
    h.toChat(k === MINOR ? "<span class='warning'>You feel human again!</span>" : "<span class='warning'>You feel different!</span>");
    h.setSpecies(k === MINOR ? "/datum/species/human" : pick(["/datum/species/jelly/slime", "/datum/species/jelly/stargazer"]));
    return 0;
  },
  lightpink: (h, _sp, _x, k) => {
    spit(h, k === MINOR ? "/obj/item/slimepotion/slime/renaming" : "/obj/item/slimepotion/slime/sentience");
    return k === MINOR ? 150 : 450;
  },
  black: async (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='userdanger'>You feel something <i>wrong</i> inside you...</span>");
      forceContractDisease(h, makeDisease("/datum/disease/transformation/slime"), false);
      return 10000;
    }
    h.toChat("<span class='warning'>You feel your own light turning dark...</span>");
    if (!(await h.doAfter(12000, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}.</span>`);
      return 0;
    }
    h.toChat("<span class='warning'>You feel a longing for darkness.</span>");
    h.setSpecies("/datum/species/shadow");
    return 0;
  },
  oil: async (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='warning'>You vomit slippery oil.</span>");
      h.playSound("sound/effects/splat.ogg", 50, true);
      world.spawn("/obj/effect/decal/cleanable/oil/slippery", h.getTurf());
      return 45000;
    }
    h.visibleMessage(`<span class='warning'>${e(h.name)}'s skin starts pulsing and glowing ominously...</span>`, "<span class='userdanger'>You feel unstable...</span>");
    if (!(await h.doAfter(6000, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}, and the feeling passes.</span>`);
      return 0;
    }
    h.toChat("<span class='userdanger'>You explode!</span>");
    const t = turfOf(h);
    if (t) explosion(t, 1, 3, 6);
    h.gib();
    return 0;
  },
  adamantine: async (h, sp, x, k) => {
    if (k === MINOR) {
      if (sp.armor > 0) {
        h.toChat("<span class='warning'>Your skin is already hardened!</span>");
        return 0;
      }
      h.toChat("<span class='notice'>You feel your skin harden and become more resistant.</span>");
      sp.armor += 25;
      // reset_armor()
      x.addTimer(() => (sp.armor -= 25), 120000);
      return 45000;
    }
    h.toChat("<span class='warning'>You feel your body rapidly crystallizing...</span>");
    if (!(await h.doAfter(12000, h))) {
      h.toChat(`<span class='notice'>You stop feeding ${e(x.name)}, and your body returns to its slimelike state.</span>`);
      return 0;
    }
    h.toChat("<span class='warning'>You feel solid.</span>");
    h.setSpecies("/datum/species/golem/adamantine");
    return 0;
  },
  bluespace: async (h, _sp, x, k) => {
    if (k === MINOR) {
      h.toChat("<span class='warning'>You feel your body vibrating...</span>");
      if (!(await h.doAfter(2500, h))) return 0;
      h.toChat("<span class='warning'>You teleport!</span>");
      const T = h.getTurf();
      if (T) doTeleport(h, T, { precision: 6, asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
      return 30000;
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
    return 45000;
  },
  pyrite: (h, _sp, _x, k) => {
    const crayons = subtypesOf("/obj/item/toy/crayon").filter((p) => !p.startsWith("/obj/item/toy/crayon/spraycan"));
    const cans = subtypesOf("/obj/item/toy/crayon/spraycan").filter((p) => p !== "/obj/item/toy/crayon/spraycan");
    spit(h, pick(k === MINOR ? crayons : cans));
    return k === MINOR ? 150 : 250;
  },
  cerulean: (h, _sp, x, k) => {
    if (k === MINOR) {
      addReagent(h, "/datum/reagent/medicine/salbutamol", 15);
      h.toChat("<span class='notice'>You feel like you don't need to breathe!</span>");
      return 15000;
    }
    const t = turfOf(h);
    if (!t) return 0;
    spawnAir(t, "o2", 11, 293.15);
    spawnAir(t, "n2", 41, 293.15);
    h.toChat(`<span class='warning'>You activate ${e(x.name)}, and fresh air bursts out of your skin!</span>`);
    return 60000;
  },
  sepia: async (h, _sp, _x, k) => {
    if (k === MINOR) {
      spit(h, "/obj/item/camera");
      return 15000;
    }
    h.toChat("<span class='warning'>You feel time slow down...</span>");
    if (!(await h.doAfter(3000, h))) return 0;
    const stop = world.spawn("/obj/effect/timestop", h.getTurf()) as unknown as { immune?: Set<unknown> | unknown[] };
    if (Array.isArray(stop.immune)) stop.immune.push(h);
    else if (stop.immune instanceof Set) stop.immune.add(h);
    return 90000;
  },
  rainbow: (h, sp, _x, k) => {
    if (k === MINOR) {
      h.features.mcolor = pick(RAINBOW);
      h.updateIcon();
      sp.updateGlow(h);
      h.toChat("<span class='notice'>You feel different...</span>");
      return 10000;
    }
    spit(h, pick(subtypesOf("/obj/item/slime_extract")));
    return 15000;
  },
};
/** The extract's colour, from its type */
const colourOf = (x: SlimeExtract) => x.type.replace("/obj/item/slime_extract/", "").split("/")[0];

/** /obj/item/slime_extract/proc/activate(): returns the cooldown in milliseconds */
function activateExtract(x: SlimeExtract, h: Human, sp: LuminescentSpecies, kind: number): Promise<number> | number {
  const fn = ACTIVATIONS[colourOf(x)];
  if (fn) return fn(h, sp, x, kind);
  h.toChat("<span class='warning'>Nothing happened... This slime extract cannot be activated this way.</span>");
  return 0;
}

const isLuminescent = (H: Human | null): H is Human => H instanceof Human && H.species instanceof LuminescentSpecies;

/** /datum/action/innate/integrate_extract */
class IntegrateExtractAction extends InnateAction {
  override name = "Integrate Extract";
  override desc: string | null = "Eat a slime extract to use its properties.";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "slimeconsume";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  constructor(readonly species: LuminescentSpecies) {
    super();
  }
  updateName() {
    if (!this.species.currentExtract) {
      this.name = "Integrate Extract";
      this.desc = "Eat a slime extract to use its properties.";
    } else {
      this.name = "Eject Extract";
      this.desc = "Eject your current slime extract.";
    }
  }
  override updateButtonIcon() {
    this.buttonIconState = this.species.currentExtract ? "slimeeject" : "slimeconsume";
    super.updateButtonIcon();
  }
  override activate() {
    const H = this.owner as Human | null;
    if (!isLuminescent(H)) return;
    const species = this.species;
    if (species.currentExtract) {
      const S = species.currentExtract;
      if (!H.putInActiveHand(S)) S.forceMove(H.dropLocation());
      species.currentExtract = null;
      H.toChat(`<span class='notice'>You eject ${e(S.name)}.</span>`);
      species.updateSlimeActions();
      return;
    }
    const I = H.held[H.activeHand];
    if (!(I instanceof SlimeExtract)) {
      H.toChat("<span class='warning'>You need to hold an unused slime extract in your active hand!</span>");
      return;
    }
    if (!I.uses) {
      H.toChat(`<span class='warning'>${e(I.name)} is spent! You cannot integrate it.</span>`);
      return;
    }
    if (!H.unequip(I, true)) return;
    I.forceMove(H);
    species.currentExtract = I;
    H.toChat(`<span class='notice'>You consume ${e(I.name)}, and you feel it pulse within you...</span>`);
    species.updateSlimeActions();
  }
}

/** /datum/action/innate/use_extract */
class UseExtractAction extends InnateAction {
  override name = "Extract Minor Activation";
  override desc: string | null = "Pulse the slime extract with energized jelly to activate it.";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "slimeuse1";
  override iconIcon = SLIME_ICONS;
  override backgroundIconState = "bg_alien";
  protected activationType = MINOR;
  constructor(readonly species: LuminescentSpecies) {
    super();
  }
  override isAvailable(): boolean {
    if (!super.isAvailable()) return false;
    return !!this.species.currentExtract && world.time > this.species.extractCooldown;
  }
  override activate() {
    void this.pulse();
  }
  /** Activate(), awaited */
  async pulse() {
    const H = this.owner as Human | null;
    if (!isLuminescent(H)) return;
    const species = this.species;
    if (!species.currentExtract) return;
    species.extractCooldown = world.time + 10000;
    const cooldown = await activateExtract(species.currentExtract, H, species, this.activationType);
    species.extractCooldown = world.time + (cooldown || 0);
  }
}

/** /datum/action/innate/use_extract/major */
class UseExtractMajorAction extends UseExtractAction {
  override name = "Extract Major Activation";
  override desc: string | null = "Pulse the slime extract with plasma jelly to activate it.";
  override buttonIconState = "slimeuse2";
  protected override activationType = MAJOR;
}

/** /datum/species/jelly/luminescent: able to consume and use slime extracts, without them decaying */
export class LuminescentSpecies extends JellySpecies {
  glowIntensity = LUMINESCENT_DEFAULT_GLOW;
  private glow: Atom | null = null;
  currentExtract: SlimeExtract | null = null;
  integrateExtract: IntegrateExtractAction | null = null;
  extractMinor: UseExtractAction | null = null;
  extractMajor: UseExtractMajorAction | null = null;
  extractCooldown = 0;

  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    if (this.currentExtract) {
      this.currentExtract.forceMove(C.dropLocation());
      this.currentExtract = null;
    }
    this.glow?.qdel();
    this.integrateExtract?.remove(C);
    this.extractMinor?.remove(C);
    this.extractMajor?.remove(C);
  }

  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.glow = world.spawn("/obj/effect/dummy/luminescent_glow", C);
    this.updateGlow(C);
    this.integrateExtract = new IntegrateExtractAction(this);
    this.integrateExtract.grant(C);
    this.extractMinor = new UseExtractAction(this);
    this.extractMinor.grant(C);
    this.extractMajor = new UseExtractMajorAction(this);
    this.extractMajor.grant(C);
  }

  updateSlimeActions() {
    this.integrateExtract?.updateName();
    this.integrateExtract?.updateButtonIcon();
    this.extractMinor?.updateButtonIcon();
    this.extractMajor?.updateButtonIcon();
  }

  updateGlow(C: Human, intensity?: number) {
    if (intensity) this.glowIntensity = intensity;
    if (!this.glow) return;
    this.glow.lightRange = this.glowIntensity;
    this.glow.lightPower = this.glowIntensity;
    this.glow.lightColor = `#${C.features.mcolor}`;
  }
}
registerSpecies("/datum/species/jelly/luminescent", LuminescentSpecies);
