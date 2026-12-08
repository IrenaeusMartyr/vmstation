// Every mutation. Ported from datums/mutations/ (body.dm, hulk.dm, actions.dm, antenna.dm, cold.dm, touch.dm,
// speech.dm, sight.dm, chameleon.dm, radioactive.dm, space_adaptation.dm and telekinesis.dm), the genetic powers
// they grant, the spasms, DNA melt and "go away" status effects from datums/status_effects/debuffs.dm, the
// genetic breakdown from datums/dna.dm (something_horrible()), and _onclick/click.dm's LaserEyes().
import { PASSTABLE } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType, create } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { CARDINALS, dirName, dirOffset, dirTo, turnAround } from "@vmstation/shared";
import { Carbon, Human, randomName } from "../mobs/human";
import { Living } from "../mobs/living";
import { ranZone, getBodypart } from "../mobs/bodyparts";
import { RadioImplant } from "../items/implants";
import { runEmote } from "../emotes";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { radiationPulse } from "../radiation";
import { doTeleport, TELEPORT_CHANNEL_FREE } from "../effects/teleport";
import { returnAir } from "../atmos/air";
import { forensics } from "../forensics";
import { antiMagicCheck } from "../combat/anti_magic";
import { FireballBolt } from "../combat/magic";
import type { Projectile } from "../combat/weapons";
import { defineStatus, applyStatus, removeStatus } from "../status_effects";
import { gainTrauma } from "../medical/traumas";
import { forceContractDisease, makeDisease } from "../disease/disease";
import { petrify } from "../objects/mineral_objects";
import { setSoul } from "../spells/wizard_spells2";
import { type Spell, TargetedSpell, SelfSpell, registerSpell, createSpell, addSpell, removeSpell } from "../spells/spell";
import { AimedSpell, ConjureItem, TouchSpell, TouchAttack } from "../spells/wizard_spells";
import { Telepathy } from "../spells/wizard_spells2";
import { prompts } from "../input";
import { clickOn, throwItem, type ClickParams } from "../click";
import { SPAN_SANS, type SpeechArgs } from "../speech";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import {
  Mutation, registerMutation, getMutationPower, getMutationSynchronizer, getMutationEnergy,
  POSITIVE, NEGATIVE, MINOR_NEGATIVE, MUTATIONS_LAYER, FRONT_MUTATIONS_LAYER, CHAMELEON_MUTATION_DEFAULT_TRANSPARENCY,
  MUT, HULK, TK, GIGANTISM, DWARFISM, type VisualIndicator, mutationHooks,
} from "./mutation";

mutationHooks.createSpell = (path) => createSpell(path);
mutationHooks.addSpell = (m, S) => addSpell(m, S);
mutationHooks.removeSpell = (m, type) => removeSpell(m, type);
mutationHooks.getBodypart = (H, zone) => getBodypart(H as never, zone);
import { getDNA, hasDNA, setDNA, easyRandmut, randmuti, updateappearance, geneticsHooks } from "./dna";

const SPELL = "/obj/effect/proc_holder/spell";
const GENETIC_MUTATION = "genetic";
const TRAIT_HULK = "hulk";
const GENETICS_ICON = "icons/effects/genetics";
const indicator = (state: string, layer: number): VisualIndicator => ({ icon: GENETICS_ICON, state, layer });

/** p_their() */
function pTheir(m: Mob) {
  const g = (m as Mob & { gender?: string }).gender;
  return g === "male" ? "his" : g === "female" ? "her" : g === "plural" ? "their" : "its";
}

// ---- speech hooks: RegisterSignal(owner, COMSIG_MOB_SAY) ----

const speechHandlers = new WeakMap<Mob, Set<Mutation & { handleSpeech(args: SpeechArgs): void }>>();
function registerSpeech(owner: Mob, M: Mutation & { handleSpeech(args: SpeechArgs): void }) {
  let s = speechHandlers.get(owner);
  if (!s) speechHandlers.set(owner, (s = new Set()));
  s.add(M);
}
function unregisterSpeech(owner: Mob, M: Mutation) {
  speechHandlers.get(owner)?.delete(M as Mutation & { handleSpeech(args: SpeechArgs): void });
}
world.events.on("mobSay", (mob: Mob, args: SpeechArgs) => {
  for (const M of speechHandlers.get(mob) ?? []) M.handleSpeech(args);
});

/** replacetext() over the whole message, the way the speech mutations pad it with spaces first */
const swap = (message: string, from: string, to: string) => message.split(from).join(to);

// ======================================================================
// body.dm
// ======================================================================

