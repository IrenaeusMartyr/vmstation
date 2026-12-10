// /datum/reagent/consumable/ethanol (modules/reagents/chemistry/reagents/alcohol_reagents.dm): booze. Its boozepwr
// decides how drunk it gets you and how hard it is on the liver; splashed on, it burns, sterilises surgery and washes
// the ink off paper.
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { REM, REAGENTS_METABOLISM, ReagentMethod, registerReagent, type ReagentMob } from "./reagent";
import { ConsumableReagent } from "./food_reagents";
import { Liver } from "../medical/internal_organs/liver";
import { canHeartattack, undergoingCardiacArrest, setHeartattack } from "../medical/internal_organs/heart";
import { Paper, Book } from "../items/paperwork";
import { surgeriesOf } from "../medical/surgery";
import { adjustOrganLoss, getOrgan, removeOrgan } from "../medical/organs";
import { gainTrauma, cureTrauma, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_ABSOLUTE, type BrainTrauma } from "../medical/traumas";
import { forceContractDisease, makeDisease } from "../disease/disease";
import type { Living } from "../mobs/living";
import { Carbon, Human, BLOOD_VOLUME_NORMAL } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { healBodypartDamage } from "../mobs/bodyparts";
import { Shield } from "../combat/shields";
import { hallucinate, playSoundLocal } from "../hallucination";
import { BODYTEMP_NORMAL, BODYTEMP_HEAT_DAMAGE_LIMIT, TEMPERATURE_DAMAGE_COEFFICIENT } from "../atmos/breathing";
import { T0C } from "../atmos/gas";
import { DWARFISM } from "../genetics/mutation";
import { doTeleport, TELEPORT_CHANNEL_WORMHOLE } from "../effects/teleport";
import { mindOf } from "../mind";
import { Changeling } from "../antag/changeling";
import { Revolutionary } from "../antag/revolution";
import { Wizard } from "../antag/wizard";
import { prob, rand, pick, clamp, englishList, pTheir } from "../util";
import { dirTo } from "@vmstation/shared";

/** ALCOHOL_THRESHOLD_MODIFIER: how much drunkenness a unit of booze can build up to */
const ALCOHOL_THRESHOLD_MODIFIER = 1;
/** ALCOHOL_RATE: how quickly booze gets you drunk */
const ALCOHOL_RATE = 0.005;
/** ALCOHOL_EXPONENT: how much harder strong booze is on the liver */
const ALCOHOL_EXPONENT = 1.6;

/** MIMEDRINK_SILENCE_DURATION: ends up being 60 seconds given 1 tick every 2 seconds */
const MIMEDRINK_SILENCE_DURATION = 30;
/** NUTRITION_LEVEL_STARVING: below this a mob is starving */
const NUTRITION_LEVEL_STARVING = 150;

/** BlendRGB(): `amount` of the way from one colour to the other */
function blendRGB(from: string, to: string, amount: number): string {
  const rgb = (c: string) => {
    const n = parseInt(c.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = rgb(from);
  const b = rgb(to);
  return `#${a.map((x, i) => Math.round(x + (b[i] - x) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** Whether the mob's mind has a trait (HAS_TRAIT(M.mind, ...)) */
function mindHasTrait(M: Living, trait: Trait): boolean {
  return !!M.mind && mindOf(M).traits.has(trait);
}

/** Moths and flypeople, who shouldn't drink bug spray */
function isBug(M: Living): boolean {
  return M instanceof Human && (M.species.id === "moth" || M.species.id === "fly");
}

/** A mob that can get drunk */
interface Drinker extends ReagentMob {
  drunkenness: number;
}

export class EthanolReagent extends ConsumableReagent {
  override type = "/datum/reagent/consumable/ethanol";
  override name = "Ethanol";
  override description = "A well-known alcohol with a variety of applications.";
  override color = "#404030";
  override nutrimentFactor = 0;
  override tasteDescription = "alcohol";
  override metabolizationRate = 0.5 * REAGENTS_METABOLISM;
  /** Higher numbers equal higher hardness, higher hardness equals more intense alcohol poisoning */
  boozepwr = 65;

  override onMobLife(M: ReagentMob): void {
    const C = M as Drinker;
    if (typeof C.drunkenness === "number" && C.drunkenness < this.volume * this.boozepwr * ALCOHOL_THRESHOLD_MODIFIER) {
      let boozePower = this.boozepwr;
      // An accomplished drinker
      if (C.hasTrait(Trait.AlcoholTolerance)) boozePower *= 0.7;
      if (C.hasTrait("light_drinker" as Trait)) boozePower *= 2;
      C.drunkenness = Math.max(C.drunkenness + Math.sqrt(this.volume) * boozePower * ALCOHOL_RATE, 0);
      const L = C.contents.find((o) => o instanceof Liver && o.owner === C) as Liver | undefined;
      if (L) L.applyDamage(Math.max(Math.sqrt(this.volume) * this.boozepwr ** ALCOHOL_EXPONENT * L.alcoholTolerance, 0) / 150);
    }
    super.onMobLife(M);
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    if (O instanceof Paper) O.clearPaper();
    if (O instanceof Book) {
      if (reacVolume >= 5) {
        O.content = "";
        O.visibleMessage(`<span class='notice'>${escapeHtml(O.name)}'s writing is washed away by ${escapeHtml(this.name)}!</span>`);
      } else O.visibleMessage(`<span class='warning'>${escapeHtml(O.name)}'s ink is smeared by ${escapeHtml(this.name)}, but doesn't wash away!</span>`);
    }
  }

  /** Splashing people with ethanol isn't quite as good as fuel */
  override reactionMob(M: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (!M.isType("/mob/living")) return false;
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor || method === ReagentMethod.Patch) {
      (M as unknown as Living).adjustFireStacks(reacVolume / 15);
      if (M.isType("/mob/living/carbon")) {
        // Weak alcohol has less sterilizing power: +10% success probability on each step at most
        const powerMultiplier = this.boozepwr / 65;
        for (const S of surgeriesOf(M as unknown as Living)) S.successMultiplier = Math.max(0.1 * powerMultiplier, S.successMultiplier);
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}

registerReagent(EthanolReagent);

/** /datum/reagent/consumable/ethanol/beer/green */
class GreenBeerReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/beer/green";

  override onMobLife(M: Carbon): void {
    if (M.color !== this.color) {
      M.addAtomColour(this.color, ColourPriority.Temporary);
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    M.removeAtomColour(ColourPriority.Temporary, this.color);
  }
}
registerReagent(GreenBeerReagent);

/** /datum/reagent/consumable/ethanol/kahlua */
class KahluaReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/kahlua";

  override onMobLife(M: Carbon): void {
    M.dizziness = Math.max(0, M.dizziness - 5);
    M.drowsyness = Math.max(0, M.drowsyness - 3);
    M.adjustSleeping(-40);
    if (!M.hasTrait(Trait.AlcoholTolerance)) {
      M.jitter(5);
    }
    super.onMobLife(M);
  }
}
registerReagent(KahluaReagent);

