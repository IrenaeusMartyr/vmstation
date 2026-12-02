// Blob strains (modules/antagonists/blob/blobstrains). A strain decides what the blob does to the people it hits and
// how its structures react to damage, expansion, EMPs, extinguishing and electricity. Each overmind has one; the
// names, descriptions and colours come from the typetree.
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import type { Mob } from "../../../engine/mob";
import { Stat } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { resolvedVars, subtypesOf, define } from "../../../engine/typetree";
import { Living } from "../../mobs/living";
import { Human } from "../../mobs/human";
import type { Carbon } from "../../mobs/human";
import { Observer } from "../../mobs/observer";
import { OpenTurf } from "../../turfs/turfs";
import { registerReagentEffect } from "../../reagents/effects";
import { VAPOR, TOUCH } from "../../reagents/holder";
import { empulse } from "../../explosion";
import { doSparks } from "../../effects/effects";
import { prob, rand, pick } from "../../util";
import { ROLE_BLOB } from "./globals";
import type { BlobStructure, BlobCore } from "./structures";
import type { BlobMob, BlobSpore } from "./mobs";
import type { Overmind } from "./overmind";

/** REAGENTS_EFFECT_MULTIPLIER: REAGENTS_METABOLISM / 0.4, which is 1 */
const REAGENTS_EFFECT_MULTIPLIER = 1;
/** EMP_LIGHT */
const EMP_LIGHT = 2;

type DamageType = "brute" | "burn" | "clone";
type DamageFlag = string | null;

/** Something that can take a blob strain's reaction (the strain and its reagent call into these) */
function applyDamage(M: Living, amount: number, kind: "brute" | "burn" | "tox" | "oxy") {
  M.applyDamage(amount, kind);
}

/** A mob's faction list (only some mobs declare one) */
export function factionOf(m: Atom): string[] {
  return (m as Atom & { faction?: string[] }).faction ?? [];
}

/** mob/living/get_permeability_protection(): carbons count how much of their body their clothes cover */
export function permeabilityProtection(L: Living): number {
  if (!(L instanceof Human)) return 0;
  const zones = ["HANDS", "CHEST", "GROIN", "LEGS", "FEET", "ARMS", "HEAD"].map((z) => define<number>(z) ?? 0);
  const tally = new Map<number, number>();
  for (const I of Object.values(L.slots) as (Item | null | undefined)[]) {
    if (!I) continue;
    for (const zone of zones) if (I.bodyPartsCovered & zone) tally.set(zone, Math.max(1 - I.permeabilityCoefficient, tally.get(zone) ?? 0));
  }
  let protection = 0;
  for (const v of tally.values()) protection += v;
  return protection / zones.length;
}

// ---------------------------------------------------------------- reagents (_reagent.dm and each strain's reagent)

/** /datum/reagent/blob: what a blob splashes onto the people it attacks. Only blobs ever apply these */
export abstract class BlobReagent {
  abstract path: string;
  /**
   * reaction_mob(): the dead and blob mobs don't react. Otherwise the volume is cut by touch protection: full
   * protection halves it, anything under half protection lets all of it through. Subtypes do their damage after this
   */
  reactionMob(M: Living, _method: number, reacVolume: number, _showMessage: boolean, touchProtection: number, _O: Overmind | null): number {
    if (M.stat === Stat.Dead || M.isType("/mob/living/simple_animal/hostile/blob")) return 0;
    return Math.round(reacVolume * Math.min(1.5 - touchProtection, 1) * 10) / 10;
  }
}

class BlazingOilReagent extends BlobReagent {
  path = "/datum/reagent/blob/blazing_oil";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    M.adjustFireStacks(Math.round(reacVolume / 10));
    M.igniteMob();
    if (!M.destroyed) applyDamage(M, 0.8 * reacVolume, "burn");
    if (M.isType("/mob/living/carbon")) M.emote("scream");
    return reacVolume;
  }
}

class CryogenicPoisonReagent extends BlobReagent {
  path = "/datum/reagent/blob/cryogenic_poison";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    const reagents = (M as Living & { reagents?: { add(path: string, amount: number): number } }).reagents;
    if (reagents) {
      reagents.add("/datum/reagent/consumable/frostoil", 0.3 * reacVolume);
      reagents.add("/datum/reagent/consumable/ice", 0.3 * reacVolume);
      reagents.add("/datum/reagent/blob/cryogenic_poison", 0.3 * reacVolume);
    }
    applyDamage(M, 0.2 * reacVolume, "brute");
    return reacVolume;
  }
}

