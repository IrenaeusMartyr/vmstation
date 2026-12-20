// /datum/reagent/toxin (modules/reagents/chemistry/reagents/toxin_reagents.dm): poisons and acids. Every toxin does
// its toxpwr in toxin damage each tick, on top of whatever else it does.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { Reagent, ReagentMethod, REM, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { healBodypartDamage, getBodypart, BODY_ZONE_L_ARM, BODY_ZONE_R_ARM, BODY_ZONE_L_LEG, BODY_ZONE_R_LEG, BODYPART_ORGANIC } from "../mobs/bodyparts";
import { organs } from "../medical/organs";
import { canHeartattack, undergoingCardiacArrest, setHeartattack } from "../medical/internal_organs/heart";
import { hasDNA, randmuti, easyRandmut, updateappearance, domutcheck } from "../genetics/dna";
import { POSITIVE, NEGATIVE, MINOR_NEGATIVE } from "../genetics/mutation";
import { adjustPlasma } from "../antag/xeno_organs";
import { atmosSpawnAir } from "../atmos/air";
import { T20C } from "../atmos/gas";
import { edgeTarget } from "../effects/edge";
import { livingSay } from "../speech";
import { prob, rand, pick, pTheir, roundTo } from "../util";
import { log, LogCategory } from "../../log";

/** NUTRITION_LEVEL_STARVING: below this a mob is starving */
const NUTRITION_LEVEL_STARVING = 150;

/** A 2x2 transform of the map planes, BYOND's [a, b, d, e] with y up */
type ScreenMatrix = [number, number, number, number];
const IDENTITY: ScreenMatrix = [1, 0, 0, 1];
/** The last transform sent to each mob's screen, so skewium can stack on it */
const screenTransforms = new WeakMap<Living, ScreenMatrix>();

/** Animates the mob's map planes to `matrix` over `ms` milliseconds, then sways between it and `back` if given */
function transformScreen(M: Living, matrix: ScreenMatrix, ms: number, back?: ScreenMatrix): void {
  screenTransforms.set(M, matrix);
  M.client?.sendFx({ kind: "screen", matrix, back, duration: ms });
}

/** matrix(degrees, MATRIX_ROTATE): BYOND turns clockwise */
function rotation(degrees: number): ScreenMatrix {
  const r = (degrees * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)];
}

/** spew_organ(): throws up some of the mob's organs, out towards wherever it's facing */
function spewOrgan(C: Carbon, power = 5, amt = 1): void {
  for (let i = 0; i < amt; i++) {
    const internal = organs(C);
    if (!internal.length) break; // Guess we're out of organs!
    const guts = pick(internal);
    const T = C.getTurf();
    guts.remove(C);
    if (T) guts.forceMove(T);
    const throwTarget = edgeTarget(guts, C.dir);
    if (throwTarget) guts.throwAt(throwTarget, power, 4, C);
  }
}

export class ToxinReagent extends Reagent {
  override type = "/datum/reagent/toxin";
  override name = "Toxin";
  override description = "A toxic chemical.";
  override color = "#CF3600";
  override tasteDescription = "bitterness";
  override tasteMult = 1.2;
  toxpwr = 1.5;
  /** Won't produce a pain message when processed by the liver if there isn't another non-silent toxin present */
  silentToxin = false;

  override onMobLife(M: ReagentMob): void {
    if (this.toxpwr) (M as unknown as Living).adjustToxLoss(this.toxpwr * REM, false);
    super.onMobLife(M);
  }
}

registerReagent(ToxinReagent);

/** /datum/reagent/toxin/mutagen */
class MutagenReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/mutagen";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (!super.reactionMob(M, method, reacVolume, showMessage, touchProtection)) {
      return false;
    }
    if (!(M instanceof Carbon) || !hasDNA(M)) {
      return true; // No robots, AIs, aliens, Ians or other mobs should be affected by this.
    }
    if ((method === ReagentMethod.Vapor && prob(Math.min(33, reacVolume))) || method === ReagentMethod.Ingest || method === ReagentMethod.Patch || method === ReagentMethod.Inject) {
      randmuti(M);
      if (prob(98)) {
        easyRandmut(M, NEGATIVE + MINOR_NEGATIVE);
      } else {
        easyRandmut(M, POSITIVE);
      }
      updateappearance(M);
      domutcheck(M);
    }
    return true;
  }

  override onMobLife(C: Carbon): void {
    C.radiation += 5;
    super.onMobLife(C);
  }
}
registerReagent(MutagenReagent);