/** /datum/reagent/consumable/ethanol/thirteenloko */
class ThirteenlokoReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/thirteenloko";

  override onMobLife(M: Carbon): void {
    M.drowsyness = Math.max(0, M.drowsyness - 7);
    M.adjustSleeping(-40);
    M.adjustBodytemperature(-5 * TEMPERATURE_DAMAGE_COEFFICIENT, BODYTEMP_NORMAL);
    if (!M.hasTrait(Trait.AlcoholTolerance)) {
      M.jitter(5);
    }
    super.onMobLife(M);
  }

  override overdoseStart(M: Carbon): void {
    M.toChat(`<span class='userdanger'>Your entire body violently jitters as you start to feel queasy. You really shouldn't have drank all of that ${this.name}!</span>`);
    M.jitter(20);
    M.stun(15);
    super.overdoseStart(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(7) && M instanceof Carbon) {
      const I = M.getActiveHeld();
      if (I) {
        M.dropItem(I);
        M.toChat("<span class='notice'>Your hands jitter and you drop what you were holding!</span>");
        M.jitter(10);
      }
    }
    if (prob(7)) {
      M.toChat(`<span class='notice'>${pick(["You have a really bad headache.", "Your eyes hurt.", "You find it hard to stay still.", "You feel your heart practically beating out of your chest."])}</span>`);
    }
    if (prob(5) && M instanceof Carbon) {
      const eyes = getOrgan(M, "eye_sight");
      if (M.hasTrait(Trait.Blind)) {
        if (eyes) {
          removeOrgan(M, eyes, null);
          const T = M.getTurf();
          if (T) eyes.forceMove(T);
          M.toChat("<span class='userdanger'>You double over in pain as you feel your eyeballs liquify in your head!</span>");
          M.emote("scream");
          M.adjustBruteLoss(15);
        }
      } else if (eyes) {
        M.toChat("<span class='userdanger'>You scream in terror as you go blind!</span>");
        eyes.applyDamage(eyes.maxHealth);
        M.emote("scream");
      }
    }
    if (prob(3) && M instanceof Carbon) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      M.unconscious(100);
      M.jitter(350);
    }
    if (prob(1) && M instanceof Carbon) {
      forceContractDisease(M, makeDisease("/datum/disease/heart_failure"));
      M.toChat("<span class='userdanger'>You're pretty sure you just felt your heart stop for a second there..</span>");
      playSoundLocal(M, M, "sound/effects/singlebeat.ogg", 100);
    }
  }
}
registerReagent(ThirteenlokoReagent);

/** /datum/reagent/consumable/ethanol/vodka */
class VodkaReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/vodka";

  override onMobLife(M: Carbon): void {
    M.radiation = Math.max(M.radiation - 2, 0);
    super.onMobLife(M);
  }
}
registerReagent(VodkaReagent);

