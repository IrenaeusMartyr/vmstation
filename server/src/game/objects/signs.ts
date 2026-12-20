// Signs and the backings they come off the wall as: game/objects/structures/signs/_signs.dm
import { turnDir } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { prompts } from "../input";
import { Structure } from "./structures";

/** What a pen can make of a sign */
const SIGN_TYPES: Record<string, string> = {
  "Secure Area": "/obj/structure/sign/warning/securearea",
  Biohazard: "/obj/structure/sign/warning/biohazard",
  "High Voltage": "/obj/structure/sign/warning/electricshock",
  Radiation: "/obj/structure/sign/warning/radiation",
  "Hard Vacuum Ahead": "/obj/structure/sign/warning/vacuum",
  "Disposal: Leads To Space": "/obj/structure/sign/warning/deathsposal",
  "Danger: Fire": "/obj/structure/sign/warning/fire",
  "No Smoking": "/obj/structure/sign/warning/nosmoking/circle",
  Medbay: "/obj/structure/sign/departments/medbay/alt",
  Science: "/obj/structure/sign/departments/science",
  Chemistry: "/obj/structure/sign/departments/chemistry",
  Hydroponics: "/obj/structure/sign/departments/botany",
  Xenobiology: "/obj/structure/sign/departments/xenobio",
};

/** /obj/structure/sign */
export class Sign extends Structure {
  override type = "/obj/structure/sign";
  override density = false;
  /** buildable_sign: can be unfastened and rewritten */
  buildableSign = 1;

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.buildableSign && I.isTool("wrench")) return this.unfasten(I, user);
    if (this.buildableSign && I.isType("/obj/item/pen")) return this.rewrite(user);
    return super.attackBy(I, user, params);
  }
  private async unfasten(I: Item, user: Mob): Promise<boolean> {
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts removing ${e(this.name)}...</span>`, `<span class='notice'>You start unfastening ${e(this.name)}.</span>`);
    I.playToolSound(this);
    if (!(await I.useTool(this, user, 4000))) return true;
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} unfastens ${e(this.name)}.</span>`, `<span class='notice'>You unfasten ${e(this.name)}.</span>`);
    const backing = world.spawn<SignBacking>("/obj/item/sign_backing", user.getTurf());
    backing.iconState = this.iconState;
    backing.signPath = this.type;
    backing.dir = this.dir;
    this.qdel();
    return true;
  }
  private async rewrite(user: Mob): Promise<boolean> {
    const choice = await prompts.choose(user, "Select a sign type.", Object.keys(SIGN_TYPES));
    const type = choice && SIGN_TYPES[choice];
    if (!type || this.destroyed || !user.adjacent(this)) return true;
    // Keeping its place on the wall
    const sign = world.spawn<Sign>(type, this.getTurf());
    sign.pixelX = this.pixelX;
    sign.pixelY = this.pixelY;
    this.qdel();
    return true;
  }
}

/** /obj/item/sign_backing */
export class SignBacking extends Item {
  override type = "/obj/item/sign_backing";
  /** The sign it becomes */
  signPath = "/obj/structure/sign/basic";

  override async afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(target, user, proximity, params);
    if (!target.isTurf() || !proximity) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} fastens ${e(this.name)} to ${e(target.name)}.</span>`, `<span class='notice'>You attach the sign to ${e(target.name)}.</span>`);
    target.playSound("sound/items/deconstruct.ogg", 50, true);
    const sign = world.spawn<Sign>(this.signPath, target);
    sign.dir = this.dir;
    this.qdel();
  }
  /** Pulling, throwing or conveying one doesn't turn it */
  override step(dir: number, ignoreAnchored = false): boolean {
    const facing = this.dir;
    const moved = super.step(dir, ignoreAnchored);
    this.dir = facing;
    return moved;
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    this.dir = turnDir(this.dir, -90);
  }
}

registerType("/obj/structure/sign", Sign);
registerType("/obj/item/sign_backing", SignBacking);
