// Plasmaman envirosuits. Ported from modules/clothing/spacesuits/plasmamen.dm and the /obj/item/clothing/under/plasmaman
// block of under/miscellaneous.dm.
//
// The jumpsuit puts out its wearer a handful of times (the species' life tick asks it to) and takes refill cartridges;
// the EVA suit carries its own charges; the helmets light up from their action button and take a crayon smiley, which
// any cleaning wipes off.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Clothing } from "./items";
import { Under, Helmet } from "./uniforms";
import { Crayon } from "./crayons";
import { Human } from "../mobs/human";
import { pThem } from "../util";

/** Milliseconds between automatic extinguishes */
const EXTINGUISH_COOLDOWN = 10000;
/** The jumpsuit's full load of charges, which a refill cartridge restores */
const UNDER_EXTINGUISHES = 5;

/** The suit's message and the water puff when it puts its wearer out */
function extinguishWearer(H: Human) {
  H.visibleMessage(`<span class='warning'>${e(H.name)}'s suit automatically extinguishes ${pThem(H)}!</span>`, "<span class='warning'>Your suit automatically extinguishes you.</span>");
  H.extinguish();
  world.spawn("/obj/effect/particle_effect/water", H.getTurf());
}

/** /obj/item/clothing/under/plasmaman */
export class PlasmamanUnder extends Under {
  override type = "/obj/item/clothing/under/plasmaman";
  nextExtinguish = 0;
  extinguishCooldown = EXTINGUISH_COOLDOWN;
  extinguishesLeft = UNDER_EXTINGUISHES;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>There are ${this.extinguishesLeft} extinguisher charges left in this suit.</span>`);
    return l;
  }
  /** Extinguish(): only while actually burning, and once per cooldown */
  autoExtinguish(H: Mob) {
    if (!(H instanceof Human)) return;
    if (!H.onFire || !this.extinguishesLeft) return;
    if (this.nextExtinguish > world.time) return;
    this.nextExtinguish = world.time + this.extinguishCooldown;
    this.extinguishesLeft--;
    this.putOut(H);
    // Not in the original, where the suit puts you out silently: the hand extinguisher's spray
    H.playSound("sound/effects/extinguish.ogg", 75, true, -3);
  }
  protected putOut(H: Human) {
    extinguishWearer(H);
  }
  override attackBy(item: Item, user: Mob) {
    super.attackBy(item, user);
    if (!item.isType("/obj/item/extinguisher_refill")) return true;
    if (this.extinguishesLeft === UNDER_EXTINGUISHES) {
      user.toChat("<span class='notice'>The inbuilt extinguisher is full.</span>");
      return true;
    }
    this.extinguishesLeft = UNDER_EXTINGUISHES;
    user.toChat("<span class='notice'>You refill the suit's built-in extinguisher, using up the cartridge.</span>");
    item.qdel();
    return true;
  }
}

/** /obj/item/clothing/under/plasmaman/clown: puts you out with space lube */
export class ClownEnvirosuit extends PlasmamanUnder {
  override type = "/obj/item/clothing/under/plasmaman/clown";
  protected override putOut(H: Human) {
    H.visibleMessage(`<span class='warning'>${e(H.name)}'s suit spews out a tonne of space lube!</span>`, "<span class='warning'>Your suit spews out a tonne of space lube!</span>");
    H.extinguish();
    // Truly terrifying
    world.spawn("/obj/effect/particle_effect/foam", H.getTurf());
  }
}

/** /obj/item/clothing/suit/space/eva/plasmaman: its Extinguish() goes by fire stacks, though nothing calls it */
export class PlasmamanEvaSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/eva/plasmaman";
  nextExtinguish = 0;
  extinguishCooldown = EXTINGUISH_COOLDOWN;
  extinguishesLeft = 10;
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>There ${this.extinguishesLeft === 1 ? "is" : "are"} ${this.extinguishesLeft} extinguisher charge${this.extinguishesLeft === 1 ? "" : "s"} left in this suit.</span>`);
    return l;
  }
  autoExtinguish(H: Mob) {
    if (!(H instanceof Human)) return;
    if (!H.fireStacks || !this.extinguishesLeft) return;
    if (this.nextExtinguish > world.time) return;
    this.nextExtinguish = world.time + this.extinguishCooldown;
    this.extinguishesLeft--;
    extinguishWearer(H);
  }
}

/** /obj/item/clothing/head/helmet/space/plasmaman */
export class PlasmamanHelmet extends Helmet {
  override type = "/obj/item/clothing/head/helmet/space/plasmaman";
  brightnessOn = 4;
  on = false;
  smile = false;
  smileColor = "#FF0000";
  /** The curator's prototype helmet has no light button */
  private hasLightAction(): boolean {
    return !this.isType("/obj/item/clothing/head/helmet/space/plasmaman/curator");
  }
  private initialIconState = "";
  override initialize() {
    super.initialize();
    this.initialIconState = this.iconState;
  }
  override attackBy(item: Item, user: Mob) {
    void this.drawSmile(item, user);
    return true;
  }
  /** attackby(): anything but a finished crayon drawing is met with the note that someone already drew on it */
  private async drawSmile(item: Item, user: Mob) {
    super.attackBy(item, user);
    if (item instanceof Crayon) {
      user.toChat("You start drawing a smiley face on the helmet's visor..");
      if (await user.doAfter(2500, this)) {
        this.smile = true;
        this.smileColor = item.paintColor ?? "";
        user.toChat("You draw a smiley on the helmet visor.");
        this.updateIcon();
        return;
      }
    }
    user.toChat("Seems like someone already drew something on this helmet's visor.");
  }
  override wornOverlays(layer = 0): Overlay[] {
    const o = super.wornOverlays(layer);
    if (this.smile) o.push({ icon: "icons/mob/head", state: "eva_smile_overlay", color: this.smileColor });
    return o;
  }
  /** wipe_that_smile_off_your_face() */
  wipeSmile() {
    if (this.smile) this.smile = false;
  }
  override attackSelf(user: Mob) {
    this.on = !this.on;
    this.iconState = `${this.initialIconState}${this.on ? "-light" : ""}`;
    this.itemState = this.iconState;
    (user as Human).updateIcon?.();
    this.lightRange = this.on ? this.brightnessOn : 0;
    if (this.hasLightAction() && user.actions.some((a) => a.id === this.lightActionId())) this.grantLightAction(user);
  }
  private lightActionId() {
    return `plasmahelm_${this.id}`;
  }
  private grantLightAction(user: Mob) {
    user.addAction({ id: this.lightActionId(), name: "Toggle Helmet Light", icon: this.icon, state: this.iconState, use: (m) => this.attackSelf(m) });
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.hasLightAction() && slot !== "in_backpack" && slot !== "legcuffed") this.grantLightAction(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(this.lightActionId());
  }
}

world.events.on("cleanAct", (a: unknown) => {
  if (a instanceof PlasmamanHelmet) a.wipeSmile();
});

registerType("/obj/item/clothing/under/plasmaman", PlasmamanUnder);
registerType("/obj/item/clothing/under/plasmaman/clown", ClownEnvirosuit);
registerType("/obj/item/clothing/suit/space/eva/plasmaman", PlasmamanEvaSuit);
registerType("/obj/item/clothing/head/helmet/space/plasmaman", PlasmamanHelmet);
