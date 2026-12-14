// Masks and hats that change what you say, from clothing/masks/_masks.dm, boxing.dm, miscellaneous.dm,
// gasmask.dm, head/misc.dm and head/jobs.dm: the mask's voice box toggle, the luchador's Spanish, the Italian
// moustache, the French beret, the gondola's spurdo, the animal masks (and their cursed versions, melded onto the
// face), the warden's drill hat with its voice circuit, and the clown, mime and tiki masks that morph between faces
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { NODROP, inRange } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Clothing, ClothingFlag } from "./items";
import { Action, ActionCheck } from "../action";
import { jsonStrings } from "../strings";
import type { SpeechArgs } from "../speech";
import { prompts } from "../input";
import { capitalize, pick, prob } from "../util";
import { Human } from "../mobs/human";

/** Who each speech-changing piece of clothing is listening to (RegisterSignal(M, COMSIG_MOB_SAY)) */
const listening = new Map<Mob, Set<SpeechClothing>>();
interface SpeechClothing extends Item {
  handleSpeech(args: SpeechArgs): void;
}
function listenTo(M: Mob, C: SpeechClothing) {
  let set = listening.get(M);
  if (!set) listening.set(M, (set = new Set()));
  set.add(C);
}
function stopListening(M: Mob, C: SpeechClothing) {
  listening.get(M)?.delete(C);
}
world.events.on("mobSay", (M: Mob, args: SpeechArgs) => {
  for (const C of [...(listening.get(M) ?? [])]) if (!C.destroyed) C.handleSpeech(args);
});

/** replacetextEx(): every case-sensitive occurrence */
const replaceAll = (s: string, from: string, to: string) => (from ? s.split(from).join(to) : s);

/** A strings JSON's replacement table, each value a word or a list to pick one from */
type Replacements = Record<string, string | string[]>;
const tables = new Map<string, Replacements>();
function replacements(file: string, key: string): Replacements {
  let t = tables.get(file);
  if (!t) tables.set(file, (t = jsonStrings<Record<string, Replacements>>(file)[key] ?? {}));
  return t;
}

/** The French, Italian and Canadian way: each word after a space in its upper, capitalised and plain case */
function replaceWords(message: string, file: string, key: string): string {
  for (const [k, v] of Object.entries(replacements(file, key))) {
    const value = Array.isArray(v) ? pick(v) : v;
    message = replaceAll(message, ` ${k.toUpperCase()}`, ` ${value.toUpperCase()}`);
    message = replaceAll(message, ` ${capitalize(k)}`, ` ${capitalize(value)}`);
    message = replaceAll(message, ` ${k}`, ` ${value}`);
  }
  return message;
}

/** /obj/item/clothing/mask */
export class Mask extends Clothing {
  override type = "/obj/item/clothing/mask";
  modifiesSpeech = false;
  maskAdjusted = false;
  adjustedFlags: number | null = null;

  /** attack_self(): a togglable voice box turns on and off */
  override attackSelf(user: Mob) {
    if (!(this.clothingFlags & ClothingFlag.VoiceboxTogglable)) return;
    this.clothingFlags ^= ClothingFlag.VoiceboxDisabled;
    const status = !(this.clothingFlags & ClothingFlag.VoiceboxDisabled);
    user.toChat(`<span class='notice'>You turn the voice box in ${e(this.name)} ${status ? "on" : "off"}.</span>`);
  }
  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot === "wear_mask" && this.modifiesSpeech) listenTo(M, this);
    else stopListening(M, this);
  }
  override dropped(M: Mob) {
    super.dropped(M);
    stopListening(M, this);
  }
  /** handle_speech() */
  handleSpeech(_args: SpeechArgs) {}
}

/** /obj/item/clothing/mask/luchador */
class LuchadorMask extends Mask {
  override type = "/obj/item/clothing/mask/luchador";
  override handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (message[0] !== "*") {
      for (const [from, to] of LUCHADOR_WORDS) message = replaceAll(message, from, to);
      // Things end up looking better this way (no mixed cases), and it fits the macho wrestler image
      message = message.toUpperCase();
      if (prob(25)) message += " OLE!";
    }
    args.message = message;
  }
}
const LUCHADOR_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["captain", "CAPITÁN"],
  ["station", "ESTACIÓN"],
  ["sir", "SEÑOR"],
  ["the ", "el "],
  ["my ", "mi "],
  ["is ", "es "],
  ["it's", "es"],
  ["friend", "amigo"],
  ["buddy", "amigo"],
  ["hello", "hola"],
  [" hot", " caliente"],
  [" very ", " muy "],
  ["sword", "espada"],
  ["library", "biblioteca"],
  ["traitor", "traidor"],
  ["wizard", "mago"],
];