/** /datum/reagent/consumable/ethanol/bilk */
class BilkReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/bilk";

  override onMobLife(M: Carbon): void {
    if (M.getBruteLoss() && prob(10)) {
      healBodypartDamage(M, 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(BilkReagent);

/** /datum/reagent/consumable/ethanol/threemileisland */
class ThreemileislandReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/threemileisland";

  override onMobLife(M: Carbon): void {
    M.setDrugginess(50);
    super.onMobLife(M);
  }
}
registerReagent(ThreemileislandReagent);

/** /datum/reagent/consumable/ethanol/absinthe */
class AbsintheReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/absinthe";

  override onMobLife(M: Carbon): void {
    if (prob(10) && !M.hasTrait(Trait.AlcoholTolerance)) {
      M.hallucination += 4; // Reference to the urban myth
    }
    super.onMobLife(M);
  }
}
registerReagent(AbsintheReagent);

/** /datum/reagent/consumable/ethanol/hooch */
class HoochReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/hooch";

  override onMobLife(M: Carbon): void {
    if (M.mind && mindOf(M).assignedRole === "Assistant") {
      healBodypartDamage(M, 1, 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(HoochReagent);

/** /datum/reagent/consumable/ethanol/cuba_libre */
class CubaLibreReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/cuba_libre";

  override onMobLife(M: Carbon): void {
    if (M.mind && mindOf(M).hasAntagDatum(Revolutionary)) { // Cuba Libre, the traditional drink of revolutions! Heals revolutionaries.
      M.adjustBruteLoss(-1, false);
      M.adjustFireLoss(-1, false);
      M.adjustToxLoss(-1, false);
      M.adjustOxyLoss(-5, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(CubaLibreReagent);

/** /datum/reagent/consumable/ethanol/screwdrivercocktail */
class ScrewdrivercocktailReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/screwdrivercocktail";

  override onMobLife(M: Carbon): void {
    if (M.mind && ["Station Engineer", "Atmospheric Technician", "Chief Engineer"].includes(mindOf(M).assignedRole ?? "")) { // Engineers lose radiation poisoning at a massive rate.
      M.radiation = Math.max(M.radiation - 25, 0);
    }
    super.onMobLife(M);
  }
}
registerReagent(ScrewdrivercocktailReagent);

/** /datum/reagent/consumable/ethanol/bloody_mary */
class BloodyMaryReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/bloody_mary";

  override onMobLife(C: Carbon): void {
    if (C.bloodVolume < BLOOD_VOLUME_NORMAL) {
      C.bloodVolume = Math.min(BLOOD_VOLUME_NORMAL, C.bloodVolume + 3); // Bloody Mary quickly restores blood loss.
    }
    super.onMobLife(C);
  }
}
registerReagent(BloodyMaryReagent);

/** /datum/reagent/consumable/ethanol/brave_bull */
class BraveBullReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/brave_bull";
  /** How it makes you feel while it lasts */
  toughText = "";

  override onMobMetabolize(M: Living): void {
    this.toughText = pick(["brawny", "tenacious", "tough", "hardy", "sturdy"]); // Tuff stuff
    M.toChat(`<span class='notice'>You feel ${this.toughText}!</span>`);
    M.maxHealth += 10; // Brave Bull makes you sturdier, and thus capable of withstanding a tiny bit more punishment.
    M.health += 10;
  }

  override onMobEndMetabolize(M: Living): void {
    M.toChat(`<span class='notice'>You no longer feel ${this.toughText}.</span>`);
    M.maxHealth -= 10;
    M.health = Math.min(M.health - 10, M.maxHealth); // This can indeed crit you if you're alive solely based on alchol ingestion
  }
}
registerReagent(BraveBullReagent);

/** /datum/reagent/consumable/ethanol/tequila_sunrise */
class TequilaSunriseReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/tequila_sunrise";
  /** The warm glow, carried inside the drinker */
  lightHolder: Obj | null = null;

  override onMobMetabolize(M: Living): void {
    M.toChat("<span class='notice'>You feel gentle warmth spread through your body!</span>");
    this.lightHolder = world.spawn<Obj>("/obj/effect/dummy/lighting_obj", M);
    // Tequila Sunrise makes you radiate dim light, like a sunrise!
    this.lightHolder.lightRange = 3;
    this.lightHolder.lightPower = 0.7;
    this.lightHolder.lightColor = "#FFCC00";
  }

  override onMobLife(M: Carbon): void {
    if (!this.lightHolder || this.lightHolder.destroyed) {
      M.reagents.delReagent("/datum/reagent/consumable/ethanol/tequila_sunrise"); // If we lost our light object somehow, remove the reagent
    } else if (this.lightHolder.loc !== M) {
      this.lightHolder.forceMove(M);
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    M.toChat("<span class='notice'>The warmth in your body fades.</span>");
    this.lightHolder?.qdel();
    this.lightHolder = null;
  }
}
registerReagent(TequilaSunriseReagent);

/** /datum/reagent/consumable/ethanol/toxins_special */
class ToxinsSpecialReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/toxins_special";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(15 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL + 20); // 310.15 is the normal bodytemp.
    super.onMobLife(M);
  }
}
registerReagent(ToxinsSpecialReagent);

/** /datum/reagent/consumable/ethanol/beepsky_smash */
class BeepskySmashReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/beepsky_smash";
  /** The imaginary securitron chasing anyone who isn't security */
  B: BrainTrauma | null = null;

  override onMobMetabolize(M: Living): void {
    if (M.hasTrait(Trait.AlcoholTolerance)) {
      this.metabolizationRate = 0.8;
    }
    if (!mindHasTrait(M, Trait.LawEnforcementMetabolism) && M instanceof Human) {
      this.B = gainTrauma(M, "/datum/brain_trauma/special/beepsky", TRAUMA_RESILIENCE_ABSOLUTE);
    }
    super.onMobMetabolize(M);
  }

  override onMobLife(M: Carbon): void {
    M.jitter(2);
    if (mindHasTrait(M, Trait.LawEnforcementMetabolism)) {
      M.adjustStaminaLoss(-10, false);
      if (prob(20)) {
        hallucinate(M, "items_other");
      }
      if (prob(10)) {
        hallucinate(M, "stray_bullet");
      }
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    if (this.B) {
      cureTrauma(this.B);
      this.B = null;
    }
    super.onMobEndMetabolize(M);
  }

  override overdoseStart(M: Carbon): void {
    if (!mindHasTrait(M, Trait.LawEnforcementMetabolism) && M instanceof Human) {
      gainTrauma(M, "/datum/brain_trauma/mild/phobia/security", TRAUMA_RESILIENCE_BASIC);
    }
    super.overdoseStart(M);
  }
}
registerReagent(BeepskySmashReagent);

/** /datum/reagent/consumable/ethanol/manly_dorf */
class ManlyDorfReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/manly_dorf";
  /** Dwarves and seasoned drinkers find it barely touches them, and heals them */
  dorfMode = false;

  override onMobMetabolize(M: Living): void {
    if (M instanceof Human) {
      const H = M;
      if (H.hasMutation(DWARFISM) || H.hasTrait(Trait.AlcoholTolerance)) {
        H.toChat("<span class='notice'>Now THAT is MANLY!</span>");
        this.boozepwr = 5; // We've had worse in the mines
        this.dorfMode = true;
      }
    }
  }

  override onMobLife(M: Carbon): void {
    if (this.dorfMode) {
      M.adjustBruteLoss(-2);
      M.adjustFireLoss(-2);
    }
    super.onMobLife(M);
  }
}
registerReagent(ManlyDorfReagent);

/** /datum/reagent/consumable/ethanol/b52 */
class B52Reagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/b52";

  override onMobMetabolize(M: Living): void {
    M.playSound("sound/effects/explosion_distant.ogg", 100, false);
  }
}
registerReagent(B52Reagent);