/** Epilepsy: a small chance of a seizure every life tick */
export class Epilepsy extends Mutation {
  override type = `${MUT}/epilepsy`;
  override name = "Epilepsy";
  override desc = "A genetic defect that sporadically causes seizures.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You get a headache.</span>";
  override synchronizerCoeff = 1;
  override powerCoeff = 1;
  override onLife() {
    const owner = this.owner!;
    if (prob(1 * getMutationSynchronizer(this)) && owner.stat === Stat.Conscious) {
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} starts having a seizure!</span>`, "<span class='userdanger'>You have a seizure!</span>");
      owner.unconscious(200 * getMutationPower(this));
      owner.jitteriness = Math.max(owner.jitteriness, 1000 * getMutationPower(this));
      addMoodEvent(owner, "epilepsy", "/datum/mood_event/epilepsy");
      setTimeout(() => this.jitterLess(), 9000);
    }
  }
  jitterLess() {
    if (this.owner) this.owner.jitteriness = 10;
  }
}

/** Unstable DNA: a random mutation, then it's gone */
export class BadDna extends Mutation {
  override type = `${MUT}/bad_dna`;
  override name = "Unstable DNA";
  override desc = "Strange mutation that causes the holder to randomly mutate.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You feel strange.</span>";
  override locked = true;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.toChat(this.textGainIndication);
    if (prob(95)) {
      if (prob(50)) easyRandmut(owner, NEGATIVE + MINOR_NEGATIVE);
      else randmuti(owner);
    } else easyRandmut(owner, POSITIVE);
    this.onLosing(owner);
    return false;
  }
}

/** Cough: a chronic cough that drops what you're holding, and with power, throws you backwards */
export class Cough extends Mutation {
  override type = `${MUT}/cough`;
  override name = "Cough";
  override desc = "A chronic cough.";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='danger'>You start coughing.</span>";
  override synchronizerCoeff = 1;
  override powerCoeff = 1;
  override onLife() {
    const owner = this.owner!;
    if (prob(5 * getMutationSynchronizer(this)) && owner.stat === Stat.Conscious) {
      for (const I of [...owner.held]) if (I) owner.dropItem(I);
      runEmote(owner, "cough", false);
      if (getMutationPower(this) > 1) {
        const coughRange = getMutationPower(this) * 4;
        const target = getRangedTargetTurf(owner, turnAround(owner.dir), coughRange);
        if (target) owner.throwAt(target, coughRange, getMutationPower(this), owner);
      }
    }
  }
}

/** Paranoia: screams, and sometimes hallucinations */
export class Paranoia extends Mutation {
  override type = `${MUT}/paranoia`;
  override name = "Paranoia";
  override desc = "Subject is easily terrified, and may suffer from hallucinations.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You feel screams echo through your mind...</span>";
  override textLoseIndication = "<span class'notice'>The screaming in your mind fades.</span>";
  override onLife() {
    const owner = this.owner!;
    if (prob(5) && owner.stat === Stat.Conscious) {
      runEmote(owner, "scream", false);
      if (prob(25)) owner.hallucination += 20;
    }
  }
}

/** Dwarfism: a shorter body that can pass over tables */
export class Dwarfism extends Mutation {
  override type = DWARFISM;
  override name = "Dwarfism";
  override desc = "A mutation believed to be the cause of dwarfism.";
  override quality = POSITIVE;
  override difficulty = 16;
  override instability = 5;
  override conflicts = [GIGANTISM];
  // The default inert species gene, so it's kept out of the regular pool
  override locked = true;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.scaleY *= 0.8;
    owner.passFlags |= PASSTABLE;
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly shrinks!</span>`, "<span class='notice'>Everything around you seems to grow..</span>");
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.scaleY *= 1.25;
    owner.passFlags &= ~PASSTABLE;
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly grows!</span>`, "<span class='notice'>Everything around you seems to shrink..</span>");
    return false;
  }
}

/** Clumsiness: honk */
export class Clumsy extends Mutation {
  override type = `${MUT}/clumsy`;
  override name = "Clumsiness";
  override desc = "A genome that inhibits certain brain functions, causing the holder to appear clumsy. Honk!";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='danger'>You feel lightheaded.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(Trait.Clumsy, GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(Trait.Clumsy, GENETIC_MUTATION);
    return false;
  }
}

/** Tourette's Syndrome: freezing in place to twitch or shout */
export class Tourettes extends Mutation {
  override type = `${MUT}/tourettes`;
  override name = "Tourette's Syndrome";
  override desc = "A chronic twitch that forces the user to scream bad words.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You twitch.</span>";
  override synchronizerCoeff = 1;
  override onLife() {
    const owner = this.owner!;
    if (prob(10 * getMutationSynchronizer(this)) && owner.stat === Stat.Conscious && !(owner.stunnedUntil > Date.now())) {
      owner.stun(200);
      if (rand(1, 3) === 1) runEmote(owner, "twitch", false);
      else owner.say(`${prob(50) ? ";" : ""}${pick(["SHIT", "PISS", "FUCK", "CUNT", "COCKSUCKER", "MOTHERFUCKER", "TITS"])}`);
      // A quick shake on the spot
      const ox = owner.pixelX;
      const oy = owner.pixelY;
      owner.pixelX = ox + rand(-2, 2);
      owner.pixelY = oy + rand(-1, 1);
      owner.addTimer(() => {
        owner.pixelX = ox;
        owner.pixelY = oy;
      }, 1);
    }
  }
}

/** Deafness */
export class Deaf extends Mutation {
  override type = `${MUT}/deaf`;
  override name = "Deafness";
  override desc = "The holder of this genome is completely deaf.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You can't seem to hear anything.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add("deaf" as Trait, GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete("deaf" as Trait, GENETIC_MUTATION);
    return false;
  }
}

/** Monkified: the gene that separates monkeys from humans */
export class Race extends Mutation {
  override type = `${MUT}/race`;
  override name = "Monkified";
  override desc = "A strange genome, believing to be what differentiates monkeys from humans.";
  override quality = NEGATIVE;
  override timeCoeff = 2;
  // Species specific, kept out of the actual gene pool
  override locked = true;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    monkeyize(owner);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    const M = owner as unknown as Carbon | null;
    if (M && M.isType("/mob/living/carbon/monkey") && M.stat !== Stat.Dead && hasDNA(M)) {
      const D = getDNA(M);
      const i = D.mutations.indexOf(this);
      if (i >= 0) {
        D.mutations.splice(i, 1);
        humanize(M);
        return false;
      }
    }
    return true;
  }
}

/** Glowy: a soft light in the owner's mutant colour */
export class Glow extends Mutation {
  override type = `${MUT}/glow`;
  override name = "Glowy";
  override desc = "You permanently emit a light with a random color and intensity.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>Your skin begins to glow softly.</span>";
  override instability = 5;
  /** The luminescent glow inside the owner (shamelessly copied from luminescents) */
  glowth: Item | null = null;
  glow = 1.5;
  override powerCoeff = 1;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    this.glowth = world.spawn<Item>(typeExists("/obj/effect/dummy/luminescent_glow") ? "/obj/effect/dummy/luminescent_glow" : "/obj/item", owner);
    this.setGlow(this.glow);
    return false;
  }
  override modify() {
    if (this.glowth) this.setGlow(this.glow + getMutationPower(this));
  }
  setGlow(n: number) {
    if (!this.glowth) return;
    this.glowth.lightRange = n;
    this.glowth.lightPower = n;
    this.glowth.lightColor = this.owner?.mutantColor ?? "#ffffff";
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner)) return true;
    this.glowth?.qdel();
    this.glowth = null;
    return false;
  }
}

/** Strength: bigger muscles, and half of the Hulk recipe */
export class Strong extends Mutation {
  override type = `${MUT}/strong`;
  override name = "Strength";
  override desc = "The user's muscles slightly expand.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>You feel strong.</span>";
  override difficulty = 16;
}

/** Insulated: immune to shocks */
export class Insulated extends Mutation {
  override type = `${MUT}/insulated`;
  override name = "Insulated";
  override desc = "The affected person does not conduct electricity.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>Your fingertips go numb.</span>";
  override textLoseIndication = "<span class='notice'>Your fingertips regain feeling.</span>";
  override difficulty = 16;
  override instability = 25;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(Trait.ShockImmune, "genetics");
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(Trait.ShockImmune, "genetics");
    return false;
  }
}

/** Fiery Sweat: random combustion, but half the burns */
export class FierySweat extends Mutation {
  override type = `${MUT}/fire`;
  override name = "Fiery Sweat";
  override desc = "The user's skin will randomly combust, but is generally a lot more resilient to burning.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='warning'>You feel hot.</span>";
  override textLoseIndication = "<span class'notice'>You feel a lot cooler.</span>";
  override difficulty = 14;
  override synchronizerCoeff = 1;
  override powerCoeff = 1;
  override onLife() {
    const owner = this.owner!;
    // The synchronizer multiplies prob()'s result in the original, not its chance
    if (Number(prob(1 + (100 - (this.dna?.stability ?? 100)) / 10)) * getMutationSynchronizer(this)) {
      owner.adjustFireStacks(2 * getMutationPower(this));
      owner.igniteMob();
    }
  }
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.burnMod *= 0.5;
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.burnMod *= 2;
    return false;
  }
}

/** Spatial Instability: a building chance of falling out of reality and back in somewhere nearby */
export class BadBlink extends Mutation {
  override type = `${MUT}/badblink`;
  override name = "Spatial Instability";
  override desc = "The victim of the mutation has a very weak link to spatial reality, and may be displaced. Often causes extreme nausea.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='warning'>The space around you twists sickeningly.</span>";
  override textLoseIndication = "<span class'notice'>The space around you settles back to normal.</span>";
  // High, so it's hard to unlock and abuse
  override difficulty = 18;
  override instability = 10;
  override synchronizerCoeff = 1;
  override energyCoeff = 1;
  override powerCoeff = 1;
  warpchance = 0;
  override onLife() {
    const owner = this.owner!;
    if (prob(this.warpchance)) {
      const n = e(owner.name);
      const warpmessage = pick([
        `<span class='warning'>With a sickening 720-degree twist of ${pTheir(owner)} back, ${n} vanishes into thin air.</span>`,
        `<span class='warning'>${n} does some sort of strange backflip into another dimension. It looks pretty painful.</span>`,
        `<span class='warning'>${n} does a jump to the left, a step to the right, and warps out of reality.</span>`,
        `<span class='warning'>${n}'s torso starts folding inside out until it vanishes from reality, taking ${n} with it.</span>`,
        `<span class='warning'>One moment, you see ${n}. The next, ${n} is gone.</span>`,
      ]);
      owner.visibleMessage(warpmessage, "<span class='userdanger'>You feel a wave of nausea as you fall through reality!</span>");
      const warpdistance = rand(10, 15) * getMutationPower(this);
      const T = owner.getTurf();
      if (T) doTeleport(owner, T, { precision: warpdistance, channel: TELEPORT_CHANNEL_FREE });
      owner.disgust = Math.max(0, Math.min(owner.disgust + getMutationSynchronizer(this) * (this.warpchance * warpdistance), 150));
      this.warpchance = 0;
      owner.visibleMessage(`<span class='danger'>${n} appears out of nowhere!</span>`);
    } else this.warpchance += 0.25 * getMutationEnergy(this);
  }
}

/** Acidic Flesh: acid bubbling up under the skin */
export class AcidFlesh extends Mutation {
  override type = `${MUT}/acidflesh`;
  override name = "Acidic Flesh";
  override desc = "Subject has acidic chemicals building up underneath the skin. This is often lethal.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='userdanger'>A horrible burning sensation envelops you as your flesh turns to acid!</span>";
  override textLoseIndication = "<span class'notice'>A feeling of relief fills you as your flesh goes back to normal.</span>";
  // High, so it's hard to unlock and use on others
  override difficulty = 18;
  msgcooldown = 0;
  override onLife() {
    const owner = this.owner!;
    if (!prob(25)) return;
    if (world.time > this.msgcooldown) {
      owner.toChat("<span class='danger'>Your acid flesh bubbles...</span>");
      this.msgcooldown = world.time + 200;
    }
    if (prob(15)) {
      owner.acidAct(rand(30, 50), 10);
      owner.visibleMessage(`<span class='warning'>${e(owner.name)}'s skin bubbles and pops.</span>`, "<span class='userdanger'>Your bubbling flesh pops! It burns!</span>");
      owner.playSound("sound/weapons/sear.ogg", 50, true);
    }
  }
}

/** Gigantism: the negative version of dwarfism */
export class Gigantism extends Mutation {
  override type = GIGANTISM;
  override name = "Gigantism";
  override desc = "The cells within the subject spread out to cover more area, making the subject appear larger.";
  override quality = MINOR_NEGATIVE;
  override difficulty = 12;
  override conflicts = [DWARFISM];
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.resize *= 1.25;
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly grows!</span>`, "<span class='notice'>Everything around you seems to shrink..</span>");
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.resize *= 0.8;
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly shrinks!</span>`, "<span class='notice'>Everything around you seems to grow..</span>");
    return false;
  }
}

