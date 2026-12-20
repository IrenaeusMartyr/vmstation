// The emotes that do more than show a message (modules/mob/emote.dm and the living, carbon, human and alien emote.dm
// files).
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Trait } from "../engine/traits";
import { world } from "../engine/world";
import { pick, pTheir, prob } from "./util";
import { prompts } from "./input";
import { Emote, emoteList, EMOTE_AUDIBLE, EMOTE_VISIBLE, registerEmote } from "./emote";
import { getOrgan } from "./medical/organs";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { Cyborg } from "./mobs/silicon";
import { Mute, canSpeakVocal } from "./speech";

const MAX_MESSAGE_LEN = 1024;

registerEmote("/datum/emote/flip", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    // SpinAnimation(7, 1): one turn in seven tenths of a second
    world.fx({ kind: "animate", id: user.id, offsets: [1, 2, 3].map((i) => ({ px: 0, py: 0, turn: 120 * i, ms: 233 })) }, user);
    return true;
  }
});

registerEmote("/datum/emote/spin", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    user.spin(2000, 100);
    // A cyborg throws off whoever rides it
    if (user instanceof Cyborg) for (const M of [...user.buckledMobs]) user.ride.forceDismount(M as Living);
    return true;
  }
});

registerEmote("/datum/emote/living/collapse", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    if (user instanceof Living) user.unconscious(4000);
    return true;
  }
});

registerEmote("/datum/emote/living/cough", class extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && !(user as Living).hasTrait(Trait.SoothedThroat);
  }
});

registerEmote("/datum/emote/living/deathgasp", class extends Emote {
  /** A simple animal dies with its own deathmessage */
  protected override messageSimple(user: Mob) {
    return (user as Mob & { deathmessage?: string }).deathmessage || super.messageSimple(user);
  }
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    const deathsound = (user as Mob & { deathsound?: string | null }).deathsound;
    // No sound from someone who can't speak or has no air left
    if (deathsound && !(user instanceof Living && (!canSpeakVocal(user) || user.oxyLoss >= 50))) user.playSound(deathsound, 200, true, 1);
    return true;
  }
});

registerEmote("/datum/emote/living/faint", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    if (user instanceof Living) user.setSleeping(20000);
    return true;
  }
});

registerEmote("/datum/emote/living/flap", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    if (!(user instanceof Human) || (user.features.wings ?? "None") === "None") return true;
    const open = user.species.mutantBodyparts.includes("wingsopen");
    if (open) user.closeWings();
    else user.openWings();
    user.addTimer(() => (open ? user.openWings() : user.closeWings()), Number(this.vars.wingTime));
    return true;
  }
});

registerEmote("/datum/emote/living/laugh", class extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && !(user.isType("/mob/living/carbon") && (user as Living).silent);
  }
  override getSound(user: Mob) {
    if (!(user instanceof Human) || user.speciesId !== "human" || user.miming) return null;
    return user.gender === "female" ? "sound/voice/human/womanlaugh.ogg" : pick(["sound/voice/human/manlaugh1.ogg", "sound/voice/human/manlaugh2.ogg"]);
  }
});

registerEmote("/datum/emote/living/point", class extends Emote {
  /** Without hands it takes a leg, or one's head */
  override selectParam(user: Mob, params: string) {
    if (!(user instanceof Human) || user.getNumArms()) return super.selectParam(user, params);
    if (user.getNumLegs()) {
      user.paralyze(2000);
      return `tries to point at ${params} with a leg, <span class='userdanger'>falling down</span> in the process!`;
    }
    getOrgan(user, "brain")?.applyDamage(5);
    return `<span class='userdanger'>bumps ${pTheir(user)} head on the ground</span> trying to motion towards ${params}.`;
  }
});

registerEmote("/datum/emote/living/scream", class extends Emote {
  override selectMessageType(user: Mob, intentional: boolean) {
    if (!intentional && user.isType("/mob/living/simple_animal")) return "makes a loud and pained whimper.";
    return super.selectMessageType(user, intentional);
  }
});

registerEmote("/datum/emote/living/surrender", class extends Emote {
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    if (user instanceof Living) user.paralyze(20000);
    return true;
  }
});