class ElectromagneticWebReagent extends BlobReagent {
  path = "/datum/reagent/blob/electromagnetic_web";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    if (prob(reacVolume * 2)) M.empAct(EMP_LIGHT);
    if (!M.destroyed) applyDamage(M, reacVolume, "burn");
    return reacVolume;
  }
}

class EnergizedJellyReagent extends BlobReagent {
  path = "/datum/reagent/blob/energized_jelly";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    const breather = M as Living & { losebreath?: number };
    if (typeof breather.losebreath === "number") breather.losebreath += Math.round(0.2 * reacVolume);
    M.adjustStaminaLoss(reacVolume);
    if (!M.destroyed) applyDamage(M, 0.6 * reacVolume, "oxy");
    return reacVolume;
  }
}

class ExplosiveLatticeReagent extends BlobReagent {
  path = "/datum/reagent/blob/explosive_lattice";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    const initialVolume = reacVolume;
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    // A spore cloud is too weak to set it off; a real hit blasts everyone around the target
    if (reacVolume >= 10) {
      const t = M.getTurf();
      if (t) {
        const E = world.spawn("/obj/effect/temp_visual/explosion/fast", t);
        E.alpha = 150;
        for (const L of world.inRange(t, 1)) {
          if (!(L instanceof Living)) continue;
          if (factionOf(L).includes(ROLE_BLOB)) continue;
          const aoeVolume = super.reactionMob(L, TOUCH, initialVolume, false, permeabilityProtection(L), O);
          applyDamage(L, 0.4 * aoeVolume, "brute");
        }
      }
      if (!M.destroyed) applyDamage(M, 0.6 * reacVolume, "brute");
    } else applyDamage(M, 0.6 * reacVolume, "brute");
    return reacVolume;
  }
}

class NetworkedFibersReagent extends BlobReagent {
  path = "/datum/reagent/blob/networked_fibers";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    applyDamage(M, 0.6 * reacVolume, "brute");
    if (!M.destroyed) applyDamage(M, 0.6 * reacVolume, "burn");
    return reacVolume;
  }
}

class PressurizedSlimeReagent extends BlobReagent {
  path = "/datum/reagent/blob/pressurized_slime";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    const T = M.getTurf();
    if (T instanceof OpenTurf && prob(reacVolume)) {
      lubeTile(T);
      M.adjustFireStacks(-(reacVolume / 10));
      M.extinguish();
    }
    applyDamage(M, 0.4 * reacVolume, "brute");
    if (!M.destroyed) applyDamage(M, 0.4 * reacVolume, "oxy");
    if (!M.destroyed) M.adjustStaminaLoss(reacVolume);
    return reacVolume;
  }
}

class ReactiveSpinesReagent extends BlobReagent {
  path = "/datum/reagent/blob/reactive_spines";
  // Goes through armor and bio protection: touch protection doesn't reduce the volume
  override reactionMob(M: Living, _method: number, reacVolume: number) {
    if (M.stat === Stat.Dead || M.isType("/mob/living/simple_animal/hostile/blob")) return 0;
    M.adjustBruteLoss(0.8 * reacVolume);
    return reacVolume;
  }
}

class RegenerativeMateriaReagent extends BlobReagent {
  path = "/datum/reagent/blob/regenerative_materia";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    const druggy = M as Living & { druggy?: number };
    if (M.isType("/mob/living/carbon")) druggy.druggy = Math.max((druggy.druggy ?? 0) + reacVolume, 0);
    const reagents = (M as Living & { reagents?: { add(path: string, amount: number): number } }).reagents;
    if (reagents) {
      reagents.add("/datum/reagent/blob/regenerative_materia", 0.2 * reacVolume);
      reagents.add("/datum/reagent/toxin/spore", 0.2 * reacVolume);
    }
    applyDamage(M, 0.7 * reacVolume, "tox");
    return reacVolume;
  }
}

class ReplicatingFoamReagent extends BlobReagent {
  path = "/datum/reagent/blob/replicating_foam";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    applyDamage(M, 0.7 * reacVolume, "brute");
    return reacVolume;
  }
}

class ShiftingFragmentsReagent extends BlobReagent {
  path = "/datum/reagent/blob/shifting_fragments";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    applyDamage(M, 0.7 * reacVolume, "brute");
    return reacVolume;
  }
}

class SynchronousMeshReagent extends BlobReagent {
  path = "/datum/reagent/blob/synchronous_mesh";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    applyDamage(M, 0.2 * reacVolume, "brute");
    if (!M.destroyed && reacVolume) {
      // Surrounded completely, this is 2.4 times the volume in bonus damage, 2.6 times in total
      for (const B of world.inRange(M, 1)) {
        if (!B.isType("/obj/structure/blob") || M.destroyed) continue;
        (B as BlobStructure).blobAttackAnimation(M);
        applyDamage(M, 0.3 * reacVolume, "brute");
      }
    }
    return reacVolume;
  }
}