/** /datum/reagent/consumable/ethanol/manhattan_proj */
class ManhattanProjReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/manhattan_proj";

  override onMobLife(M: Carbon): void {
    M.setDrugginess(30);
    super.onMobLife(M);
  }
}
registerReagent(ManhattanProjReagent);

/** /datum/reagent/consumable/ethanol/antifreeze */
class AntifreezeReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/antifreeze";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(20 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL + 20); // 310.15 is the normal bodytemp.
    super.onMobLife(M);
  }
}
registerReagent(AntifreezeReagent);

/** /datum/reagent/consumable/ethanol/barefoot */
class BarefootReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/barefoot";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) { // Barefoot causes the imbiber to quickly regenerate brute trauma if they're not wearing shoes.
      const H = M;
      if (!H.slots.shoes) {
        H.adjustBruteLoss(-3, false);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(BarefootReagent);

/** /datum/reagent/consumable/ethanol/sbiten */
class SbitenReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/sbiten";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(50 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_HEAT_DAMAGE_LIMIT); // 310.15 is the normal bodytemp.
    super.onMobLife(M);
  }
}
registerReagent(SbitenReagent);

/** /datum/reagent/consumable/ethanol/iced_beer */
class IcedBeerReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/iced_beer";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-20 * TEMPERATURE_DAMAGE_COEFFICIENT, T0C); // 310.15 is the normal bodytemp.
    super.onMobLife(M);
  }
}
registerReagent(IcedBeerReagent);

/** /datum/reagent/consumable/ethanol/changelingsting */
class ChangelingstingReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/changelingsting";

  override onMobLife(M: Carbon): void {
    if (M.mind) { // Changeling Sting assists in the recharging of changeling chemicals.
      const changeling = mindOf(M).hasAntagDatum(Changeling);
      if (changeling) {
        changeling.chemCharges += this.metabolizationRate;
        changeling.chemCharges = clamp(changeling.chemCharges, 0, changeling.chemStorage);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(ChangelingstingReagent);

/** /datum/reagent/consumable/ethanol/syndicatebomb */
class SyndicatebombReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/syndicatebomb";

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      M.getTurf()?.playSound("sound/effects/explosionfar.ogg", 100, true);
    }
    super.onMobLife(M);
  }
}
registerReagent(SyndicatebombReagent);

