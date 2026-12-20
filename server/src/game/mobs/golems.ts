// Golems. Ported from modules/mob/living/carbon/human/species_types/golems.dm, the golem shells in
// modules/ruins/lavaland_ruin_code.dm and the golem spawners in game/objects/structures/ghost_role_spawners.dm.
// Animated beings of stone (and gold, glass, sand, wood, cloth, cardboard...): slow, armoured, no clothes, no
// breathing, and each mineral has a trick of its own.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { Stat, Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { ON_FIRE } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { distance } from "../../engine/movable";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, isSubtype, subtypesOf } from "../../engine/typetree";
import { Human, type SlotName } from "./human";
import { Living } from "./living";
import { Species, registerSpecies, holidayHooks, NUTRITION_LEVEL_FAT, NUTRITION_LEVEL_STARVING, NUTRITION_LEVEL_ALMOST_FULL } from "./species";
import { BulletAct } from "./species_defines";
import { MobLayer, overlayLayer } from "./mob_layers";
import { BODYPART_ORGANIC, healOverallDamage, takeOverallDamage, healBodypartDamage, type Bodypart } from "./bodyparts";
import { MobSpawn, registerSpawner, unregisterSpawner } from "../mob_spawn";
import { notifyGhosts, grabGhost } from "./observer";
import { Structure } from "../objects/structures";
import type { Stack } from "../items/items";
import type { Projectile } from "../combat/weapons";
import type { Reagent } from "../reagents/reagent";
import type { SpeechArgs } from "../speech";
import { explosion } from "../explosion";
import { addMoodEvent } from "../mood";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { EffectSystem } from "../effects/effects";
import { InnateAction, ActionCheck } from "../action";
import { radiationPulse } from "../radiation";
import { getLumcount } from "../lighting";
import { playSoundLocal } from "../../engine/sound";
import { isHellbound } from "../antag/devil";
import { clamp, pick, prob, pTheir, pThem, rand, roman } from "../util";
import { fullyReplaceCharacterName } from "./naming";
import { registerUI } from "../ui";
import { createSpell, addSpell, removeSpell, type Spell } from "../spells/spell";

const e = escapeHtml;

/** SPAN_CLOWN */
const SPAN_CLOWN = "clown";
/** SPAN_ROBOT */
const SPAN_ROBOT = "robot";
/** VENTCRAWLER_NUDE */
const VENTCRAWLER_NUDE = 1;
/** REAGENTS_METABOLISM */
const REAGENTS_METABOLISM = 0.4;
/** INVISIBILITY_MAXIMUM: the maximum allowed for "real" objects */
const INVISIBILITY_MAXIMUM = 100;
/** MOB_UNDEAD */
const MOB_UNDEAD = "undead";
/** FIRE_LAYER + 0.5: the bone golem's bad time eyes */
const BADTIME_LAYER = overlayLayer(MobLayer.Fire + 0.5);

/** is_servant_of_ratvar() */
function isServantOfRatvar(M: Mob): boolean {
  const out = { servant: false };
  world.events.emit("isServantOfRatvar", M, out);
  return out.servant;
}

/** equip_to_slot_or_del() of a new item */
function equipNewOrDel(C: Human, path: string, slot: SlotName) {
  const I = world.spawn<Item>(path, C.getTurf());
  if (!C.equipToSlot(I, slot)) I.qdel();
}

/** for(var/obj/item/W in H) H.dropItemToGround(W): what they carry, not what they're made of */
function dropCarried(H: Human) {
  for (const W of [...H.contents]) if (W instanceof Item && !W.isType("/obj/item/organ") && !W.isType("/obj/item/bodypart")) H.dropItemToGround(W);
}

// ---- species_types/golems.dm ----
/** /datum/species/golem: animated beings of stone. They have increased defenses, and do not need to breathe. They're also slow as fuuuck */
export class GolemSpecies extends Species {
  infoText: string;
  /** If false, the golem subtype can't be made through golem mutation toxin */
  randomEligible: boolean;
  prefix: string;
  specialNames: string[] | null;
  humanSurnameChance: number;
  specialNameChance: number;
  /** dobby is a free golem */
  owner: Living | null = null;

  constructor(type: string) {
    super(type);
    this.infoText = String(this.vars.infoText ?? "");
    this.randomEligible = !!this.vars.randomEligible;
    this.prefix = String(this.vars.prefix ?? "");
    this.specialNames = Array.isArray(this.vars.specialNames) ? this.vars.specialNames.map(String) : null;
    this.humanSurnameChance = Number(this.vars.humanSurnameChance ?? 0);
    this.specialNameChance = Number(this.vars.specialNameChance ?? 0);
  }

  override randomName(_gender: string, _unique = false, _lastname: string | null = null): string {
    let golemSurname = pick(namesFile("golem"));
    // 3% chance that our golem has a human surname, because cultural contamination
    if (prob(this.humanSurnameChance)) golemSurname = pick(namesFile("last"));
    else if (this.specialNames && this.specialNames.length && prob(this.specialNameChance)) golemSurname = pick(this.specialNames);
    return `${this.prefix} ${golemSurname}`;
  }
}
registerSpecies("/datum/species/golem", GolemSpecies);

/** /datum/species/golem/random */
class RandomGolem extends GolemSpecies {
  private static randomGolemTypes: string[] | null = null;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    RandomGolem.randomGolemTypes ??= subtypesOf("/datum/species/golem").filter((G) => G !== this.type && initial(G, "randomEligible"));
    const golemType = pick(RandomGolem.randomGolemTypes);
    C.setSpecies(golemType);
    C.toChat(String(initial(golemType, "infoText") ?? ""));
  }
}
registerSpecies("/datum/species/golem/random", RandomGolem);

/** /datum/species/golem/adamantine */
class AdamantineGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.traits.add(Trait.AntiMagic, SPECIES_TRAIT);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    C.traits.delete(Trait.AntiMagic, SPECIES_TRAIT);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
}
registerSpecies("/datum/species/golem/adamantine", AdamantineGolem);