class ZombifyingPodsReagent extends BlobReagent {
  path = "/datum/reagent/blob/zombifying_pods";
  override reactionMob(M: Living, method: number, reacVolume: number, show: boolean, prot: number, O: Overmind | null) {
    reacVolume = super.reactionMob(M, method, reacVolume, show, prot, O);
    applyDamage(M, 0.6 * reacVolume, "tox");
    // Sleeping in a fight is a bad plan
    if (O && M instanceof Human && M.stat === Stat.Unconscious) {
      M.death();
      const points = rand(5, 10);
      const t = M.getTurf();
      if (t) {
        const BS = world.spawn<BlobSpore>("/mob/living/simple_animal/hostile/blob/blobspore/weak", t);
        BS.overmind = O;
        BS.updateIcons();
        O.blobMobs.add(BS);
        BS.zombify(M);
      }
      O.addPoints(points);
      O.toChat(`<span class='notice'>Gained ${points} resources from the zombification of ${e(M.name)}.</span>`);
    }
    return reacVolume;
  }
}

/** turf/open/MakeSlippery(TURF_WET_LUBE, min_wet_time = 10 SECONDS, wet_time_to_add = 5 SECONDS) */
function lubeTile(T: OpenTurf) {
  T.makeWet(2, 100);
}

// What the blob reagents do inside the body (on_mob_life and on_mob_end_metabolize)
registerReagentEffect("/datum/reagent/blob/cryogenic_poison", {
  life: (M) => {
    M.adjustBruteLoss(0.3 * REAGENTS_EFFECT_MULTIPLIER, false);
    M.adjustFireLoss(0.3 * REAGENTS_EFFECT_MULTIPLIER, false);
    M.adjustToxLoss(0.3 * REAGENTS_EFFECT_MULTIPLIER, false);
    M.updateHealth();
  },
});
registerReagentEffect("/datum/reagent/blob/regenerative_materia", {
  life: (C) => {
    C.adjustToxLoss(1 * REAGENTS_EFFECT_MULTIPLIER);
    // SCREWYHUD_HEALTHY: they feel fully healed, honest
    C.screwyHud = "healthy";
  },
  end: (C) => {
    C.screwyHud = "";
  },
});
/** toxin/spore (toxin_reagents.dm): toxpwr 1, and it fills the eyes. Its toxin damage is the generic toxin rule */
registerReagentEffect("/datum/reagent/toxin/spore", {
  life: (C: Carbon) => {
    (C as Carbon & { damageoverlaytemp?: number }).damageoverlaytemp = 60;
    C.eyeBlurry = Math.max(C.eyeBlurry, 3);
  },
});

// ---------------------------------------------------------------- strains (_blobstrain.dm, _reagent.dm, each strain)

export abstract class BlobStrain {
  abstract path: string;
  name = "";
  description = "";
  color = "#000000";
  /** A colour that's complementary to the normal blob colour */
  complementaryColor = "#000000";
  /** Just damage and on-mob effects; doesn't include blob-tile-only effects */
  shortdesc: string | null = null;
  /** Any long, blob-tile-specific effects */
  effectdesc: string | null = null;
  analyzerdescdamage = "Unknown. Report this bug to a coder, or just adminhelp.";
  analyzerdesceffect = "N/A";
  /** The blobbernaut's attack verb */
  blobbernautMessage = "slams";
  /** Sent to every mob the blob hits */
  message = "The blob strikes you";
  /** Appended to the message for living, non-silicon mobs */
  messageLiving: string | null = null;
  coreRegen = 2;
  resourceDelay = 0;
  pointRate = 2;
  overmind: Overmind;

  constructor(overmind: Overmind) {
    this.overmind = overmind;
  }

  /** Reads the strain's typetree vars. Called by makeStrain() once the subclass's path is set */
  loadVars() {
    const v = resolvedVars(this.path);
    const str = (x: unknown, d: string | null) => (typeof x === "string" ? x : d);
    this.name = str(v.name, this.name) ?? "";
    this.description = str(v.description, this.description) ?? "";
    this.color = str(v.color, this.color) ?? "#000000";
    this.complementaryColor = str(v.complementaryColor, this.complementaryColor) ?? "#000000";
    this.shortdesc = str(v.shortdesc, this.shortdesc);
    this.effectdesc = str(v.effectdesc, this.effectdesc);
    this.analyzerdescdamage = str(v.analyzerdescdamage, this.analyzerdescdamage) ?? "";
    this.analyzerdesceffect = str(v.analyzerdesceffect, this.analyzerdesceffect) ?? "";
    this.blobbernautMessage = str(v.blobbernautMessage, this.blobbernautMessage) ?? "slams";
    this.message = str(v.message, this.message) ?? "";
    this.messageLiving = str(v.messageLiving, this.messageLiving);
    if (typeof v.coreRegen === "number") this.coreRegen = v.coreRegen;
    if (typeof v.pointRate === "number") this.pointRate = v.pointRate;
  }

