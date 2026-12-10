// The everything-else reagents (modules/reagents/chemistry/reagents/other_reagents.dm): water and holy water, the
// elements, cleaners and fuel, the mutation toxins, gases that come out of the beaker as air, dyes and hair tonics,
// and a few made for one job (pax, growth serum, the peacekeeper borg's sedatives). Blood and vaccines are with the
// diseases they carry (disease/virology.ts); the reagents that infect you, or are only for one antagonist, live with
// that disease or antagonist.
import { CARDINALS } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority, type Atom } from "../../engine/atom";
import { Intent } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import type { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { subtypesOf } from "../../engine/typetree";
import { Reagent, ReagentMethod, REM, REAGENTS_METABOLISM, registerReagent } from "./reagent";
import { Living } from "../mobs/living";
import { Carbon, Human, BLOOD_VOLUME_NORMAL, randomizeHuman, speciesIdOf } from "../mobs/human";
import { Monkey } from "../mobs/monkey";
import { Silicon } from "../mobs/silicon";
import { isJelly } from "../mobs/jellypeople";
import { takeBodypartDamage } from "../mobs/bodyparts";
import { accessories } from "../mobs/appearance_data";
import { adjustOrganLoss } from "../medical/organs";
import { surgeriesOf } from "../medical/surgery";
import { forceContractDisease, makeDisease } from "../disease/disease";
import { adjustPlasma } from "../antag/xeno_organs";
import { hasBane } from "../antag/devil";
import { isCultist, removeCultist } from "../antag/cult";
import { BloodSpell } from "../antag/cult_magic";
import { actionsOf } from "../action";
import { isServant, removeServant, clockworkSay, text2ratvar } from "../antag/clockcult";
import { atmosSpawnAir } from "../atmos/air";
import { T20C, TCMB } from "../atmos/gas";
import { OpenTurf, Space } from "../turfs/turfs";
import { TurfWet, WET_ALL } from "../turfs/wet_floor";
import { MonkeyCube } from "../items/gear";
import { DehydratedCarp } from "../items/plushes";
import { Stack } from "../items/items";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { CLEAN_STRENGTH_BLOOD } from "../forensics";
import { livingSay } from "../speech";
import { log, LogCategory } from "../../log";
import { prob, rand, pick, clamp, pTheir } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

/** YUCK_PUKE_CYCLES: every third cycle is a puke */
const YUCK_PUKE_CYCLES = 3;
/** YUCK_PUKES_TO_STUN: three pukes in a row and they start stunning */
const YUCK_PUKES_TO_STUN = 3;

/**
 * Whether a reagent got into the body: swallowed, patched or injected, or breathed in past whatever covers the
 * face. The reagents that carry a disease infect you this way
 */
export function enteredBody(method: ReagentMethod, reacVolume: number, touchProtection: number): boolean {
  return method === ReagentMethod.Patch || method === ReagentMethod.Ingest || method === ReagentMethod.Inject || (method === ReagentMethod.Vapor && prob(Math.min(reacVolume, 100) * (1 - touchProtection)));
}

/** A three-digit colour from the original ("0ad") as one of ours ("#00aadd") */
function longColour(short: string): string {
  return `#${[...short].map((c) => c + c).join("")}`;
}

/** /datum/reagent/water */
export class WaterReagent extends Reagent {
  override type = "/datum/reagent/water";
  /** How hard it cools a fire it is poured on */
  coolingTemperature = 2;

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof OpenTurf)) {
      return;
    }
    const CT = this.coolingTemperature;
    if (reacVolume >= 5) {
      T.makeSlippery(TurfWet.Water, 100, Math.min(reacVolume * 15, 600));
    }
    for (const M of T.contents) {
      (M as { applyWater?(): void }).applyWater?.();
    }
    const hotspot = T.hotspot;
    if (hotspot && !(T instanceof Space)) {
      if (T.air) {
        const G = T.air;
        G.temperature = Math.max(Math.min(G.temperature - CT * 1000, G.temperature / CT), TCMB);
        G.react(this);
        hotspot.qdel();
      }
    }
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    O.extinguish();
    O.acidLevel = 0;
    if (O instanceof MonkeyCube) {
      O.expand();
    } else if (O instanceof DehydratedCarp) {
      O.swell();
    } else if (O.isType("/obj/item/stack/sheet/hairlesshide")) {
      world.spawn("/obj/item/stack/sheet/wetleather", O.getTurf(), { amount: (O as Stack).amount });
      O.qdel();
    }
    super.reactionObj(O, reacVolume);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Touch) {
      M.adjustFireStacks(-(reacVolume / 10));
      M.extinguish();
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(WaterReagent);

/** /datum/reagent/water/holywater: a cultist or servant who keeps enough of it down long enough is freed */
class HolywaterReagent extends WaterReagent {
  override type = "/datum/reagent/water/holywater";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.Holy, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.Holy, this.type);
    super.onMobEndMetabolize(L);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (isServant(M)) {
      M.toChat("<span class='userdanger'>A darkness begins to spread its unholy tendrils through your mind, purging the Justiciar's influence!</span>");
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    // How many cycles it has been in them, counting from one
    const exposure = ((this.data?.exposure as number | undefined) ?? 1) + 1;
    this.data = { ...this.data, exposure };
    M.jitteriness = Math.min(M.jitteriness + 4, 10);
    if (isCultist(M)) {
      M.toChat("<span class='cultlarge'>Your blood rites falter as holy water scours your body!</span>");
      for (const BS of actionsOf(M)) if (BS instanceof BloodSpell) BS.qdel();
    }
    if (exposure >= 25) { // 10 units, 45 seconds @ metabolism 0.4 units & tick rate 1.8 sec
      if (!M.stuttering) {
        M.stuttering = 1;
      }
      M.stuttering = Math.min(M.stuttering + 4, 10);
      M.dizzy(5);
      if (isCultist(M) && prob(20)) {
        livingSay(M, pick(["Av'te Nar'Sie", "Pa'lid Mors", "INO INO ORA ANA", "SAT ANA!", "Daim'niodeis Arc'iai Le'eones", "R'ge Na'sie", "Diabo us Vo'iscum", "Eld' Mon Nobis"]), { forced: "holy water" });
        if (prob(10)) {
          M.visibleMessage(`<span class='danger'>${escapeHtml(M.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
          M.unconscious(120);
          M.toChat(`<span class='cultlarge'>${pick(["Your blood is your bond - you are nothing without it", "Do not forget your place", "All that power, and you still fail?", "If you cannot scour this poison, I shall scour your meager life!"])}.</span>`);
        }
      } else if (isServant(M) && prob(8)) {
        const choice = pick(["speech", "message", "emote"]);
        if (choice === "speech") {
          clockworkSay(M, `...${text2ratvar(pick(["Engine... your light grows dark...", "Where are you, master?", "He lies rusting in Error...", "Purge all untruths and... and... something..."]))}`);
        } else if (choice === "message") {
          M.toChat(`<span class='boldwarning'>${pick(["Ratvar's illumination of your mind has begun to flicker", "He lies rusting in Reebe, derelict and forgotten. And there he shall stay", "You can't save him. Nothing can save him now", "It seems that Nar'Sie will triumph after all"])}.</span>`);
        } else {
          M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} ${pick(["whimpers quietly", "shivers as though cold", "glances around in paranoia"])}.</span>`);
        }
      }
    }
    if (exposure >= 60) { // 30 units, 135 seconds
      if (isCultist(M) || isServant(M)) {
        if (isCultist(M)) {
          removeCultist(M.mind, false, true);
        } else {
          removeServant(M);
        }
        log(LogCategory.Game, `${M.ckey ?? "npc"}/${M.name} was deconverted with holy water`);
        M.jitteriness = 0;
        M.stuttering = 0;
        this.holder?.remove(this.type, this.volume);
        return;
      }
    }
    this.holder?.remove(this.type, 0.4); // fixed consumption to prevent balancing going out of whack
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    super.reactionTurf(T, reacVolume);
    if (reacVolume >= 10) {
      for (const R of [...T.contents]) {
        if (R.isType("/obj/effect/rune")) {
          R.qdel();
        }
      }
    }
    // Bless(): nothing unholy may walk or teleport onto it
    world.spawn("/obj/effect/blessing", T);
  }
}
registerReagent(HolywaterReagent);