/** Spastic: muscle spasms */
export class Spastic extends Mutation {
  override type = `${MUT}/spastic`;
  override name = "Spastic";
  override desc = "Subject suffers from muscle spasms.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='warning'>You flinch.</span>";
  override textLoseIndication = "<span class'notice'>Your flinching subsides.</span>";
  override difficulty = 16;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    applyStatus(owner, "spasms");
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    removeStatus(owner, "spasms");
    return false;
  }
}

/** Two Left Feet: getting up after being knocked down takes twice as long */
export class ExtraStun extends Mutation {
  override type = `${MUT}/extrastun`;
  override name = "Two Left Feet";
  override desc = "A mutation that replaces the right foot with another left foot. It makes standing up after getting knocked down very difficult.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='warning'>Your right foot feels... left.</span>";
  override textLoseIndication = "<span class'notice'>Your right foot feels alright.</span>";
  override difficulty = 16;
  stunCooldown = 0;
  override onLife() {
    const owner = this.owner!;
    if (world.time <= this.stunCooldown) return;
    const now = Date.now();
    const knockdown = Math.max(0, owner.knockdownUntil - now);
    const stun = Math.max(0, owner.stunnedUntil - now);
    if (knockdown || stun) {
      if (knockdown) owner.knockdownUntil = now + knockdown * 2;
      if (stun) owner.stunnedUntil = now + stun * 2;
      owner.updateMobility();
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} tries to stand up, but trips!</span>`, "<span class='userdanger'>You trip over your own feet!</span>");
      this.stunCooldown = world.time + 300;
    }
  }
}

// ======================================================================
// hulk.dm
// ======================================================================

/** Hulk: green skin, smashing fists, and no use for the shift key */
export class Hulk extends Mutation {
  override type = HULK;
  override name = "Hulk";
  override desc = "A poorly understood genome that causes the holder's muscles to expand, inhibit speech and gives the person a bad skin condition.";
  override quality = POSITIVE;
  override locked = true;
  override difficulty = 16;
  override textGainIndication = "<span class='notice'>Your muscles hurt!</span>";
  // No skeleton or lizard hulks
  override speciesAllowed = ["human"];
  override healthReq = 25;
  override instability = 40;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(Trait.StunImmune, TRAIT_HULK);
    owner.traits.add(Trait.PushImmune, TRAIT_HULK);
    owner.traits.add(Trait.ChunkyFingers, TRAIT_HULK);
    owner.updateIcon();
    addMoodEvent(owner, "hulk", "/datum/mood_event/hulk");
    registerSpeech(owner, this);
    return false;
  }
  /** No telekinetic hulk attacks */
  override onAttackHand(target: Atom, proximity: boolean): number {
    if (proximity && this.owner) return target.attackHulk(this.owner) ? 1 : 0;
    return 0;
  }
  override onLife() {
    const owner = this.owner!;
    if (owner.health < 0) {
      this.onLosing(owner);
      owner.toChat("<span class='danger'>You suddenly feel very weak.</span>");
    }
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(Trait.StunImmune, TRAIT_HULK);
    owner.traits.delete(Trait.PushImmune, TRAIT_HULK);
    owner.traits.delete(Trait.ChunkyFingers, TRAIT_HULK);
    owner.updateIcon();
    clearMoodEvent(owner, "hulk");
    // The original never unregisters the speech signal, so a former hulk keeps shouting
    return false;
  }
  handleSpeech(args: SpeechArgs) {
    if (args.message) args.message = `${args.message.replace(/\./g, "!")}!!`;
    args.uppercase = true;
  }
}

// ======================================================================
// actions.dm
// ======================================================================

/** Telepathy: Transmit */
export class TelepathyMutation extends Mutation {
  override type = `${MUT}/telepathy`;
  override name = "Telepathy";
  override desc = "A rare mutation that allows the user to telepathically communicate to others.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>You can hear your own voice echoing in your mind!</span>";
  override textLoseIndication = "<span class='notice'>You don't hear your mind echo anymore.</span>";
  override difficulty = 12;
  override power = `${SPELL}/targeted/telepathy`;
  override instability = 10;
  override energyCoeff = 1;
}

/** Transcendent Olfaction: tracking people by their scent */
export class Olfaction extends Mutation {
  override type = `${MUT}/olfaction`;
  override name = "Transcendent Olfaction";
  override desc = "Your sense of smell is comparable to that of a canine.";
  override quality = POSITIVE;
  override difficulty = 12;
  override textGainIndication = "<span class='notice'>Smells begin to make more sense...</span>";
  override textLoseIndication = "<span class='notice'>Your sense of smell goes back to normal.</span>";
  override power = `${SPELL}/targeted/olfaction`;
  override instability = 30;
  override synchronizerCoeff = 1;
  reek = 200;
  override modify() {
    if (this.power && typeof this.power !== "string") (this.power as OlfactionSpell).sensitivity = getMutationSynchronizer(this);
  }
}

export class OlfactionSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/olfaction`;
  override name = "Remember the Scent";
  override desc = "Get a scent off of the item you're currently holding to track it. With an empty hand, you'll track the scent you've remembered.";
  override chargeMax = 100;
  override clothesReq = false;
  override range = -1;
  override includeUser = true;
  override actionIconState = "nose";
  trackingTarget: Carbon | null = null;
  possible: Carbon[] = [];
  sensitivity = 1;
  override cast(_targets: Atom[], user: Mob | null) {
    if (user instanceof Living) void this.sniff(user);
  }
  async sniff(user: Living) {
    // Can we sniff? Is there miasma in the air?
    const T = user.getTurf();
    const air = T ? returnAir(T) : null;
    if (air && (air.gases.miasma ?? 0) > 0) {
      if (user instanceof Human) user.disgust = Math.max(0, Math.min(user.disgust + this.sensitivity * 45, 150));
      user.toChat("<span class='warning'>With your overly sensitive nose, you get a whiff of stench and feel sick! Try moving to a cleaner area!</span>");
      return;
    }
    const sniffed = user.getActiveHeld();
    if (sniffed) {
      const oldTarget = this.trackingTarget;
      this.possible = [];
      const prints = forensics(sniffed).fingerprints;
      for (const C of world.mobs) if (C instanceof Human && C.fingerprint && prints.has(C.fingerprint) && !this.possible.includes(C)) this.possible.push(C);
      if (!this.possible.length) return void user.toChat(`<span class='warning'>Despite your best efforts, there are no scents to be found on ${e(sniffed.name)}...</span>`);
      const names = this.possible.map((p, i) => `${p.name} (${i + 1})`);
      const choice = await prompts.choose(user, "Choose a scent to remember.", names);
      this.trackingTarget = choice ? this.possible[names.indexOf(choice)] ?? null : null;
      if (!this.trackingTarget) {
        if (!oldTarget) return void user.toChat("<span class='warning'>You decide against remembering any scents. Instead, you notice your own nose in your peripheral vision. This goes on to remind you of that one time you started breathing manually and couldn't stop. What an awful day that was.</span>");
        this.trackingTarget = oldTarget;
        return this.onTheTrail(user);
      }
      user.toChat(`<span class='notice'>You pick up the scent of ${e(this.trackingTarget.name)}. The hunt begins.</span>`);
      return this.onTheTrail(user);
    }
    if (!this.trackingTarget) return void user.toChat("<span class='warning'>You're not holding anything to smell, and you haven't smelled anything you can track. You smell your skin instead; it's kinda salty.</span>");
    this.onTheTrail(user);
  }
  onTheTrail(user: Living) {
    const target = this.trackingTarget;
    if (!target) return void user.toChat("<span class='warning'>You're not tracking a scent, but the game thought you were. Something's gone wrong! Report this as a bug.</span>");
    if (target === user) return void user.toChat("<span class='warning'>You smell out the trail to yourself. Yep, it's you.</span>");
    if (user.z < target.z) return void user.toChat("<span class='warning'>The trail leads... way up above you? Huh. They must be really, really far away.</span>");
    if (user.z > target.z) return void user.toChat("<span class='warning'>The trail leads... way down below you? Huh. They must be really, really far away.</span>");
    const dir = dirTo(user.x, user.y, target.x, target.y);
    if (dir) user.toChat(`<span class='notice'>You consider ${e(target.name)}'s scent. The trail leads <b>${dirName(dir)}.</b></span>`);
  }
}

/** Fire Breath: the lizards' ancient mutation */
export class Firebreath extends Mutation {
  override type = `${MUT}/firebreath`;
  override name = "Fire Breath";
  override desc = "An ancient mutation that gives lizards breath of fire.";
  override quality = POSITIVE;
  override difficulty = 12;
  override locked = true;
  override textGainIndication = "<span class='notice'>Your throat is burning!</span>";
  override textLoseIndication = "<span class='notice'>Your throat is cooling down.</span>";
  override power = `${SPELL}/aimed/firebreath`;
  override instability = 30;
  override energyCoeff = 1;
  override powerCoeff = 1;
  override modify() {
    if (this.power && typeof this.power !== "string") (this.power as FirebreathSpell).strength = getMutationPower(this);
  }
}

export class FirebreathSpell extends AimedSpell {
  override type = `${SPELL}/aimed/firebreath`;
  override name = "Fire Breath";
  override desc = "You can breathe fire at a target.";
  override school = "evocation";
  override chargeMax = 600;
  override clothesReq = false;
  override range = 20;
  override projectileType = "/obj/item/projectile/magic/aoe/fireball/firebreath";
  override baseIconState = "fireball";
  override actionIconState = "fireball0";
  // Horrifying lizard noises
  override sound = "sound/magic/demon_dies.ogg";
  override activeMsg = "You built up heat in your mouth.";
  override deactiveMsg = "You swallow the flame.";
  strength = 1;
  /** before_cast(): a covered mouth catches fire; the breath still comes, as the original ignores the result */
  override beforeCast(targets: Atom[]) {
    const r = super.beforeCast(targets);
    const C = this.rangedAbilityUser ?? this.owner;
    if (C instanceof Human && C.isMouthCovered()) {
      C.adjustFireStacks(2);
      C.igniteMob();
      C.toChat("<span class='warning'>Something in front of your mouth caught fire!</span>");
      return false;
    }
    return r;
  }
  override readyProjectile(P: Projectile) {
    if (!(P instanceof FireballBolt)) return;
    const F = P;
    if (this.strength >= 1 && this.strength <= 3) F.expLight = this.strength - 1;
    else if (this.strength >= 4) F.expHeavy = this.strength - 3;
    F.expFire += this.strength;
  }
}

export class FirebreathBolt extends FireballBolt {
  override type = "/obj/item/projectile/magic/aoe/fireball/firebreath";
  override expHeavy = 0;
  override expLight = 0;
  override expFlash = 0;
  override expFire = 4;
}

/** Void Magnet: odd forces pull the holder out of reality now and then */
export class VoidMagnet extends Mutation {
  override type = `${MUT}/void`;
  override name = "Void Magnet";
  override desc = "A rare genome that attracts odd forces not usually observed.";
  // Upsides and downsides
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='notice'>You feel a heavy, dull force just beyond the walls watching you.</span>";
  override instability = 30;
  override power = `${SPELL}/self/void`;
  override energyCoeff = 1;
  override synchronizerCoeff = 1;
  override onLife() {
    const owner = this.owner!;
    if (!owner.loc?.isTurf()) return;
    // Very rare, and half a percent more likely for every ten points of stability lost; the synchronizer multiplies prob()'s result
    if (Number(prob(0.5 + (100 - (this.dna?.stability ?? 100)) / 20)) * getMutationSynchronizer(this)) pullIntoVoid(owner);
  }
}

function pullIntoVoid(user: Mob) {
  const hole = world.spawn<Atom & { vanish(m: Mob): void }>("/obj/effect/immortality_talisman/void", user.getTurf());
  hole.vanish(user);
}

export class VoidSpell extends SelfSpell {
  override type = `${SPELL}/self/void`;
  override name = "Convoke Void";
  override desc = "A rare genome that attracts odd forces not usually observed. May sometimes pull you in randomly.";
  override school = "evocation";
  override clothesReq = false;
  override chargeMax = 600;
  override invocation = "DOOOOOOOOOOOOOOOOOOOOM!!!";
  override invocationType: Spell["invocationType"] = "shout";
  override actionIconState = "void_magnet";
  override canCast(user: Mob | null = this.owner): boolean {
    if (!super.canCast(user)) return false;
    return !!user?.loc?.isTurf();
  }
  override cast(_targets: Atom[], user: Mob | null) {
    if (user) pullIntoVoid(user);
  }
}

// ======================================================================
// antenna.dm
// ======================================================================

/** Antenna: an internal radio */
export class Antenna extends Mutation {
  override type = `${MUT}/antenna`;
  override name = "Antenna";
  override desc = "The affected person sprouts an antenna. This is known to allow them to access common radio channels passively.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>You feel an antenna sprout from your forehead.</span>";
  override textLoseIndication = "<span class='notice'>Your antenna shrinks back down.</span>";
  override instability = 5;
  override difficulty = 8;
  linkedRadio: AntennaImplant | null = null;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    this.linkedRadio = world.spawn<AntennaImplant>("/obj/item/implant/radio/antenna", owner);
    this.linkedRadio.implant(owner, null, true);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner)) return true;
    if (this.linkedRadio) {
      if (owner) this.linkedRadio.removed(owner);
      this.linkedRadio.qdel();
      this.linkedRadio = null;
    }
    return false;
  }
  override getVisualIndicator() {
    return indicator("antenna", FRONT_MUTATIONS_LAYER - 1);
  }
}