/** The Me verb, and *me or *custom, which ask for what to show */
class CustomEmote extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && intentional;
  }
  /** check_invalid(): no putting words in anyone's mouth */
  private checkInvalid(user: Mob, input: string) {
    if (!/^(says|exclaims|yells|asks)/.test(input)) return false;
    user.toChat("<span class='danger'>Invalid emote.</span>");
    return true;
  }
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!this.canRunEmote(user, true, intentional)) return false;
    const p = user.client;
    if (p?.isRoleBanned("Emote")) return user.toChat("You cannot send custom emotes (banned)."), false;
    if (p && p.muted & Mute.IC) return user.toChat("You cannot send IC messages (muted)."), false;
    if (params) this.show(user, params, EMOTE_VISIBLE);
    else void this.ask(user);
    return true;
  }
  private async ask(user: Mob) {
    const typed = (await prompts.text(user, "Emote", "Choose an emote to display.", MAX_MESSAGE_LEN))?.trim();
    if (!typed || user.destroyed || this.checkInvalid(user, typed)) return;
    const kind = await prompts.choose(user, "Is this a visible or hearable emote?", ["Visible", "Hearable"]);
    if (!kind) return void prompts.alert(user, "Unable to use this emote, must be either hearable or visible.", "", ["Ok"]);
    if (!user.destroyed && this.canRunEmote(user, true, true)) this.show(user, escapeHtml(typed), kind === "Visible" ? EMOTE_VISIBLE : EMOTE_AUDIBLE);
  }
  private show(user: Mob, message: string, kind: number) {
    this.message = message;
    this.emoteType = kind;
    super.runEmote(user, "", true);
    this.message = "";
    this.emoteType = EMOTE_VISIBLE;
  }
  override replacePronoun(_user: Mob, message: string) {
    return message;
  }
}
registerEmote("/datum/emote/living/custom", CustomEmote);

registerEmote("/datum/emote/living/help", class extends Emote {
  override runEmote(user: Mob) {
    user.toChat(`Available emotes, you can use them with say "*emote": ${emoteList(user).join(", ")}.`);
    return true;
  }
});

/** Emotes that put something in the hands */
class HandEmote extends Emote {
  protected readonly item: string = "";
  protected readonly ready: string = "";
  protected readonly full: string = "";
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    const N = world.spawn(this.item, user);
    if (user.putInHands(N as Parameters<Mob["putInHands"]>[0])) user.toChat(`<span class='notice'>${this.ready}</span>`);
    else {
      N.qdel();
      user.toChat(`<span class='warning'>${this.full}</span>`);
    }
    return true;
  }
}
registerEmote("/datum/emote/living/circle", class extends HandEmote {
  override item = "/obj/item/circlegame";
  override ready = "You make a circle with your hand.";
  override full = "You don't have any free hands to make a circle with.";
});
registerEmote("/datum/emote/living/slap", class extends HandEmote {
  override item = "/obj/item/slapper";
  override ready = "You ready your slapping hand.";
  override full = "You're incapable of slapping in your current state.";
});

registerEmote("/datum/emote/living/carbon/clap", class extends Emote {
  override getSound(user: Mob) {
    if (!(user instanceof Human) || user.missingLimbs.has("l_arm") || user.missingLimbs.has("r_arm")) return null;
    return `sound/misc/clap${pick(["1", "2", "3", "4"])}.ogg`;
  }
});

registerEmote("/datum/emote/living/carbon/sign", class extends Emote {
  /** Only numbers */
  override selectParam(user: Mob, params: string) {
    return Number.isNaN(parseFloat(params)) ? this.message : super.selectParam(user, params);
  }
});

registerEmote("/datum/emote/living/carbon/human/scream", class extends Emote {
  override getSound(user: Mob) {
    if (!(user instanceof Human) || user.miming || user.speciesId !== "human") return null;
    if (user.gender === "female") return `sound/voice/human/femalescream_${pick(["1", "2", "3", "4", "5"])}.ogg`;
    if (prob(1)) return "sound/voice/human/wilhelm_scream.ogg";
    return `sound/voice/human/malescream_${pick(["1", "2", "3", "4", "5", "6"])}.ogg`;
  }
});

registerEmote("/datum/emote/living/carbon/human/wag", class extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && user instanceof Human && user.species.canWagTail(user);
  }
  /** Stopping shows nothing */
  override selectMessageType(user: Mob, intentional: boolean) {
    return (user as Human).species.isWaggingTail(user as Human) ? "" : super.selectMessageType(user, intentional);
  }
  override runEmote(user: Mob, params: string, intentional: boolean) {
    if (!super.runEmote(user, params, intentional)) return false;
    const H = user as Human;
    if (H.species.isWaggingTail(H)) H.species.stopWaggingTail(H);
    else H.species.startWaggingTail(H);
    return true;
  }
});

registerEmote("/datum/emote/living/carbon/human/wing", class extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && user instanceof Human && (user.features.wings ?? "None") !== "None";
  }
  private folded(user: Mob) {
    return (user as Human).species.mutantBodyparts.includes("wings");
  }
  override selectMessageType(user: Mob) {
    return `${this.folded(user) ? "opens" : "closes"} ${this.message}`;
  }
  override runEmote(user: Mob, params: string, intentional: boolean) {
    const open = user instanceof Human && this.folded(user);
    if (!super.runEmote(user, params, intentional)) return false;
    if (open) (user as Human).openWings();
    else (user as Human).closeWings();
    return true;
  }
});

/** Only grown xenomorphs can be heard at it */
const alienSound = (sound: string) => class extends Emote {
  override getSound(user: Mob) {
    return user.isType("/mob/living/carbon/alien/humanoid") ? sound : null;
  }
};
registerEmote("/datum/emote/living/alien/hiss", alienSound("hiss"));
registerEmote("/datum/emote/living/alien/roar", alienSound("sound/voice/hiss5.ogg"));