  /** on_gain(): recolour everything and tell the blob's mobs what they're made of now */
  onGain() {
    this.overmind.color = this.complementaryColor;
    for (const B of blobsOf()) B.updateIcon();
    for (const BM of this.overmind.blobMobs) {
      BM.updateIcons();
      BM.toChat(`Your overmind's blob strain is now: <b><font color="${this.color}">${e(this.name)}</b></font>!`);
      BM.toChat(`The <b><font color="${this.color}">${e(this.name)}</b></font> strain ${e(this.shortdesc ?? this.description)}`);
    }
  }

  onLose() {}

  /** A spore died: what goes into its death cloud */
  onSporedeath(_spore: BlobSpore) {}

  sendMessage(M: Living) {
    let total = this.message;
    if (this.messageLiving && !M.isType("/mob/living/silicon")) total += this.messageLiving;
    total += "!";
    M.toChat(`<span class='userdanger'>${e(total)}</span>`);
  }

  /** core_process(): a second's worth of points and the core's regeneration */
  coreProcess() {
    if (this.resourceDelay <= world.time) {
      this.resourceDelay = world.time + 10;
      this.overmind.addPoints(this.pointRate);
    }
    const core = this.overmind.blobCore;
    if (core) core.objIntegrity = Math.min(core.maxIntegrity, core.objIntegrity + this.coreRegen);
  }

  /** The blob attacks someone */
  attackLiving(L: Living, _nearbyBlobs: BlobStructure[]) {
    this.sendMessage(L);
  }

  /** This blob's blobbernaut attacks someone */
  blobbernautAttack(_L: Living, _blobbernaut: BlobMob) {}

  /** The blob takes damage: returns the damage it actually takes */
  damageReaction(_B: BlobStructure, damage: number, _damageType: DamageType, _damageFlag: DamageFlag, coefficient = 1): number {
    return coefficient * damage;
  }

  /** A blob dies */
  deathReaction(_B: BlobStructure, _damageFlag: DamageFlag, _coefficient = 1) {}

  /** The blob expands from B into newB on T */
  expandReaction(_B: BlobStructure, _newB: BlobStructure, _T: Turf, _O: Overmind | null, _coefficient = 1) {}

  /** A tesla bolt hits the blob: returns false to ignore the damage */
  teslaReaction(_B: BlobStructure, _power: number, _coefficient = 1): boolean | number {
    return 1;
  }

  /** The blob gets hit with water */
  extinguishReaction(_B: BlobStructure, _coefficient = 1) {}

  /** The blob gets EMPed */
  empReaction(_B: BlobStructure, _severity: number, _coefficient = 1) {}

  examine(_user: Mob): string[] {
    return [`<b>Progress to Critical Mass:</b> <span class='notice'>${this.overmind.blobsLegit.size}/${this.overmind.blobwincount}.</span>`];
  }
}

/** Every blob structure this strain's overmind could be colouring (on_gain() walks GLOB.blobs) */
function blobsOf(): BlobStructure[] {
  return [...blobsRef()];
}
let blobsRef: () => Iterable<BlobStructure> = () => [];
/** Set by structures.ts, so this module doesn't import it at load time */
export function setBlobsRef(f: () => Iterable<BlobStructure>) {
  blobsRef = f;
}

/** /datum/blobstrain/reagent: the "legacy" strains, which splash a reagent on whatever they hit */
export abstract class ReagentStrain extends BlobStrain {
  abstract reagent: BlobReagent;
  override attackLiving(L: Living) {
    this.reagent.reactionMob(L, VAPOR, 25, true, permeabilityProtection(L), this.overmind);
    this.sendMessage(L);
  }
  /** Between 10 and 20 damage, reduced by protection, depending on the strain; plus the blobbernaut's own 4 brute */
  override blobbernautAttack(L: Living) {
    this.reagent.reactionMob(L, VAPOR, 20, false, permeabilityProtection(L), this.overmind);
  }
  override onSporedeath(spore: BlobSpore) {
    spore.reagents.add(this.reagent.path, 10);
  }
}

const isAttack = (flag: DamageFlag) => flag === "melee" || flag === "bullet" || flag === "laser";
const sameStrain = (A: BlobStructure, B: BlobStructure) => !!A.overmind && !!B.overmind && A.overmind.blobstrain.path === B.overmind.blobstrain.path;

