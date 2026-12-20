// mirror.dm: mirrors to style your hair in, and the magic ones that change the rest of you
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Structure } from "./structures";
import { Human } from "../mobs/human";
import { accessories, SKIN_TONES } from "../mobs/appearance_data";
import { allSpecies } from "../mobs/species";
import { SpeciesTrait } from "../mobs/species_defines";
import { DNA_EYE_COLOR_BLOCK, DNA_FACIAL_HAIR_COLOR_BLOCK, DNA_GENDER_BLOCK, DNA_HAIR_COLOR_BLOCK, DNA_SKIN_TONE_BLOCK, getDNA } from "../genetics/dna";
import { prompts } from "../input";
import { theName } from "../util";

/** changesource_flags */
const MIRROR_BADMIN = 1 << 0, MIRROR_MAGIC = 1 << 1, MIRROR_PRIDE = 1 << 2;
const MAX_NAME_LEN = 42;
/** Mutant colours must be at least as bright as #7F7F7F */
const MIN_MUTANT_BRIGHTNESS = 0x7f;

/** /obj/structure/mirror */
export class Mirror extends Structure {
  override type = "/obj/structure/mirror";
  override density = false;
  override anchored = true;
  override maxIntegrity = 200;
  override integrityFailure = 100;
  override broken = false;

  override initialize() {
    super.initialize();
    if (this.iconState === "mirror_broke" && !this.broken) this.breakMirror(true);
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    void this.use(user);
    return true;
  }
  protected async use(user: Mob): Promise<void> {
    await this.groom(user);
  }

  /** BE_CLOSE: no tele-grooming */
  protected near(H: Human): boolean {
    return !this.destroyed && H.canUseTopic(this, true, false, true);
  }

  /** Everyone but women pick a beard, and everyone picks a hairstyle; women's beards are shaved */
  protected async groom(H: Mob): Promise<void> {
    if (this.broken || !H.adjacent(this) || !(H instanceof Human)) return;
    if (H.gender !== "female") {
      const newStyle = await prompts.choose(H, "Select a facial hair style", ["Shaved", ...accessories("facial_hair").map((a) => a.name)]);
      if (!this.near(H)) return;
      if (newStyle) H.facialHairStyle = newStyle;
    } else H.facialHairStyle = "Shaved";
    const newHair = await prompts.choose(H, "Select a hair style", ["Bald", ...accessories("hair").map((a) => a.name)]);
    if (!this.near(H)) return;
    if (newHair) H.hairStyle = newHair;
    H.updateIcon();
  }

  override examine(user: Mob) {
    // examine_status(): no damage message spam once it's broken
    return this.broken ? [this.desc ?? ""].filter(Boolean) : super.examine(user);
  }

  override objBreak() {
    this.breakMirror(false);
  }
  /** obj_break(): seven years of bad luck */
  breakMirror(mapload: boolean) {
    if (this.broken || this.flags1 & NODECONSTRUCT_1) return;
    this.iconState = "mirror_broke";
    if (!mapload) this.playSound("shatter", 70, true);
    if (this.desc === initial(this.type, "desc")) this.desc = "Oh no, seven years of bad luck!";
    this.broken = true;
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1) && !disassembled) world.spawn("/obj/item/shard", this.loc);
    this.qdel();
  }

  override async welderAct(user: Mob, I: Item): Promise<boolean> {
    if (user.intent === Intent.Harm) return false;
    if (!this.broken || !I.toolStartCheck(user, 0)) return true;
    user.toChat(`<span class='notice'>You begin repairing ${theName(e(this.name))}...</span>`);
    if (await I.useTool(this, user, 1000, 50)) {
      user.toChat(`<span class='notice'>You repair ${theName(e(this.name))}.</span>`);
      this.broken = false;
      this.iconState = String(initial(this.type, "iconState") ?? "mirror");
      this.desc = String(initial(this.type, "desc") ?? "");
    }
    return true;
  }

  override playAttackSound() {
    this.playSound("sound/effects/hit_on_shattered_glass.ogg", 70, true);
  }
}