/** /obj/item/clothing/mask/fakemoustache/italian */
class ItalianMoustache extends Mask {
  override type = "/obj/item/clothing/mask/fakemoustache/italian";
  override handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (message[0] !== "*") {
      message = replaceWords(` ${message}`, "italian_replacement.json", "italian");
      if (prob(3)) message += pick([" Ravioli, ravioli, give me the formuoli!", " Mamma-mia!", " Mamma-mia! That's a spicy meat-ball!", " La la la la la funiculi funicula!"]);
    }
    args.message = message.trim();
  }
}

/** The animal masks: what comes out is the animal's noise, unless the voice box is off */
abstract class AnimalMask extends Mask {
  protected abstract noise(): string;
  override handleSpeech(args: SpeechArgs) {
    if (!(this.clothingFlags & ClothingFlag.VoiceboxDisabled)) args.message = this.noise();
  }
}
class PigMask extends AnimalMask {
  override type = "/obj/item/clothing/mask/pig";
  protected noise() {
    return pick(["Oink!", "Squeeeeeeee!", "Oink Oink!"]);
  }
}
/** frog mask - reeee!! */
class FrogMask extends AnimalMask {
  override type = "/obj/item/clothing/mask/frog";
  protected noise() {
    // sometimes, the angry spirit finds others words to speak, but it's usually just angry gibberish
    if (prob(5)) return pick(["HUUUUU!!", "SMOOOOOKIN'!!", "Hello my baby, hello my honey, hello my rag-time gal.", "Feels bad, man.", "GIT DIS GUY OFF ME!!", "SOMEBODY STOP ME!!", "NORMIES, GET OUT!!"]);
    return pick(["Ree!!", "Reee!!", "REEE!!", "REEEEE!!"]);
  }
}
class CowMask extends AnimalMask {
  override type = "/obj/item/clothing/mask/cowmask";
  protected noise() {
    return pick(["Moooooooo!", "Moo!", "Moooo!"]);
  }
}
/** The horse head mask never registers for speech (it doesn't set modifies_speech), so it says what you say */
class HorseMask extends AnimalMask {
  override type = "/obj/item/clothing/mask/horsehead";
  protected noise() {
    return pick(["NEEIIGGGHHHH!", "NEEEIIIIGHH!", "NEIIIGGHH!", "HAAWWWWW!", "HAAAWWW!"]);
  }
}

/** The cursed animal faces: melded on, with the curse's sound */
const CURSED_SOUNDS: Readonly<Record<string, string | null>> = {
  "/obj/item/clothing/mask/pig/cursed": "sound/magic/pighead_curse.ogg",
  "/obj/item/clothing/mask/cowmask/cursed": "sound/magic/cowhead_curse.ogg",
  "/obj/item/clothing/mask/horsehead/cursed": "sound/magic/horsehead_curse.ogg",
  "/obj/item/clothing/mask/frog/cursed": null,
};
function curse(M: Mask) {
  // ADD_TRAIT(src, TRAIT_NODROP, CURSED_MASK_TRAIT)
  M.itemFlags |= NODROP;
  const sound = CURSED_SOUNDS[M.type];
  if (sound) M.getTurf()?.playSound(sound, 50, true);
}
class CursedPigMask extends PigMask {
  override type = "/obj/item/clothing/mask/pig/cursed";
  override initialize() {
    super.initialize();
    curse(this);
  }
}
class CursedCowMask extends CowMask {
  override type = "/obj/item/clothing/mask/cowmask/cursed";
  override initialize() {
    super.initialize();
    curse(this);
  }
}
class CursedHorseMask extends HorseMask {
  override type = "/obj/item/clothing/mask/horsehead/cursed";
  override initialize() {
    super.initialize();
    curse(this);
  }
}
class CursedFrogMask extends FrogMask {
  override type = "/obj/item/clothing/mask/frog/cursed";
  override initialize() {
    super.initialize();
    curse(this);
  }
  override equipped(user: Mob, slot: string) {
    if (user instanceof Human && user.slots.wear_mask === this && this.itemFlags & NODROP) user.toChat(`<span class='userdanger'>${e(this.name)} was cursed! Ree!!</span>`);
    super.equipped(user, slot);
  }
}