/** /datum/reagent/hellwater */
class HellwaterReagent extends Reagent {
  override type = "/datum/reagent/hellwater";

  override onMobLife(M: Carbon): void {
    M.fireStacks = Math.min(5, M.fireStacks + 3);
    M.igniteMob(); // Only problem with igniting people is currently the commonly availible fire suits make you immune to being on fire
    M.adjustToxLoss(1, false);
    M.adjustFireLoss(1, false); // Hence the other damages... ain't I a bastard?
    adjustOrganLoss(M, "brain", 5, 150);
    this.holder?.remove(this.type, 1);
  }
}
registerReagent(HellwaterReagent);

/** /datum/reagent/lube */
class LubeReagent extends Reagent {
  override type = "/datum/reagent/lube";
  /** What kind of slipperiness gets added to turfs */
  lubeKind = TurfWet.Lube;
  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof OpenTurf)) {
      return;
    }
    if (reacVolume >= 1) {
      T.makeSlippery(this.lubeKind, 150, Math.min(reacVolume * 20, 120));
    }
  }
}
registerReagent(LubeReagent);

/** Spray tan darkens human skin one shade at a time */
const DARKER_SKIN: Record<string, string | string[]> = {
  african1: "african2",
  indian: "african1",
  arab: "indian",
  asian2: "arab",
  asian1: "asian2",
  mediterranean: "african1",
  latino: "mediterranean",
  caucasian3: "mediterranean",
  caucasian2: ["caucasian3", "latino"],
  caucasian1: "caucasian2",
  albino: "caucasian1",
};