/** /obj/structure/mirror/magic: your name, your race, your gender, your hair or your eyes */
export class MagicMirror extends Mirror {
  override type = "/obj/structure/mirror/magic";
  /** choosable_races: the species ids on offer */
  choosableRaces: string[] = [];

  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/mirror/magic/lesser")) {
      this.choosableRaces = allSpecies().filter((s) => s.checkRoundstartEligible()).map((s) => s.id);
      return;
    }
    const flag = this.isType("/obj/structure/mirror/magic/pride") ? MIRROR_PRIDE : this.isType("/obj/structure/mirror/magic/badmin") ? MIRROR_BADMIN : MIRROR_MAGIC;
    this.choosableRaces = allSpecies().filter((s) => s.changesourceFlags & flag).map((s) => s.id);
  }

  /** attack_hand(): an ordinary mirror first, then the magic */
  protected override async use(user: Mob): Promise<void> {
    await super.use(user);
    if (!(user instanceof Human)) return;
    const choice = await prompts.choose(user, "Something to change?", ["name", "race", "gender", "hair", "eyes"]);
    if (!choice || !this.near(user)) return;
    if (await this.change(user, choice)) this.curse(user);
  }

  /** Whether the change was seen through: one abandoned part way isn't cursed */
  private async change(H: Human, choice: string): Promise<boolean> {
    const dna = getDNA(H);
    switch (choice) {
      case "name": {
        const name = (await prompts.text(H, "Name change", "Who are we again?", MAX_NAME_LEN, H.name))?.replace(/[<>]/g, "").trim();
        if (!name || !this.near(H)) return false;
        H.realName = H.name = name;
        dna.realName = name;
        if (H.mind) H.mind.name = name;
        H.updateName();
        return true;
      }
      case "race": {
        const race = await prompts.choose(H, "What are we again?", this.choosableRaces);
        if (!race || !this.near(H)) return false;
        H.setSpecies(race);
        if (H.species.useSkintones) {
          const tone = await prompts.choose(H, "Choose your skin tone:", Object.keys(SKIN_TONES));
          if (!this.near(H)) return false;
          if (tone) {
            H.skinTone = tone;
            dna.updateUiBlock(DNA_SKIN_TONE_BLOCK);
          }
        }
        if (H.species.has(SpeciesTrait.Mutcolors)) {
          const colour = await prompts.colour(H, "Race change", "Choose your skin color:", `#${H.features.mcolor}`);
          if (!this.near(H)) return false;
          if (colour) {
            const hex = colour.slice(1).toLowerCase();
            const brightness = Math.max(...[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)));
            if (brightness >= MIN_MUTANT_BRIGHTNESS) H.features.mcolor = hex;
            else H.toChat("<span class='notice'>Invalid color. Your color is not bright enough.</span>");
          }
        }
        H.updateIcon();
        return true;
      }
      case "gender": {
        // blame the patriarchy
        if (H.gender !== "male" && H.gender !== "female") return false;
        const male = H.gender === "male";
        if ((await prompts.alert(H, male ? "Become a Witch?" : "Become a Warlock?", "Confirmation", ["Yes", "No"])) !== "Yes" || !this.near(H)) return false;
        H.gender = male ? "female" : "male";
        H.toChat(male ? "<span class='notice'>Man, you feel like a woman!</span>" : "<span class='notice'>Whoa man, you feel like a man!</span>");
        dna.updateUiBlock(DNA_GENDER_BLOCK);
        H.updateIcon();
        return true;
      }
      case "hair": {
        const what = await prompts.alert(H, "Hair style or hair color?", "Change Hair", ["Style", "Color"]);
        if (!what || !this.near(H)) return false;
        // So you just want to use a mirror then?
        if (what === "Style") {
          await this.groom(H);
          return true;
        }
        const hair = await prompts.colour(H, "Hair Color", "Choose your hair color", H.hairColor);
        if (!this.near(H)) return false;
        if (hair) {
          H.hairColor = hair;
          dna.updateUiBlock(DNA_HAIR_COLOR_BLOCK);
        }
        if (H.gender === "male") {
          const face = await prompts.colour(H, "Hair Color", "Choose your facial hair color", H.facialHairColor);
          if (face) {
            H.facialHairColor = face;
            dna.updateUiBlock(DNA_FACIAL_HAIR_COLOR_BLOCK);
          }
        }
        H.updateIcon();
        return true;
      }
      case "eyes": {
        const eyes = await prompts.colour(H, "Eye Color", "Choose your eye color", H.eyeColor);
        if (!this.near(H)) return false;
        if (eyes) {
          H.eyeColor = eyes;
          dna.updateUiBlock(DNA_EYE_COLOR_BLOCK);
          H.updateIcon();
        }
        return true;
      }
    }
    return false;
  }

  /** curse(): what using it costs, if anything */
  curse(_user: Mob) {}
}

registerType("/obj/structure/mirror", Mirror);
registerType("/obj/structure/mirror/magic", MagicMirror);