/** /datum/reagent/toxin/plasma */
class PlasmaReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/plasma";

  override onMobLife(C: Carbon): void {
    if (this.holder!.has("/datum/reagent/medicine/epinephrine")) {
      this.holder!.remove("/datum/reagent/medicine/epinephrine", 2 * REM);
    }
    adjustPlasma(C, 20);
    super.onMobLife(C);
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    if (!O || !reacVolume) {
      return;
    }
    const temp = this.holder ? this.holder.chemTemp : T20C;
    atmosSpawnAir(O, `plasma=${reacVolume};TEMP=${temp}`);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    const temp = this.holder ? this.holder.chemTemp : T20C;
    atmosSpawnAir(T, `plasma=${reacVolume};TEMP=${temp}`);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      M.adjustFireStacks(reacVolume / 5);
      return true;
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(PlasmaReagent);

/** /datum/reagent/toxin/lexorin */
class LexorinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/lexorin";

  override onMobLife(C: Carbon): void {
    if (!C.hasTrait(Trait.NoBreath)) {
      C.adjustOxyLoss(5, false);
      C.losebreath += 2;
      if (prob(20)) {
        C.emote("gasp");
      }
    }
    super.onMobLife(C);
  }
}
registerReagent(LexorinReagent);

/** /datum/reagent/toxin/slimejelly */
class SlimejellyReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/slimejelly";

  override onMobLife(M: Carbon): void {
    if (prob(10)) {
      M.toChat("<span class='danger'>Your insides are burning!</span>");
      M.adjustToxLoss(rand(20, 60) * REM, false);
    } else if (prob(40)) {
      healBodypartDamage(M, 5 * REM);
    }
    super.onMobLife(M);
  }
}
registerReagent(SlimejellyReagent);

/** /datum/reagent/toxin/minttoxin */
class MinttoxinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/minttoxin";

  override onMobLife(M: Carbon): void {
    if (M.hasTrait(Trait.Fat)) {
      M.gib();
    }
    super.onMobLife(M);
  }
}
registerReagent(MinttoxinReagent);

/** /datum/reagent/toxin/zombiepowder */
class ZombiepowderReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/zombiepowder";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.fakedeath(this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.cureFakedeath(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.adjustOxyLoss(0.5 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(ZombiepowderReagent);

/** /datum/reagent/toxin/ghoulpowder */
class GhoulpowderReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/ghoulpowder";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.FakeDeath, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.FakeDeath, this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.adjustOxyLoss(1 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(GhoulpowderReagent);

/** /datum/reagent/toxin/mindbreaker */
class MindbreakerReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/mindbreaker";

  override onMobLife(M: Carbon): void {
    M.hallucination += 5;
    super.onMobLife(M);
  }
}
registerReagent(MindbreakerReagent);

/** /datum/reagent/toxin/plantbgone */
class PlantbgoneReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/plantbgone";

  override reactionObj(O: Obj, reacVolume: number): void {
    if (O.isType("/obj/structure/alien/weeds")) {
      O.takeDamage(rand(15, 35), "brute"); // Kills alien weeds pretty fast
    } else if (O.isType("/obj/structure/glowshroom")) { // even a small amount is enough to kill it
      O.qdel();
    } else if (O.isType("/obj/structure/spacevine")) {
      super.reactionObj(O, reacVolume);
    }
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Vapor) {
      if (M instanceof Carbon) {
        const C = M;
        if (!(C instanceof Human) || !C.slots.wear_mask) { // If not wearing a mask
          const damage = Math.min(roundTo(0.4 * reacVolume, 0.1), 10);
          C.adjustToxLoss(damage);
        }
      }
    }
    return true;
  }
}
registerReagent(PlantbgoneReagent);

/** /datum/reagent/toxin/pestkiller */
class PestkillerReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/pestkiller";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
    if (M.mobBiotypes.includes("bug")) {
      const damage = Math.min(roundTo(0.4 * reacVolume, 0.1), 10);
      M.adjustToxLoss(damage);
    }
    return true;
  }
}
registerReagent(PestkillerReagent);

/** /datum/reagent/toxin/spore */
class SporeReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/spore";

  override onMobLife(C: Carbon): void {
    C.damageoverlaytemp = 60;
    C.updateDamageHud();
    C.blurEyes(3);
    super.onMobLife(C);
  }
}
registerReagent(SporeReagent);