/** /datum/reagent/spraytan */
class SpraytanReagent extends Reagent {
  override type = "/datum/reagent/spraytan";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Human) {
      if (method === ReagentMethod.Patch || method === ReagentMethod.Vapor) {
        if (M.speciesId === "human") {
          const darker = DARKER_SKIN[M.skinTone];
          if (darker) {
            M.skinTone = Array.isArray(darker) ? pick(darker) : darker;
          }
        }
        if (M.species.useMutantColor && M.mutantColor) { // take current alien color and darken it slightly
          const newcolor = darkenColour(M.mutantColor);
          if (newcolor) {
            M.mutantColor = newcolor;
          }
        }
        M.updateIcon();
      }
      if (method === ReagentMethod.Ingest && showMessage) {
        M.toChat("<span class='notice'>That tasted horrible.</span>");
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override overdoseProcess(M: Carbon): void {
    this.metabolizationRate = 1 * REAGENTS_METABOLISM;
    if (M instanceof Human) {
      M.hairStyle = "Spiky";
      M.facialHairStyle = "Shaved";
      M.facialHairColor = "#000000";
      M.hairColor = "#000000";
      if (!M.species.hasHair) { // No hair? No problem!
        M.species = { ...M.species, hasHair: true };
      }
      if (M.species.useSkinTone) {
        M.skinTone = "orange";
      } else if (M.species.useMutantColor) { // Aliens with custom colors simply get turned orange
        M.mutantColor = "#ff8800";
      }
      M.updateIcon();
      if (prob(7)) {
        if (M.getSlot("w_uniform")) {
          M.visibleMessage(pick([`<b>${escapeHtml(M.name)}</b>'s collar pops up without warning.</span>`, `<b>${escapeHtml(M.name)}</b> flexes ${pTheir(M)} arms.`]));
        } else {
          M.visibleMessage(`<b>${escapeHtml(M.name)}</b> flexes ${pTheir(M)} arms.`);
        }
      }
    }
    if (prob(10)) {
      livingSay(M, pick(["Shit was SO cash.", "You are everything bad in the world.", "What sports do you play, other than 'jack off to naked drawn Japanese people?'", "Don???t be a stranger. Just hit me with your best shot.", "My name is John and I hate every single one of you."]), { forced: this.type });
    }
    super.overdoseProcess(M);
  }
}
registerReagent(SpraytanReagent);

/**
 * Spray tan on a mutant colour: every hex digit one lower, as long as the colour stays at least half bright (the HSV
 * value of #7F7F7F). Null when it would get too dark
 */
function darkenColour(colour: string): string | null {
  const digits = colour.replace(/^#/, "").toLowerCase();
  let darker = "";
  for (const c of digits) {
    const v = parseInt(c, 16);
    if (Number.isNaN(v)) {
      break;
    }
    darker += Math.max(v - 1, 0).toString(16);
  }
  const full = darker.length === 3 ? [...darker].map((c) => c + c).join("") : darker;
  if (full.length !== 6) {
    return null;
  }
  const value = Math.max(parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16));
  return value >= 0x7f ? `#${full}` : null;
}

/** /datum/reagent/mutationtoxin: turns you into its race three seconds after the convulsions start */
class MutationtoxinReagent extends Reagent {
  override type = "/datum/reagent/mutationtoxin";
  /** The /datum/species it turns you into */
  race = "/datum/species/human";
  mutationtext = "<span class='danger'>The pain subsides. You feel... human.</span>";

  override onMobLife(H: Carbon): void {
    super.onMobLife(H);
    if (!(H instanceof Human)) {
      return;
    }
    H.toChat("<span class='warning'><b>You crumple in agony as your flesh wildly morphs into new forms!</b></span>");
    H.visibleMessage(`<b>${escapeHtml(H.name)}</b> falls to the ground and screams as ${pTheir(H)} skin bubbles and froths!`); // 'froths' sounds painful when used with SKIN.
    H.paralyze(60);
    H.addTimer(() => this.mutate(H), 30);
  }

  private mutate(H: Human): void {
    if (H.destroyed) {
      return;
    }
    const mutation = speciesIdOf(this.race);
    if (mutation && mutation !== H.speciesId) {
      H.toChat(this.mutationtext);
      H.setSpecies(mutation);
    } else {
      H.toChat("<span class='danger'>The pain vanishes suddenly. You feel no different.</span>");
    }
  }
}
registerReagent(MutationtoxinReagent);

/** The jellyperson subspecies slime toxin can turn you into */
const jellySubspecies = () => subtypesOf("/datum/species/jelly").map(speciesIdOf);

/** /datum/reagent/slime_toxin */
class SlimeToxinReagent extends Reagent {
  override type = "/datum/reagent/slime_toxin";

  override onMobLife(H: Carbon): void {
    super.onMobLife(H);
    if (!(H instanceof Human)) {
      return;
    }
    if (!H.mobBiotypes.includes("organic")) {
      return;
    }
    if (isJelly(H as Carbon)) {
      H.toChat("<span class='warning'>Your jelly shifts and morphs, turning you into another subspecies!</span>");
      H.setSpecies(pick(jellySubspecies()));
      H.reagents.delReagent(this.type);
      return;
    }
    if (this.currentCycle >= 1 && this.currentCycle <= 6) {
      if (prob(10)) {
        H.toChat(`<span class='warning'>${pick(["You don't feel very well.", "Your skin feels a little slimy."])}</span>`);
      }
    } else if (this.currentCycle >= 7 && this.currentCycle <= 12) {
      if (prob(10)) {
        H.toChat(`<span class='warning'>${pick(["Your appendages are melting away.", "Your limbs begin to lose their shape."])}</span>`);
      }
    } else if (this.currentCycle >= 13 && this.currentCycle <= 19) {
      if (prob(10)) {
        H.toChat(`<span class='warning'>${pick(["You feel your internal organs turning into slime.", "You feel very slimelike."])}</span>`);
      }
    } else if (this.currentCycle >= 20) {
      H.setSpecies(pick(jellySubspecies()));
      H.reagents.delReagent(this.type);
      H.toChat("<span class='warning'>You've become a jellyperson!</span>");
    }
  }
}
registerReagent(SlimeToxinReagent);

/** /datum/reagent/mulligan */
class MulliganReagent extends Reagent {
  override type = "/datum/reagent/mulligan";

  override onMobLife(H: Carbon): void {
    super.onMobLife(H);
    if (!(H instanceof Human)) {
      return;
    }
    H.toChat("<span class='warning'><b>You grit your teeth in pain as your body rapidly mutates!</b></span>");
    H.visibleMessage(`<b>${escapeHtml(H.name)}</b> suddenly transforms!`);
    randomizeHuman(H);
  }
}
registerReagent(MulliganReagent);

/** /datum/reagent/serotrotium */
class SerotrotiumReagent extends Reagent {
  override type = "/datum/reagent/serotrotium";

  override onMobLife(M: Carbon): void {
    if (M instanceof Human && prob(7)) {
      M.emote(pick(["twitch", "drool", "moan", "gasp"]));
    }
    super.onMobLife(M);
  }
}
registerReagent(SerotrotiumReagent);

/** A gas reagent: poured out, it comes out of the beaker as that gas, at the beaker's temperature */
abstract class GasReagent extends Reagent {
  /** The gas it becomes, and how many moles a unit makes */
  protected abstract readonly gas: string;
  protected abstract readonly molesPerUnit: number;

  private release(A: Obj | Turf, reacVolume: number): void {
    const temp = this.holder ? this.holder.chemTemp : T20C;
    atmosSpawnAir(A, `${this.gas}=${reacVolume * this.molesPerUnit};TEMP=${temp}`);
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    if (!reacVolume) {
      return;
    }
    this.release(O, reacVolume);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (T instanceof OpenTurf) {
      this.release(T, reacVolume);
    }
  }
}

/** /datum/reagent/oxygen */
class OxygenReagent extends GasReagent {
  override type = "/datum/reagent/oxygen";
  protected readonly gas = "o2";
  protected readonly molesPerUnit = 1 / 2;
}
registerReagent(OxygenReagent);

/** /datum/reagent/nitrogen */
class NitrogenReagent extends GasReagent {
  override type = "/datum/reagent/nitrogen";
  protected readonly gas = "n2";
  protected readonly molesPerUnit = 1 / 2;
}
registerReagent(NitrogenReagent);

/** /datum/reagent/carbondioxide */
class CarbondioxideReagent extends GasReagent {
  override type = "/datum/reagent/carbondioxide";
  protected readonly gas = "co2";
  protected readonly molesPerUnit = 1 / 5;
}
registerReagent(CarbondioxideReagent);

/** /datum/reagent/nitrous_oxide */
class NitrousOxideReagent extends GasReagent {
  override type = "/datum/reagent/nitrous_oxide";
  protected readonly gas = "n2o";
  protected readonly molesPerUnit = 1 / 5;

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0): boolean {
    if (method === ReagentMethod.Vapor) {
      M.drowsyness += Math.max(Math.round(reacVolume), 2);
    }
    return true;
  }

  override onMobLife(M: Carbon): void {
    M.drowsyness += 2;
    if (M instanceof Human) {
      M.bloodVolume = Math.max(M.bloodVolume - 10, 0);
    }
    if (prob(20)) {
      M.losebreath += 2;
      M.confused = Math.min(M.confused + 2, 5);
    }
    super.onMobLife(M);
  }
}
registerReagent(NitrousOxideReagent);

