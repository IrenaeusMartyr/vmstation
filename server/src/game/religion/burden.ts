// The Punished God, from the newer /tg/station (religion_sects.dm and datums/mutations/holy_mutation/burdened.dm at
// tgstation 09ab61ae0): the faithful disable themselves (lost organs and limbs, bad mutations, severe traumas,
// addictions), and the deeper the burden, the more of the universe's truths they're given.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Mutation, MUT_OTHER, NEGATIVE, POSITIVE, MINDREAD, MUT_MUTE, TELEPATHY, TK, registerMutation, makeMutation } from "../genetics/mutation";
import { getDNA, hasDNA } from "../genetics/dna";
import { TINT_BLIND } from "../medical/internal_organs/eyes";
import { BRAIN_TRAUMA_SEVERE, type BrainTrauma } from "../medical/traumas";
import { Trait } from "../../engine/traits";
import { Alignment, ReligionSect, registerSect } from "./sects";
import { SECT_ALTARS } from "./greed";
import { religion } from "./religion";

export const BURDENED = "/datum/mutation/human/burdened";
/** The burden level that gives every reward */
const MAX_BURDEN_LEVEL = 6;

const deity = () => religion.deity ?? "";

/** dna.check_mutation(/datum/mutation/human/burdened) */
export function burdenedOf(H: Mob | null | undefined): BurdenedMutation | null {
  if (!(H instanceof Human) || !hasDNA(H)) return null;
  const mut = getDNA(H).checkMutation(BURDENED);
  return mut instanceof BurdenedMutation ? mut : null;
}

