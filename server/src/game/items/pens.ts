// Pens, ported from modules/paperwork/pen.dm: rotating the head (which the uplink pen listens for), stabbing,
// renaming things, the four-colour pen, the sleepy pen, the energy dagger and the captain's reskinnable fountain pen.
import { escapeHtml } from "../../engine/atom";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Atom } from "../../engine/atom";
import { Item, SuicideDamage, WEIGHT_CLASS_NORMAL, type ItemAttachment } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Obj, UNIQUE_RENAME } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { prompts } from "../input";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { log, LogCategory } from "../../log";
import { pTheyre } from "../util";

const e = escapeHtml;
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** Something attached to a pen that wants to know when its head is turned (the uplink) */
export interface PenAttachment extends ItemAttachment {
  /** COMSIG_PEN_ROTATED */
  penRotated?(degrees: number, user: Mob): void;
}

/** /obj/item/pen */
export class Pen extends Item {
  override type = "/obj/item/pen";
  /** What colour the ink is */
  colour = "black";
  /** How far the head is turned */
  degrees = 0;

  /** attack_self(): turning the head */
  override attackSelf(user: Mob): void {
    void this.rotate(user);
  }

  private async rotate(user: Mob): Promise<void> {
    const deg = await prompts.num(user, "Rotate Pen Head", "What angle would you like to rotate the pen head to? (1-360)");
    if (!deg || deg <= 0 || deg > 360) return;
    this.degrees = deg;
    user.toChat(`<span class='notice'>You rotate the top of the pen to ${deg} degrees.</span>`);
    for (const attachment of this.attachments as PenAttachment[]) attachment.penRotated?.(deg, user);
  }

  /** attack(): a pen without force pricks instead of hitting; true when it went in */
  override attack(target: Mob, user: Mob): void {
    this.stab(target, user, false);
  }

  /** The prick of a forceless pen, or the hit of a sharp one. True when the pen went in */
  protected stab(target: Mob, user: Mob, stealth: boolean): boolean {
    if (!(target instanceof Living)) return false;
    if (this.force) {
      super.attack(target, user);
      return false;
    }
    let pricked = false;
    if (target.canInject(user, true)) {
      user.toChat(`<span class='warning'>You stab ${e(target.name)} with the pen.</span>`);
      if (!stealth) target.toChat("<span class='danger'>You feel a tiny prick!</span>");
      pricked = true;
    }
    log(LogCategory.Attack, `${user.userkey}/${user.name} stabbed ${target.userkey ?? "npc"}/${target.name} with ${this.name}`);
    return pricked;
  }

  /** afterattack(): renaming or redescribing things that allow it */
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (!proximity || !(target instanceof Obj) || !(target.objFlags & UNIQUE_RENAME)) return;
    void this.rename(target, user);
  }

  private async rename(O: Obj, user: Mob): Promise<void> {
    const choice = await prompts.choose(user, "Rename or change description?: What would you like to edit?", ["Rename", "Change description"]);
    if (!choice || O.destroyed || !user.adjacent(O)) return;
    if (choice === "Rename") {
      const oldName = O.name;
      const input = (await prompts.text(user, "Rename", `What do you want to name ${O.name}?`, MAX_NAME_LEN))?.trim().slice(0, MAX_NAME_LEN) ?? "";
      if (O.destroyed || !user.adjacent(O)) return;
      if (oldName === input) {
        user.toChat(`You changed ${e(O.name)} to... well... ${e(O.name)}.`);
        return;
      }
      O.name = input;
      user.toChat(`${e(oldName)} has been successfully been renamed to ${e(input)}.`);
      O.renamedByPlayer = true;
      return;
    }
    const input = (await prompts.text(user, "Change description", `Describe ${O.name} here`, 100))?.trim().slice(0, 100) ?? "";
    if (O.destroyed || !user.adjacent(O)) return;
    O.desc = input;
    user.toChat(`You have successfully changed ${e(O.name)}'s description.`);
  }
}

/** The four-colour pen's colours, in the order clicking goes through them */
enum FourColour {
  Black = "black",
  Red = "red",
  Green = "green",
  Blue = "blue",
}
const FOUR_COLOUR_NEXT: Record<FourColour, FourColour> = {
  [FourColour.Black]: FourColour.Red,
  [FourColour.Red]: FourColour.Green,
  [FourColour.Green]: FourColour.Blue,
  [FourColour.Blue]: FourColour.Black,
};

/** /obj/item/pen/fourcolor: using it switches the ink instead of turning the head */
class FourColorPen extends Pen {
  override type = "/obj/item/pen/fourcolor";

  override attackSelf(user: Mob): void {
    this.colour = FOUR_COLOUR_NEXT[this.colour as FourColour] ?? FourColour.Black;
    user.toChat(`<span class='notice'>${e(this.name)} will now write in ${this.colour}.</span>`);
    this.desc = `It's a fancy four-color ink pen, set to ${this.colour}.`;
  }
}