/** /datum/reagent/copper: turns metal sheets into bronze tiles */
class CopperReagent extends Reagent {
  override type = "/datum/reagent/copper";

  override reactionObj(O: Obj, reacVolume: number): void {
    if (O.isType("/obj/item/stack/sheet/metal")) {
      const M = O as Stack;
      const amount = Math.min(reacVolume, M.amount);
      world.spawn("/obj/item/stack/tile/bronze", M.getTurf(), { amount });
      M.use(amount);
    }
  }
}
registerReagent(CopperReagent);

/** Mercury and lithium: you stumble around in a random direction */
function stumble(M: Carbon): void {
  if (M.canMove() && M.loc?.isTurf() && !(M.loc instanceof Space)) {
    M.step(pick(CARDINALS));
  }
}

/** /datum/reagent/mercury */
class MercuryReagent extends Reagent {
  override type = "/datum/reagent/mercury";

  override onMobLife(M: Carbon): void {
    stumble(M);
    if (prob(5)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    adjustOrganLoss(M, "brain", 1);
    super.onMobLife(M);
  }
}
registerReagent(MercuryReagent);

/** /datum/reagent/lithium */
class LithiumReagent extends Reagent {
  override type = "/datum/reagent/lithium";

  override onMobLife(M: Carbon): void {
    stumble(M);
    if (prob(5)) {
      M.emote(pick(["twitch", "drool", "moan"]));
    }
    super.onMobLife(M);
  }
}
registerReagent(LithiumReagent);

/** /datum/reagent/carbon: leaves dirt */
class CarbonReagent extends Reagent {
  override type = "/datum/reagent/carbon";

  override reactionTurf(T: Turf): void {
    if (!(T instanceof Space) && !T.contents.some((c) => c.isType("/obj/effect/decal/cleanable/dirt"))) {
      world.spawn("/obj/effect/decal/cleanable/dirt", T);
    }
  }
}
registerReagent(CarbonReagent);

/** /datum/reagent/chlorine */
class ChlorineReagent extends Reagent {
  override type = "/datum/reagent/chlorine";