/** The internal organ part of the antenna */
export class AntennaImplant extends RadioImplant {
  override type = "/obj/item/implant/radio/antenna";
  override onImplant(t: Human) {
    super.onImplant(t);
    if (this.radio) this.radio.name = "internal antenna";
  }
}

/** Mind Reader */
export class MindReader extends Mutation {
  override type = `${MUT}/mindreader`;
  override name = "Mind Reader";
  override desc = "The affected person can look into the recent memories of others.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>You hear distant voices at the corners of your mind.</span>";
  override textLoseIndication = "<span class='notice'>The distant voices fade.</span>";
  override power = `${SPELL}/targeted/mindread`;
  override instability = 40;
  override difficulty = 8;
  override locked = true;
  override getVisualIndicator() {
    return indicator("antenna", FRONT_MUTATIONS_LAYER - 1);
  }
}

export class MindreadSpell extends TargetedSpell {
  override type = `${SPELL}/targeted/mindread`;
  override name = "Mindread";
  override desc = "Read the target's mind.";
  override chargeMax = 50;
  override range = 7;
  override clothesReq = false;
  override actionIconState = "mindread";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    for (const M of targets) {
      if (!(M instanceof Living)) continue;
      if (antiMagicCheck(user, false, false, true, 0) || antiMagicCheck(M, false, false, true, 0)) {
        return void user.toChat("<span class='warning'>As you reach out with your mind, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>");
      }
      if (M.stat === Stat.Dead) return void user.toChat(`<span class='boldnotice'>${e(M.name)} is dead!</span>`);
      if (M.ckey || (M as Living & { mind?: unknown }).mind) {
        user.toChat(`<span class='boldnotice'>You plunge into ${e(M.name)}'s mind...</span>`);
        // A chance to alert the one being read
        if (prob(20)) M.toChat("<span class='danger'>You feel something foreign enter your mind.</span>");
        // Up to three random lines of speech, favouring the most recent
        const recentSpeech: string[] = [];
        for (const spoken of [...M.sayLog].reverse()) {
          if (recentSpeech.length >= 3) break;
          if (prob(50)) recentSpeech.push(spoken);
        }
        if (recentSpeech.length) {
          user.toChat("<span class='boldnotice'>You catch some drifting memories of their past conversations...</span>");
          for (const line of recentSpeech) user.toChat(`<span class='notice'>${e(line)}</span>`);
        }
        if (M instanceof Carbon) {
          user.toChat(`<span class='boldnotice'>You find that their intent is to ${M.intent}...</span>`);
          if (hasDNA(M)) user.toChat(`<span class='boldnotice'>You uncover that ${pTheir(M)} true identity is ${e(getDNA(M).realName)}.</span>`);
        }
      } else user.toChat(`<span class='warning'>You can't find a mind to read inside of ${e(M.name)}!</span>`);
    }
  }
}

// ======================================================================
// cold.dm
// ======================================================================

export class Geladikinesis extends Mutation {
  override type = `${MUT}/geladikinesis`;
  override name = "Geladikinesis";
  override desc = "Allows the user to concentrate moisture and sub-zero forces into snow.";
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>Your hand feels cold.</span>";
  override instability = 10;
  override difficulty = 10;
  override synchronizerCoeff = 1;
  override power = `${SPELL}/targeted/conjure_item/snow`;
}

export class SnowSpell extends ConjureItem {
  override type = `${SPELL}/targeted/conjure_item/snow`;
  override name = "Create Snow";
  override desc = "Concentrates cryokinetic forces to create snow, useful for snow-like construction.";
  override itemType = "/obj/item/stack/sheet/mineral/snow";
  override chargeMax = 50;
  override deleteOld = false;
  override actionIconState = "snow";
}

export class Cryokinesis extends Mutation {
  override type = `${MUT}/cryokinesis`;
  override name = "Cryokinesis";
  override desc = "Draws negative energy from the sub-zero void to freeze surrounding temperatures at subject's will.";
  // Upsides and downsides
  override quality = POSITIVE;
  override textGainIndication = "<span class='notice'>Your hand feels cold.</span>";
  override instability = 20;
  override difficulty = 12;
  override synchronizerCoeff = 1;
  override power = `${SPELL}/aimed/cryo`;
}