/** /datum/action/innate/ignite */
class IgniteAction extends InnateAction {
  override name = "Ignite";
  override desc = "Set yourself aflame, bringing yourself closer to exploding!";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "sacredflame";
  override activate() {
    const H = this.owner;
    if (!(H instanceof Human)) return;
    if (H.fireStacks) H.toChat("<span class='notice'>You ignite yourself!</span>");
    else H.toChat("<span class='warning'>You try to ignite yourself, but fail!</span>");
    // firestacks are already there passively
    H.igniteMob();
  }
}

/** /datum/species/golem/plasma: the suicide bombers of golemkind */
class PlasmaGolem extends GolemSpecies {
  boomWarning = false;
  ignite: IgniteAction | null = null;
  override specLife(H: Human) {
    if (H.bodytemperature > 750) {
      if (!this.boomWarning && H.onFire) {
        H.toChat("<span class='userdanger'>You feel like you could blow up at any moment!</span>");
        this.boomWarning = true;
      }
    } else if (this.boomWarning) {
      H.toChat("<span class='notice'>You feel more stable.</span>");
      this.boomWarning = false;
    }
    if (H.bodytemperature > 850 && H.onFire && prob(25)) {
      explosion(H.getTurf(), 1, 2, 4, null, true, false, 5);
      if (!H.destroyed) H.gib();
    }
    // flammable
    if (H.fireStacks < 2) H.adjustFireStacks(1);
    super.specLife(H);
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.ignite = new IgniteAction();
    this.ignite.grant(C);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    this.ignite?.remove(C);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
}
registerSpecies("/datum/species/golem/plasma", PlasmaGolem);

/** /datum/species/golem/silver: heavier, thus higher chance of stunning when punching */
class SilverGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.traits.add(Trait.Holy, SPECIES_TRAIT);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    C.traits.delete(Trait.Holy, SPECIES_TRAIT);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
}
registerSpecies("/datum/species/golem/silver", SilverGolem);

/** /datum/species/golem/plasteel: harder to stun, deals more damage, massively slowpokes, but gravproof and obstructive. Basically, The Wall */
class PlasteelGolem extends GolemSpecies {
  override negatesGravity(_H: Human): boolean {
    return true;
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    // THE WALL THE WALL THE WALL
    C.traits.add(Trait.NoMobSwap, SPECIES_TRAIT);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    // NOTHING ON ERF CAN MAKE IT FALL
    C.traits.delete(Trait.NoMobSwap, SPECIES_TRAIT);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
}
registerSpecies("/datum/species/golem/plasteel", PlasteelGolem);

/** /datum/species/golem/titanium: immune to ash storms */
class TitaniumGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    if (!C.weatherImmunities.includes("ash")) C.weatherImmunities.push("ash");
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    const i = C.weatherImmunities.indexOf("ash");
    if (i >= 0) C.weatherImmunities.splice(i, 1);
  }
}
registerSpecies("/datum/species/golem/titanium", TitaniumGolem);

/** /datum/species/golem/plastitanium: immune to ash storms and lava */
class PlastitaniumGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    for (const w of ["lava", "ash"]) if (!C.weatherImmunities.includes(w)) C.weatherImmunities.push(w);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    for (const w of ["ash", "lava"]) {
      const i = C.weatherImmunities.indexOf(w);
      if (i >= 0) C.weatherImmunities.splice(i, 1);
    }
  }
}
registerSpecies("/datum/species/golem/plastitanium", PlastitaniumGolem);

/** /datum/species/golem/alloy: fast and regenerates... but can only speak like an abductor */
class AlloyGolem extends GolemSpecies {
  /** Regenerates because self-repairing super-advanced alien tech */
  override specLife(H: Human) {
    if (H.stat === Stat.Dead) return;
    healOverallDamage(H, 2, 2, 0, BODYPART_ORGANIC);
    H.adjustToxLoss(-2);
    H.adjustOxyLoss(-2);
  }
}
registerSpecies("/datum/species/golem/alloy", AlloyGolem);