  override onMobLife(M: Carbon): void {
    takeBodypartDamage(M, 1 * REM, 0, 0);
    super.onMobLife(M);
  }
}
registerReagent(ChlorineReagent);

/** /datum/reagent/fluorine */
class FluorineReagent extends Reagent {
  override type = "/datum/reagent/fluorine";

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(1 * REM, false);
    super.onMobLife(M);
  }
}
registerReagent(FluorineReagent);

/** /datum/reagent/iron: tops up your blood. Cold iron poisons what it is a bane to */
class IronReagent extends Reagent {
  override type = "/datum/reagent/iron";

  override onMobLife(C: Carbon): void {
    if (C.bloodVolume < BLOOD_VOLUME_NORMAL) {
      C.bloodVolume += 0.5;
    }
    super.onMobLife(C);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && hasBane(M, "iron") && this.holder && this.holder.chemTemp < 100) { // COLD iron.
      M.reagents.add("/datum/reagent/toxin", reacVolume);
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(IronReagent);

/** /datum/reagent/silver: poisons what it is a bane to */
class SilverReagent extends Reagent {
  override type = "/datum/reagent/silver";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (M instanceof Carbon && hasBane(M, "silver")) {
      M.reagents.add("/datum/reagent/toxin", reacVolume);
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(SilverReagent);

/** /datum/reagent/uranium: irradiates whoever has it in them, and leaves a glowing puddle */
class UraniumReagent extends Reagent {
  override type = "/datum/reagent/uranium";
  irradiationLevel = 1;

  override onMobLife(M: Carbon): void {
    M.radiation += Math.max(this.irradiationLevel / (M.metabolismEfficiency ?? 1), 0);
    super.onMobLife(M);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume >= 3 && !(T instanceof Space)) {
      const GG = T.contents.find((c) => c.isType("/obj/effect/decal/cleanable/greenglow")) ?? world.spawn("/obj/effect/decal/cleanable/greenglow", T);
      (GG as { reagents?: { add(path: string, amount: number): void } }).reagents?.add(this.type, reacVolume);
    }
  }
}
registerReagent(UraniumReagent);

/** /datum/reagent/bluespace: splashed, it teleports you. Inside you, it does so every now and then */
class BluespaceReagent extends Reagent {
  override type = "/datum/reagent/bluespace";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      const T = M.getTurf();
      if (T) {
        doTeleport(M, T, { precision: reacVolume / 5, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE }); // 4 tiles per crystal
      }
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    if (this.currentCycle > 10 && prob(15)) {
      M.toChat("<span class='warning'>You feel unstable...</span>");
      M.jitter(2);
      this.currentCycle = 1;
      M.addTimer(() => bluespaceShuffle(M), 30);
    }
    super.onMobLife(M);
  }
}
registerReagent(BluespaceReagent);

/** bluespace_shuffle(): up to five tiles away */
function bluespaceShuffle(M: Living): void {
  const T = M.getTurf();
  if (T && !M.destroyed) {
    doTeleport(M, T, { precision: 5, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
  }
}

/** /datum/reagent/fuel */
export class FuelReagent extends Reagent {
  override type = "/datum/reagent/fuel";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      M.adjustFireStacks(reacVolume / 10);
      return true;
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    M.adjustToxLoss(1, false);
    super.onMobLife(M);
  }
}
registerReagent(FuelReagent);

/** clean_act() at blood strength. The cleaned mob updates its icon once for all of it */
function scrub(A: Atom): void {
  world.events.emit("cleanAct", A, CLEAN_STRENGTH_BLOOD);
}

/** /datum/reagent/space_cleaner */
class SpaceCleanerReagent extends Reagent {
  override type = "/datum/reagent/space_cleaner";

  override reactionObj(O: Obj): void {
    if (O.isType("/obj/effect/decal/cleanable")) {
      O.qdel();
    } else {
      O.removeAtomColour(ColourPriority.Washable);
      scrub(O);
    }
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume >= 1) {
      T.removeAtomColour(ColourPriority.Washable);
      scrub(T);
      for (const C of [...T.contents]) {
        if (C.isType("/obj/effect/decal/cleanable")) {
          C.qdel();
        } else if (C instanceof Living && C.isType("/mob/living/simple_animal/slime")) {
          C.adjustToxLoss(rand(5, 10));
        }
      }
    }
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch): boolean {
    if (method === ReagentMethod.Touch || method === ReagentMethod.Vapor) {
      M.removeAtomColour(ColourPriority.Washable);
      if (M instanceof Carbon) {
        if (M instanceof Human && M.lipStyle) {
          M.lipStyle = null;
        }
        for (const I of M.held) {
          if (I) {
            scrub(I);
          }
        }
        if (M instanceof Human) {
          const worn = [M.getSlot("wear_mask"), M.getSlot("head"), M.getSlot("wear_suit") ?? M.getSlot("w_uniform"), M.getSlot("shoes")];
          for (const I of worn) {
            if (I) {
              scrub(I);
            }
          }
        }
        scrub(M);
        M.updateIcon();
      }
    }
    return true;
  }
}
registerReagent(SpaceCleanerReagent);

/** /datum/reagent/space_cleaner/sterilizine: surgery goes better on someone you've splashed with it */
class SterilizineReagent extends SpaceCleanerReagent {
  override type = "/datum/reagent/space_cleaner/sterilizine";

  override reactionMob(C: Living, method = ReagentMethod.Touch): boolean {
    if ([ReagentMethod.Touch, ReagentMethod.Vapor, ReagentMethod.Patch].includes(method)) {
      for (const S of surgeriesOf(C)) {
        S.successMultiplier = Math.max(0.2, S.successMultiplier); // +20% success propability on each step, useful while operating in less-than-perfect conditions
      }
    }
    return super.reactionMob(C, method);
  }
}
registerReagent(SterilizineReagent);

/** /datum/reagent/space_cleaner/ez_clean: cleans you, and you with it */
class EzCleanReagent extends SpaceCleanerReagent {
  override type = "/datum/reagent/space_cleaner/ez_clean";

  override onMobLife(M: Carbon): void {
    M.adjustBruteLoss(3.33);
    M.adjustFireLoss(3.33);
    M.adjustToxLoss(3.33);
    super.onMobLife(M);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch): boolean {
    super.reactionMob(M, method);
    if ((method === ReagentMethod.Touch || method === ReagentMethod.Vapor) && !(M instanceof Silicon)) {
      M.adjustBruteLoss(1.5);
      M.adjustFireLoss(1.5);
    }
    return true;
  }
}
registerReagent(EzCleanReagent);

/** /datum/reagent/cryptobiolin */
class CryptobiolinReagent extends Reagent {
  override type = "/datum/reagent/cryptobiolin";

  override onMobLife(M: Carbon): void {
    M.dizzy(1);
    M.confused = Math.max(M.confused, 20);
    super.onMobLife(M);
  }
}
registerReagent(CryptobiolinReagent);

/** /datum/reagent/impedrezene */
class ImpedrezeneReagent extends Reagent {
  override type = "/datum/reagent/impedrezene";

  override onMobLife(M: Carbon): void {
    M.jitteriness = Math.max(M.jitteriness - 5, 0);
    if (prob(80)) {
      adjustOrganLoss(M, "brain", 2 * REM);
    }
    if (prob(50)) {
      M.drowsyness = Math.max(M.drowsyness, 3);
    }
    if (prob(10)) {
      M.emote("drool");
    }
    super.onMobLife(M);
  }
}
registerReagent(ImpedrezeneReagent);

/** /datum/reagent/fungalspores: tuberculosis */
class FungalsporesReagent extends Reagent {
  override type = "/datum/reagent/fungalspores";

  override reactionMob(L: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (enteredBody(method, reacVolume, touchProtection)) {
      forceContractDisease(L, makeDisease("/datum/disease/tuberculosis"), false);
    }
    return true;
  }
}
registerReagent(FungalsporesReagent);

/** /datum/reagent/snail: gastrolosis */
class SnailReagent extends Reagent {
  override type = "/datum/reagent/snail";

  override reactionMob(L: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (enteredBody(method, reacVolume, touchProtection)) {
      forceContractDisease(L, makeDisease("/datum/disease/gastrolosis"), false);
    }
    return true;
  }
}
registerReagent(SnailReagent);

/** /datum/reagent/stimulum */
class StimulumReagent extends Reagent {
  override type = "/datum/reagent/stimulum";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.StunImmune, this.type);
    L.traits.add(Trait.SleepImmune, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.StunImmune, this.type);
    L.traits.delete(Trait.SleepImmune, this.type);
    super.onMobEndMetabolize(L);
  }