export class CryoSpell extends AimedSpell {
  override type = `${SPELL}/aimed/cryo`;
  override name = "Cryobeam";
  override desc = "This power fires a frozen bolt at a target.";
  override chargeMax = 150;
  override cooldownMin = 150;
  override clothesReq = false;
  override range = 3;
  override projectileType = "/obj/item/projectile/temp/cryo";
  override baseIconState = "icebeam";
  override actionIconState = "icebeam";
  override activeMsg = "You focus your cryokinesis!";
  override deactiveMsg = "You relax.";
}

// ======================================================================
// touch.dm
// ======================================================================

export class ShockTouch extends Mutation {
  override type = `${MUT}/shock`;
  override name = "Shock Touch";
  override desc = "The affected can channel excess electricity through their hands without shocking themselves, allowing them to shock others.";
  override quality = POSITIVE;
  override locked = true;
  override difficulty = 16;
  override textGainIndication = "<span class='notice'>You feel power flow through your hands.</span>";
  override textLoseIndication = "<span class='notice'>The energy in your hands subsides.</span>";
  override power = `${SPELL}/targeted/touch/shock`;
  override instability = 30;
}

export class ShockTouchSpell extends TouchSpell {
  override type = `${SPELL}/targeted/touch/shock`;
  override name = "Shock Touch";
  override desc = "Channel electricity to your hand to shock people with.";
  override drawmessage = "You channel electricity into your hand.";
  override dropmessage = "You let the electricity from your hand dissipate.";
  override handPath = "/obj/item/melee/touch_attack/shock";
  override chargeMax = 100;
  override clothesReq = false;
  override actionIconState = "zap";
}

export class ShockTouchAttack extends TouchAttack {
  override type = "/obj/item/melee/touch_attack/shock";
  override catchphrase = "";
  override onUseSound = "sound/weapons/zapbang.ogg";
  override initialize() {
    super.initialize();
    this.name = "shock touch";
    this.desc = "This is kind of like when you rub your feet on a shag rug so you can zap your friends, only a lot less safe.";
    this.iconState = "zapper";
  }
  override afterAttack(target: Atom, user: Mob, _proximity: boolean): void {
    if (target instanceof Carbon) {
      // Never let this stun
      if (target.electrocuteAct(15, user, 1, false, false, false, false, false)) {
        for (const I of [target.getActiveHeld(), target.getInactiveHeld()]) if (I) target.dropItem(I);
        target.confused += 15;
        target.visibleMessage(`<span class='danger'>${e(user.name)} electrocutes ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} electrocutes you!</span>`);
      } else user.visibleMessage(`<span class='warning'>${e(user.name)} fails to electrocute ${e(target.name)}!</span>`);
      return this.spendShock(user);
    }
    if (target instanceof Living) {
      target.electrocuteAct(15, user, 1, false, false, false, false);
      target.visibleMessage(`<span class='danger'>${e(user.name)} electrocutes ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} electrocutes you!</span>`);
      return this.spendShock(user);
    }
    user.toChat(`<span class='warning'>The electricity doesn't seem to affect ${e(target.name)}...</span>`);
    this.spendShock(user);
  }
  /** No catchphrase to shout */
  spendShock(user: Mob) {
    if (this.onUseSound) world.playSound(user.getTurf()!, this.onUseSound, 50, true);
    this.charges--;
    if (this.charges <= 0) this.qdel();
  }
}

// ======================================================================
// speech.dm
// ======================================================================

export class Nervousness extends Mutation {
  override type = `${MUT}/nervousness`;
  override name = "Nervousness";
  override desc = "Causes the holder to stutter.";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='danger'>You feel nervous.</span>";
  override onLife() {
    if (prob(10)) this.owner!.stuttering = Math.max(10, this.owner!.stuttering);
  }
}

/** A mutation that rewrites the owner's speech while it's active */
abstract class SpeechMutation extends Mutation {
  abstract handleSpeech(args: SpeechArgs): void;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    registerSpeech(owner, this);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    unregisterSpeech(owner, this);
    return false;
  }
}

export class Wacky extends SpeechMutation {
  override type = `${MUT}/wacky`;
  override name = "Wacky";
  override desc = "<span class='sans'>Unknown.</span>";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='sans'>You feel an off sensation in your voicebox.</span>";
  override textLoseIndication = "<span class='notice'>The off sensation passes.</span>";
  handleSpeech(args: SpeechArgs) {
    if (!args.spans.includes(SPAN_SANS)) args.spans.push(SPAN_SANS);
  }
}

export class Mute extends Mutation {
  override type = `${MUT}/mute`;
  override name = "Mute";
  override desc = "Completely inhibits the vocal section of the brain.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You feel unable to express yourself at all.</span>";
  override textLoseIndication = "<span class='danger'>You feel able to speak freely again.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(Trait.Mute, GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(Trait.Mute, GENETIC_MUTATION);
    return false;
  }
}

/** The Smile mutation's word swaps, in the original's order */
const SMILE_SWAPS: [string, string | (() => string)][] = [
  [" stupid ", " smart "], [" retard ", " genius "], [" unrobust ", " robust "], [" dumb ", " smart "], [" awful ", " great "],
  [" gay ", () => pick([" nice ", " ok ", " alright "])], [" horrible ", " fun "], [" terrible ", " terribly fun "],
  [" terrifying ", " wonderful "], [" gross ", " cool "], [" disgusting ", " amazing "], [" loser ", " winner "], [" useless ", " useful "],
  [" oh god ", " cheese and crackers "], [" jesus ", " gee wiz "], [" weak ", " strong "], [" kill ", " hug "], [" murder ", " tease "],
  [" ugly ", " beautiful "], [" douchbag ", " nice guy "], [" douchebag ", " nice guy "], [" whore ", " lady "], [" nerd ", " smart guy "],
  [" moron ", " fun person "], [" IT'S LOOSE ", " EVERYTHING IS FINE "], [" sex ", " hug fight "], [" idiot ", " genius "], [" fat ", " thin "],
  [" beer ", " water with ice "], [" drink ", " water "], [" feminist ", " empowered woman "], [" i hate you ", " you're mean "],
  [" nigger ", " african american "], [" jew ", " jewish "], [" shit ", " shiz "], [" crap ", " poo "], [" slut ", " tease "], [" ass ", " butt "],
  [" damn ", " dang "], [" fuck ", "  "], [" penis ", " privates "], [" cunt ", " privates "], [" dick ", " jerk "], [" vagina ", " privates "],
];
/** replacetext() in DM is case-insensitive */
const swapCi = (message: string, from: string, to: string) => message.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), () => to);

export class Smile extends SpeechMutation {
  override type = `${MUT}/smile`;
  override name = "Smile";
  override desc = "Causes the user to be in constant mania.";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='notice'>You feel so happy. Nothing can be wrong with anything. :)</span>";
  override textLoseIndication = "<span class='notice'>Everything is terrible again. :(</span>";
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (!message) return;
    // Time for a friendly game of SS13
    message = ` ${message} `;
    for (const [from, to] of SMILE_SWAPS) message = swapCi(message, from, typeof to === "function" ? to() : to);
    args.message = message.trim();
  }
}

export class Unintelligible extends Mutation {
  override type = `${MUT}/unintelligible`;
  override name = "Unintelligible";
  override desc = "Partially inhibits the vocal center of the brain, severely distorting speech.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You can't seem to form any coherent thoughts!</span>";
  override textLoseIndication = "<span class='danger'>Your mind feels more clear.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add("unintelligible_speech" as Trait, GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete("unintelligible_speech" as Trait, GENETIC_MUTATION);
    return false;
  }
}

export class Swedish extends SpeechMutation {
  override type = `${MUT}/swedish`;
  override name = "Swedish";
  override desc = "A horrible mutation originating from the distant past. Thought to be eradicated after the incident in 2037.";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='notice'>You feel Swedish, however that works.</span>";
  override textLoseIndication = "<span class='notice'>The feeling of Swedishness passes.</span>";
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (!message) return;
    message = swapCi(message, "w", "v");
    message = swapCi(message, "j", "y");
    message = swapCi(message, "a", pick(["å", "ä", "æ", "a"]));
    message = swapCi(message, "bo", "bjo");
    message = swapCi(message, "o", pick(["ö", "ø", "o"]));
    if (prob(30)) message += ` Bork${pick(["", ", bork", ", bork, bork"])}!`;
    args.message = message.trim();
  }
}