/** /datum/reagent/consumable/ethanol/bananahonk */
class BananahonkReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/bananahonk";

  override onMobLife(M: Carbon): void {
    if ((M instanceof Human && M.job === "Clown") || M instanceof Monkey) {
      healBodypartDamage(M, 1, 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(BananahonkReagent);

/** /datum/reagent/consumable/ethanol/silencer */
class SilencerReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/silencer";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.job === "Mime") {
      M.silent = Math.max(M.silent, MIMEDRINK_SILENCE_DURATION);
      healBodypartDamage(M, 1, 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(SilencerReagent);

/** /datum/reagent/consumable/ethanol/fetching_fizz */
class FetchingFizzReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/fetching_fizz";

  override onMobLife(M: Carbon): void {
    const T = M.getTurf();
    if (T) {
      for (const turf of world.turfsInRange(T, 3)) {
        if (turf === T) {
          continue;
        }
        for (const O of [...turf.contents]) {
          if (O.isType("/obj/item/stack/ore")) {
            (O as Item).step(dirTo(O.x, O.y, T.x, T.y));
          }
        }
      }
    }
    super.onMobLife(M);
    // Another reference. Heals those in critical condition extremely quickly.
  }
}
registerReagent(FetchingFizzReagent);

/** /datum/reagent/consumable/ethanol/hearty_punch */
class HeartyPunchReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/hearty_punch";

  override onMobLife(M: Carbon): void {
    if (M.health <= 0) {
      M.adjustBruteLoss(-3, false);
      M.adjustFireLoss(-3, false);
      M.adjustCloneLoss(-5, false);
      M.adjustOxyLoss(-4, false);
      M.adjustToxLoss(-3, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(HeartyPunchReagent);

/** /datum/reagent/consumable/ethanol/atomicbomb */
class AtomicbombReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/atomicbomb";

  override onMobLife(M: Carbon): void {
    M.setDrugginess(50);
    if (!M.hasTrait(Trait.AlcoholTolerance)) {
      M.confused = Math.max(M.confused + 2, 0);
      M.dizzy(10);
    }
    if (!M.slurring) {
      M.slurring = 1;
    }
    M.slurring += 3;
    if (this.currentCycle >= 51 && this.currentCycle <= 200) {
      M.sleeping(100);
    } else if (this.currentCycle >= 201) {
      M.adjustSleeping(40);
      M.adjustToxLoss(2, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(AtomicbombReagent);

/** /datum/reagent/consumable/ethanol/gargle_blaster */
class GargleBlasterReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/gargle_blaster";

  override onMobLife(M: Carbon): void {
    M.dizziness += 1.5;
    if (this.currentCycle >= 15 && this.currentCycle <= 45) {
      if (!M.slurring) {
        M.slurring = 1;
      }
      M.slurring += 3;
    } else if (this.currentCycle >= 45 && this.currentCycle <= 55) {
      if (prob(50)) {
        M.confused = Math.max(M.confused + 3, 0);
      }
    } else if (this.currentCycle >= 55 && this.currentCycle <= 200) {
      M.setDrugginess(55);
    } else if (this.currentCycle >= 200) {
      M.adjustToxLoss(2, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(GargleBlasterReagent);

/** /datum/reagent/consumable/ethanol/neurotoxin */
class NeurotoxinReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/neurotoxin";

  /** A limb to paralyse */
  private pickt(): Trait {
    return pick([Trait.ParalysisLArm, Trait.ParalysisRArm, Trait.ParalysisRLeg, Trait.ParalysisLLeg]);
  }

  override onMobLife(M: Carbon): void {
    M.setDrugginess(50);
    M.dizziness += 2;
    adjustOrganLoss(M, "brain", 1 * REM, 150);
    if (prob(20)) {
      M.adjustStaminaLoss(10);
      M.dropAllHeld();
      M.toChat("<span class='notice'>You cant feel your hands!</span>");
    }
    if (this.currentCycle > 5) {
      if (prob(20)) {
        const t = this.pickt();
        M.traits.add(t, this.type);
        M.adjustStaminaLoss(10);
      }
      if (this.currentCycle > 30) {
        adjustOrganLoss(M, "brain", 2 * REM);
        if (this.currentCycle > 50 && prob(15)) {
          if (!undergoingCardiacArrest(M) && canHeartattack(M)) {
            setHeartattack(M, true);
            if (M.stat === Stat.Conscious) {
              M.visibleMessage(`<span class='userdanger'>${escapeHtml(M.name)} clutches at ${pTheir(M)} chest as if ${pTheir(M)} heart stopped!</span>`);
            }
          }
        }
      }
    }
    super.onMobLife(M);
  }

  override onMobEndMetabolize(M: Living): void {
    M.traits.delete(Trait.ParalysisLArm, this.type);
    M.traits.delete(Trait.ParalysisRArm, this.type);
    M.traits.delete(Trait.ParalysisRLeg, this.type);
    M.traits.delete(Trait.ParalysisLLeg, this.type);
    M.adjustStaminaLoss(10);
    super.onMobEndMetabolize(M);
  }
}
registerReagent(NeurotoxinReagent);

/** /datum/reagent/consumable/ethanol/hippies_delight */
class HippiesDelightReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/hippies_delight";

  override onMobLife(M: Carbon): void {
    if (!M.slurring) {
      M.slurring = 1;
    }
    if (this.currentCycle >= 1 && this.currentCycle <= 5) {
      M.dizzy(10);
      M.setDrugginess(30);
      if (prob(10)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    } else if (this.currentCycle >= 5 && this.currentCycle <= 10) {
      M.jitter(20);
      M.dizzy(20);
      M.setDrugginess(45);
      if (prob(20)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    } else if (this.currentCycle >= 10 && this.currentCycle <= 200) {
      M.jitter(40);
      M.dizzy(40);
      M.setDrugginess(60);
      if (prob(30)) {
        M.emote(pick(["twitch", "giggle"]));
      }
    } else if (this.currentCycle >= 200) {
      M.jitter(60);
      M.dizzy(60);
      M.setDrugginess(75);
      if (prob(40)) {
        M.emote(pick(["twitch", "giggle"]));
      }
      if (prob(30)) {
        M.adjustToxLoss(2, false);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(HippiesDelightReagent);

/** /datum/reagent/consumable/ethanol/narsour */
class NarsourReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/narsour";

  override onMobLife(M: Carbon): void {
    M.cultslurring = Math.min(M.cultslurring + 3, 3);
    M.stuttering = Math.min(M.stuttering + 3, 3);
    super.onMobLife(M);
  }
}
registerReagent(NarsourReagent);

/** /datum/reagent/consumable/ethanol/quadruple_sec */
class QuadrupleSecReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/quadruple_sec";

  override onMobLife(M: Carbon): void {
    // Securidrink in line with the Screwdriver for engineers or Nothing for mimes
    if (mindHasTrait(M, Trait.LawEnforcementMetabolism)) {
      healBodypartDamage(M, 1, 1);
      M.adjustBruteLoss(-2, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(QuadrupleSecReagent);

/** /datum/reagent/consumable/ethanol/quintuple_sec */
class QuintupleSecReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/quintuple_sec";

  override onMobLife(M: Carbon): void {
    // Securidrink in line with the Screwdriver for engineers or Nothing for mimes but STRONG..
    if (mindHasTrait(M, Trait.LawEnforcementMetabolism)) {
      healBodypartDamage(M, 2, 2, 2);
      M.adjustBruteLoss(-5, false);
      M.adjustOxyLoss(-5, false);
      M.adjustFireLoss(-5, false);
      M.adjustToxLoss(-5, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(QuintupleSecReagent);

/** /datum/reagent/consumable/ethanol/bastion_bourbon */
class BastionBourbonReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/bastion_bourbon";

  override onMobMetabolize(L: Living): void {
    let healPoints = 10;
    if (L.health <= 0) {
      healPoints = 20; // heal more if we're in softcrit
    }
    for (let i = 1; i <= Math.min(this.volume, healPoints); i++) { // only heals 1 point of damage per unit on add, for balance reasons
      L.adjustBruteLoss(-1);
      L.adjustFireLoss(-1);
      L.adjustToxLoss(-1);
      L.adjustOxyLoss(-1);
      L.adjustStaminaLoss(-1);
    }
    L.visibleMessage(`<span class='warning'>${escapeHtml(L.name)} shivers with renewed vigor!</span>`, `<span class='notice'>One taste of ${this.name.toLowerCase()} fills you with energy!</span>`);
    if (!L.stat && healPoints === 20) { // brought us out of softcrit
      L.visibleMessage(`<span class='danger'>${escapeHtml(L.name)} lurches to ${pTheir(L)} feet!</span>`, "<span class='boldnotice'>Up and at 'em, kid.</span>");
    }
  }

  override onMobLife(L: Carbon): void {
    if (L.health > 0) {
      L.adjustBruteLoss(-1);
      L.adjustFireLoss(-1);
      L.adjustToxLoss(-0.5);
      L.adjustOxyLoss(-3);
      L.adjustStaminaLoss(-5);
    }
    super.onMobLife(L);
  }
}
registerReagent(BastionBourbonReagent);

/** /datum/reagent/consumable/ethanol/squirt_cider */
class SquirtCiderReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/squirt_cider";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      M.satiety += 5; // for context, vitamins give 30 satiety per tick
    }
    super.onMobLife(M);
  }
}
registerReagent(SquirtCiderReagent);

/** /datum/reagent/consumable/ethanol/sugar_rush */
class SugarRushReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/sugar_rush";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      M.satiety -= 10; // junky as hell! a whole glass will keep you from being able to eat junk food
    }
    super.onMobLife(M);
  }
}
registerReagent(SugarRushReagent);

/** /datum/reagent/consumable/ethanol/crevice_spike */
class CreviceSpikeReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/crevice_spike";

  override onMobMetabolize(L: Living): void {
    L.adjustBruteLoss(3 * Math.min(5, this.volume)); // minimum 3 brute damage on ingestion to limit non-drink means of injury - a full 5 unit gulp of the drink trucks you for the full 15
  }
}
registerReagent(CreviceSpikeReagent);

/** /datum/reagent/consumable/ethanol/peppermint_patty */
class PeppermintPattyReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/peppermint_patty";

  override onMobLife(M: Carbon): void {
    world.events.emit("applyStatus", M, "throat_soothed");
    M.adjustBodytemperature(5 * TEMPERATURE_DAMAGE_COEFFICIENT, 0, BODYTEMP_NORMAL);
    super.onMobLife(M);
  }
}
registerReagent(PeppermintPattyReagent);

/** /datum/reagent/consumable/ethanol/alexander */
class AlexanderReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/alexander";
  /** The shield it polished up */
  mightyShield: Shield | null = null;

  override onMobMetabolize(L: Living): void {
    if (L instanceof Human) {
      const theshield = L.contents.find((c) => c instanceof Shield) as Shield | undefined;
      if (theshield) {
        this.mightyShield = theshield;
        this.mightyShield.blockChance += 10;
        L.toChat(`<span class='notice'>${escapeHtml(theshield.name)} appears polished, although you don't recall polishing it.</span>`);
      }
    }
  }

  override onMobLife(L: Carbon): void {
    super.onMobLife(L);
    if (this.mightyShield && !L.contents.includes(this.mightyShield)) { // If you had a shield and lose it, you lose the reagent as well. Otherwise this is just a normal drink.
      L.reagents.delReagent("/datum/reagent/consumable/ethanol/alexander");
    }
  }

  override onMobEndMetabolize(L: Living): void {
    if (this.mightyShield) {
      this.mightyShield.blockChance -= 10;
      L.toChat(`<span class='notice'>You notice ${escapeHtml(this.mightyShield.name)} looks worn again. Weird.</span>`);
    }
    super.onMobEndMetabolize(L);
  }
}
registerReagent(AlexanderReagent);

/** /datum/reagent/consumable/ethanol/between_the_sheets */
class BetweenTheSheetsReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/between_the_sheets";

  override onMobLife(L: Carbon): void {
    super.onMobLife(L);
    if (L.isSleeping()) {
      if (L.getBruteLoss() && L.getFireLoss()) { // If you are damaged by both types, slightly increased healing but it only heals one. The more the merrier wink wink.
        if (prob(50)) {
          L.adjustBruteLoss(-0.25);
        } else {
          L.adjustFireLoss(-0.25);
        }
      } else if (L.getBruteLoss()) { // If you have only one, it still heals but not as well.
        L.adjustBruteLoss(-0.2);
      } else if (L.getFireLoss()) {
        L.adjustFireLoss(-0.2);
      }
    }
  }
}
registerReagent(BetweenTheSheetsReagent);

/** /datum/reagent/consumable/ethanol/fernet */
class FernetReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/fernet";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      if (M.nutrition <= NUTRITION_LEVEL_STARVING) {
        M.adjustToxLoss(1 * REM, false);
      }
      M.adjustNutrition(-5);
      M.overeatduration = 0;
    }
    super.onMobLife(M);
  }
}
registerReagent(FernetReagent);

/** /datum/reagent/consumable/ethanol/fernet_cola */
class FernetColaReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/fernet_cola";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      if (M.nutrition <= NUTRITION_LEVEL_STARVING) {
        M.adjustToxLoss(0.5 * REM, false);
      }
      M.adjustNutrition(-3);
      M.overeatduration = 0;
    }
    super.onMobLife(M);
  }
}
registerReagent(FernetColaReagent);

/** /datum/reagent/consumable/ethanol/fanciulli */
class FanciulliReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/fanciulli";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human) {
      M.adjustNutrition(-5);
      M.overeatduration = 0;
    }
    super.onMobLife(M);
  }

  override onMobMetabolize(M: Living): void {
    if (M.health > 0) {
      M.adjustStaminaLoss(20);
    }
    super.onMobMetabolize(M);
  }
}
registerReagent(FanciulliReagent);