  override onMobLife(M: Carbon): void {
    M.adjustStaminaLoss(-2 * REM, false);
    M.adjustToxLoss(this.currentCycle * 0.1 * REM, false); // 1 toxin damage per cycle at cycle 10
    super.onMobLife(M);
  }
}
registerReagent(StimulumReagent);

/** /datum/reagent/nitryl: much faster on foot */
class NitrylReagent extends Reagent {
  override type = "/datum/reagent/nitryl";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.addMovespeedModifier(this.type, -1);
  }

  override onMobEndMetabolize(L: Living): void {
    L.removeMovespeedModifier(this.type);
    super.onMobEndMetabolize(L);
  }
}
registerReagent(NitrylReagent);

/** /datum/reagent/plantnutriment */
class PlantnutrimentReagent extends Reagent {
  override type = "/datum/reagent/plantnutriment";
  /** The chance each cycle that it does a point of toxin damage */
  toxProb = 0;

  override onMobLife(M: Carbon): void {
    if (prob(this.toxProb)) {
      M.adjustToxLoss(1 * REM, false);
    }
    super.onMobLife(M);
  }
}
registerReagent(PlantnutrimentReagent);

/** /datum/reagent/stable_plasma: feeds a xenomorph's plasma vessel */
class StablePlasmaReagent extends Reagent {
  override type = "/datum/reagent/stable_plasma";

  override onMobLife(C: Carbon): void {
    adjustPlasma(C, 10);
    super.onMobLife(C);
  }
}
registerReagent(StablePlasmaReagent);

/** /datum/reagent/carpet: carpets plating and steel floors */
class CarpetReagent extends Reagent {
  override type = "/datum/reagent/carpet";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (T.isType("/turf/open/floor/plating") || T.isType("/turf/open/floor/plasteel")) {
      T.placeOnTop("/turf/open/floor/carpet");
    }
    super.reactionTurf(T, reacVolume);
  }
}
registerReagent(CarpetReagent);