const CHAV_SWAPS: [string, string | (() => string)][] = [
  [" looking at  ", "  gawpin' at "], [" great ", " bangin' "], [" man ", " mate "], [" friend ", () => pick([" mate ", " bruv ", " bledrin "])],
  [" what ", " wot "], [" drink ", " wet "], [" get ", " giz "], [" what ", " wot "], [" no thanks ", " wuddent fukken do one "],
  [" i don't know ", " wot mate "], [" no ", " naw "], [" robust ", " chin "], ["  hi  ", " how what how "], [" hello ", " sup bruv "],
  [" kill ", " bang "], [" murder ", " bang "], [" windows ", " windies "], [" window ", " windy "], [" break ", " do "], [" your ", " yer "],
  [" security ", " coppers "],
];

export class Chav extends SpeechMutation {
  override type = `${MUT}/chav`;
  override name = "Chav";
  override desc = "Unknown";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='notice'>Ye feel like a reet prat like, innit?</span>";
  override textLoseIndication = "<span class='notice'>You no longer feel like being rude and sassy.</span>";
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (!message) return;
    message = ` ${message} `;
    for (const [from, to] of CHAV_SWAPS) message = swapCi(message, from, typeof to === "function" ? to() : to);
    args.message = message.trim();
  }
}

const ELVIS_SWAPS: [string, string | (() => string)][] = [
  [" i'm not ", " I aint "], [" girl ", () => pick([" honey ", " baby ", " baby doll "])], [" man ", () => pick([" son ", " buddy ", " brother", " pal ", " friendo "])],
  [" out of ", " outta "], [" thank you ", " thank you, thank you very much "], [" thanks ", " thank you, thank you very much "],
  [" what are you ", " whatcha "], [" yes ", () => pick([" sure", "yea "])], [" faggot ", " square "], [" muh valids ", " my kicks "],
];

export class Elvis extends SpeechMutation {
  override type = `${MUT}/elvis`;
  override name = "Elvis";
  override desc = "A terrifying mutation named after its 'patient-zero'.";
  override quality = MINOR_NEGATIVE;
  override locked = true;
  override textGainIndication = "<span class='notice'>You feel pretty good, honeydoll.</span>";
  override textLoseIndication = "<span class='notice'>You feel a little less conversation would be great.</span>";
  override onLife() {
    const owner = this.owner!;
    if (pick([1, 2]) === 1) {
      if (prob(15)) {
        const dancemoves = pick(["swinging", "fancy", "stylish", "20'th century", "jivin'", "rock and roller", "cool", "salacious", "bashing", "smashing"]);
        owner.visibleMessage(`<b>${e(owner.name)}</b> busts out some ${dancemoves} moves!`);
      }
    } else if (prob(15)) {
      owner.visibleMessage(`<b>${e(owner.name)}</b> ${pick(["jiggles their hips", "rotates their hips", "gyrates their hips", "taps their foot", "dances to an imaginary song", "jiggles their legs", "snaps their fingers"])}!`);
    }
  }
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (!message) return;
    message = ` ${message} `;
    for (const [from, to] of ELVIS_SWAPS) message = swapCi(message, from, typeof to === "function" ? to() : to);
    args.message = message.trim();
  }
}

export class Stoner extends Mutation {
  override type = `${MUT}/stoner`;
  override name = "Stoner";
  override desc = "A common mutation that severely decreases intelligence.";
  override quality = NEGATIVE;
  override locked = true;
  override textGainIndication = "<span class='notice'>You feel...totally chill, man!</span>";
  override textLoseIndication = "<span class='notice'>You feel like you have a better sense of time.</span>";
  /** The original ignores the parent's refusal here */
  override onAcquiring(owner: Human): boolean {
    const refused = super.onAcquiring(owner);
    owner.grantLanguage("beachbum");
    owner.removeLanguage("common");
    return refused;
  }
  override onLosing(owner: Human | null): boolean {
    const r = super.onLosing(owner);
    if (owner) {
      owner.grantLanguage("common");
      owner.removeLanguage("beachbum");
    }
    return r;
  }
}

// ======================================================================
// sight.dm
// ======================================================================

export class Nearsight extends Mutation {
  override type = `${MUT}/nearsight`;
  override name = "Near Sightness";
  override desc = "The holder of this mutation has poor eyesight.";
  override quality = MINOR_NEGATIVE;
  override textGainIndication = "<span class='danger'>You can't see very well.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.becomeNearsighted(GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.cureNearsighted(GENETIC_MUTATION);
    return false;
  }
}

export class Blind extends Mutation {
  override type = `${MUT}/blind`;
  override name = "Blindness";
  override desc = "Renders the subject completely blind.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='danger'>You can't seem to see anything.</span>";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.becomeBlind(GENETIC_MUTATION);
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.cureBlind(GENETIC_MUTATION);
    return false;
  }
}

export class Thermal extends Mutation {
  override type = `${MUT}/thermal`;
  override name = "Thermal Vision";
  override desc = "The user of this genome can visually percieve the unique human thermal signature.";
  override quality = POSITIVE;
  override difficulty = 18;
  override textGainIndication = "<span class='notice'>You can see the heat rising off of your skin...</span>";
  override timeCoeff = 2;
  override instability = 25;
  visionflag = "thermal_vision";
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(this.visionflag as Trait, GENETIC_MUTATION);
    owner.updateSight();
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(this.visionflag as Trait, GENETIC_MUTATION);
    owner.updateSight();
    return false;
  }
}

/** X-ray Vision: seeing through walls */
export class XRay extends Thermal {
  override type = `${MUT}/thermal/x_ray`;
  override name = "X Ray Vision";
  override desc = "A strange genome that allows the user to see between the spaces of walls.";
  override textGainIndication = "<span class='notice'>The walls suddenly disappear!</span>";
  override instability = 35;
  override locked = true;
  override visionflag = "xray_vision";
}

/** Laser Eyes: lasers from the eyes on harm intent */
export class LaserEyesMutation extends Mutation {
  override type = `${MUT}/laser_eyes`;
  override name = "Laser Eyes";
  override desc = "Reflects concentrated light back from the eyes.";
  override quality = POSITIVE;
  override locked = true;
  override difficulty = 16;
  override textGainIndication = "<span class='notice'>You feel pressure building up behind your eyes.</span>";
  override layerUsed = FRONT_MUTATIONS_LAYER;
  override limbReq = "head";
  override getVisualIndicator() {
    return indicator("lasereyes", FRONT_MUTATIONS_LAYER);
  }
  override onRangedAttack(target: Atom) {
    if (this.owner?.intent === Intent.Harm) laserEyes(this.owner, target);
  }
}

/** LaserEyes(): a beam from the eyes */
export function laserEyes(user: Living, A: Atom) {
  user.changeNextMove(4);
  const T = user.getTurf();
  if (!T) return;
  const LE = world.spawn<Projectile>("/obj/item/projectile/beam", null);
  LE.icon = GENETICS_ICON;
  LE.iconState = "eyelasers";
  user.playSound("sound/weapons/taser2.ogg", 75, true);
  LE.firer = user;
  LE.defZone = ranZone(user.zoneSelected);
  LE.fire(T, A, user);
}

// ======================================================================
// chameleon.dm, radioactive.dm, space_adaptation.dm and telekinesis.dm
// ======================================================================

/** Chameleon: slowly turns transparent while standing still */
export class Chameleon extends Mutation {
  override type = `${MUT}/chameleon`;
  override name = "Chameleon";
  override desc = "A genome that causes the holder's skin to become transparent over time.";
  override quality = POSITIVE;
  override difficulty = 16;
  override textGainIndication = "<span class='notice'>You feel one with your surroundings.</span>";
  override textLoseIndication = "<span class='notice'>You feel oddly exposed.</span>";
  override timeCoeff = 5;
  override instability = 25;
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.alpha = CHAMELEON_MUTATION_DEFAULT_TRANSPARENCY;
    chameleonMovers.add(this);
    return false;
  }
  override onLife() {
    this.owner!.alpha = Math.max(0, this.owner!.alpha - 25);
  }
  onMove() {
    if (this.owner) this.owner.alpha = CHAMELEON_MUTATION_DEFAULT_TRANSPARENCY;
  }
  /** Telekinesis doesn't break the camouflage */
  override onAttackHand(_target: Atom, proximity: boolean): number {
    if (proximity && this.owner) this.owner.alpha = CHAMELEON_MUTATION_DEFAULT_TRANSPARENCY;
    return 0;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.alpha = 255;
    chameleonMovers.delete(this);
    return false;
  }
}
/** RegisterSignal(owner, COMSIG_MOVABLE_MOVED) */
const chameleonMovers = new Set<Chameleon>();
world.events.on("mobMoved", (m: Mob) => {
  for (const C of chameleonMovers) if (C.owner === m) C.onMove();
});