/** Sets you on fire and burns; bursts into flame when burnt, but water hurts it */
class BlazingOil extends ReagentStrain {
  path = "/datum/blobstrain/reagent/blazing_oil";
  reagent = new BlazingOilReagent();
  override extinguishReaction(B: BlobStructure) {
    B.takeDamage(1.5, "burn", "energy");
  }
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (damageType === "burn" && damageFlag !== "energy") {
      for (const T of world.turfsInRange(B, 1)) {
        if (!(T instanceof OpenTurf)) continue;
        const C = T.contents.find((c) => c.isType("/obj/structure/blob")) as BlobStructure | undefined;
        if (!(C && sameStrain(C, B)) && prob(80) && !T.hotspot) T.hotspot = world.spawn<NonNullable<typeof T.hotspot>>("/obj/effect/hotspot", T);
      }
    }
    if (damageFlag === "fire") return 0;
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
}

/** Brute, burn and toxin damage, and chills the target */
class CryogenicPoison extends ReagentStrain {
  path = "/datum/blobstrain/reagent/cryogenic_poison";
  reagent = new CryogenicPoisonReagent();
}

/** Burn damage and EMPs; fragile */
class ElectromagneticWeb extends ReagentStrain {
  path = "/datum/blobstrain/reagent/electromagnetic_web";
  reagent = new ElectromagneticWebReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType) {
    // Takes full brute damage
    if (damageType === "brute") {
      if (B.bruteResist === 0.5) return damage * 2;
      if (B.bruteResist === 0.25) return damage * 4;
      if (B.bruteResist === 0.1) return damage * 10;
    }
    // A laser does 25 damage, which kills any normal blob
    return damage * 1.25;
  }
  override deathReaction(B: BlobStructure, damageFlag: DamageFlag) {
    // Less than a screen's range, so it can be avoided by standing back
    if (isAttack(damageFlag)) empulse(B.getTurf(), 1, 3);
  }
}

/** Lots of oxygen damage and a little stamina damage; immune to tesla bolts, weak to EMPs */
class EnergizedJelly extends ReagentStrain {
  path = "/datum/blobstrain/reagent/energized_jelly";
  reagent = new EnergizedJellyReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (isAttack(damageFlag) && B.objIntegrity - damage <= 0 && prob(10)) doSparks(rand(2, 4), B);
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
  override teslaReaction() {
    return 0;
  }
  override empReaction(B: BlobStructure, severity: number) {
    const damage = rand(30, 50) - severity * rand(10, 15);
    B.takeDamage(damage, "burn", "energy");
  }
}

/** Brute damage around the target; immune to explosions */
class ExplosiveLattice extends ReagentStrain {
  path = "/datum/blobstrain/reagent/explosive_lattice";
  reagent = new ExplosiveLatticeReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (damageFlag === "bomb") return 0;
    if (!isAttack(damageFlag)) return damage * 1.5;
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
}

/** Heavy brute and burn damage, but it only expands manually, dragging the core along */
class NetworkedFibers extends ReagentStrain {
  path = "/datum/blobstrain/reagent/networked_fibers";
  reagent = new NetworkedFibersReagent();
  override expandReaction(B: BlobStructure, newB: BlobStructure, T: Turf, O: Overmind | null) {
    if (!O && newB.overmind) {
      if (!B.isType("/obj/structure/blob/node")) {
        newB.overmind.addPoints(1);
        newB.qdel();
      }
      return;
    }
    const A = T.area as { type?: string } | null;
    if (T.isType("/turf/open/space") || A?.type?.startsWith("/area/shuttle")) return;
    for (const C of world.inRange(newB, 1)) {
      if (!C.isType("/obj/structure/blob/core") || (C as BlobCore).overmind !== O) continue;
      const coreTurf = C.getTurf()!;
      newB.forceMove(coreTurf);
      (C as BlobCore).forceMove(T);
      C.dir = dirFrom(newB, C);
      O?.addPoints(1);
    }
  }
}

/** Low brute, oxygen and stamina damage, and lubes the floor */
class PressurizedSlime extends ReagentStrain {
  path = "/datum/blobstrain/reagent/pressurized_slime";
  reagent = new PressurizedSlimeReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (isAttack(damageFlag) || damageType !== "burn") this.extinguishArea(B, damage);
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
  override deathReaction(B: BlobStructure, damageFlag: DamageFlag) {
    if (isAttack(damageFlag)) {
      B.visibleMessage("<span class='boldwarning'>The blob ruptures, spraying the area with liquid!</span>");
      this.extinguishArea(B, 50);
    }
  }
  extinguishArea(B: BlobStructure, probChance: number) {
    for (const T of world.turfsInRange(B, 1)) {
      if (!(T instanceof OpenTurf) || !prob(probChance)) continue;
      lubeTile(T);
      for (const O of [...T.contents]) {
        if (O instanceof Living) {
          O.adjustFireStacks(-2.5);
          O.extinguish();
        } else (O as Atom & { extinguish?(): void }).extinguish?.();
      }
    }
  }
}