/** /datum/reagent/colorful_reagent: paints whatever it touches a random colour, until it is washed */
class ColorfulReagent extends Reagent {
  override type = "/datum/reagent/colorful_reagent";
  randomColorList = ["#00aedb", "#a200ff", "#f47835", "#d41243", "#d11141", "#00b159", "#00aedb", "#f37735", "#ffc425", "#008744", "#0057e7", "#d62d20", "#ffa700"];

  override onMobLife(M: Carbon): void {
    M.addAtomColour(pick(this.randomColorList), ColourPriority.Washable);
    super.onMobLife(M);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    M.addAtomColour(pick(this.randomColorList), ColourPriority.Washable);
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override reactionObj(O: Obj, reacVolume: number): void {
    O.addAtomColour(pick(this.randomColorList), ColourPriority.Washable);
    super.reactionObj(O, reacVolume);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    T.addAtomColour(pick(this.randomColorList), ColourPriority.Washable);
    super.reactionTurf(T, reacVolume);
  }
}
registerReagent(ColorfulReagent);

/** /datum/reagent/colorful_reagent/crayonpowder: one for each crayon colour, for colouring other reagents */
class CrayonpowderReagent extends ColorfulReagent {
  override type = "/datum/reagent/colorful_reagent/crayonpowder";
  colorname = "none";

  override created(): void {
    this.description = `an ${this.colorname} powder made by grinding down crayons, good for colouring chemical reagents.`;
  }
}
registerReagent(CrayonpowderReagent);

/** /datum/reagent/hair_dye */
class HairDyeReagent extends Reagent {
  override type = "/datum/reagent/hair_dye";
  potentialColors = ["0ad", "a0f", "f73", "d14", "d14", "0b5", "0ad", "f73", "fc2", "084", "05e", "d22", "fa0"];

  override reactionMob(M: Living, method = ReagentMethod.Touch): boolean {
    if ((method === ReagentMethod.Touch || method === ReagentMethod.Vapor) && M instanceof Human) {
      M.hairColor = longColour(pick(this.potentialColors));
      M.facialHairColor = longColour(pick(this.potentialColors));
      M.updateIcon();
    }
    return true;
  }
}
registerReagent(HairDyeReagent);

/** /datum/reagent/barbers_aid: a random haircut and beard */
class BarbersAidReagent extends Reagent {
  override type = "/datum/reagent/barbers_aid";

  override reactionMob(M: Living, method = ReagentMethod.Touch): boolean {
    if ((method === ReagentMethod.Touch || method === ReagentMethod.Vapor) && M instanceof Human) {
      M.hairStyle = pick(accessories("hair")).name;
      M.facialHairStyle = pick(accessories("facial_hair")).name;
      M.updateIcon();
    }
    return true;
  }
}
registerReagent(BarbersAidReagent);

/** /datum/reagent/concentrated_barbers_aid: the longest hair and beard there are */
class ConcentratedBarbersAidReagent extends Reagent {
  override type = "/datum/reagent/concentrated_barbers_aid";

  override reactionMob(M: Living, method = ReagentMethod.Touch): boolean {
    if ((method === ReagentMethod.Touch || method === ReagentMethod.Vapor) && M instanceof Human) {
      M.hairStyle = "Very Long Hair";
      M.facialHairStyle = "Beard (Very Long)";
      M.updateIcon();
    }
    return true;
  }
}
registerReagent(ConcentratedBarbersAidReagent);

/** /datum/reagent/drying_agent: dries floors, and makes galoshes that do */
class DryingAgentReagent extends Reagent {
  override type = "/datum/reagent/drying_agent";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (T instanceof OpenTurf) {
      T.makeDry(WET_ALL, true, reacVolume * 50); // 50 deciseconds per unit
    }
  }

  override reactionObj(O: Obj): void {
    if (O.type === "/obj/item/clothing/shoes/galoshes") {
      const T = O.getTurf();
      O.qdel();
      world.spawn("/obj/item/clothing/shoes/galoshes/dry", T);
    }
  }
}
registerReagent(DryingAgentReagent);

/** /datum/reagent/royal_bee_jelly */
class RoyalBeeJellyReagent extends Reagent {
  override type = "/datum/reagent/royal_bee_jelly";

  override onMobLife(M: Carbon): void {
    if (prob(2)) {
      livingSay(M, pick(["Bzzz...", "BZZ BZZ", "Bzzzzzzzzzzz..."]), { forced: "royal bee jelly" });
    }
    super.onMobLife(M);
  }
}
registerReagent(RoyalBeeJellyReagent);

/** /datum/reagent/magillitis: ten cycles in, you're a gorilla */
class MagillitisReagent extends Reagent {
  override type = "/datum/reagent/magillitis";

  override onMobLife(M: Carbon): void {
    super.onMobLife(M);
    if ((M instanceof Monkey || M instanceof Human) && this.currentCycle >= 10) {
      gorillize(M);
    }
  }
}
registerReagent(MagillitisReagent);