/** /datum/reagent/toxin/spore_burning */
class SporeBurningReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/spore_burning";

  override onMobLife(M: Carbon): void {
    M.adjustFireStacks(2);
    M.igniteMob();
    super.onMobLife(M);
  }
}
registerReagent(SporeBurningReagent);

/** /datum/reagent/toxin/chloralhydrate */
class ChloralhydrateReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/chloralhydrate";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 1 && this.currentCycle <= 10) {
      M.confused += 2;
      M.drowsyness += 2;
    } else if (this.currentCycle >= 10 && this.currentCycle <= 50) {
      M.sleeping(4000);
    } else if (this.currentCycle >= 51) {
      M.sleeping(4000);
      M.adjustToxLoss((this.currentCycle - 50) * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(ChloralhydrateReagent);

/** /datum/reagent/toxin/fakebeer */
class FakebeerReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/fakebeer";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 1 && this.currentCycle <= 50) {
      M.sleeping(4000);
    } else if (this.currentCycle >= 51) {
      M.sleeping(4000);
      M.adjustToxLoss((this.currentCycle - 50) * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(FakebeerReagent);

/** /datum/reagent/toxin/mutetoxin */
class MutetoxinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/mutetoxin";

  override onMobLife(M: Carbon): void {
    M.silent = Math.max(M.silent, 3);
    super.onMobLife(M);
  }
}
registerReagent(MutetoxinReagent);

/** /datum/reagent/toxin/staminatoxin */
class StaminatoxinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/staminatoxin";
  /** The stamina damage a tick, falling off from 13 to 3 */
  strength = 13;

  override onMobLife(M: Carbon): void {
    M.adjustStaminaLoss(REM * this.strength, false);
    this.strength = Math.max(this.strength - 1, 3);
    super.onMobLife(M);
  }
}
registerReagent(StaminatoxinReagent);

/** /datum/reagent/toxin/polonium */
class PoloniumReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/polonium";

  override onMobLife(M: Carbon): void {
    M.radiation += 4;
    super.onMobLife(M);
  }
}
registerReagent(PoloniumReagent);

/** /datum/reagent/toxin/histamine */
class HistamineReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/histamine";

  override onMobLife(M: Carbon): void {
    if (prob(50)) {
      const choice = pick([1, 2, 3, 4]);
      if (choice === 1) {
        M.toChat("<span class='danger'>You can barely see!</span>");
        M.blurEyes(3);
      } else if (choice === 2) {
        M.emote("cough");
      } else if (choice === 3) {
        M.emote("sneeze");
      } else if (choice === 4) {
        if (prob(75)) {
          M.toChat("You scratch at an itch.");
          M.adjustBruteLoss(2 * REM, false);
        }
      }
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustOxyLoss(2 * REM, false);
    M.adjustBruteLoss(2 * REM, false, false, BODYPART_ORGANIC);
    M.adjustToxLoss(2 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(HistamineReagent);

/** /datum/reagent/toxin/formaldehyde */
class FormaldehydeReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/formaldehyde";

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      this.holder!.add("/datum/reagent/toxin/histamine", pick([5, 15]));
      this.holder!.remove("/datum/reagent/toxin/formaldehyde", 1.2);
    } else {
      super.onMobLife(M);
    }
  }
}
registerReagent(FormaldehydeReagent);

/** /datum/reagent/toxin/venom */
class VenomReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/venom";

  override onMobLife(M: Carbon): void {
    this.toxpwr = 0.2 * this.volume;
    M.adjustBruteLoss((0.3 * this.volume) * REM, false);
    if (prob(15)) {
      M.reagents.add("/datum/reagent/toxin/histamine", pick([5, 10]));
      M.reagents.remove("/datum/reagent/toxin/venom", 1.1);
    } else {
      super.onMobLife(M);
    }
  }
}
registerReagent(VenomReagent);

/** /datum/reagent/toxin/fentanyl */
class FentanylReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/fentanyl";

  override onMobLife(M: Carbon): void {
    M.adjustOrganLoss("brain", 3 * REM, 150);
    if (M.toxLoss <= 60) {
      M.adjustToxLoss(1 * REM, false);
    }
    if (this.currentCycle >= 4) {
      world.events.emit("moodEvent", M, "smacked out", "narcotic_heavy", this.name);
    }
    if (this.currentCycle >= 18) {
      M.sleeping(4000);
    }
    super.onMobLife(M);
  }
}
registerReagent(FentanylReagent);