/** Medium brute damage through armor; lashes out at everything nearby when hit with brute */
class ReactiveSpines extends ReagentStrain {
  path = "/datum/blobstrain/reagent/reactive_spines";
  reagent = new ReactiveSpinesReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    // Is there damage, is it brute, and will the blob survive it
    if (damage && damageType === "brute" && B.objIntegrity - damage > 0) {
      if (damageFlag === "melee") B.visibleMessage("<span class='boldwarning'>The blob retaliates, lashing out!</span>");
      for (const A of [...world.inRange(B, 1)]) if (!A.destroyed) A.blobAct(B);
    }
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
}

/** Toxin damage, and the target believes they're fully healed */
class RegenerativeMateria extends ReagentStrain {
  path = "/datum/blobstrain/reagent/regenerative_materia";
  reagent = new RegenerativeMateriaReagent();
}

/** Medium brute damage; expands again on expanding, and when burnt, but brute hurts it more */
class ReplicatingFoam extends ReagentStrain {
  path = "/datum/blobstrain/reagent/replicating_foam";
  reagent = new ReplicatingFoamReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (damageType === "brute") damage *= 2;
    else if (damageType === "burn" && damage > 0 && B.objIntegrity - damage > 0 && prob(60)) {
      const newB = B.expand(null, null, false);
      if (newB) {
        newB.objIntegrity = B.objIntegrity - damage;
        newB.updateIcon();
      }
    }
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
  override expandReaction(_B: BlobStructure, newB: BlobStructure) {
    if (prob(30)) newB.expand(null, null, false);
  }
}

/** Medium brute damage; blob parts shift away when attacked */
class ShiftingFragments extends ReagentStrain {
  path = "/datum/blobstrain/reagent/shifting_fragments";
  reagent = new ShiftingFragmentsReagent();
  override expandReaction(B: BlobStructure, newB: BlobStructure, T: Turf) {
    if (B.isType("/obj/structure/blob/normal") || (B.isType("/obj/structure/blob/shield") && prob(25))) {
      newB.forceMove(B.getTurf()!);
      B.forceMove(T);
    }
  }
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    if (isAttack(damageFlag) && damage > 0 && B.objIntegrity - damage > 0 && prob(60 - damage)) {
      // Any normal blob, or a quarter of the shields, of the same strain can be swapped with
      const picks: BlobStructure[] = [];
      for (const OB of orangeBlobs(B, 1)) {
        if ((OB.isType("/obj/structure/blob/normal") || (OB.isType("/obj/structure/blob/shield") && prob(25))) && sameStrain(OB, B)) picks.push(OB);
      }
      if (picks.length) {
        // Randomised, or it would always drift towards the lower left
        const targeted = pick(picks);
        const T = targeted.getTurf()!;
        targeted.forceMove(B.getTurf()!);
        B.forceMove(T);
      }
    }
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
}

/** Brute damage that grows with every blob next to the target; spreads its own damage between neighbours */
class SynchronousMesh extends ReagentStrain {
  path = "/datum/blobstrain/reagent/synchronous_mesh";
  reagent = new SynchronousMeshReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag) {
    // Fire and bombs aren't split. Anything else is shared with up to eight neighbours of the same strain
    if (!isAttack(damageFlag)) return damage * 1.25;
    const sharers = orangeBlobs(B, 1).filter((C) => !C.isType("/obj/structure/blob/core") && !C.isType("/obj/structure/blob/node") && sameStrain(C, B));
    const damagesplit = 1 + sharers.length;
    for (const C of sharers) if (!C.destroyed) C.takeDamage(damage / damagesplit, "clone", null, false);
    return damage / damagesplit;
  }
}

/** Very low toxin damage; harvests sleeping targets for resources and zombies, and drops spores */
class ZombifyingPods extends ReagentStrain {
  path = "/datum/blobstrain/reagent/zombifying_pods";
  reagent = new ZombifyingPodsReagent();
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    // Killed outright by an attack of 20 or less: a 30% chance of a fragile spore
    if (isAttack(damageFlag) && damage <= 20 && B.objIntegrity - damage <= 0 && prob(30) && B.overmind) {
      B.visibleMessage("<span class='warning'><b>A spore floats free of the blob!</b></span>");
      const BS = world.spawn<BlobSpore>("/mob/living/simple_animal/hostile/blob/blobspore/weak", B.getTurf());
      BS.overmind = B.overmind;
      BS.updateIcons();
      B.overmind.blobMobs.add(BS);
    }
    return super.damageReaction(B, damage, damageType, damageFlag, coefficient);
  }
  override expandReaction(B: BlobStructure, newB: BlobStructure, T: Turf) {
    if (!prob(10)) return;
    const BS = world.spawn<BlobSpore>("/mob/living/simple_animal/hostile/blob/blobspore/weak", T);
    BS.overmind = B.overmind;
    BS.updateIcons();
    newB.overmind?.blobMobs.add(BS);
  }
}