/** Radioactivity: beta radiation all around */
export class Radioactive extends Mutation {
  override type = `${MUT}/radioactive`;
  override name = "Radioactivity";
  override desc = "A volatile mutation that causes the host to sent out deadly beta radiation. This affects both the hosts and their surroundings.";
  override quality = NEGATIVE;
  override textGainIndication = "<span class='warning'>You can feel it in your bones!</span>";
  override timeCoeff = 5;
  override instability = 5;
  override difficulty = 8;
  override powerCoeff = 1;
  override onLife() {
    radiationPulse(this.owner!, 20 * getMutationPower(this));
  }
  override getVisualIndicator() {
    return indicator("radiation", MUTATIONS_LAYER);
  }
}

/** Space Adaptation: immune to the cold and the vacuum, with an orange halo */
export class SpaceAdaptation extends Mutation {
  override type = `${MUT}/space_adaptation`;
  override name = "Space Adaptation";
  override desc = "A strange mutation that renders the host immune to the vacuum of space. Will still need an oxygen supply.";
  override quality = POSITIVE;
  override difficulty = 16;
  override textGainIndication = "<span class='notice'>Your body feels warm!</span>";
  override timeCoeff = 5;
  override instability = 30;
  override getVisualIndicator() {
    return indicator("fire", MUTATIONS_LAYER);
  }
  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    owner.traits.add(Trait.ResistCold, "space_adaptation");
    owner.traits.add(Trait.ResistLowPressure, "space_adaptation");
    return false;
  }
  override onLosing(owner: Human | null): boolean {
    if (super.onLosing(owner) || !owner) return true;
    owner.traits.delete(Trait.ResistCold, "space_adaptation");
    owner.traits.delete(Trait.ResistLowPressure, "space_adaptation");
    return false;
  }
}

/** Telekinesis: interacting with things at range, with a blue halo */
export class Telekinesis extends Mutation {
  override type = TK;
  override name = "Telekinesis";
  override desc = "A strange mutation that allows the holder to interact with objects through thought.";
  override quality = POSITIVE;
  override difficulty = 18;
  override textGainIndication = "<span class='notice'>You feel smarter!</span>";
  override limbReq = "head";
  override instability = 30;
  override getVisualIndicator() {
    return indicator("telekinesishead", MUTATIONS_LAYER);
  }
  override onRangedAttack(target: Atom) {
    if (this.owner) target.attackTk(this.owner);
  }
}

for (const C of [
  Epilepsy, BadDna, Cough, Paranoia, Dwarfism, Clumsy, Tourettes, Deaf, Race, Glow, Strong, Insulated, FierySweat, BadBlink, AcidFlesh,
  Gigantism, Spastic, ExtraStun, Hulk, TelepathyMutation, Olfaction, Firebreath, VoidMagnet, Antenna, MindReader, Geladikinesis, Cryokinesis,
  ShockTouch, Nervousness, Wacky, Mute, Smile, Unintelligible, Swedish, Chav, Elvis, Stoner, Nearsight, Blind, Thermal, XRay,
  LaserEyesMutation, Chameleon, Radioactive, SpaceAdaptation, Telekinesis,
]) registerMutation(C as unknown as new () => Mutation);
for (const C of [OlfactionSpell, FirebreathSpell, VoidSpell, MindreadSpell, SnowSpell, CryoSpell, ShockTouchSpell]) registerSpell(new C().type, C as unknown as new () => Spell);
void Telepathy;
registerType("/obj/item/projectile/magic/aoe/fireball/firebreath", FirebreathBolt);
registerType("/obj/item/implant/radio/antenna", AntennaImplant);
registerType("/obj/item/melee/touch_attack/shock", ShockTouchAttack);

// ---- the mutation hooks: Life(), UnarmedAttack(), RangedAttack() and check_mutation() ----

// human/Life(): every active gene ticks while alive
world.events.on("lifeEnvironment", (m: Living) => {
  if (!(m instanceof Human) || m.stat === Stat.Dead || !hasDNA(m) || m.notransform) return;
  for (const HM of [...getDNA(m).mutations]) if (HM.owner === m) HM.onLife();
});
world.events.on("mutationsAttackHand", (H: Human, A: Atom, proximity: boolean, out: { override: number }) => {
  if (!hasDNA(H)) return;
  for (const HM of [...getDNA(H).mutations]) out.override += HM.onAttackHand(A, proximity);
});
world.events.on("mutationsRangedAttack", (H: Human, A: Atom, params?: Record<string, unknown>) => {
  if (!hasDNA(H)) return;
  for (const HM of [...getDNA(H).mutations]) HM.onRangedAttack(A, params);
});
world.events.on("checkMutation", (H: Carbon, type: string, out: { has: boolean }) => {
  if (hasDNA(H) && getDNA(H).checkMutation(type)) out.has = true;
});
world.events.on("hasTelekinesis", (H: Carbon, out: { tk: boolean }) => {
  if (hasDNA(H) && getDNA(H).checkMutation(TK)) out.tk = true;
});
world.events.on("applyStatusEffect", (m: Living, id: string) => void applyStatus(m, id));
/** The mutations' visual indicators among the human's overlays: behind the body, or just over the eyes */
world.events.on("humanOverlays", (H: Human, o: { icon: string; state: string; layer: number }[]) => {
  if (!hasDNA(H)) return;
  for (const M of getDNA(H).mutations) {
    const V = M.getVisualIndicator();
    if (!V) continue;
    const layer = V.layer >= MUTATIONS_LAYER ? 0.5 : 3 + (FRONT_MUTATIONS_LAYER + 1 - V.layer) * 0.05;
    o.push({ icon: V.icon, state: V.state, layer });
  }
});

// ---- datums/status_effects/debuffs.dm ----

/** ClickOn() with no modifiers */
const SPASM_CLICK: ClickParams = { button: "left", shift: false, ctrl: false, alt: false, px: 16, py: 16 };

defineStatus({
  id: "spasms",
  duration: -1,
  statusType: "multiple",
  tick(s) {
    const owner = s.owner;
    if (!prob(15)) return;
    switch (rand(1, 5)) {
      case 1:
        if (!owner.incapacitated() && owner.loc?.isTurf()) {
          owner.toChat("<span class='warning'>Your leg spasms!</span>");
          owner.step(pick([...CARDINALS]));
        }
        break;
      case 2: {
        if (owner.incapacitated()) return;
        const I = owner.getActiveHeld();
        if (I) {
          owner.toChat("<span class='warning'>Your fingers spasm!</span>");
          log(LogCategory.Attack, `${owner.ckey ?? "npc"}/${owner.name} used ${I.name} due to a Muscle Spasm`);
          I.attackSelf(owner);
        }
        break;
      }
      case 3: {
        const prevIntent = owner.intent;
        owner.intent = Intent.Harm;
        const range = owner.getActiveHeld()?.isType("/obj/item/gun") ? 7 : 1;
        const targets = world.mobsInView(owner, range).filter((M) => M !== owner && M instanceof Living);
        if (targets.length) {
          owner.toChat("<span class='warning'>Your arm spasms!</span>");
          log(LogCategory.Attack, `${owner.ckey ?? "npc"}/${owner.name} attacked someone due to a Muscle Spasm`);
          clickOn(owner, pick(targets), SPASM_CLICK);
        }
        owner.intent = prevIntent;
        break;
      }
      case 4: {
        const prevIntent = owner.intent;
        owner.intent = Intent.Harm;
        owner.toChat("<span class='warning'>Your arm spasms!</span>");
        log(LogCategory.Attack, `${owner.ckey ?? "npc"}/${owner.name} attacked themself due to a Muscle Spasm`);
        clickOn(owner, owner, SPASM_CLICK);
        owner.intent = prevIntent;
        break;
      }
      case 5: {
        if (owner.incapacitated()) return;
        const I = owner.getActiveHeld();
        const T = owner.getTurf();
        const turfs = T ? [...world.turfsInRange(T, 5)].filter((t) => world.inView(owner, t, 5)) : [];
        const target = turfs.length ? pick(turfs) : null;
        if (I && target) {
          owner.toChat("<span class='warning'>Your arm spasms!</span>");
          log(LogCategory.Attack, `${owner.ckey ?? "npc"}/${owner.name} threw ${I.name} due to a Muscle Spasm`);
          throwItem(owner, target);
        }
        break;
      }
    }
  },
});

defineStatus({
  id: "dna_melt",
  duration: 600,
  statusType: "replace",
  alert: "dna_melt",
  apply(s) {
    s.data.killEitherWay = false;
    s.owner.toChat("<span class='boldwarning'>My body can't handle the mutations! I need to get my mutations removed fast!</span>");
  },
  remove(s) {
    if (!(s.owner instanceof Human)) return void s.owner.gib();
    somethingHorrible(s.owner, !!s.data.killEitherWay);
  },
});