/** /obj/item/clothing/mask/gondola */
class GondolaMask extends Mask {
  override type = "/obj/item/clothing/mask/gondola";
  override handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (message[0] !== "*") {
      message = ` ${message}`;
      for (const [k, v] of Object.entries(replacements("spurdo_replacement.json", "spurdo"))) {
        const value = Array.isArray(v) ? pick(v) : v;
        message = message.replace(new RegExp(k.toUpperCase(), "g"), value.toUpperCase());
        message = message.replace(new RegExp(capitalize(k), "g"), capitalize(value));
        message = message.replace(new RegExp(k, "g"), value);
      }
    }
    args.message = message.trim();
  }
}

/** /obj/item/clothing/head/frenchberet: listens while worn on the head */
class FrenchBeret extends Clothing {
  override type = "/obj/item/clothing/head/frenchberet";
  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot === "head") listenTo(M, this);
    else stopListening(M, this);
  }
  override dropped(M: Mob) {
    super.dropped(M);
    stopListening(M, this);
  }
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (message[0] !== "*") {
      message = replaceWords(` ${message}`, "french_replacement.json", "french");
      if (prob(3)) message += pick([" Honh honh honh!", " Honh!", " Zut Alors!"]);
    }
    args.message = message.trim();
  }
}

/** The drill hat's voice circuit positions */
enum DrillMode {
  Default = "default",
  Shouting = "shouting",
  Yelling = "yelling",
  Canadian = "canadian",
}

/** /obj/item/clothing/head/warden/drill */
class DrillHat extends Clothing {
  override type = "/obj/item/clothing/head/warden/drill";
  mode: DrillMode = DrillMode.Default;
  override screwdriverAct(user: Mob, I: Item) {
    if (super.screwdriverAct(user, I)) return true;
    switch (this.mode) {
      case DrillMode.Default:
        user.toChat("<span class='notice'>You set the voice circuit to the middle position.</span>");
        this.mode = DrillMode.Shouting;
        break;
      case DrillMode.Shouting:
        user.toChat("<span class='notice'>You set the voice circuit to the last position.</span>");
        this.mode = DrillMode.Yelling;
        break;
      case DrillMode.Yelling:
        user.toChat("<span class='notice'>You set the voice circuit to the first position.</span>");
        this.mode = DrillMode.Default;
        break;
      case DrillMode.Canadian:
        user.toChat("<span class='danger'>You adjust voice circuit but nothing happens, probably because it's broken.</span>");
        break;
    }
    return true;
  }
  override wirecutterAct(user: Mob, I: Item) {
    super.wirecutterAct(user, I);
    if (this.mode !== DrillMode.Canadian) {
      user.toChat("<span class='danger'>You broke the voice circuit!</span>");
      this.mode = DrillMode.Canadian;
    }
    return true;
  }
  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot === "head") listenTo(M, this);
    else stopListening(M, this);
  }
  override dropped(M: Mob) {
    super.dropped(M);
    stopListening(M, this);
  }
  handleSpeech(args: SpeechArgs) {
    let message = args.message;
    if (message[0] !== "*") {
      switch (this.mode) {
        case DrillMode.Shouting:
          message += "!";
          break;
        case DrillMode.Yelling:
          message += "!!";
          break;
        case DrillMode.Canadian:
          message = replaceWords(` ${message}`, "canadian_replacement.json", "canadian");
          if (prob(30)) message += pick([", eh?", ", EH?"]);
          break;
      }
    }
    args.message = message;
  }
}

/** /datum/action/item_action/adjust: "Adjust [name]", drawn as the item */
class AdjustAction extends Action {
  override checkFlags: number = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying | ActionCheck.Conscious;
  constructor(readonly target: MorphMask) {
    super();
    this.name = `Adjust ${target.name}`;
    this.syncIcon();
  }
  syncIcon() {
    this.iconIcon = this.target.icon;
    this.buttonIconState = this.target.iconState;
  }
  override updateButtonIcon() {
    this.syncIcon();
    super.updateButtonIcon();
  }
  override trigger(): boolean {
    if (!super.trigger()) return false;
    if (this.owner) void this.target.uiActionClick(this.owner);
    return true;
  }
}

/** The masks with an Adjust button that morphs them between faces */
abstract class MorphMask extends Mask {
  protected readonly actions: AdjustAction[] = [];
  protected abstract readonly forms: ReadonlyArray<readonly [string, string]>;
  override initialize() {
    super.initialize();
    if (this.hasAdjustAction()) this.actions.push(new AdjustAction(this));
  }
  /** actions_types: the tiki mask's yalp elor variant has none */
  protected hasAdjustAction() {
    return true;
  }
  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") for (const A of this.actions) A.grant(M);
  }
  override dropped(M: Mob) {
    super.dropped(M);
    for (const A of this.actions) A.remove(M);
  }
  override destroy() {
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }
  /** The face it took on, and what it says about it */
  protected morphed(user: Mob, choice: string) {
    const form = this.forms.find(([name]) => name === choice)!;
    this.iconState = form[1];
    this.updateIcon();
    user.updateIcon();
    for (const A of this.actions) A.updateButtonIcon();
  }
  abstract uiActionClick(user: Mob): Promise<boolean | undefined>;
}