/** /datum/reagent/toxin/cyanide */
class CyanideReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/cyanide";

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      M.losebreath += 1;
    }
    if (prob(8)) {
      M.toChat("You feel horrendously weak!");
      M.stun(4000);
      M.adjustToxLoss(2 * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(CyanideReagent);

/** /datum/reagent/toxin/itching_powder */
class ItchingPowderReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/itching_powder";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      if (M instanceof Carbon) M.reagents.add("/datum/reagent/toxin/itching_powder", reacVolume);
    }
    return true;
  }

  override onMobLife(M: Carbon): void {
    if (prob(15)) {
      M.toChat("You scratch at your head.");
      M.adjustBruteLoss(0.2 * REM, false);
    }
    if (prob(15)) {
      M.toChat("You scratch at your leg.");
      M.adjustBruteLoss(0.2 * REM, false);
    }
    if (prob(15)) {
      M.toChat("You scratch at your arm.");
      M.adjustBruteLoss(0.2 * REM, false);
    }
    if (prob(3)) {
      M.reagents.add("/datum/reagent/toxin/histamine", rand(1, 3));
      M.reagents.remove("/datum/reagent/toxin/itching_powder", 1.2);
      return;
    }
    super.onMobLife(M);
  }
}
registerReagent(ItchingPowderReagent);

/** /datum/reagent/toxin/initropidril */
class InitropidrilReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/initropidril";

  override onMobLife(C: Carbon): void {
    if (prob(25)) {
      const pickedOption = rand(1, 3);
      if (pickedOption === 1) {
        C.paralyze(6000);
      } else if (pickedOption === 2) {
        C.losebreath += 10;
        C.adjustOxyLoss(rand(5, 25), false);
      } else if (pickedOption === 3) {
        if (!undergoingCardiacArrest(C) && canHeartattack(C)) {
          setHeartattack(C, true);
          if (C.stat === Stat.Conscious) {
            C.visibleMessage(`<span class='userdanger'>${escapeHtml(C.name)} clutches at ${pTheir(C)} chest as if ${pTheir(C)} heart stopped!</span>`);
          }
        } else {
          C.losebreath += 10;
          C.adjustOxyLoss(rand(5, 25), false);
        }
      }
    }
    super.onMobLife(C);
  }
}
registerReagent(InitropidrilReagent);

/** /datum/reagent/toxin/pancuronium */
class PancuroniumReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/pancuronium";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 10) {
      M.stun(4000);
    }
    if (prob(20)) {
      M.losebreath += 4;
    }
    super.onMobLife(M);
  }
}
registerReagent(PancuroniumReagent);

/** /datum/reagent/toxin/sodium_thiopental */
class SodiumThiopentalReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/sodium_thiopental";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 10) {
      M.sleeping(4000);
    }
    M.adjustStaminaLoss(10 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(SodiumThiopentalReagent);

/** /datum/reagent/toxin/sulfonal */
class SulfonalReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/sulfonal";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 22) {
      M.sleeping(4000);
    }
    super.onMobLife(M);
  }
}
registerReagent(SulfonalReagent);

/** /datum/reagent/toxin/amanitin */
class AmanitinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/amanitin";

  override onMobDelete(M: Living): void {
    const toxdamage = this.currentCycle * 3 * REM;
    log(LogCategory.Attack, `${M.name} has taken ${toxdamage} toxin damage from amanitin toxin`);
    M.adjustToxLoss(toxdamage);
    super.onMobDelete(M);
  }
}
registerReagent(AmanitinReagent);

/** /datum/reagent/toxin/lipolicide */
class LipolicideReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/lipolicide";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      if (M.nutrition <= NUTRITION_LEVEL_STARVING) {
        M.adjustToxLoss(1 * REM, false);
      }
      M.adjustNutrition(-3); // making the chef more valuable, one meme trap at a time
      M.overeatduration = 0;
    }
    super.onMobLife(M);
  }
}
registerReagent(LipolicideReagent);

/** /datum/reagent/toxin/coniine */
class ConiineReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/coniine";

  override onMobLife(M: Carbon): void {
    M.losebreath += 5;
    super.onMobLife(M);
  }
}
registerReagent(ConiineReagent);