/** /datum/species/golem/wood: a mix between podpeople and free golems */
class WoodGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    for (const f of ["plants", "vines"]) if (!C.faction.includes(f)) C.faction.push(f);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.faction = C.faction.filter((f) => f !== "plants" && f !== "vines");
  }
  override specLife(H: Human) {
    if (H.stat === Stat.Dead) return;
    // how much light there is in the place, affects receiving nutrition and healing; else, there's considered to be no light
    if (H.loc?.isTurf()) {
      const lightAmount = Math.min(1, getLumcount(H.loc as Turf)) - 0.5;
      H.adjustNutrition(lightAmount * 10);
      if (H.nutrition > NUTRITION_LEVEL_ALMOST_FULL) H.setNutrition(NUTRITION_LEVEL_ALMOST_FULL);
      // if there's enough light, heal
      if (lightAmount > 0.2) {
        healOverallDamage(H, 1, 1, 0, BODYPART_ORGANIC);
        H.adjustToxLoss(-1);
        H.adjustOxyLoss(-1);
      }
    }
    if (H.nutrition < NUTRITION_LEVEL_STARVING + 50) takeOverallDamage(H, 2, 0);
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (chem.type === "/datum/reagent/toxin/plantbgone") {
      H.adjustToxLoss(3);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
}
registerSpecies("/datum/species/golem/wood", WoodGolem);

/** /datum/species/golem/uranium: radioactive */
class UraniumGolem extends GolemSpecies {
  lastEvent = 0;
  active = false;
  override specLife(H: Human) {
    if (!this.active && world.time > this.lastEvent + 3000) {
      this.active = true;
      radiationPulse(H, 50);
      this.lastEvent = world.time;
      this.active = false;
    }
    super.specLife(H);
  }
}
registerSpecies("/datum/species/golem/uranium", UraniumGolem);

/** /datum/species/golem/sand: immune to physical bullets and resistant to brute, but very vulnerable to burn damage. Dusts on death */
class SandGolem extends GolemSpecies {
  override specDeath(_gibbed: boolean, H: Human) {
    H.visibleMessage(`<span class='danger'>${e(H.name)} turns into a pile of sand!</span>`);
    dropCarried(H);
    for (let i = 1, n = rand(3, 5); i <= n; i++) world.spawn("/obj/item/stack/ore/glass", H.getTurf());
    H.qdel();
  }
  override bulletAct(P: Projectile, H: Human): BulletAct | null {
    if (!(P.original === H && P.firer === H) && (P.flag === "bullet" || P.flag === "bomb")) {
      H.playSound("sound/effects/shovel_dig.ogg", 70, true);
      H.visibleMessage(`<span class='danger'>The ${e(P.name)} sinks harmlessly in ${e(H.name)}'s sandy body!</span>`, `<span class='userdanger'>The ${e(P.name)} sinks harmlessly in ${e(H.name)}'s sandy body!</span>`);
      return BulletAct.Block;
    }
    return super.bulletAct(P, H);
  }
}
registerSpecies("/datum/species/golem/sand", SandGolem);

/** /datum/species/golem/glass: reflects lasers and resistant to burn damage, but very vulnerable to brute damage. Shatters on death */
class GlassGolem extends GolemSpecies {
  override specDeath(_gibbed: boolean, H: Human) {
    H.playSound("shatter", 70, true);
    H.visibleMessage(`<span class='danger'>${e(H.name)} shatters!</span>`);
    dropCarried(H);
    for (let i = 1, n = rand(3, 5); i <= n; i++) world.spawn("/obj/item/shard", H.getTurf());
    H.qdel();
  }
  override bulletAct(P: Projectile, H: Human): BulletAct | null {
    // self-shots don't reflect
    if (!(P.original === H && P.firer === H) && (P.flag === "laser" || P.flag === "energy")) {
      H.visibleMessage(`<span class='danger'>The ${e(P.name)} gets reflected by ${e(H.name)}'s glass skin!</span>`, `<span class='userdanger'>The ${e(P.name)} gets reflected by ${e(H.name)}'s glass skin!</span>`);
      if (P.starting) {
        const offsets = [0, 0, 0, 0, 0, -1, 1, -2, 2];
        const newX = P.starting.x + pick(offsets);
        const newY = P.starting.y + pick(offsets);
        // redirect the projectile
        P.firer = H;
        const level = world.level(H.z);
        const T = level ? world.turfAt(clamp(newX, 1, level.width), clamp(newY, 1, level.height), H.z) : null;
        if (T) P.preparePixelProjectile(T, H);
      }
      return BulletAct.ForcePierce;
    }
    return super.bulletAct(P, H);
  }
}
registerSpecies("/datum/species/golem/glass", GlassGolem);

/** /datum/action/innate/unstable_teleport */
class UnstableTeleportAction extends InnateAction {
  override name = "Unstable Teleport";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "jaunt";
  override iconIcon = "icons/mob/actions/actions_spells";
  cooldown = 15000;
  lastTeleport = 0;
  override isAvailable(): boolean {
    return super.isAvailable() && world.time > this.lastTeleport + this.cooldown;
  }
  override activate() {
    const H = this.owner as Human;
    H.visibleMessage(`<span class='warning'>${e(H.name)} starts vibrating!</span>`, "<span class='danger'>You start charging your bluespace core...</span>");
    H.getTurf()?.playSound("sound/weapons/flash.ogg", 25, true);
    globalProc.addTimer(() => this.teleport(H), 1500);
  }
  private teleport(H: Human) {
    H.visibleMessage(`<span class='warning'>${e(H.name)} disappears in a shower of sparks!</span>`, "<span class='danger'>You teleport!</span>");
    const sparkSystem = new EffectSystem("/obj/effect/particle_effect/sparks");
    sparkSystem.setUp(10, false, null);
    sparkSystem.attach(H);
    sparkSystem.start();
    const T = H.getTurf();
    if (T) doTeleport(H, T, { precision: 12, asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
    this.lastTeleport = world.time;
    // action icon looks unavailable, then available again
    this.updateButtonIcon();
    globalProc.addTimer(() => this.updateButtonIcon(), this.cooldown + 500);
  }
}

/** /datum/species/golem/bluespace: teleports when hit or when it wants to */
class BluespaceGolem extends GolemSpecies {
  unstableTeleport: UnstableTeleportAction | null = null;
  teleportCooldown = 10000;
  lastTeleport = 0;
  private reactiveTeleport(H: Human) {
    H.visibleMessage(`<span class='warning'>${e(H.name)} teleports!</span>`, "<span class='danger'>You destabilize and teleport!</span>");
    const T = H.getTurf();
    world.spawn("/obj/effect/particle_effect/sparks", T);
    T?.playSound("sparks", 50, true);
    if (T) doTeleport(H, T, { precision: 6, asoundin: "sound/weapons/emitter2.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
    this.lastTeleport = world.time;
  }
  override specHitby(AM: Atom, H: Human): boolean {
    super.specHitby(AM, H);
    if (AM instanceof Item) {
      // No throwing stuff at yourself to trigger the teleport
      if (AM.thrownBy === H) return false;
      this.reactiveTeleport(H);
    }
    return false;
  }
  override specAttackHand(M: Human, H: Human) {
    super.specAttackHand(M, H);
    if (world.time > this.lastTeleport + this.teleportCooldown && M !== H && M.intent !== Intent.Help) this.reactiveTeleport(H);
  }
  override specAttackedBy(I: Item, user: Living, affecting: Bodypart | null, H: Human): boolean {
    super.specAttackedBy(I, user, affecting, H);
    if (world.time > this.lastTeleport + this.teleportCooldown && user !== H) this.reactiveTeleport(H);
    return false;
  }
  override onHit(P: Projectile, H: Human) {
    super.onHit(P, H);
    if (world.time > this.lastTeleport + this.teleportCooldown) this.reactiveTeleport(H);
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.unstableTeleport = new UnstableTeleportAction();
    this.unstableTeleport.grant(C);
    this.lastTeleport = world.time;
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    this.unstableTeleport?.remove(C);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
}
registerSpecies("/datum/species/golem/bluespace", BluespaceGolem);

/** /datum/species/golem/bananium: honk */
class BananiumGolem extends GolemSpecies {
  lastHonk = 0;
  honkooldown = 0;
  lastBanana = 0;
  bananaCooldown = 10000;
  active = false;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.lastBanana = world.time;
    this.lastHonk = world.time;
  }
  override randomName(_gender: string, _unique = false, _lastname: string | null = null): string {
    return pick(namesFile("clown")).toUpperCase();
  }
  override specAttackHand(M: Human, H: Human) {
    super.specAttackHand(M, H);
    if (world.time > this.lastBanana + this.bananaCooldown && M !== H && M.intent !== Intent.Help) {
      world.spawn("/obj/item/grown/bananapeel/specialpeel", H.getTurf());
      this.lastBanana = world.time;
    }
  }
  override specAttackedBy(I: Item, user: Living, affecting: Bodypart | null, H: Human): boolean {
    super.specAttackedBy(I, user, affecting, H);
    if (world.time > this.lastBanana + this.bananaCooldown && user !== H) {
      world.spawn("/obj/item/grown/bananapeel/specialpeel", H.getTurf());
      this.lastBanana = world.time;
    }
    return false;
  }
  override onHit(P: Projectile, H: Human) {
    super.onHit(P, H);
    if (world.time > this.lastBanana + this.bananaCooldown) {
      world.spawn("/obj/item/grown/bananapeel/specialpeel", H.getTurf());
      this.lastBanana = world.time;
    }
  }
  override specHitby(AM: Atom, H: Human): boolean {
    super.specHitby(AM, H);
    if (AM instanceof Item) {
      // No throwing stuff at yourself to make bananas
      if (AM.thrownBy === H) return false;
      world.spawn("/obj/item/grown/bananapeel/specialpeel", H.getTurf());
      this.lastBanana = world.time;
    }
    return false;
  }
  override specLife(H: Human) {
    if (!this.active && world.time > this.lastHonk + this.honkooldown) {
      this.active = true;
      H.getTurf()?.playSound("sound/items/bikehorn.ogg", 50, true);
      this.lastHonk = world.time;
      this.honkooldown = rand(20, 80) * 100;
      this.active = false;
    }
    super.specLife(H);
  }
  override specDeath(_gibbed: boolean, H: Human) {
    H.getTurf()?.playSound("sound/misc/sadtrombone.ogg", 70, false);
  }
  /** handle_speech() */
  handleSpeech(_H: Human, speechArgs: SpeechArgs) {
    if (!speechArgs.spans.includes(SPAN_CLOWN)) speechArgs.spans.push(SPAN_CLOWN);
  }
}
registerSpecies("/datum/species/golem/bananium", BananiumGolem);

const RUNIC_SPELLS = ["/obj/effect/proc_holder/spell/targeted/ethereal_jaunt/shift/golem", "/obj/effect/proc_holder/spell/targeted/abyssal_gaze", "/obj/effect/proc_holder/spell/targeted/dominate"] as const;

/** /datum/species/golem/runic */
class RunicGolem extends GolemSpecies {
  phaseShift: Spell | null = null;
  abyssalGaze: Spell | null = null;
  dominate: Spell | null = null;
  override randomName(_gender: string, _unique = false, _lastname: string | null = null): string {
    const edgyFirstName = pick(["Razor", "Blood", "Dark", "Evil", "Cold", "Pale", "Black", "Silent", "Chaos", "Deadly", "Coldsteel"]);
    // dammit Razor Razor
    const edgyLastName = pick(["Edge", "Night", "Death", "Razor", "Blade", "Steel", "Calamity", "Twilight", "Shadow", "Nightmare"]);
    return `${edgyFirstName} ${edgyLastName}`;
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    if (!C.faction.includes("cult")) C.faction.push("cult");
    const [phase, gaze, dom] = RUNIC_SPELLS.map((path) => {
      const S = createSpell(path);
      S.chargeCounter = 0;
      addSpell(C, S);
      return S;
    });
    this.phaseShift = phase;
    this.abyssalGaze = gaze;
    this.dominate = dom;
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.faction = C.faction.filter((f) => f !== "cult");
    for (const S of [this.phaseShift, this.abyssalGaze, this.dominate]) if (S) removeSpell(C, S.type);
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    if (isSubtype(chem.type, "/datum/reagent/water/holywater")) {
      H.adjustFireLoss(4);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
    }
    if (chem.type === "/datum/reagent/fuel/unholywater") {
      H.adjustBruteLoss(-4);
      H.adjustFireLoss(-4);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
    }
    return false;
  }
}
registerSpecies("/datum/species/golem/runic", RunicGolem);

/** /datum/species/golem/clockwork */
class ClockworkGolem extends GolemSpecies {
  hasCorpse: boolean;
  constructor(type: string) {
    super(type);
    this.hasCorpse = !!this.vars.hasCorpse;
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    if (!C.faction.includes("ratvar")) C.faction.push("ratvar");
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    if (!isServantOfRatvar(C)) C.faction = C.faction.filter((f) => f !== "ratvar");
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
  /** handle_speech(): beep */
  handleSpeech(_H: Human, speechArgs: SpeechArgs) {
    if (!speechArgs.spans.includes(SPAN_ROBOT)) speechArgs.spans.push(SPAN_ROBOT);
  }
  override specDeath(gibbed: boolean, H: Human) {
    gibbed = !this.hasCorpse ? false : gibbed;
    super.specDeath(gibbed, H);
    if (!this.hasCorpse) {
      const T = H.getTurf();
      H.visibleMessage(`<span class='warning'>${e(H.name)}'s exoskeleton shatters, collapsing into a heap of scrap!</span>`);
      H.playSound("sound/magic/clockwork/anima_fragment_death.ogg", 62, true);
      for (let i = 1, n = rand(3, 5); i <= n; i++) world.spawn("/obj/item/clockwork/alloy_shards/small", T);
      world.spawn("/obj/item/clockwork/alloy_shards/clockgolem_remains", T);
      H.qdel();
    }
  }
}
registerSpecies("/datum/species/golem/clockwork", ClockworkGolem);

/** /datum/species/golem/cloth */
class ClothGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.traits.add(Trait.Holy, SPECIES_TRAIT);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    C.traits.delete(Trait.Holy, SPECIES_TRAIT);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween() || super.checkRoundstartEligible();
  }
  override randomName(_gender: string, _unique = false, _lastname: string | null = null): string {
    // yes, Ay was an actual pharaoh
    const pharaohName = pick(["Neferkare", "Hudjefa", "Khufu", "Mentuhotep", "Ahmose", "Amenhotep", "Thutmose", "Hatshepsut", "Tutankhamun", "Ramses", "Seti", "Merenptah", "Djer", "Semerkhet", "Nynetjer", "Khafre", "Pepi", "Intef", "Ay"]);
    return `${pharaohName} ${roman(rand(1, 99))}`;
  }
  override specLife(H: Human) {
    // always prone to burning
    if (H.fireStacks < 1) H.adjustFireStacks(1);
    super.specLife(H);
  }
  override specDeath(gibbed: boolean, H: Human) {
    if (gibbed) return;
    if (H.onFire) {
      H.visibleMessage(`<span class='danger'>${e(H.name)} burns into ash!</span>`);
      H.dust(true);
      return;
    }
    H.visibleMessage(`<span class='danger'>${e(H.name)} falls apart into a pile of bandages!</span>`);
    world.spawn<ClothPile>("/obj/structure/cloth_pile", H.getTurf()).take(H);
    super.specDeath(gibbed, H);
  }
}
registerSpecies("/datum/species/golem/cloth", ClothGolem);

/** /obj/structure/cloth_pile */
export class ClothPile extends Structure {
  override type = "/obj/structure/cloth_pile";
  reviveTime = 90000;
  clothGolem: Human | null = null;
  /** Initialize(mapload, H): only a cloth golem goes in; anything else and the pile is gone */
  take(H: Human) {
    if (!H.destroyed && H.species instanceof ClothGolem) {
      H.unequipEverything();
      H.forceMove(this);
      this.clothGolem = H;
      H.toChat("<span class='notice'>You start gathering your life energy, preparing to rise again...</span>");
      this.addTimer(() => this.revive(), this.reviveTime);
    } else this.qdel();
  }
  override destroy() {
    if (this.clothGolem) {
      this.clothGolem.qdel();
      this.clothGolem = null;
    }
    super.destroy();
  }
  override burn() {
    this.visibleMessage(`<span class='danger'>${e(this.name)} burns into ash!</span>`);
    world.spawn("/obj/effect/decal/cleanable/ash", this.getTurf());
    super.burn();
  }
  revive() {
    const G = this.clothGolem;
    // QDELETED also checks for null, so if no cloth golem is set this won't runtime
    if (this.destroyed || !G || G.destroyed) return;
    if (G.suiciding || isHellbound(G)) {
      G.qdel();
      this.clothGolem = null;
      return;
    }
    // disappear before the animation
    this.invisibility = INVISIBILITY_MAXIMUM;
    world.spawn("/obj/effect/temp_visual/mummy_animation", this.getTurf());
    // won't pull if it's a suicide
    if (G.revive(true, true)) grabGhost(G);
    this.addTimer(() => {
      G.forceMove(this.getTurf());
      G.visibleMessage(`<span class='danger'>${e(this.name)} rises and reforms into ${e(G.name)}!</span>`, "<span class='userdanger'>You reform into yourself!</span>");
      this.clothGolem = null;
      this.qdel();
    }, 2000);
  }
  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    const ret = super.attackBy(P, user, params);
    if (this.resistanceFlags & ON_FIRE) return ret;
    if (P.isHot()) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} bursts into flames!</span>`);
      this.fireAct(0, 0);
    }
    return ret;
  }
}
registerType("/obj/structure/cloth_pile", ClothPile);

/** /datum/species/golem/plastic */
class PlasticGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.ventcrawler = VENTCRAWLER_NUDE;
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    C.ventcrawler = Number(initial(C.type, "ventcrawler") ?? 0);
  }
}
registerSpecies("/datum/species/golem/plastic", PlasticGolem);

/** /datum/species/golem/bronze */
class BronzeGolem extends GolemSpecies {
  lastGongTime = 0;
  gongCooldown = 15000;
  override bulletAct(P: Projectile, H: Human): BulletAct | null {
    if (!(world.time > this.lastGongTime + this.gongCooldown)) return super.bulletAct(P, H);
    if (P.flag === "bullet" || P.flag === "bomb") {
      this.gong(H);
      return super.bulletAct(P, H);
    }
    return null;
  }
  override specHitby(AM: Atom, H: Human): boolean {
    super.specHitby(AM, H);
    if (world.time > this.lastGongTime + this.gongCooldown) this.gong(H);
    return false;
  }
  override specAttackHand(M: Human, H: Human) {
    super.specAttackHand(M, H);
    if (world.time > this.lastGongTime + this.gongCooldown && M.intent !== Intent.Help) this.gong(H);
  }
  override specAttackedBy(I: Item, user: Living, affecting: Bodypart | null, H: Human): boolean {
    super.specAttackedBy(I, user, affecting, H);
    if (world.time > this.lastGongTime + this.gongCooldown) this.gong(H);
    return false;
  }
  override onHit(P: Projectile, H: Human) {
    super.onHit(P, H);
    if (world.time > this.lastGongTime + this.gongCooldown) this.gong(H);
  }
  private gong(H: Human) {
    this.lastGongTime = world.time;
    for (const M of world.mobsInView(H, 7)) {
      if (!(M instanceof Living)) continue;
      // F
      if (M.stat === Stat.Dead) return;
      if (M === H) {
        H.showMessage("<span class='narsiesmall'>You cringe with pain as your body rings around you!</span>", 2);
        playSoundLocal(H, H, "sound/effects/gong.ogg", 100, true);
        H.soundbangAct(2, 0, 100, 1);
        H.jitteriness += 7;
      }
      const HT = H.getTurf();
      const MT = M.getTurf();
      const dist = HT && MT ? Math.max(0, distance(HT, MT)) : Infinity;
      if (dist <= 1) {
        M.showMessage("<span class='narsiesmall'>GONG!</span>", 2);
        playSoundLocal(M, H, "sound/effects/gong.ogg", 100, true);
        M.soundbangAct(1, 0, 30, 3);
        M.confused += 10;
        M.jitteriness += 4;
        addMoodEvent(M, "gonged", "/datum/mood_event/loud_gong");
      } else if (dist <= 3) {
        M.showMessage("<span class='cult'>GONG!</span>", 2);
        playSoundLocal(M, H, "sound/effects/gong.ogg", 75, true);
        M.soundbangAct(1, 0, 15, 2);
        M.jitteriness += 3;
        addMoodEvent(M, "gonged", "/datum/mood_event/loud_gong");
      } else {
        M.showMessage("<span class='warning'>GONG!</span>", 2);
        playSoundLocal(M, H, "sound/effects/gong.ogg", 50, true);
      }
    }
  }
}
registerSpecies("/datum/species/golem/bronze", BronzeGolem);

/** /datum/species/golem/cardboard: faster but weaker, can also make new shells on its own */
class CardboardGolem extends GolemSpecies {
  lastCreation = 0;
  brotherCreationCooldown = 30000;
  override specAttackedBy(I: Item, user: Living, affecting: Bodypart | null, H: Human): boolean {
    super.specAttackedBy(I, user, affecting, H);
    // forced reproduction is rape.
    if (user !== H) return false;
    if (I.isType("/obj/item/stack/sheet/cardboard")) {
      const C = I as Stack;
      // no cheesing dork
      if (this.lastCreation + this.brotherCreationCooldown > world.time) return false;
      if (C.amount < 10) {
        H.toChat("<span class='warning'>You do not have enough cardboard!</span>");
        return false;
      }
      H.toChat("<span class='notice'>You attempt to create a new cardboard brother.</span>");
      void user.doAfter(3000, user).then((ok) => {
        if (!ok) return;
        // no cheesing dork
        if (this.lastCreation + this.brotherCreationCooldown > world.time) return;
        if (!C.use(10)) {
          H.toChat("<span class='warning'>You do not have enough cardboard!</span>");
          return;
        }
        H.toChat("<span class='notice'>You create a new cardboard golem shell.</span>");
        this.createBrother(H.loc);
      });
    }
    return false;
  }
  private createBrother(location: Atom | null) {
    world.spawn<GolemShellSpawn>("/obj/effect/mob_spawn/human/golem/servant", location).setup("/datum/species/golem/cardboard", this.owner);
    this.lastCreation = world.time;
  }
}
registerSpecies("/datum/species/golem/cardboard", CardboardGolem);

/** /datum/species/golem/durathread */
class DurathreadGolem extends GolemSpecies {
  override specUnarmedattacked(user: Human, target: Human) {
    super.specUnarmedattacked(user, target);
    world.events.emit("applyStatus", target, "strandling");
  }
}
registerSpecies("/datum/species/golem/durathread", DurathreadGolem);

/** /datum/action/innate/bonechill */
class BonechillAction extends InnateAction {
  override name = "Bone Chill";
  override desc = "Rattle your bones and strike fear into your enemies!";
  override checkFlags = ActionCheck.Conscious;
  override iconIcon = "icons/mob/actions/actions_spells";
  override buttonIconState = "bonechill";
  cooldown = 60000;
  lastUse = 0;
  snasChance = 3;
  override activate() {
    const owner = this.owner as Living;
    // The original's to_chat() here has no target, so nobody is told
    if (world.time < this.lastUse + this.cooldown) return;
    owner.visibleMessage(`<span class='warning'>${e(owner.name)} rattles ${pTheir(owner)} bones harrowingly.</span>`, "<span class='notice'>You rattle your bones</span>");
    this.lastUse = world.time;
    if (prob(this.snasChance)) {
      owner.getTurf()?.playSound("sound/magic/RATTLEMEBONES2.ogg", 100);
      if (owner instanceof Human) {
        badtime.add(owner);
        owner.updateIcon();
        owner.addTimer(() => {
          badtime.delete(owner);
          owner.updateIcon();
        }, 2500);
      }
    } else owner.getTurf()?.playSound("sound/magic/RATTLEMEBONES.ogg", 100);
    const T = owner.getTurf();
    if (!T) return;
    // orange(7): the turfs around in rows from the south-west corner, and everything on them
    for (let y = T.y - 7; y <= T.y + 7; y++) {
      for (let x = T.x - 7; x <= T.x + 7; x++) {
        const at = world.turfAt(x, y, T.z);
        if (!at) continue;
        for (const L of [...at.contents]) {
          if (!(L instanceof Living)) continue;
          // Do not affect our brothers
          if (L.mobBiotypes.includes(MOB_UNDEAD) || isGolem(L) || L.hasTrait(Trait.ResistCold)) return;
          L.toChat("<span class='cultlarge'>A spine-chilling sound chills you to the bone!</span>");
          world.events.emit("applyStatus", L, "bonechill");
          addMoodEvent(L, "spooked", "/datum/mood_event/spooked");
        }
      }
    }
  }
}
/** The bone golems showing their bad time eyes */
const badtime = new WeakSet<Human>();
world.events.on("humanOverlays", (H: Human, o: Overlay[]) => {
  if (badtime.has(H)) o.push({ icon: "icons/mob/human_parts", state: "b_golem_eyes", layer: BADTIME_LAYER });
});

/** /datum/species/golem/bone */
class BoneGolem extends GolemSpecies {
  bonechill: BonechillAction | null = null;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    this.bonechill = new BonechillAction();
    this.bonechill.grant(C);
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    this.bonechill?.remove(C);
    super.onSpeciesLoss(C, newSpecies, prefLoad);
  }
  override handleChemicals(chem: Reagent, H: Human): boolean {
    super.handleChemicals(chem, H);
    if (chem.type === "/datum/reagent/consumable/milk") {
      if (chem.volume >= 6) {
        H.reagents.remove(chem.type, chem.volume - 5);
        H.toChat("<span class='warning'>The excess milk is dripping off your bones!</span>");
      }
      healBodypartDamage(H, 1.5, 0, 0);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    if (chem.type === "/datum/reagent/toxin/bonehurtingjuice") {
      H.adjustBruteLoss(0.5, false);
      H.reagents.remove(chem.type, REAGENTS_METABOLISM);
      return true;
    }
    return false;
  }
}
registerSpecies("/datum/species/golem/bone", BoneGolem);

/** /datum/species/golem/capitalist */
class CapitalistGolem extends GolemSpecies {
  lastCash = 0;
  cashCooldown = 10000;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    equipNewOrDel(C, "/obj/item/clothing/head/that", "head");
    equipNewOrDel(C, "/obj/item/clothing/glasses/monocle", "glasses");
    C.revive(true);
    C.client?.sendSound({ file: "sound/misc/capitialism.ogg", volume: 100 });
    addSpell(C, createSpell("/obj/effect/proc_holder/spell/aoe_turf/knock"));
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    removeSpell(C, "/obj/effect/proc_holder/spell/aoe_turf/knock");
  }
  override specUnarmedattacked(user: Human, target: Human) {
    super.specUnarmedattacked(user, target);
    if (isGolem(target)) return;
    if (target.nutrition >= NUTRITION_LEVEL_FAT) {
      target.setSpecies("/datum/species/golem/capitalist");
      return;
    }
    target.adjustNutrition(40);
  }
  /** handle_speech() */
  handleSpeech(H: Human, speechArgs: SpeechArgs) {
    H.playSound("sound/misc/mymoney.ogg", 25, false);
    speechArgs.message = "Hello, I like money!";
  }
}
registerSpecies("/datum/species/golem/capitalist", CapitalistGolem);

/** /datum/species/golem/soviet */
class SovietGolem extends GolemSpecies {
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    equipNewOrDel(C, "/obj/item/clothing/head/ushanka", "head");
    C.revive(true);
    C.client?.sendSound({ file: "sound/misc/Russian_Anthem_chorus.ogg", volume: 100 });
    addSpell(C, createSpell("/obj/effect/proc_holder/spell/aoe_turf/knock"));
  }
  override onSpeciesLoss(C: Human, newSpecies: Species, prefLoad = false) {
    super.onSpeciesLoss(C, newSpecies, prefLoad);
    removeSpell(C, "/obj/effect/proc_holder/spell/aoe_turf/knock");
  }
  override specUnarmedattacked(user: Human, target: Human) {
    super.specUnarmedattacked(user, target);
    if (isGolem(target)) return;
    if (target.nutrition <= NUTRITION_LEVEL_STARVING) {
      target.setSpecies("/datum/species/golem/soviet");
      return;
    }
    target.adjustNutrition(-40);
  }
  /** handle_speech() */
  handleSpeech(H: Human, speechArgs: SpeechArgs) {
    H.playSound("sound/misc/Cyka Blyat.ogg", 25, false);
    speechArgs.message = "Cyka Blyat";
  }
}
registerSpecies("/datum/species/golem/soviet", SovietGolem);

/** isgolem() */
export const isGolem = (A: unknown): boolean => A instanceof Human && A.species instanceof GolemSpecies;

// COMSIG_MOB_SAY: the species that registered handle_speech() on their body
world.events.on("mobSay", (M: Mob, speechArgs: SpeechArgs) => {
  if (!(M instanceof Human)) return;
  const S = M.species;
  if (S instanceof BananiumGolem || S instanceof ClockworkGolem || S instanceof CapitalistGolem || S instanceof SovietGolem) S.handleSpeech(M, speechArgs);
});

// ---- ruins/lavaland_ruin_code.dm: the golem shell ----
/** golem_shell_species_types: the sheets that finish a shell, by merge type */
const GOLEM_SHELL_SPECIES_TYPES: Readonly<Record<string, string>> = {
  "/obj/item/stack/sheet/metal": "/datum/species/golem",
  "/obj/item/stack/sheet/glass": "/datum/species/golem/glass",
  "/obj/item/stack/sheet/plasteel": "/datum/species/golem/plasteel",
  "/obj/item/stack/sheet/mineral/sandstone": "/datum/species/golem/sand",
  "/obj/item/stack/sheet/mineral/plasma": "/datum/species/golem/plasma",
  "/obj/item/stack/sheet/mineral/diamond": "/datum/species/golem/diamond",
  "/obj/item/stack/sheet/mineral/gold": "/datum/species/golem/gold",
  "/obj/item/stack/sheet/mineral/silver": "/datum/species/golem/silver",
  "/obj/item/stack/sheet/mineral/uranium": "/datum/species/golem/uranium",
  "/obj/item/stack/sheet/mineral/bananium": "/datum/species/golem/bananium",
  "/obj/item/stack/sheet/mineral/titanium": "/datum/species/golem/titanium",
  "/obj/item/stack/sheet/mineral/plastitanium": "/datum/species/golem/plastitanium",
  "/obj/item/stack/sheet/mineral/abductor": "/datum/species/golem/alloy",
  "/obj/item/stack/sheet/mineral/wood": "/datum/species/golem/wood",
  "/obj/item/stack/sheet/bluespace_crystal": "/datum/species/golem/bluespace",
  "/obj/item/stack/sheet/runed_metal": "/datum/species/golem/runic",
  "/obj/item/stack/medical/gauze": "/datum/species/golem/cloth",
  "/obj/item/stack/sheet/cloth": "/datum/species/golem/cloth",
  "/obj/item/stack/sheet/mineral/adamantine": "/datum/species/golem/adamantine",
  "/obj/item/stack/sheet/plastic": "/datum/species/golem/plastic",
  "/obj/item/stack/tile/brass": "/datum/species/golem/clockwork",
  "/obj/item/stack/tile/bronze": "/datum/species/golem/bronze",
  "/obj/item/stack/sheet/cardboard": "/datum/species/golem/cardboard",
  "/obj/item/stack/sheet/leather": "/datum/species/golem/leather",
  "/obj/item/stack/sheet/bone": "/datum/species/golem/bone",
  "/obj/item/stack/sheet/durathread": "/datum/species/golem/durathread",
  "/obj/item/stack/sheet/cotton/durathread": "/datum/species/golem/durathread",
  "/obj/item/stack/sheet/capitalisium": "/datum/species/golem/capitalist",
  "/obj/item/stack/sheet/stalinium": "/datum/species/golem/soviet",
};

/** /obj/item/golem_shell */
export class GolemShell extends Item {
  override type = "/obj/item/golem_shell";
  shellType = "/obj/effect/mob_spawn/human/golem";
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    super.attackBy(I, user, params);
    if (I.isType("/obj/item/stack")) {
      const O = I as Stack;
      const species = O.mergeType ? GOLEM_SHELL_SPECIES_TYPES[O.mergeType] : undefined;
      if (species) {
        if (O.use(10)) {
          user.toChat(`You finish up the golem shell with ten sheets of ${e(O.name)}.`);
          world.spawn<GolemShellSpawn>(this.shellType, this.getTurf()).setup(species, user instanceof Living ? user : null);
          this.qdel();
        } else user.toChat("<span class='warning'>You need at least ten sheets to finish a golem!</span>");
      } else user.toChat("<span class='warning'>You can't build a golem out of this kind of material!</span>");
    }
    return true;
  }
}
registerType("/obj/item/golem_shell", GolemShell);

// ---- ghost_role_spawners.dm: golem shells waiting for a ghost ----
/** /obj/effect/mob_spawn/human/golem */
export class GolemShellSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/golem";
  hasOwner = false;
  /** if golems can switch bodies to this new shell */
  canTransfer = true;
  /** golem's owner if it has one */
  owner: Living | null = null;
  /** create()'s name: a golem moving in keeps theirs */
  private transferName: string | null = null;

  /** Initialize(mapload, species, creator), for a shell finished mid-round */
  setup(species: string | null, creator: Mob | null) {
    // spawners list uses object name to register
    if (species) {
      this.name += ` (${String(initial(species, "prefix") ?? "")})`;
      this.mobSpecies = species;
      unregisterSpawner(this);
      registerSpawner(this);
    }
    const A = this.getTurf()?.area;
    if (A) notifyGhosts(`A ${e(String((species && initial(species, "prefix")) ?? ""))} golem shell has been completed in the ${e(A.name)}.`, { source: this, action: "attack", ignoreKey: "golem" });
    if (this.hasOwner && creator instanceof Living) {
      this.flavourText = `<span class='big bold'>You are a Golem.</span><b> You move slowly, but are highly resistant to heat and cold as well as blunt trauma. You are unable to wear clothes, but can still use most tools. Serve ${e(creator.name)}, and assist ${pThem(creator)} in completing ${pTheir(creator)} goals at any cost.</b>`;
      this.owner = creator;
    }
  }

  override special(newSpawn: Living, _player: import("../../net/player").Player | null) {
    const X = String(this.mobSpecies ?? "/datum/species/golem");
    newSpawn.toChat(String(initial(X, "infoText") ?? ""));
    if (!this.owner) newSpawn.toChat("Build golem shells in the autolathe, and feed refined mineral sheets to the shells to bring them to life! You are generally a peaceful group unless provoked.");
    else {
      newSpawn.mind?.storeMemory(`<b>Serve ${e(this.owner.realName)}, your creator.</b>`);
      newSpawn.mind?.enslaveMindToCreator(this.owner);
      log(LogCategory.Game, `${newSpawn.userkey} possessed a golem shell enslaved to ${this.owner.userkey}.`);
      log(LogCategory.Admin, `${newSpawn.userkey} possessed a golem shell enslaved to ${this.owner.userkey}.`);
    }
    if (newSpawn instanceof Human) {
      const H = newSpawn;
      if (this.hasOwner && H.species instanceof GolemSpecies) H.species.owner = this.owner;
      H.setClonedAppearance();
      if (!this.transferName) {
        if (this.hasOwner) fullyReplaceCharacterName(H, null, `${String(initial(X, "prefix") ?? "")} Golem (${rand(1, 999)})`);
        else fullyReplaceCharacterName(H, null, H.species.randomName(H.gender));
      } else fullyReplaceCharacterName(H, null, this.transferName);
      if (H.mind) H.mind.assignedRole = this.hasOwner ? "Servant Golem" : "Free Golem";
    }
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (isGolem(user) && this.canTransfer) {
      const p = [...world.players].find((x) => x.mob === user);
      if (!p) return true;
      p.openWindow({ id: `alert:golemswap${this.id}`, kind: "alert", title: "", width: 360, height: 150, data: { message: `Transfer your soul to ${this.name}? (Warning, your old body will die!)`, buttons: ["Yes", "No"], ui: "golemswap", action: "swap", arg: "answer", extra: { shell: this.id } } });
    }
    return true;
  }

  /** The golem said yes */
  transferInto(user: Living) {
    const p = [...world.players].find((x) => x.mob === user);
    if (!p || this.destroyed || this.uses <= 0) return;
    log(LogCategory.Game, `${user.userkey} golem-swapped into ${this.name}`);
    user.visibleMessage(`<span class='notice'>A faint light leaves ${e(user.name)}, moving to ${e(this.name)} and animating it!</span>`, `<span class='notice'>You leave your old body behind, and transfer into ${e(this.name)}!</span>`);
    this.showFlavour = false;
    this.transferName = user.realName;
    this.create(p);
    this.transferName = null;
    user.death();
  }
}
registerType("/obj/effect/mob_spawn/human/golem", GolemShellSpawn);

registerUI("golemswap", (p, action, params) => {
  const s = world.get(Number(params.shell));
  const user = p.mob;
  if (action !== "swap" || params.answer !== "Yes" || !(s instanceof GolemShellSpawn) || !(user instanceof Living) || !isGolem(user)) return;
  // the question was asked of a golem with its hand on the shell
  if (!s.canTransfer || !user.adjacent(s) || user.incapacitated()) return;
  s.transferInto(user);
});