/** /obj/item/clothing/mask/gas/clown_hat */
class ClownMask extends MorphMask {
  override type = "/obj/item/clothing/mask/gas/clown_hat";
  protected readonly forms = [
    ["True Form", "clown"],
    ["The Feminist", "sexyclown"],
    ["The Madman", "joker"],
    ["The Rainbow Color", "rainbow"],
    // Nepeta33Leijon is holding me captive and forced me to help with this please send help
    ["The Jester", "chaos"],
  ] as const;
  async uiActionClick(user: Mob) {
    if (user.incapacitated()) return undefined;
    const choice = await prompts.choose(user, "Morph Mask: To what form do you wish to Morph this mask?", this.forms.map(([n]) => n));
    if (!this.destroyed && choice && !user.incapacitated() && inRange(user, this, 1)) {
      this.morphed(user, choice);
      user.toChat(`<span class='notice'>Your Clown Mask has now morphed into ${e(choice)}, all praise the Honkmother!</span>`);
      return true;
    }
    return undefined;
  }
}

/** /obj/item/clothing/mask/gas/mime */
class MimeMask extends MorphMask {
  override type = "/obj/item/clothing/mask/gas/mime";
  protected readonly forms = [
    ["Blanc", "mime"],
    ["Triste", "sadmime"],
    ["Effrayé", "scaredmime"],
    ["Excité", "sexymime"],
  ] as const;
  async uiActionClick(user: Mob) {
    if (user.incapacitated()) return undefined;
    const choice = await prompts.choose(user, "Morph Mask: To what form do you wish to Morph this mask?", this.forms.map(([n]) => n));
    if (!this.destroyed && choice && !user.incapacitated() && inRange(user, this, 1)) {
      this.morphed(user, choice);
      user.toChat(`<span class='notice'>Your Mime Mask has now morphed into ${e(choice)}!</span>`);
      return true;
    }
    return undefined;
  }
}

/** /obj/item/clothing/mask/gas/tiki_mask: only the asker's consciousness is checked */
class TikiMask extends MorphMask {
  override type = "/obj/item/clothing/mask/gas/tiki_mask";
  protected readonly forms = [
    ["Original Tiki", "tiki_eyebrow"],
    ["Happy Tiki", "tiki_happy"],
    ["Confused Tiki", "tiki_confused"],
    ["Angry Tiki", "tiki_angry"],
  ] as const;
  protected override hasAdjustAction() {
    return !this.isType("/obj/item/clothing/mask/gas/tiki_mask/yalp_elor");
  }
  async uiActionClick(user: Mob) {
    const choice = await prompts.choose(user, "Morph Mask: To what form do you wish to change this mask?", this.forms.map(([n]) => n));
    if (!this.destroyed && choice && !user.stat && inRange(user, this, 1)) {
      this.morphed(user, choice);
      user.toChat(`The Tiki Mask has now changed into the ${e(choice)} Mask!`);
      return true;
    }
    return undefined;
  }
}

registerType("/obj/item/clothing/mask", Mask);
registerType("/obj/item/clothing/mask/luchador", LuchadorMask);
registerType("/obj/item/clothing/mask/fakemoustache/italian", ItalianMoustache);
registerType("/obj/item/clothing/mask/pig", PigMask);
registerType("/obj/item/clothing/mask/pig/cursed", CursedPigMask);
registerType("/obj/item/clothing/mask/frog", FrogMask);
registerType("/obj/item/clothing/mask/frog/cursed", CursedFrogMask);
registerType("/obj/item/clothing/mask/cowmask", CowMask);
registerType("/obj/item/clothing/mask/cowmask/cursed", CursedCowMask);
registerType("/obj/item/clothing/mask/horsehead", HorseMask);
registerType("/obj/item/clothing/mask/horsehead/cursed", CursedHorseMask);
registerType("/obj/item/clothing/mask/gondola", GondolaMask);
registerType("/obj/item/clothing/head/frenchberet", FrenchBeret);
registerType("/obj/item/clothing/head/warden/drill", DrillHat);
registerType("/obj/item/clothing/mask/gas/clown_hat", ClownMask);
registerType("/obj/item/clothing/mask/gas/mime", MimeMask);
registerType("/obj/item/clothing/mask/gas/tiki_mask", TikiMask);