/** Burdened grants some more mutations upon injuring yourself sufficiently */
export class BurdenedMutation extends Mutation {
  override type = BURDENED;
  override name = "Burdened";
  override desc =
    "Less of a genome and more of a forceful rewrite of genes. Nothing Nanotrasen supplies allows for a genetic restructure like this... The user feels compelled to injure themselves in various incapacitating and horrific ways. Oddly enough, this gene seems to be connected to several other ones, possibly ready to trigger more genetic changes in the future.";
  // so it gets carried over on revives
  override quality = POSITIVE;
  override locked = true;
  override textGainIndication = "<span class='notice'>You feel burdened!</span>";
  override textLoseIndication = "<span class='warning'>You no longer feel the need to burden yourself!</span>";
  /** goes from 0 to 6 (but can be beyond 6, just does nothing) and gives rewards. increased by disabling yourself with debuffs */
  burdenLevel = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly listeners: [string, (...args: any[]) => void][] = [];

  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listen = (event: string, fn: (...args: any[]) => void) => {
      world.events.on(event, fn);
      this.listeners.push([event, fn]);
    };
    listen("organInserted", (M: Mob, organ: Item, special: boolean) => {
      if (M === this.owner) this.organAddedBurden(organ, special);
    });
    listen("organRemoved", (M: Mob, organ: Item, special: boolean) => {
      if (M === this.owner) this.organRemovedBurden(organ, special);
    });
    // something we don't wanna consider, like instaswapping limbs
    listen("carbonAttachLimb", (M: Mob, _limb: unknown, special: boolean) => {
      if (M === this.owner && !special) this.updateBurden(false);
    });
    listen("carbonRemoveLimb", (M: Mob, _limb: unknown, special: boolean) => {
      if (M === this.owner && !special) this.updateBurden(true);
    });
    listen("carbonGainAddiction", (M: Mob) => {
      if (M === this.owner) this.updateBurden(true);
    });
    listen("carbonLoseAddiction", (M: Mob) => {
      if (M === this.owner) this.updateBurden(false);
    });
    // getting a mutation can give a mutation as a reward, which in turn triggers this, which then rewards a mutation, which in turn...
    listen("carbonGainMutation", (M: Mob, mutationType: string, cls: number) => {
      if (M === this.owner && cls !== MUT_OTHER && makeMutation(mutationType).quality === NEGATIVE) this.updateBurden(true);
    });
    // As written, this checked the burdened mutation's own class, so a cured mutation never lifted any burden
    listen("carbonLoseMutation", (M: Mob, mutationType: string, cls: number) => {
      if (M === this.owner && cls !== MUT_OTHER && makeMutation(mutationType).quality === NEGATIVE) this.updateBurden(false);
    });
    // As written, the trauma's path was checked rather than the trauma, so only a few ever counted
    listen("carbonGainTrauma", (M: Mob, trauma: BrainTrauma) => {
      if (M === this.owner && trauma.type.startsWith(`${BRAIN_TRAUMA_SEVERE}/`)) this.updateBurden(true);
    });
    listen("carbonLoseTrauma", (M: Mob, trauma: BrainTrauma) => {
      if (M === this.owner && trauma.type.startsWith(`${BRAIN_TRAUMA_SEVERE}/`)) this.updateBurden(false);
    });
    return false;
  }

  override onLosing(owner: Human | null): boolean {
    const out = super.onLosing(owner);
    for (const [event, fn] of this.listeners) world.events.off(event, fn);
    this.listeners.length = 0;
    return out;
  }

  /** update_burden(): burden_level goes up or down by one, with its message and its rewards */
  updateBurden(increase: boolean) {
    const owner = this.owner;
    const dna = this.dna;
    if (!owner || !dna) return;
    // adjust burden
    this.burdenLevel = increase ? this.burdenLevel + 1 : this.burdenLevel - 1;
    // basically a clamp, because this shouldn't be happening
    if (this.burdenLevel < 0) {
      console.warn("somehow, burden mutation is removing more burden than it's adding.");
      this.burdenLevel = 0;
    }
    const god = e(deity());
    // send a message and handle rewards
    switch (this.burdenLevel) {
      case 0:
        owner.toChat(`<span class='warning'>You feel no weight on your shoulders. You are not feeling ${god}'s suffering.</span>`);
        break;
      case 1:
        if (increase) owner.toChat(`<span class='notice'>You begin to feel the scars on ${god}. You must continue to burden yourself.</span>`);
        else owner.toChat(`<span class='warning'>The weight on your shoulders feels lighter. You are barely feeling ${god}'s suffering.</span>`);
        break;
      case 2:
        if (increase) owner.toChat(`<span class='notice'>You have done well to understand ${god}. You are almost at a breakthrough.</span>`);
        else {
          owner.toChat("<span class='warning'>The weight on your shoulders feels lighter. You have lost some universal truths.</span>");
          dna.removeMutation(TELEPATHY);
          dna.removeMutation(MUT_MUTE);
          owner.outline = null;
        }
        break;
      case 3:
        if (increase) {
          owner.toChat(`<span class='notice'>Your suffering is only a fraction of ${god}'s, and yet the universal truths are coming to you.</span>`);
          dna.addMutation(TELEPATHY);
          dna.addMutation(MUT_MUTE);
          owner.outline = "#6c6eff";
        } else owner.toChat("<span class='warning'>The weight on your shoulders feels lighter. You feel like you're about to forget.</span>");
        break;
      case 4:
        if (increase) owner.toChat(`<span class='notice'>The weight on your shoulders is immense. ${god} is shattered across the cosmos.</span>`);
        else owner.toChat("<span class='warning'>The weight on your shoulders feels lighter. You're growing further from your goal.</span>");
        break;
      case 5:
        if (increase) owner.toChat(`<span class='notice'>You're on the cusp of another breakthrough. ${god} lost everything.</span>`);
        else {
          owner.toChat("<span class='warning'>The weight on your shoulders feels lighter. You have lost some universal truths.</span>");
          dna.removeMutation(TK);
          dna.removeMutation(MINDREAD);
        }
        break;
      case MAX_BURDEN_LEVEL:
        owner.toChat(`<span class='notice'>You have finally broken yourself enough to understand ${god}. It's all so clear to you.</span>`);
        dna.addMutation(TK);
        dna.addMutation(MINDREAD);
        break;
    }
  }

  /** organ_added_burden(): a working organ lifts a burden */
  private organAddedBurden(newOrgan: Item, special: boolean) {
    // aheals
    if (special) return;
    if (newOrgan.isType("/obj/item/organ/eyes")) {
      // unless you added unworking eyes (flashlight eyes), this is removing burden
      if ((newOrgan as Item & { tint: number }).tint < TINT_BLIND) this.updateBurden(false);
      return;
    }
    // working organ
    this.updateBurden(false);
  }

  /** organ_removed_burden(): a lost organ is a burden (working eyes twice over) */
  private organRemovedBurden(oldOrgan: Item, special: boolean) {
    // aheals
    if (special) return;
    // unless you were already blinded by them (flashlight eyes), this is adding burden!
    if (oldOrgan.isType("/obj/item/organ/eyes") && (oldOrgan as Item & { tint: number }).tint < TINT_BLIND) this.updateBurden(true);
    // lost organ
    this.updateBurden(true);
  }
}
registerMutation(BurdenedMutation);

/** Punished God */
class BurdenSect extends ReligionSect {
  readonly path = "/datum/religion_sect/burden";
  override name = "Punished God";
  override quote = "To feel the freedom, you must first understand captivity.";
  override desc = "Incapacitate yourself in any way possible. Bad mutations, lost limbs, traumas, even addictions. You will learn the secrets of the universe from your defeated shell.";
  override tguiIcon = "user-injured";
  override altarIcon = SECT_ALTARS;
  override altarIconState = "convertaltar-burden";
  override alignment = Alignment.Neutral;
  override invalidatingQualities = Trait.Geneless;

  override onConversion(newConvert: Living) {
    super.onConversion(newConvert);
    // As written, these two warnings go to no one
    if (!(newConvert instanceof Human)) return;
    if (newConvert.species.inherentTraits.includes(Trait.Geneless)) return;
    getDNA(newConvert).addMutation(BURDENED);
  }

  /** display burden level */
  override toolExamine(burdened: Mob): string {
    if (!(burdened instanceof Human)) return "";
    const burdenmut = burdenedOf(burdened);
    if (burdenmut) return `You are at burden level ${burdenmut.burdenLevel}/${MAX_BURDEN_LEVEL}.`;
    return "You are not burdened.";
  }
}
registerSect(BurdenSect);