/** /datum/reagent/consumable/ethanol/branca_menta */
class BrancaMentaReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/branca_menta";

  override onMobLife(M: Carbon): void {
    M.adjustBodytemperature(-20 * TEMPERATURE_DAMAGE_COEFFICIENT, T0C);
    super.onMobLife(M);
  }

  override onMobMetabolize(M: Living): void {
    if (M.health > 0) {
      M.adjustStaminaLoss(35);
    }
    super.onMobMetabolize(M);
  }
}
registerReagent(BrancaMentaReagent);

/** /datum/reagent/consumable/ethanol/blank_paper */
class BlankPaperReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/blank_paper";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && M.job === "Mime") {
      M.silent = Math.max(M.silent, MIMEDRINK_SILENCE_DURATION);
      healBodypartDamage(M, 1, 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(BlankPaperReagent);

/** /datum/reagent/consumable/ethanol/fruit_wine */
class FruitWineReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/fruit_wine";
  /** Names of the fruits used, and the fraction of the wine each makes up */
  names: Record<string, number> = { "null fruit": 1 };
  /** The tastes, and how strong each is */
  tastes: Record<string, number> = { "bad coding": 1 };

  override onNew(data: Record<string, unknown>): void {
    this.names = { ...(data.names as Record<string, number>) };
    this.tastes = { ...(data.tastes as Record<string, number>) };
    this.boozepwr = Number(data.boozepwr);
    this.color = String(data.color);
    this.generateDataInfo();
  }

  override onMerge(data: Record<string, unknown> | null, amount: number): void {
    if (!data) {
      return;
    }
    const diff = amount / this.volume;
    if (diff < 1) {
      this.color = blendRGB(this.color, String(data.color), diff / 2); // The percentage difference over two, so that they take average if equal.
    } else {
      this.color = blendRGB(this.color, String(data.color), (1 / diff) / 2); // Adjust so it's always blending properly.
    }
    const oldvolume = this.volume - amount;
    const cachednames = (data.names ?? {}) as Record<string, number>;
    for (const name of new Set([...Object.keys(this.names), ...Object.keys(cachednames)])) {
      this.names[name] = ((this.names[name] ?? 0) * oldvolume + (cachednames[name] ?? 0) * amount) / this.volume;
    }
    const cachedtastes = (data.tastes ?? {}) as Record<string, number>;
    for (const taste of new Set([...Object.keys(this.tastes), ...Object.keys(cachedtastes)])) {
      this.tastes[taste] = ((this.tastes[taste] ?? 0) * oldvolume + (cachedtastes[taste] ?? 0) * amount) / this.volume;
    }
    this.boozepwr *= oldvolume;
    const newzepwr = Number(data.boozepwr) * amount;
    this.boozepwr += newzepwr;
    this.boozepwr /= this.volume; // Blending boozepwr to volume.
    this.generateDataInfo();
  }

  /** Names and describes the wine from its fruits, strength and tastes */
  private generateDataInfo(): void {
    const minimumPercent = 0.15; // Percentages measured between 0 and 1.
    let primaryTastes: string[] = [];
    const secondaryTastes: string[] = [];
    this.glassName = `glass of ${this.name}`;
    this.glassDesc = this.description;
    for (const [taste, strength] of Object.entries(this.tastes)) {
      if (strength >= minimumPercent * 2) { // Primary tastes
        primaryTastes.push(taste);
      } else if (strength >= minimumPercent) { // Secondary tastes
        secondaryTastes.push(taste);
      }
    }
    const minimumNamePercent = 0.35;
    this.name = "";
    const namesInOrder = Object.keys(this.names).sort((a, b) => this.names[b] - this.names[a]);
    let named = false;
    for (const [fruitName, fraction] of Object.entries(this.names)) {
      if (fraction >= minimumNamePercent) {
        this.name += `${fruitName} `;
        named = true;
      }
    }
    if (named) {
      this.name += "wine";
    } else {
      this.name = `mixed ${namesInOrder[0]} wine`;
    }
    let alcoholDescription: string;
    if (this.boozepwr >= 120) {
      alcoholDescription = "suicidally strong";
    } else if (this.boozepwr >= 90) {
      alcoholDescription = "rather strong";
    } else if (this.boozepwr >= 70) {
      alcoholDescription = "strong";
    } else if (this.boozepwr >= 40) {
      alcoholDescription = "rich";
    } else if (this.boozepwr >= 20) {
      alcoholDescription = "mild";
    } else if (this.boozepwr >= 0) {
      alcoholDescription = "sweet";
    } else {
      alcoholDescription = "watery"; // How the hell did you get negative boozepwr?
    }
    let fruits: string[];
    if (namesInOrder.length <= 3) {
      fruits = namesInOrder;
    } else {
      fruits = [...namesInOrder.slice(0, 3), "other plants"];
    }
    this.description = `A ${alcoholDescription} wine brewed from ${englishList(fruits)}.`;
    if (!primaryTastes.length) {
      primaryTastes = [`${alcoholDescription} alcohol`];
    }
    let flavor = englishList(primaryTastes);
    if (secondaryTastes.length) {
      flavor += ", with a hint of ";
      flavor += englishList(secondaryTastes);
    }
    this.tasteDescription = flavor;
    this.holder?.owner?.onReagentChange?.();
  }
}
registerReagent(FruitWineReagent);