defineStatus({
  id: "go_away",
  duration: 100,
  statusType: "replace",
  tickInterval: 1,
  alert: "go_away",
  apply(s) {
    s.data.direction = pick([...CARDINALS]);
    s.owner.dir = s.data.direction as number;
  },
  tick(s) {
    const owner = s.owner;
    owner.stunnedUntil = Math.max(owner.stunnedUntil, Date.now()) + 100;
    owner.updateMobility();
    const T = owner.getTurf()?.getStep(s.data.direction as number);
    if (T) owner.forceMove(T);
  },
});

// ---- dna.dm: something_horrible() ----

/** The fate of a body whose DNA melted down */
export function somethingHorrible(H: Human, ignoreStability = false) {
  if (!hasDNA(H)) return;
  const D = getDNA(H);
  if (!ignoreStability && D.stability > 0) return;
  const instability = -D.stability;
  D.removeAllMutations();
  D.stability = 100;
  if (prob(Math.max(70 - instability, 0))) {
    // Not complete and utter death
    switch (rand(0, 10)) {
      case 0:
        monkeyize(H);
        break;
      case 1:
        gainTrauma(H, "/datum/brain_trauma/severe/paralysis/paraplegic");
        // Not buckled: there's too much that could go wrong otherwise
        world.spawn("/obj/vehicle/ridden/wheelchair", H.getTurf());
        H.toChat("<span class='warning'>My flesh turned into a wheelchair and I can't feel my legs.</span>");
        break;
      case 2:
        corgize(H);
        break;
      case 3:
        H.toChat("<span class='notice'>Oh, I actually feel quite alright!</span>");
        break;
      case 4:
        // You thought
        H.toChat("<span class='notice'>Oh, I actually feel quite alright!</span>");
        H.damageResistance = -20000;
        break;
      case 5:
        H.toChat("<span class='notice'>Oh, I actually feel quite alright!</span>");
        (H as Human & { reagents?: { add(p: string, n: number): unknown } }).reagents?.add("/datum/reagent/aslimetoxin", 10);
        break;
      case 6:
        applyStatus(H, "go_away");
        break;
      case 7:
        H.toChat("<span class='notice'>Oh, I actually feel quite alright!</span>");
        // Slow acting, non-viral clone damage
        forceContractDisease(H, makeDisease("/datum/disease/decloning"));
        break;
      case 8: {
        const elligibleOrgans = H.contents.filter((O) => O.isType("/obj/item/organ") && !O.isType("/obj/item/organ/cyberimp")) as Item[];
        H.vomit(20, true);
        if (elligibleOrgans.length) {
          const O = pick(elligibleOrgans) as Item & { remove?(m: Human): void };
          O.remove?.(H);
          H.visibleMessage(`<span class='danger'>${e(H.name)} vomits up their ${e(O.name)}!</span>`, `<span class='danger'>You vomit up your ${e(O.name)}`);
          O.forceMove(H.getTurf());
          if (prob(20)) world.events.emit("animateAtomLiving", O, null);
        }
        break;
      }
      default:
        forceContractDisease(H, makeDisease("/datum/disease/gastrolosis"));
        H.toChat("<span class='notice'>Oh, I actually feel quite alright!</span>");
    }
    return;
  }
  switch (rand(0, 5)) {
    case 0:
      H.gib();
      break;
    case 1:
      H.dust();
      break;
    case 2:
      H.death();
      petrify(H, Infinity);
      break;
    case 3:
      if (prob(95)) {
        const zone = pick(["chest", "head"]);
        const BP = (H as Human & { bodyparts?: (Item & { bodyZone?: string; dismember?(): void })[] }).bodyparts?.find((b) => b.bodyZone === zone);
        if (BP?.dismember) BP.dismember();
        else H.gib();
      } else H.setSpecies("dullahan");
      break;
    case 4:
      H.visibleMessage(`<span class='warning'>${e(H.name)}'s skin melts off!</span>`, "<span class='boldwarning'>Your skin melts off!</span>");
      world.spawn("/obj/effect/gibspawner/human", H.getTurf());
      H.setSpecies("skeleton");
      if (prob(90)) {
        H.addTimer(() => H.death(), 30);
        setSoul(H, false);
      }
      break;
    case 5:
      H.toChat("<span class='phobia'>LOOK UP!</span>");
      H.addTimer(() => somethingHorribleMindmelt(H), 30);
      break;
  }
}
geneticsHooks.somethingHorrible = somethingHorrible;

function somethingHorribleMindmelt(H: Human) {
  if (H.isBlind()) return;
  const eyes = H.contents.find((O) => O.isType("/obj/item/organ/eyes")) as (Item & { remove?(m: Human): void }) | undefined;
  if (!eyes) return;
  eyes.remove?.(H);
  eyes.qdel();
  H.visibleMessage(`<span class='notice'>${e(H.name)} looks up and their eyes melt away!</span>`, "<span class>='userdanger'>I understand now.</span>");
  H.addTimer(() => H.adjustBrainLoss(200), 20);
}

// ---- transformation procs used by the genes (the rest of transformation.dm is ported with the transformations) ----

/** corgize(): everything dropped, and a corgi in your place */
export function corgize(H: Human) {
  if (H.notransform) return null;
  H.notransform = true;
  H.paralyze(1);
  for (const W of H.allItems()) H.dropItem(W);
  H.invisibility = 101;
  const corgi = world.spawn<Living>("/mob/living/simple_animal/pet/dog/corgi", H.getTurf());
  corgi.intent = Intent.Harm;
  if (H.mind) H.mind.transferTo(corgi);
  else corgi.ckey = H.ckey;
  corgi.toChat("<B>You are now a Corgi. Yap Yap!</B>");
  H.ckey = null;
  H.qdel();
  return corgi;
}

/** monkeyize(): the race gene switched on */
export function monkeyize(h: Human): Carbon | null {
  const t = h.getTurf();
  if (!t || !typeExists("/mob/living/carbon/monkey")) return null;
  const mk = create<Carbon & { storedHuman?: Human }>("/mob/living/carbon/monkey");
  world.register(mk);
  mk.forceMove(t);
  const box = h.loc as (Atom & { occupant?: unknown }) | null;
  mk.initialize();
  mk.name = mk.realName = "monkey";
  // TR_KEEPITEMS drops it all at your feet
  for (const it of [...h.held, ...Object.values(h.slots)]) if (it) it.forceMove(t);
  shareDNA(h, mk);
  mk.storedHuman = h;
  // Transformed inside a scanner or sleeper: the monkey stays in there
  if (box && !box.isTurf()) {
    mk.forceMove(box);
    if (box.occupant === h) box.occupant = mk;
  }
  h.forceMove(mk);
  if (h.mind) h.mind.transferTo(mk);
  else mk.ckey = h.ckey;
  mk.adjustBruteLoss(h.getBruteLoss());
  mk.adjustFireLoss(h.getFireLoss());
  // TR_KEEPVIRUS: the diseases go with them
  world.events.emit("transferDiseases", h, mk);
  mk.visibleMessage(`<span class='danger'>${e(h.name)} transforms into a monkey!</span>`);
  world.events.emit("monkeyized", h, mk);
  return mk;
}

/** humanize(): the race gene switched off */
export function humanize(mk: Carbon & { storedHuman?: Human }): Human | null {
  const t = mk.getTurf();
  if (!t) return null;
  const box = mk.loc as (Atom & { occupant?: unknown }) | null;
  let h = mk.storedHuman ?? null;
  if (!h || h.destroyed) {
    h = create<Human>("/mob/living/carbon/human");
    world.register(h);
    h.forceMove(t);
    h.initialize();
    h.realName = h.name = randomName(h.gender);
  } else h.forceMove(t);
  if (box && !box.isTurf()) {
    h.forceMove(box);
    if (box.occupant === mk) box.occupant = h;
  }
  shareDNA(mk, h);
  updateappearance(h);
  world.events.emit("transferDiseases", mk, h);
  if (mk.mind) mk.mind.transferTo(h);
  else h.ckey = mk.ckey;
  h.visibleMessage(`<span class='danger'>${e(mk.name)} transforms into a human!</span>`);
  world.events.emit("humanized", mk, h);
  mk.storedHuman = undefined;
  mk.qdel();
  return h;
}

/** One genome, new body: the DNA moves with them */
function shareDNA(from: Carbon, to: Carbon) {
  const d = getDNA(from);
  d.holder = to;
  setDNA(to, d);
  for (const M of d.mutations) if (M.owner === (from as unknown as Human)) M.owner = to as unknown as Human;
}

/** get_ranged_target_turf() */
function getRangedTargetTurf(A: Atom, direction: number, range: number) {
  const T = A.getTurf();
  if (!T) return null;
  const [dx, dy] = dirOffset(direction);
  let x = T.x + dx * range;
  let y = T.y + dy * range;
  const L = world.level(T.z);
  if (L) {
    x = Math.max(1, Math.min(x, L.width - 1));
    y = Math.max(1, Math.min(y, L.height - 1));
  }
  return world.turfAt(x, y, T.z);
}
