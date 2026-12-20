// nukeop/equipment/borgchameleon.dm: the saboteur cyborg's chameleon projector, which passes it off as a Nanotrasen
// engineering cyborg until something touches it or its cell runs dry.
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { doSparks } from "../effects/effects";
import { Cyborg } from "../mobs/silicon";
import { namesFile } from "../strings";
import { pick } from "../util";

const e = escapeHtml;

export class BorgChameleon extends Item {
  override type = "/obj/item/borg_chameleon";
  /** The name it goes by when disguised, and the cyborg's own to go back to */
  friendlyName = "";
  savedName = "";
  active = false;
  activationCost = 300;
  activationUpkeep = 50;
  disguise = "engineer";
  /** The cyborg in disguise */
  private wearer: Cyborg | null = null;
  private animationPlaying = false;

  override initialize() {
    super.initialize();
    this.friendlyName = pick(namesFile("ai"));
  }
  override destroy() {
    if (this.wearer) disguised.delete(this.wearer);
    SSobj.processing.delete(this);
    super.destroy();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.disrupt();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.disrupt();
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Cyborg)) return;
    if (!user.cell || user.cell.charge <= this.activationCost) return user.toChat(`<span class='warning'>You need at least ${this.activationCost} charge in your cell to use ${e(this.name)}!</span>`);
    if (!user.loc?.isTurf()) return user.toChat(`<span class='warning'>You can't use ${e(this.name)} while inside something!</span>`);
    void this.toggle(user);
  }
  private async toggle(user: Cyborg) {
    if (this.active) {
      this.playSound("sound/effects/pop.ogg", 100, true, -6);
      user.toChat(`<span class='notice'>You deactivate ${e(this.name)}.</span>`);
      this.deactivate();
      return;
    }
    if (this.animationPlaying) return user.toChat(`<span class='notice'>${e(this.name)} is recharging.</span>`);
    this.animationPlaying = true;
    user.toChat(`<span class='notice'>You activate ${e(this.name)}.</span>`);
    this.playSound("sound/effects/seedling_chargeup.ogg", 100, true, -6);
    if ((await user.doAfter(5000, user)) && user.cell?.use(this.activationCost)) {
      this.playSound("sound/effects/bamf.ogg", 100, true, -6);
      user.toChat(`<span class='notice'>You are now disguised as the Nanotrasen engineering borg "${e(this.friendlyName)}".</span>`);
      this.activate(user);
    } else {
      user.toChat("<span class='warning'>The chameleon field fizzles.</span>");
      doSparks(3, false, user);
    }
    this.animationPlaying = false;
  }
  /** process(): the field draws on the cell as long as it's up */
  process(): unknown {
    if (!this.wearer) return PROCESS_KILL;
    if (!this.wearer.cell?.use(this.activationUpkeep)) this.disrupt();
    return undefined;
  }
  private activate(user: Cyborg) {
    SSobj.processing.add(this);
    this.wearer = user;
    disguised.set(user, this);
    this.savedName = user.name;
    user.name = this.friendlyName;
    user.module.cyborgBaseIcon = this.disguise;
    user.bubbleIcon = "robot";
    this.active = true;
    user.updateIcon();
  }
  private deactivate() {
    SSobj.processing.delete(this);
    const user = this.wearer;
    this.active = false;
    this.wearer = null;
    if (!user) return;
    disguised.delete(user);
    doSparks(5, false, user);
    user.name = this.savedName;
    user.module.cyborgBaseIcon = initial<string>(user.module.type, "cyborgBaseIcon") ?? "robot";
    user.bubbleIcon = "syndibot";
    user.updateIcon();
  }
  /** disrupt(): something broke the camouflage */
  disrupt() {
    if (!this.active) return;
    this.wearer?.toChat("<span class='danger'>Your chameleon field deactivates.</span>");
    this.deactivate();
  }
}
registerType("/obj/item/borg_chameleon", BorgChameleon);

/** The cyborgs in disguise, and the projector each is using */
const disguised = new Map<Atom, BorgChameleon>();
const disrupt = (A: Atom) => disguised.get(A)?.disrupt();
// Any blow, touch, projectile, blast, fire or electromagnetic pulse breaks it
for (const signal of ["cyborgAttackedBy", "preAttackHand", "thrownItemHit", "bulletAct", "atomExAct", "siliconFireAct", "empAct"]) world.events.on(signal, disrupt);