/** /datum/reagent/consumable/ethanol/wizz_fizz */
class WizzFizzReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/wizz_fizz";

  override onMobLife(M: Carbon): void {
    // A healing drink similar to Quadruple Sec, Ling Stings, and Screwdrivers for the Wizznerds; the check is consistent with the changeling sting
    if (M.mind && mindOf(M).hasAntagDatum(Wizard)) {
      healBodypartDamage(M, 1, 1, 1);
      M.adjustOxyLoss(-1, false);
      M.adjustToxLoss(-1, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(WizzFizzReagent);

/** /datum/reagent/consumable/ethanol/bug_spray */
class BugSprayReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/bug_spray";

  override onMobLife(M: Carbon): void {
    // Bugs should not drink Bug spray.
    if (isBug(M)) {
      M.adjustToxLoss(1, false);
    }
    super.onMobLife(M);
  }

  override onMobMetabolize(M: Living): void {
    if (isBug(M)) {
      M.emote("scream");
    }
    super.onMobMetabolize(M);
  }
}
registerReagent(BugSprayReagent);

/** /datum/reagent/consumable/ethanol/turbo */
class TurboReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/turbo";

  override onMobLife(M: Carbon): void {
    if (prob(4)) {
      M.toChat(`<span class='notice'>${pick(["You feel disregard for the rule of law.", "You feel pumped!", "Your head is pounding.", "Your thoughts are racing.."])}</span>`);
    }
    M.adjustStaminaLoss(-M.drunkenness * 0.25);
    super.onMobLife(M);
  }
}
registerReagent(TurboReagent);

/** /datum/reagent/consumable/ethanol/old_timer */
class OldTimerReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/old_timer";

  override onMobLife(M: Carbon): void {
    if (prob(20)) {
      if (M instanceof Human) {
        const N = M;
        N.age += 1;
        if (N.age > 70) {
          N.facialHairColor = "#cccccc";
          N.hairColor = "#cccccc";
          N.updateIcon();
          if (N.age > 100) {
            N.becomeNearsighted(this.type);
            if (N.gender === "male") {
              N.facialHairStyle = "Beard (Very Long)";
              N.updateIcon();
            }
          }
          if (N.age > 969) { // Best not let people get older than this or i might incur G-ds wrath
            M.visibleMessage(`<span class='notice'>${escapeHtml(M.name)} becomes older than any man should be.. and crumbles into dust!</span>`);
            M.dust();
          }
        }
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(OldTimerReagent);

/** /datum/reagent/consumable/ethanol/trappist */
class TrappistReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/trappist";

  override onMobLife(M: Carbon): void {
    if (M.mind && mindOf(M).isHoly) {
      M.adjustFireLoss(-2.5, false);
      M.jitteriness = Math.max(0, M.jitteriness - 1);
      M.stuttering = Math.max(0, M.stuttering - 1);
    }
    super.onMobLife(M);
  }
}
registerReagent(TrappistReagent);

/** /datum/reagent/consumable/ethanol/blazaam */
class BlazaamReagent extends EthanolReagent {
  override type = "/datum/reagent/consumable/ethanol/blazaam";
  storedTeleports = 0;

  override onMobLife(M: Carbon): void {
    if (M.drunkenness > 40) {
      if (this.storedTeleports) {
        const T = M.getTurf();
        if (T) {
          doTeleport(M, T, { precision: rand(1, 3), channel: TELEPORT_CHANNEL_WORMHOLE });
        }
        this.storedTeleports--;
      }
      if (prob(10)) {
        this.storedTeleports += rand(2, 6);
        if (prob(70)) {
          M.vomit();
        }
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(BlazaamReagent);