/** gorillize(): everything you had falls to the floor, and you become an angry gorilla */
function gorillize(C: Carbon): void {
  if (C.notransform) {
    return;
  }
  const T = C.getTurf();
  if (!T) {
    return;
  }
  C.notransform = true;
  SSblackbox.recordFeedback(FeedbackType.Amount, "gorillas_created", 1);
  C.paralyze(1);
  const items: (Item | null)[] = [...C.held, ...(C instanceof Human ? Object.values(C.slots) : [])];
  for (const W of items) {
    if (W) {
      C.unequip(W, true);
      W.forceMove(T);
    }
  }
  C.invisibility = 101;
  const gorilla = world.spawn<Living>("/mob/living/simple_animal/hostile/gorilla", T);
  gorilla.intent = Intent.Harm;
  if (C.mind) {
    C.mind.transferTo(gorilla);
  } else {
    gorilla.ckey = C.ckey;
  }
  gorilla.toChat("<B>You are now a gorilla. Ooga ooga!</B>");
  C.qdel();
}

/** /datum/reagent/growthserum: the more of it in you, the bigger you get */
class GrowthserumReagent extends Reagent {
  override type = "/datum/reagent/growthserum";
  /** How much bigger it has made the drinker */
  currentSize = 1;

  override onMobLife(H: Carbon): void {
    let newsize = this.currentSize;
    if (this.volume < 20) {
      newsize = 1.25;
    } else if (this.volume < 50) {
      newsize = 1.5;
    } else if (this.volume < 100) {
      newsize = 2;
    } else if (this.volume < 200) {
      newsize = 2.5;
    } else {
      newsize = 3.5;
    }
    H.resize *= newsize / this.currentSize;
    this.currentSize = newsize;
    super.onMobLife(H);
  }

  override onMobEndMetabolize(M: Living): void {
    M.resize /= this.currentSize;
    super.onMobEndMetabolize(M);
  }
}
registerReagent(GrowthserumReagent);

/** /datum/reagent/glitter: sparkles everywhere it lands */
class GlitterReagent extends Reagent {
  override type = "/datum/reagent/glitter";
  glitterType = "/obj/effect/decal/cleanable/glitter";

  override reactionTurf(T: Turf): void {
    world.spawn(this.glitterType, T);
  }
}
registerReagent(GlitterReagent);

/** /datum/reagent/pax: you can't bring yourself to hurt anyone */
class PaxReagent extends Reagent {
  override type = "/datum/reagent/pax";

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    L.traits.add(Trait.Pacifism, this.type);
  }

  override onMobEndMetabolize(L: Living): void {
    L.traits.delete(Trait.Pacifism, this.type);
    super.onMobEndMetabolize(L);
  }
}
registerReagent(PaxReagent);

/** /datum/reagent/peaceborg/confuse */
class PeaceborgConfuseReagent extends Reagent {
  override type = "/datum/reagent/peaceborg/confuse";

  override onMobLife(M: Carbon): void {
    if (M.confused < 6) {
      M.confused = clamp(M.confused + 3, 0, 5);
    }
    if (M.dizziness < 6) {
      M.dizziness = clamp(M.dizziness + 3, 0, 5);
    }
    if (prob(20)) {
      M.toChat("You feel confused and disorientated.");
    }
    super.onMobLife(M);
  }
}
registerReagent(PeaceborgConfuseReagent);

/** /datum/reagent/peaceborg/tire */
class PeaceborgTireReagent extends Reagent {
  override type = "/datum/reagent/peaceborg/tire";

  override onMobLife(M: Carbon): void {
    const healthcomp = 100 - M.health; // DOES NOT ACCOUNT FOR ADMINBUS THINGS THAT MAKE YOU HAVE MORE THAN 200/210 HEALTH, OR SOMETHING OTHER THAN A HUMAN PROCESSING THIS.
    if (M.getStaminaLoss() < 45 - healthcomp) { // At 50 health you would have 200 - 150 health meaning 50 compensation. 60 - 50 = 10, so would only do 10-19 stamina.)
      M.adjustStaminaLoss(10);
    }
    if (prob(30)) {
      M.toChat("You should sit down and take a rest...");
    }
    super.onMobLife(M);
  }
}
registerReagent(PeaceborgTireReagent);

/** /datum/reagent/yuck: after a while it comes back up, and the third time running it floors you */
class YuckReagent extends Reagent {
  override type = "/datum/reagent/yuck";
  /** The cycle the puking started on */
  private yuckCycle = 0;

  override onMobAdd(L: Living): void {
    // Those who never get hungry can't puke
    if (L.hasTrait(Trait.NoHunger)) {
      this.holder?.delReagent(this.type);
    }
  }

  override onMobLife(C: Carbon): void {
    if (!this.yuckCycle) {
      if (prob(8)) {
        const dread = pick(["Something is moving in your stomach...", "A wet growl echoes from your stomach...", "For a moment you feel like your surroundings are moving, but it's your stomach..."]);
        C.toChat(`<span class='userdanger'>${dread}</span>`);
        this.yuckCycle = this.currentCycle;
      }
    } else {
      const yuckCycles = this.currentCycle - this.yuckCycle;
      if (yuckCycles % YUCK_PUKE_CYCLES === 0) {
        this.holder?.remove(this.type, 5);
        C.vomit(rand(14, 26), false, yuckCycles >= YUCK_PUKE_CYCLES * YUCK_PUKES_TO_STUN);
      }
    }
    if (this.holder) {
      super.onMobLife(C);
    }
  }

  override onMobEndMetabolize(L: Living): void {
    this.yuckCycle = 0; // reset vomiting
    super.onMobEndMetabolize(L);
  }
}
registerReagent(YuckReagent);