/** /datum/reagent/toxin/spewium */
class SpewiumReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/spewium";

  override onMobLife(C: Carbon): void {
    super.onMobLife(C);
    if (this.currentCycle >= 11 && prob(Math.min(50, this.currentCycle))) {
      C.vomit(10, prob(10), prob(50), rand(0, 4), true, prob(30));
      for (const R of C.reagents.list.filter((R) => R.isType("/datum/reagent/toxin"))) {
        if (R !== this) {
          C.reagents.remove(R.type, 1);
        }
      }
    }
  }

  override overdoseProcess(C: Carbon): void {
    super.overdoseProcess(C);
    if (this.currentCycle >= 33 && prob(15)) {
      spewOrgan(C);
      C.vomit(0, true, true, 4);
      C.toChat("<span class='userdanger'>You feel something lumpy come up as you vomit.</span>");
    }
  }
}
registerReagent(SpewiumReagent);

/** /datum/reagent/toxin/curare */
class CurareReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/curare";

  override onMobLife(M: Carbon): void {
    if (this.currentCycle >= 11) {
      M.paralyze(6000);
    }
    M.adjustOxyLoss(1 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(CurareReagent);

/** /datum/reagent/toxin/heparin */
class HeparinReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/heparin";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      const H = M;
      H.bleedRate = Math.min(H.bleedRate + 2, 8);
      H.adjustBruteLoss(1, false); // Brute damage increases with the amount they're bleeding
    }
    super.onMobLife(M);
  }
}
registerReagent(HeparinReagent);

/** /datum/reagent/toxin/rotatium */
class RotatiumReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/rotatium";

  override onMobLife(M: Carbon): void {
    if (M.client) {
      if (this.currentCycle >= 20 && this.currentCycle % 20 === 0) {
        const degrees = Math.min(Math.floor(this.currentCycle / 20), 89); // By this point the player is probably puking and quitting anyway
        transformScreen(M, rotation(degrees), 500, rotation(-degrees));
      }
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    if (M?.client) {
      transformScreen(M, IDENTITY, 500);
    }
    super.onMobEndMetabolize(M);
  }
}
registerReagent(RotatiumReagent);

/** /datum/reagent/toxin/skewium */
class SkewiumReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/skewium";

  override onMobLife(M: Carbon): void {
    if (M.client) {
      if (this.currentCycle >= 5 && this.currentCycle % 3 === 0) {
        const intensity = 8;
        const skew: ScreenMatrix = [1, rand(-intensity, intensity), rand(-intensity, intensity), 1];
        let newmatrix = skew;
        if (prob(33)) { // 1/3rd of the time, let's make it stack with the previous matrix! Mwhahahaha!
          const [a, b, d, e] = screenTransforms.get(M) ?? IDENTITY;
          newmatrix = [skew[0] * a + skew[1] * d, skew[0] * b + skew[1] * e, skew[2] * a + skew[3] * d, skew[2] * b + skew[3] * e];
        }
        transformScreen(M, newmatrix, 500, [-newmatrix[0], -newmatrix[1], -newmatrix[2], -newmatrix[3]]);
      }
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    if (M?.client) {
      transformScreen(M, IDENTITY, 500);
    }
    super.onMobEndMetabolize(M);
  }
}
registerReagent(SkewiumReagent);

/** /datum/reagent/toxin/anacea */
class AnaceaReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/anacea";

  override onMobLife(M: Carbon): void {
    let removeAmt = 5;
    if (this.holder!.has("/datum/reagent/medicine/calomel") || this.holder!.has("/datum/reagent/medicine/pen_acid")) {
      removeAmt = 0.5;
    }
    for (const R of M.reagents.list.filter((R) => R.isType("/datum/reagent/medicine"))) {
      M.reagents.remove(R.type, removeAmt);
    }
    super.onMobLife(M);
  }
}
registerReagent(AnaceaReagent);

/** /datum/reagent/toxin/acid */
class AcidReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/acid";
  /** the amount of protection removed from the armour */
  acidpwr = 10;

  override reactionMob(C: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, _touchProtection = 0): boolean {
    if (!(C instanceof Carbon)) {
      return false;
    }
    reacVolume = roundTo(reacVolume, 0.1);
    if (method === ReagentMethod.Ingest) {
      C.adjustBruteLoss(Math.min(6 * this.toxpwr, reacVolume * this.toxpwr));
      return true;
    }
    if (method === ReagentMethod.Inject) {
      C.adjustBruteLoss(1.5 * Math.min(6 * this.toxpwr, reacVolume * this.toxpwr));
      return true;
    }
    C.acidAct(this.acidpwr, reacVolume);
    return true;
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    if (O.loc instanceof Living) { // handled in human acid_act()
      return;
    }
    reacVolume = roundTo(reacVolume, 0.1);
    O.acidAct(this.acidpwr, reacVolume);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    reacVolume = roundTo(reacVolume, 0.1);
    T.acidAct(this.acidpwr, reacVolume);
  }
}
registerReagent(AcidReagent);