/** Eats loose items and throws them at targets; the more it holds per blob, the less damage it takes */
class DebrisDevourer extends BlobStrain {
  path = "/datum/blobstrain/debris_devourer";
  /** DEBRIS_DENSITY: items held per blob */
  debrisDensity() {
    const core = this.overmind.blobCore;
    return (core?.contents.length ?? 0) / Math.max(this.overmind.blobsLegit.size, 1);
  }
  override attackLiving(L: Living, nearbyBlobs: BlobStructure[]) {
    this.sendMessage(L);
    for (const blob of nearbyBlobs) this.debrisAttack(L, blob);
  }
  override onSporedeath(spore: BlobSpore) {
    for (let i = 0; i < 3; i++) {
      const I = this.overmind.blobCore?.contents.find((c) => c.isType("/obj/item")) as Item | undefined;
      if (!I || I.destroyed) continue;
      I.forceMove(spore.getTurf()!);
      I.throwAt(edgeTarget(spore, pick([1, 2, 4, 8, 5, 6, 9, 10])), 3, 5, null);
    }
  }
  override expandReaction(_B: BlobStructure, _newB: BlobStructure, T: Turf) {
    const core = this.overmind.blobCore;
    if (!core) return;
    for (const I of [...T.contents]) if (I.isType("/obj/item")) (I as Item).forceMove(core);
  }
  debrisAttack(L: Living, source: Atom) {
    const core = this.overmind.blobCore;
    // As though the items were spread through the blob and its mobs, rather than all in the core
    if (!core || !prob(20 * this.debrisDensity())) return;
    const I = core.contents.find((c) => c.isType("/obj/item")) as Item | undefined;
    if (!I || I.destroyed) return;
    I.forceMove(source.getTurf()!);
    const LT = L.getTurf();
    if (LT) I.throwAt(LT, 2, 5, null);
  }
  override blobbernautAttack(L: Living, blobbernaut: BlobMob) {
    this.debrisAttack(L, blobbernaut);
  }
  /** Incoming damage is reduced by the items held per blob, up to 10 */
  override damageReaction(_B: BlobStructure, damage: number, _t: DamageType, _f: DamageFlag, coefficient = 1) {
    return Math.round(Math.max(coefficient * damage - Math.min(coefficient * this.debrisDensity(), 10), 0));
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    const reduction = Math.round(Math.max(Math.min(this.debrisDensity(), 10), 0));
    if (user instanceof Observer) out.push(`<span class='notice'>Absorbed debris is currently reducing incoming damage by ${reduction}</span>`);
    else if (reduction === 0) out.push("<span class='notice'>There is not currently enough absorbed debris to reduce damage.</span>");
    else if (reduction <= 3) out.push("<span class='notice'>Absorbed debris is currently reducing incoming damage by a very low amount.</span>");
    else if (reduction <= 7) out.push("<span class='notice'>Absorbed debris is currently reducing incoming damage by a low amount.</span>");
    else out.push("<span class='notice'>Absorbed debris is currently reducing incoming damage by a medium amount.</span>");
    return out;
  }
}

/**
 * /datum/blobstrain/multiplex: several strains at once, each reacting at a reduced share (one is 80%, two are 60%
 * each, and so on). Never picked at random; admins build it from a list of strains
 */
