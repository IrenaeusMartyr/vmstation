// /datum/reagent/drug (modules/reagents/chemistry/reagents/drug_reagents.dm): recreational drugs. The high they give
// is a mood event that wears off with them.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Trait } from "../../engine/traits";
import { CARDINALS } from "@vmstation/shared";
import { Reagent, REM, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "./reagent";
import type { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { BODYPART_ORGANIC } from "../mobs/bodyparts";
import { adjustOrganLoss } from "../medical/organs";
import { gainTrauma, cureTrauma, TRAUMA_RESILIENCE_ABSOLUTE, type BrainTrauma } from "../medical/traumas";
import { moodOf, SANITY_DISTURBED, SANITY_UNSTABLE, SANITY_CRAZY, SANITY_INSANE } from "../mood";
import { Space } from "../turfs/turfs";
import { prob, rand, pick } from "../util";

/** Takes a random step if the mob can move and is out on a turf, not inside something */
function stumble(M: Carbon, steps = 1): void {
  if (!M.canMove() || !M.loc?.isTurf()) {
    return;
  }
  for (let i = 0; i < steps; i++) {
    M.step(pick(CARDINALS));
  }
}

export class DrugReagent extends Reagent {
  override type = "/datum/reagent/drug";
  override name = "Drug";
  override metabolizationRate = 0.5 * REAGENTS_METABOLISM;
  override tasteDescription = "bitterness";
  /** Does this drug make you trip? */
  trippy = true;

  override onMobEndMetabolize(M: ReagentMob): void {
    if (this.trippy) world.events.emit("clearMoodEvent", M, `${this.type}_high`);
  }
}

registerReagent(DrugReagent);

/** /datum/reagent/drug/space_drugs */
class SpaceDrugsReagent extends DrugReagent {
  override type = "/datum/reagent/drug/space_drugs";

  override onMobLife(M: Carbon): void {
    M.setDrugginess(15);
    if (M.loc?.isTurf() && !(M.loc instanceof Space) && prob(10)) {
      stumble(M);
    }
    if (prob(7)) {
      M.emote(pick(["twitch", "drool", "moan", "giggle"]));
    }
    super.onMobLife(M);
  }

  override overdoseStart(M: Carbon): void {
    M.toChat("<span class='userdanger'>You start tripping hard!</span>");
    world.events.emit("moodEvent", M, `${this.type}_overdose`, "overdose", this.name);
  }

  override overdoseProcess(M: Carbon): void {
    if (M.hallucination < this.volume && prob(20)) {
      M.hallucination += 5;
    }
    super.overdoseProcess(M);
  }
}
registerReagent(SpaceDrugsReagent);

/** /datum/reagent/drug/nicotine */
class NicotineReagent extends DrugReagent {
  override type = "/datum/reagent/drug/nicotine";

  override onMobLife(M: Carbon): void {
    if (prob(1)) {
      const smokeMessage = pick(["You feel relaxed.", "You feel calmed.", "You feel alert.", "You feel rugged."]);
      M.toChat(`<span class='notice'>${smokeMessage}</span>`);
    }
    world.events.emit("moodEvent", M, "smoked", "smoked", this.name);
    M.adjustStun(-5);
    M.adjustKnockdown(-5);
    M.adjustUnconscious(-5);
    M.adjustParalyzed(-5);
    M.adjustImmobilized(-5);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.adjustToxLoss(0.1 * REM, false);
    M.adjustOxyLoss(1.1 * REM, false);
    super.overdoseProcess(M);
  }
}
registerReagent(NicotineReagent);

/** /datum/reagent/drug/crank */
class CrankReagent extends DrugReagent {
  override type = "/datum/reagent/drug/crank";

  override onMobLife(M: Carbon): void {
    if (prob(5)) {
      const highMessage = pick(["You feel jittery.", "You feel like you gotta go fast.", "You feel like you need to step it up."]);
      M.toChat(`<span class='notice'>${highMessage}</span>`);
    }
    world.events.emit("moodEvent", M, "tweaking", "stimulant_medium", this.name);
    M.adjustStun(-20);
    M.adjustKnockdown(-20);
    M.adjustUnconscious(-20);
    M.adjustImmobilized(-20);
    M.adjustParalyzed(-20);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    adjustOrganLoss(M, "brain", 2 * REM);
    M.adjustToxLoss(2 * REM, false);
    M.adjustBruteLoss(2 * REM, false, false, BODYPART_ORGANIC);
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: Carbon): void {
    adjustOrganLoss(M, "brain", 5 * REM);
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    M.adjustToxLoss(5 * REM, false);
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    M.adjustBruteLoss(5 * REM, false);
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    adjustOrganLoss(M, "brain", 3 * REM);
    M.adjustToxLoss(5 * REM, false);
    M.adjustBruteLoss(5 * REM, false);
    super.addictionActStage4(M);
  }
}
registerReagent(CrankReagent);

/** /datum/reagent/drug/krokodil */
class KrokodilReagent extends DrugReagent {
  override type = "/datum/reagent/drug/krokodil";

  override onMobLife(M: Carbon): void {
    const highMessage = pick(["You feel calm.", "You feel collected.", "You feel like you need to relax."]);
    if (prob(5)) {
      M.toChat(`<span class='notice'>${highMessage}</span>`);
    }
    world.events.emit("moodEvent", M, "smacked out", "narcotic_heavy", this.name);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    adjustOrganLoss(M, "brain", 0.25 * REM);
    M.adjustToxLoss(0.25 * REM, false);
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: Carbon): void {
    adjustOrganLoss(M, "brain", 2 * REM);
    M.adjustToxLoss(2 * REM, false);
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    if (prob(25)) {
      M.toChat("<span class='danger'>Your skin feels loose...</span>");
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    if (prob(25)) {
      M.toChat("<span class='danger'>Your skin starts to peel away...</span>");
    }
    M.adjustBruteLoss(3 * REM, false);
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    if (!(M instanceof Human)) {
      return;
    }
    if (M.species.id !== "goofzombies") {
      M.toChat("<span class='userdanger'>Your skin falls off easily!</span>");
      M.adjustBruteLoss(50 * REM, false); // holy shit your skin just FELL THE FUCK OFF
      M.setSpecies("goofzombies");
    } else {
      M.adjustBruteLoss(5 * REM, false);
    }
    super.addictionActStage4(M);
  }
}
registerReagent(KrokodilReagent);

/** /datum/reagent/drug/methamphetamine */
class MethamphetamineReagent extends DrugReagent {
  override type = "/datum/reagent/drug/methamphetamine";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.addMovespeedModifier(this.type, -2);
  }

  override onMobEndMetabolize(L: Living): void {
    L.removeMovespeedModifier(this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    const highMessage = pick(["You feel hyper.", "You feel like you need to go faster.", "You feel like you can run the world."]);
    if (prob(5)) {
      M.toChat(`<span class='notice'>${highMessage}</span>`);
    }
    world.events.emit("moodEvent", M, "tweaking", "stimulant_medium", this.name);
    M.adjustStun(-40);
    M.adjustKnockdown(-40);
    M.adjustUnconscious(-40);
    M.adjustParalyzed(-40);
    M.adjustImmobilized(-40);
    M.adjustStaminaLoss(-2, false);
    M.jitter(2);
    adjustOrganLoss(M, "brain", rand(1, 4));
    if (prob(5)) {
      M.emote(pick(["twitch", "shiver"]));
    }
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    stumble(M, 4);
    if (prob(20)) {
      M.emote("laugh");
    }
    if (prob(33)) {
      M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)}'s hands flip out and flail everywhere!</span>`);
      M.dropAllHeld();
    }
    super.overdoseProcess(M);
    M.adjustToxLoss(1, false);
    adjustOrganLoss(M, "brain", pick([0.5, 0.6, 0.7, 0.8, 0.9, 1]));
  }

  override addictionActStage1(M: Carbon): void {
    M.jitter(5);
    if (prob(20)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    M.jitter(10);
    M.dizzy(10);
    if (prob(30)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    stumble(M, 4);
    M.jitter(15);
    M.dizzy(15);
    if (prob(40)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    stumble(M, 8);
    M.jitter(20);
    M.dizzy(20);
    M.adjustToxLoss(5, false);
    if (prob(50)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage4(M);
  }
}
registerReagent(MethamphetamineReagent);

/** /datum/reagent/drug/bath_salts */
class BathSaltsReagent extends DrugReagent {
  override type = "/datum/reagent/drug/bath_salts";
  /** The chemical violent psychosis it gives while it's in you */
  rage: BrainTrauma | null = null;

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.StunImmune, this.type);
    L.traits.add(Trait.SleepImmune, this.type);
    if (L instanceof Human) {
      this.rage = gainTrauma(L, "/datum/brain_trauma/special/psychotic_brawling/bath_salts", TRAUMA_RESILIENCE_ABSOLUTE);
    }
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.StunImmune, this.type);
    L.traits.delete(Trait.SleepImmune, this.type);
    if (this.rage) {
      cureTrauma(this.rage);
      this.rage = null;
    }
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    const highMessage = pick(["You feel amped up.", "You feel ready.", "You feel like you can push it to the limit."]);
    if (prob(5)) {
      M.toChat(`<span class='notice'>${highMessage}</span>`);
    }
    world.events.emit("moodEvent", M, "salted", "stimulant_heavy", this.name);
    M.adjustStaminaLoss(-5, false);
    adjustOrganLoss(M, "brain", 4);
    M.hallucination += 5;
    stumble(M, 2);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    M.hallucination += 5;
    stumble(M, 8);
    if (prob(20)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    if (prob(33)) {
      M.dropAllHeld();
    }
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: Carbon): void {
    M.hallucination += 10;
    stumble(M, 8);
    M.jitter(5);
    adjustOrganLoss(M, "brain", 10);
    if (prob(20)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    M.hallucination += 20;
    stumble(M, 8);
    M.jitter(10);
    M.dizzy(10);
    adjustOrganLoss(M, "brain", 10);
    if (prob(30)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    M.hallucination += 30;
    stumble(M, 12);
    M.jitter(15);
    M.dizzy(15);
    adjustOrganLoss(M, "brain", 10);
    if (prob(40)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    M.hallucination += 30;
    stumble(M, 16);
    M.jitter(50);
    M.dizzy(50);
    M.adjustToxLoss(5, false);
    adjustOrganLoss(M, "brain", 10);
    if (prob(50)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.addictionActStage4(M);
  }
}
registerReagent(BathSaltsReagent);

/** /datum/reagent/drug/aranesp */
class AranespReagent extends DrugReagent {
  override type = "/datum/reagent/drug/aranesp";

  override onMobLife(M: Carbon): void {
    const highMessage = pick(["You feel amped up.", "You feel ready.", "You feel like you can push it to the limit."]);
    if (prob(5)) {
      M.toChat(`<span class='notice'>${highMessage}</span>`);
    }
    M.adjustStaminaLoss(-18, false);
    M.adjustToxLoss(0.5, false);
    if (prob(50)) {
      M.losebreath++;
      M.adjustOxyLoss(1, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(AranespReagent);

/** /datum/reagent/drug/happiness */
class HappinessReagent extends DrugReagent {
  override type = "/datum/reagent/drug/happiness";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add("fearless" as Trait, this.type);
    world.events.emit("moodEvent", L, "happiness_drug", "happiness_drug");
  }

  override onMobDelete(L: Living): void {
    L.traits.delete("fearless" as Trait, this.type);
    world.events.emit("clearMoodEvent", L, "happiness_drug");
    super.onMobDelete(L);
  }

  override onMobLife(M: Carbon): void {
    M.jitteriness = 0;
    M.confused = 0;
    M.disgust = 0;
    adjustOrganLoss(M, "brain", 0.2);
    super.onMobLife(M);
  }

  override overdoseProcess(M: Carbon): void {
    if (prob(30)) {
      const reaction = rand(1, 3);
      if (reaction === 1) {
        M.emote("laugh");
        world.events.emit("moodEvent", M, "happiness_drug", "happiness_drug_good_od");
      } else if (reaction === 2) {
        M.emote("sway");
        M.dizzy(25);
      } else if (reaction === 3) {
        M.emote("frown");
        world.events.emit("moodEvent", M, "happiness_drug", "happiness_drug_bad_od");
      }
    }
    adjustOrganLoss(M, "brain", 0.5);
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: Carbon): void {
    const mood = moodOf(M);
    mood?.setSanity(Math.min(mood.sanity, SANITY_DISTURBED));
    M.jitter(5);
    if (prob(20)) {
      M.emote(pick(["twitch", "laugh", "frown"]));
    }
    super.addictionActStage1(M);
  }

  override addictionActStage2(M: Carbon): void {
    const mood = moodOf(M);
    mood?.setSanity(Math.min(mood.sanity, SANITY_UNSTABLE));
    M.jitter(10);
    if (prob(30)) {
      M.emote(pick(["twitch", "laugh", "frown"]));
    }
    super.addictionActStage2(M);
  }

  override addictionActStage3(M: Carbon): void {
    const mood = moodOf(M);
    mood?.setSanity(Math.min(mood.sanity, SANITY_CRAZY));
    M.jitter(15);
    if (prob(40)) {
      M.emote(pick(["twitch", "laugh", "frown"]));
    }
    super.addictionActStage3(M);
  }

  override addictionActStage4(M: Carbon): void {
    moodOf(M)?.setSanity(SANITY_INSANE);
    M.jitter(20);
    if (prob(50)) {
      M.emote(pick(["twitch", "laugh", "frown"]));
    }
    super.addictionActStage4(M);
  }
}
registerReagent(HappinessReagent);