/** /datum/reagent/toxin/acid/fluacid */
class FluacidReagent extends AcidReagent {
  override type = "/datum/reagent/toxin/acid/fluacid";

  override onMobLife(M: Carbon): void {
    M.adjustFireLoss(this.currentCycle / 10, false);
    super.onMobLife(M);
  }
}
registerReagent(FluacidReagent);

/** /datum/reagent/toxin/delayed */
class DelayedReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/delayed";
  actualMetaboliztionRate = REAGENTS_METABOLISM;
  actualToxpwr = 5;
  delay = 3000;

  override onMobLife(M: Carbon): void {
    if (this.currentCycle > this.delay) {
      this.holder!.remove(this.type, this.actualMetaboliztionRate * M.metabolismEfficiency);
      M.adjustToxLoss(this.actualToxpwr * REM, false);
      if (prob(10)) {
        M.paralyze(2000);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(DelayedReagent);

/** /datum/reagent/toxin/mimesbane */
class MimesbaneReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/mimesbane";

  override onMobMetabolize(L: Living): void {
    L.traits.add(Trait.EmoteMute, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.EmoteMute, this.type);
  }
}
registerReagent(MimesbaneReagent);

/** /datum/reagent/toxin/bonehurtingjuice */
class BonehurtingjuiceReagent extends ToxinReagent {
  override type = "/datum/reagent/toxin/bonehurtingjuice";

  override onMobMetabolize(M: Living): void {
    livingSay(M, "oof ouch my bones", { forced: "/datum/reagent/toxin/bonehurtingjuice" });
  }

  override onMobLife(M: Carbon): void {
    M.adjustStaminaLoss(7.5, false);
    if (prob(20)) {
      const choice = rand(1, 3);
      if (choice === 1) {
        const possibleSays = ["oof.", "ouch!", "my bones.", "oof ouch.", "oof ouch my bones."];
        livingSay(M, pick(possibleSays), { forced: "/datum/reagent/toxin/bonehurtingjuice" });
      } else if (choice === 2) {
        const possibleMes = ["oofs softly.", "looks like their bones hurt.", "grimaces, as though their bones hurt."];
        livingSay(M, "*custom " + pick(possibleMes), { forced: "/datum/reagent/toxin/bonehurtingjuice" });
      } else if (choice === 3) {
        M.toChat("<span class='warning'>Your bones hurt!</span>");
      }
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(4) && M instanceof Carbon) { // big oof
      let selectedPart = BODY_ZONE_L_ARM;
      const choice = rand(1, 4);
      if (choice === 2) {
        selectedPart = BODY_ZONE_R_ARM;
      } else if (choice === 3) {
        selectedPart = BODY_ZONE_L_LEG;
      } else if (choice === 4) {
        selectedPart = BODY_ZONE_R_LEG;
      }
      const bp = getBodypart(M, selectedPart);
      if (!(M instanceof Human && (M.species.id === "skeleton" || M.species.id === "plasmaman"))) { // We're so sorry skeletons, you're so misunderstood
        if (bp) {
          bp.receiveDamage(0, 0, 200);
          M.playSound("desceration", 50, true, -1);
          M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)}'s bones hurt too much!!</span>`, "<span class='danger'>Your bones hurt too much!!</span>");
          livingSay(M, "OOF!!", { forced: "/datum/reagent/toxin/bonehurtingjuice" });
        } else { // SUCH A LUST FOR REVENGE!!!
          M.toChat("<span class='warning'>A phantom limb hurts!</span>");
          livingSay(M, "Why are we still here, just to suffer?", { forced: "/datum/reagent/toxin/bonehurtingjuice" });
        }
      } else { // you just want to socialize
        if (bp) {
          M.playSound("desceration", 50, true, -1);
          M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} rattles loudly and flails around!!</span>`, "<span class='danger'>Your bones hurt so much that your missing muscles spasm!!</span>");
          livingSay(M, "OOF!!", { forced: "/datum/reagent/toxin/bonehurtingjuice" });
          bp.receiveDamage(200, 0, 0); // But I don't think we should
        } else {
          M.toChat("<span class='warning'>Your missing arm aches from wherever you left it.</span>");
          M.emote("sigh");
        }
      }
    }
    super.overdoseProcess(M);
  }
}
registerReagent(BonehurtingjuiceReagent);