export class MultiplexStrain extends BlobStrain {
  path = "/datum/blobstrain/multiplex";
  blobstrains: BlobStrain[] = [];
  typeshare = 1;
  constructor(overmind: Overmind, strains: (string | BlobStrain)[]) {
    super(overmind);
    for (const bt of strains) {
      if (typeof bt === "string") {
        const s = makeStrain(bt, overmind);
        if (s) this.blobstrains.push(s);
      } else {
        bt.overmind = overmind;
        this.blobstrains.push(bt);
      }
    }
    this.typeshare = 0.8 * this.blobstrains.length - (this.blobstrains.length - 1);
  }
  override damageReaction(B: BlobStructure, damage: number, damageType: DamageType, damageFlag: DamageFlag, coefficient = 1) {
    let total = 0;
    for (const bt of this.blobstrains) total += bt.damageReaction(B, damage, damageType, damageFlag, coefficient * this.typeshare);
    return total;
  }
  override deathReaction(B: BlobStructure, damageFlag: DamageFlag, coefficient = 1) {
    for (const bt of this.blobstrains) bt.deathReaction(B, damageFlag, coefficient * this.typeshare);
  }
  override expandReaction(B: BlobStructure, newB: BlobStructure, T: Turf, O: Overmind | null, coefficient = 1) {
    for (const bt of this.blobstrains) bt.expandReaction(B, newB, T, O, coefficient * this.typeshare);
  }
  override teslaReaction(B: BlobStructure, power: number, coefficient = 1) {
    let total = 0;
    for (const bt of this.blobstrains) total += Number(bt.teslaReaction(B, power, coefficient * this.typeshare));
    return prob((total / Math.max(this.blobstrains.length, 1)) * 100) ? 1 : 0;
  }
  override extinguishReaction(B: BlobStructure, coefficient = 1) {
    for (const bt of this.blobstrains) bt.extinguishReaction(B, coefficient * this.typeshare);
  }
  override empReaction(B: BlobStructure, severity: number, coefficient = 1) {
    for (const bt of this.blobstrains) bt.empReaction(B, severity, coefficient * this.typeshare);
  }
}

// ---------------------------------------------------------------- helpers

/** Every blob structure within `range` of B, B excluded (orange()) */
export function orangeBlobs(B: Atom, range: number): BlobStructure[] {
  const out: BlobStructure[] = [];
  for (const A of world.inRange(B, range)) if (A !== B && A.isType("/obj/structure/blob")) out.push(A as BlobStructure);
  return out;
}

/** get_dir(): the direction from a to b */
export function dirFrom(a: Atom, b: Atom): number {
  const ta = a.getTurf();
  const tb = b.getTurf();
  if (!ta || !tb) return 0;
  let d = 0;
  if (tb.y > ta.y) d |= 1;
  else if (tb.y < ta.y) d |= 2;
  if (tb.x > ta.x) d |= 4;
  else if (tb.x < ta.x) d |= 8;
  return d;
}

/** get_edge_target_turf(): the map edge in a direction */
function edgeTarget(from: Atom, dir: number): Turf {
  const t = from.getTurf()!;
  const lvl = world.level(t.z);
  let x = t.x;
  let y = t.y;
  if (dir & 1) y = lvl ? lvl.height : y;
  if (dir & 2) y = 1;
  if (dir & 4) x = lvl ? lvl.width : x;
  if (dir & 8) x = 1;
  return world.turfAt(x, y, t.z) ?? t;
}

const STRAINS: Record<string, new (o: Overmind) => BlobStrain> = {
  "/datum/blobstrain/reagent/blazing_oil": BlazingOil,
  "/datum/blobstrain/reagent/cryogenic_poison": CryogenicPoison,
  "/datum/blobstrain/reagent/electromagnetic_web": ElectromagneticWeb,
  "/datum/blobstrain/reagent/energized_jelly": EnergizedJelly,
  "/datum/blobstrain/reagent/explosive_lattice": ExplosiveLattice,
  "/datum/blobstrain/reagent/networked_fibers": NetworkedFibers,
  "/datum/blobstrain/reagent/pressurized_slime": PressurizedSlime,
  "/datum/blobstrain/reagent/reactive_spines": ReactiveSpines,
  "/datum/blobstrain/reagent/regenerative_materia": RegenerativeMateria,
  "/datum/blobstrain/reagent/replicating_foam": ReplicatingFoam,
  "/datum/blobstrain/reagent/shifting_fragments": ShiftingFragments,
  "/datum/blobstrain/reagent/synchronous_mesh": SynchronousMesh,
  "/datum/blobstrain/reagent/zombifying_pods": ZombifyingPods,
  "/datum/blobstrain/debris_devourer": DebrisDevourer,
};

/** GLOB.valid_blobstrains: every strain except the abstract reagent base and multiplex */
export function validBlobstrains(): string[] {
  const out = subtypesOf("/datum/blobstrain").filter((p) => p !== "/datum/blobstrain" && p !== "/datum/blobstrain/reagent" && p !== "/datum/blobstrain/multiplex");
  return out.filter((p) => STRAINS[p]);
}

export function makeStrain(path: string, overmind: Overmind): BlobStrain | null {
  const C = STRAINS[path];
  if (!C) return null;
  const s = new C(overmind);
  s.loadVars();
  return s;
}

/** A strain's name from the typetree, without making one */
export function strainName(path: string): string {
  return String(resolvedVars(path).name ?? path.split("/").pop());
}