/** /obj/item/pen/sleepy: the prick injects everything inside */
class SleepyPen extends Pen {
  override type = "/obj/item/pen/sleepy";
  /** create_reagents(45, OPENCONTAINER) */
  readonly reagents = new Reagents(45, this, ReagentFlag.OpenContainer);

  override initialize(): void {
    super.initialize();
    this.reagents.add("/datum/reagent/toxin/chloralhydrate", 20);
    this.reagents.add("/datum/reagent/toxin/mutetoxin", 15);
    this.reagents.add("/datum/reagent/toxin/staminatoxin", 10);
  }

  protected override stab(target: Mob, user: Mob, stealth: boolean): boolean {
    if (!super.stab(target, user, stealth)) return false;
    const R = this.reagents;
    if (R.total && target instanceof Carbon) {
      R.reaction(target, ReagentMethod.Inject, R.total);
      R.transferTo(target.reagents, R.total, 1);
    }
    return true;
  }
}

/** EMBED_CHANCE: the dagger's embedding chance while it's off */
const EMBED_CHANCE = 45;

/** /obj/item/pen/edagger: a pen that lights up into an energy dagger */
class EnergyDagger extends Pen {
  override type = "/obj/item/pen/edagger";
  on = false;
  /** is_sharp(): the blade only cuts while lit */
  private litSharpness = 0;
  private initialState = { force: 0, throwSpeed: 0, wClass: 0, name: "", hitsound: null as string | null, throwforce: 0, iconState: "", itemState: null as string | null, lefthand: "", righthand: "" };

  override initialize(): void {
    super.initialize();
    this.litSharpness = this.sharpness;
    this.sharpness = 0;
    this.initialState = { force: this.force, throwSpeed: this.throwSpeed, wClass: this.wClass, name: this.name, hitsound: this.hitsound, throwforce: this.throwforce, iconState: this.iconState, itemState: this.itemState, lefthand: this.lefthandFile, righthand: this.righthandFile };
  }

  /** suicide_act(): lit, rammed in; unlit, lit on the way */
  override suicideAct(user: Mob): SuicideDamage {
    if (this.on) user.visibleMessage(`<span class='suicide'>${e(user.name)} forcefully rams the pen into their mouth!</span>`);
    else {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} is holding a pen up to their mouth! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      this.attackSelf(user);
    }
    return SuicideDamage.Brute;
  }

  override attackSelf(user: Mob): void {
    const init = this.initialState;
    if (this.on) {
      this.on = false;
      this.sharpness = 0;
      this.force = init.force;
      this.throwSpeed = init.throwSpeed;
      this.wClass = init.wClass;
      this.name = init.name;
      this.hitsound = init.hitsound;
      this.embedding = { ...(this.embedding ?? {}), embed_chance: EMBED_CHANCE };
      this.throwforce = init.throwforce;
      user.playSound("sound/weapons/saberoff.ogg", 5, true);
      user.toChat(`<span class='warning'>${e(this.name)} can now be concealed.</span>`);
    } else {
      this.on = true;
      this.sharpness = this.litSharpness;
      this.force = 18;
      this.throwSpeed = 4;
      this.wClass = WEIGHT_CLASS_NORMAL;
      this.name = "energy dagger";
      this.hitsound = "sound/weapons/blade1.ogg";
      // Rule of cool
      this.embedding = { ...(this.embedding ?? {}), embed_chance: 100 };
      this.throwforce = 35;
      user.playSound("sound/weapons/saberon.ogg", 5, true);
      user.toChat(`<span class='warning'>${e(this.name)} is now active.</span>`);
    }
    this.updateIcon();
  }

  override updateIcon(): void {
    const init = this.initialState;
    if (this.on) {
      this.iconState = "edagger";
      this.itemState = "edagger";
      this.lefthandFile = "icons/mob/inhands/weapons/swords_lefthand";
      this.righthandFile = "icons/mob/inhands/weapons/swords_righthand";
    } else {
      // Looks like a normal pen when off
      this.iconState = init.iconState;
      this.itemState = init.itemState;
      this.lefthandFile = init.lefthand;
      this.righthandFile = init.righthand;
    }
    super.updateIcon();
  }
}

/** /obj/item/pen/fountain/captain: reskinned once, and the description names the wood or metal chosen */
class CaptainFountainPen extends Pen {
  override type = "/obj/item/pen/fountain/captain";

  override async reskinObj(M: Mob) {
    await super.reskinObj(M);
    if (this.currentSkin) this.desc = `It's an expensive ${this.currentSkin} fountain pen. The nib is quite sharp.`;
  }
}

registerType("/obj/item/pen", Pen);
registerType("/obj/item/pen/fountain/captain", CaptainFountainPen);
registerType("/obj/item/pen/fourcolor", FourColorPen);
registerType("/obj/item/pen/sleepy", SleepyPen);
registerType("/obj/item/pen/edagger", EnergyDagger);
